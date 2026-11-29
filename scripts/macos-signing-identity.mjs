import { spawnSync } from 'node:child_process';
import { createPrivateKey, randomBytes, X509Certificate } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync,
  realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const security = '/usr/bin/security';
const codesign = '/usr/bin/codesign';

function run(executable, args) {
  // Signing and notarization secrets must not be inherited by subprocesses.
  const env = Object.fromEntries(['HOME', 'PATH', 'TMPDIR', 'LANG'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const result = spawnSync(executable, args, { env, encoding: 'utf8', timeout: 60_000 });
  // Never include argv: security(1) requires the ephemeral keychain password as an argument.
  if (result.error || result.status !== 0) {
    const reason = result.error?.code || (result.signal ? `signal ${result.signal}` : `exit ${result.status}`);
    throw Error(`${path.basename(executable)} ${args[0]} failed (${reason})`);
  }
  return result.stdout;
}

function privateKey(pem) {
  if (!/^-----BEGIN (?:RSA )?PRIVATE KEY-----\r?\n[\sA-Za-z0-9+/=]+-----END (?:RSA )?PRIVATE KEY-----\s*$/.test(pem || '')) {
    throw Error('MACOS_SIGNING_KEY_PEM must contain one unencrypted PEM private key');
  }
  let key;
  try { key = createPrivateKey(pem); } catch { throw Error('Could not read MACOS_SIGNING_KEY_PEM'); }
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength !== 2048) {
    throw Error('Developer ID signing requires a 2048-bit RSA key');
  }
  return key;
}

export function writeSigningRequest(output, pem, email) {
  privateKey(pem);
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email || '')) {
    throw Error('Set MACOS_CSR_EMAIL to the contact email for the public signing request');
  }
  const subject = '/CN=A2ACraft/emailAddress=' + email;
  const scratch = mkdtempSync(path.join(process.env.RUNNER_TEMP || tmpdir(), 'a2acraft-csr-'));
  try {
    const keyPath = path.join(scratch, 'key.pem');
    writeFileSync(keyPath, pem, {mode: 0o600});
    const csr = run('openssl', ['req', '-new', '-sha256', '-key', keyPath, '-subj', subject]);
    writeFileSync(output, csr, { flag: 'wx', mode: 0o600 });
  } finally {
    rmSync(scratch, {recursive: true, force: true});
  }
}

export function matchingIdentity(pem, encoded, team) {
  const key = privateKey(pem);
  if (!/^[A-Z0-9]{10}$/.test(team || '')) throw Error('MACOS_TEAM_ID must be a ten-character Team ID');
  const base64 = (encoded || '').replace(/\s/g, '');
  const der = Buffer.from(base64, 'base64');
  if (!der.length || der.toString('base64') !== base64) throw Error('MACOS_CERTIFICATE_BASE64 must encode an Apple DER certificate');
  let certificate;
  try { certificate = new X509Certificate(der); } catch { throw Error('Could not read the Developer ID certificate'); }
  if (!der.equals(certificate.raw)) throw Error('Expected one DER-encoded certificate');
  if (!certificate.checkPrivateKey(key)) throw Error('The certificate does not match MACOS_SIGNING_KEY_PEM');
  const { CN, OU } = certificate.toLegacyObject().subject;
  if (typeof CN !== 'string' || !CN.startsWith('Developer ID Application: ') ||
      !CN.endsWith(' (' + team + ')') || OU !== team) throw Error('Expected a Developer ID Application certificate for MACOS_TEAM_ID');
  return certificate;
}

// Unmodified DER files from https://www.apple.com/certificateauthority/
// These are intermediate certificates; the root of trust remains the macOS trust store.
const developerIssuers = {
  'DeveloperIDCA.cer': '7A:FC:9D:01:A6:2F:03:A2:DE:96:37:93:6D:4A:FE:68:09:0D:2D:E1:8D:03:F2:9C:88:CF:B0:B1:BA:63:58:7F',
  'DeveloperIDG2CA.cer': 'F1:6C:D3:C5:4C:7F:83:CE:A4:BF:1A:3E:6A:08:19:C8:AA:A8:E4:A1:52:8F:D1:44:71:5F:35:06:43:D2:DF:3A',
};

export function developerIssuer(leaf) {
  for (const [file, fingerprint] of Object.entries(developerIssuers)) {
    const source = fileURLToPath(new URL('./apple-pki/' + file, import.meta.url));
    const issuer = new X509Certificate(readFileSync(source));
    if (issuer.fingerprint256 !== fingerprint) throw Error('Bundled Developer ID issuer checksum mismatch: ' + file);
    if (leaf.checkIssued(issuer) && leaf.verify(issuer.publicKey)) return source;
  }
  throw Error('Certificate was not signed by the bundled Apple Developer ID G1 or G2 issuer; check the downloaded .cer and Apple PKI');
}

