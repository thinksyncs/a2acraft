import {execFileSync, spawnSync} from 'node:child_process';
import {createPublicKey, generateKeyPairSync, randomBytes, X509Certificate} from 'node:crypto';
import {mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {developerIssuer, matchingIdentity} from '../scripts/macos-signing-identity.mjs';

const cli = fileURLToPath(new URL('../scripts/macos-signing-identity.mjs', import.meta.url));
const team = 'EXAMPLE123';
const key = generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey;
const pem = key.export({format: 'pem', type: 'pkcs8'});

function sandbox(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'a2acraft-sign-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

test('CSR CLI emits only a signed public request for the durable key and never replaces one', t => {
  const dir = sandbox(t), out = path.join(dir, 'test.certSigningRequest');
  const env = {...process.env, RUNNER_TEMP: dir, MACOS_SIGNING_KEY_PEM: pem, MACOS_CSR_EMAIL: 'build@example.com'};
  const request = () => spawnSync(process.execPath, [cli, 'csr', out], {env, encoding: 'utf8'});
  const result = request();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  const contents = readFileSync(out, 'utf8');
  assert.match(contents, /^-----BEGIN CERTIFICATE REQUEST-----/);
  assert.doesNotMatch(contents + result.stderr, /PRIVATE KEY/);
  assert.equal(statSync(out).mode & 0o777, 0o600);
  const subject = execFileSync('openssl', ['req', '-verify', '-in', out, '-noout', '-subject', '-nameopt', 'RFC2253'], {encoding: 'utf8', stdio: ['ignore','pipe','pipe']});
  assert.match(subject, /CN=A2ACraft/);
  assert.match(subject, /emailAddress=build@example\.com/);
  const pubkey = execFileSync('openssl', ['req','-in',out,'-pubkey','-noout']);
  assert.ok(createPublicKey(pubkey).equals(createPublicKey(key)));
  assert.notEqual(request().status, 0);
  assert.equal(readFileSync(out, 'utf8'), contents);
  assert.deepEqual(readdirSync(dir), ['test.certSigningRequest']);
});

test('CSR rejects weak keys and injected subject fields without exposing private material', t => {
  const dir = sandbox(t), out = path.join(dir, 'test.certSigningRequest');
  const weak = generateKeyPairSync('rsa', {modulusLength: 1024}).privateKey.export({format: 'pem', type: 'pkcs1'});
  for (const [secret, email] of [[weak, 'build@example.com'], [pem, 'a@example.com/OU=AnotherTeam'], [pem, ''], ['literal-test-secret','']]) {
    const result = spawnSync(process.execPath, [cli, 'csr', out], {
      env: {...process.env, RUNNER_TEMP: dir, MACOS_SIGNING_KEY_PEM: secret, MACOS_CSR_EMAIL: email}, encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /-----BEGIN|literal-test-secret/);
  }
  assert.deepEqual(readdirSync(dir), []);
});

test('certificate and secret must prove possession of the same key and identify the same team', t => {
  const dir = sandbox(t), keyFile = path.join(dir, 'fixture.pem');
  writeFileSync(keyFile, pem, {mode: 0o600});
  const der = execFileSync('openssl', ['req','-x509','-new','-key',keyFile,'-days','1',
    '-subj','/CN=Developer ID Application: Fixture ('+team+')/OU='+team,'-outform','DER']);
  const encoded = der.toString('base64');
  assert.equal(matchingIdentity(pem, encoded, team).raw.equals(der), true);
  const other = generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({format:'pem',type:'pkcs8'});
  assert.throws(() => matchingIdentity(other,encoded,team), /does not match/);
  assert.throws(() => matchingIdentity(pem,encoded,'OTHER12345'), /for MACOS_TEAM_ID/);
  assert.throws(() => matchingIdentity(pem,encoded+'!',team), /must encode/);
  // Apple-like subject information on a self-signed certificate is insufficient.
  assert.throws(() => developerIssuer(new X509Certificate(der)), /not signed by/);
});

test('both bundled Developer ID issuers build a local trust chain inside a fresh macOS keychain',
  {skip: process.platform !== 'darwin'}, t => {
    const dir = sandbox(t), keychain = path.join(dir, 'test.keychain-db');
    const sec = args => execFileSync('/usr/bin/security', args, {encoding:'utf8'});
    sec(['create-keychain','-p',randomBytes(20).toString('hex'),keychain]);
    try {
      for (const name of ['DeveloperIDCA.cer', 'DeveloperIDG2CA.cer']) {
        const certificate = fileURLToPath(new URL('../scripts/apple-pki/' + name, import.meta.url));
        sec(['add-certificates','-k',keychain,certificate]);
        const fingerprint = new X509Certificate(readFileSync(certificate)).fingerprint256.replaceAll(':', '');
        assert.ok(sec(['find-certificate','-a','-Z',keychain]).includes(fingerprint));
        // Fixed date within both CA validity periods, using only local trust.
        sec(['verify-cert','-l','-L','-p','basic','-d','2025-01-01','-k',keychain,'-c',certificate]);
      }
    } finally {
      sec(['delete-keychain',keychain]);
    }
  });