function searchList() {
  return run(security, ['list-keychains', '-d', 'user']).split('\n').map(s => s.trim()).filter(Boolean).map(s => JSON.parse(s));
}

function setSearchList(list) {
  run(security, ['list-keychains', '-d', 'user', '-s', ...list]);
}

// The caller supplies a new job-specific keychain in RUNNER_TEMP. A marker lets
// an always-running cleanup step distinguish our keychain from an existing one.
function jobKeychain(destination) {
  const root = realpathSync(process.env.RUNNER_TEMP || tmpdir());
  if (!path.isAbsolute(destination) || realpathSync(path.dirname(destination)) !== root ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]*\.keychain-db$/.test(path.basename(destination))) {
    throw Error('Use a new .keychain-db filename directly inside RUNNER_TEMP');
  }
  return path.join(root, path.basename(destination));
}

function cleanup(keychain) {
  const marker = keychain + '.a2acraft-owned';
  if (!existsSync(marker)) return;
  if (!lstatSync(marker).isFile() || readFileSync(marker, 'utf8') !== keychain) throw Error('Invalid signing keychain marker');
  const current = searchList();
  if (current.includes(keychain)) setSearchList(current.filter(item => item !== keychain));
  if (existsSync(keychain)) run(security, ['delete-keychain', keychain]);
  rmSync(marker);
}

function importIdentity(keychain, pem, encoded, team) {
  const certificate = matchingIdentity(pem, encoded, team);
  const issuer = developerIssuer(certificate);
  const fingerprint = certificate.fingerprint.replaceAll(':', '');
  if (existsSync(keychain)) throw Error('Refusing to replace an existing keychain');
  const previous = searchList();
  const scratch = mkdtempSync(path.join(path.dirname(keychain), 'a2acraft-identity-'));
  let owned = false;
  try {
    const pemPath = path.join(scratch, 'certificate.pem'), p12 = path.join(scratch, 'identity.p12');
    const keyPath = path.join(scratch, 'key.pem');
    writeFileSync(keyPath, pem, {mode: 0o600});
    writeFileSync(pemPath, certificate.toString(), {mode: 0o600});
    // Empty transport password inside a private directory avoids putting a
    // reusable password on security import's command line.
    run('openssl', ['pkcs12', '-export', '-inkey', keyPath, '-in', pemPath, '-out', p12,
      '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1', '-passout', 'pass:']);
    rmSync(keyPath);
    chmodSync(p12, 0o600);
    writeFileSync(keychain + '.a2acraft-owned', keychain, {flag: 'wx', mode: 0o600});
    owned = true;
    const password = randomBytes(32).toString('hex');
    run(security, ['create-keychain', '-p', password, keychain]);
    run(security, ['set-keychain-settings', '-lut', '21600', keychain]);
    run(security, ['unlock-keychain', '-p', password, keychain]);
    run(security, ['add-certificates', '-k', keychain, issuer]);
    run(security, ['import', p12, '-k', keychain, '-P', '', '-x', '-T', codesign]);
    rmSync(p12);
    run(security, ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', password, keychain]);
    if (!run(security, ['find-identity', '-v', '-p', 'codesigning', keychain]).includes(fingerprint)) {
      throw Error('Identity did not pass the macOS code-signing policy; check certificate dates and Apple Root CA trust');
    }
    const probe = path.join(scratch, 'signing-probe');
    copyFileSync('/usr/bin/true', probe);
    chmodSync(probe, 0o700);
    run(codesign, ['--force', '--sign', fingerprint, '--timestamp=none', '--keychain', keychain, probe]);
    // The system verifier checks the actual signer, Apple trust anchor, Team ID
    // and Apple's Developer ID Application extension (also rejects Installer IDs).
    const requirement = 'anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "' + team + '"';
    run(codesign, ['--verify', '--strict', '-R=' + requirement, probe]);
    setSearchList([keychain, ...previous]);
    return fingerprint;
  } catch (error) {
    if (owned) cleanup(keychain);
    throw error;
  } finally {
    rmSync(scratch, {recursive: true, force: true});
  }
}

function main() {
  process.umask(0o077);
  const [action, output, ...extra] = process.argv.slice(2);
  if (!output || extra.length || !['csr', 'import', 'cleanup'].includes(action)) {
    throw Error('Usage: macos-signing-identity.mjs csr OUTPUT | import KEYCHAIN | cleanup KEYCHAIN');
  }
  if (action === 'csr') return writeSigningRequest(output, process.env.MACOS_SIGNING_KEY_PEM, process.env.MACOS_CSR_EMAIL);
  if (process.platform !== 'darwin') throw Error('Keychain operations require macOS');
  const keychain = jobKeychain(output);
  if (action === 'cleanup') return cleanup(keychain);
  const identity = importIdentity(keychain, process.env.MACOS_SIGNING_KEY_PEM, process.env.MACOS_CERTIFICATE_BASE64, process.env.MACOS_TEAM_ID);
  console.log(identity);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
