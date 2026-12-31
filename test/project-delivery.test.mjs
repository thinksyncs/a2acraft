import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {readProjectDelivery} from '../project-delivery.mjs';

const repository = 'thinksyncs/a2acraft', headSha = 'a'.repeat(40), mergeSha = 'b'.repeat(40), digest = 'c'.repeat(64);
const instant = '2026-12-06T01:02:03Z', root = fileURLToPath(new URL('../', import.meta.url));
function objectHash(type, body) {
  return createHash('sha1').update(`${type} ${body.length}\0`).update(body).digest();
}
function treeHash(directory) {
  const children = readdirSync(directory,{withFileTypes:true}).sort((a,b) => {
    const name = d => Buffer.from(d.name + (d.isDirectory() ? '/' : ''));
    return Buffer.compare(name(a),name(b));
  });
  return objectHash('tree', Buffer.concat(children.map(entry => {
    const file = `${directory}/${entry.name}`;
    const hash = entry.isDirectory() ? treeHash(file) : objectHash('blob',readFileSync(file));
    return Buffer.concat([Buffer.from(`${entry.isDirectory() ? '40000' : '100644'} ${entry.name}\0`),hash]);
  })));
}
const mac = '.github/workflows/notarized-macos.yml', pages = '.github/workflows/film-pages.yml';
const paths = [mac,pages,'scripts/package-macos-ci.py','scripts/verify-macos-first-launch.sh','scripts/macos-first-launch','site/try/test_sample.py','site/try/test_published.py'];
const tree = paths.map(path => ({path,sha:(path === 'scripts/macos-first-launch' ? treeHash(root + path) : objectHash('blob',readFileSync(root + path))).toString('hex')}));
const done = name => ({name,status:'completed',conclusion:'success',completed_at:instant});
const labels = ['Download the public release ZIP and compare its digest','Verify the Developer ID Application signature of the downloaded app','Validate the stapled ticket and Gatekeeper assessment','Exercise first launch from the downloaded ZIP'];
function fixture() {
  const repo = {id:1444541368,full_name:repository};
  const tag = 'v2.3.4-tauri';
  const run = {id:123,run_attempt:1,head_sha:mergeSha,head_branch:tag,event:'release',path:mac,name:'Release',repository:repo,head_repository:{...repo},status:'completed',conclusion:'success',updated_at:instant};
  const siteRun = {...run,id:124,path:pages,event:'push',head_branch:'main',name:'Pages'};
  const asset = {id:52,state:'uploaded',name:'A2ACraft-2.3.4-Tauri-mac-arm64-notarized.zip',digest:'sha256:'+digest,updated_at:instant};
  asset.browser_download_url = `https://github.com/${repository}/releases/download/${tag}/${asset.name}`;
  const release = {id:33,tag_name:tag,published_at:instant,target_commitish:'main',assets:[asset]};
  const job = {id:32,run_id:run.id,head_sha:mergeSha,name:`Published ZIP / macos-15 / 52 / ${digest}`,steps:labels.map(done)};
  const candidate = {...job,id:31,name:'notarize',steps:['Sign and verify the candidate app','Notarize, staple and validate the candidate ZIP'].map(done)};
  const siteJob = {...job,id:34,run_id:siteRun.id,name:'public-first-reply',steps:[done('Read the first reply from the deployed revision')]};
  const table = new Map([
    [`actions/runs?head_sha=${headSha}&per_page=15`,{workflow_runs:[]}],
    [`actions/runs?head_sha=${mergeSha}&per_page=15`,{workflow_runs:[run,siteRun]}],
    [`deployments?sha=${headSha}&environment=github-pages&per_page=1`,[]],
    [`deployments?sha=${mergeSha}&environment=github-pages&per_page=1`,[{id:45,sha:mergeSha,environment:'github-pages'}]],
    ['deployments/45/statuses?per_page=1',[{state:'success',updated_at:instant}]],
    ['releases?per_page=5',[release]],['releases/latest',release],
    [`git/ref/tags/${tag}`,{ref:'refs/tags/'+tag,object:{type:'tag',sha:'d'.repeat(40)}}],
    [`git/tags/${'d'.repeat(40)}`,{object:{type:'commit',sha:mergeSha}}],
    [`git/trees/${mergeSha}?recursive=1`,{tree:structuredClone(tree)}],
    ['actions/runs/123/attempts/1/jobs?per_page=100',{jobs:[candidate,job]}],
    ['actions/runs/124/attempts/1/jobs?per_page=100',{jobs:[siteJob]}],
    ['actions/runs/124/artifacts?per_page=20',{artifacts:[{id:61,name:'published-visual-ux',created_at:instant,workflow_run:{id:124,head_sha:mergeSha}}]}],
  ]);
  async function read() {
    return readProjectDelivery({repository,headSha,mergeSha}, path => {
      assert.ok(path.startsWith('repos/'+repository+'/'));
      const value = table.get(path.slice(('repos/'+repository+'/').length));
      if (!value) throw Error('permission denied');
      return Promise.resolve(value);
    }, {now: Date.parse(instant)});
  }
  return {table,read,job,candidate,siteJob,run,release,asset};
}
const byKind = (result,kind) => result.evidence.filter(item => item.kind === kind);

test('Pages evidence accepts the earlier reviewed workflow and rejects an unknown workflow', async () => {
  for (const [sha, expected] of [['4e3bf8a111ed7fc684f2d524e876dcf0172bb16e', true], [headSha, false]]) {
    const f = fixture();
    f.table.get(`git/trees/${mergeSha}?recursive=1`).tree.find(entry => entry.path === pages).sha = sha;
    assert.equal(byKind(await f.read(), 'web-test').length > 0, expected);
  }
});

test('Pages evidence requires both reviewed first-reply scripts, even after a successful deployment', async () => {
  for (const path of ['site/try/test_sample.py', 'site/try/test_published.py']) {
    const f = fixture();
    f.table.get(`git/trees/${mergeSha}?recursive=1`).tree.find(entry => entry.path === path).sha = headSha;
    const data = await f.read();
    assert.equal(byKind(data, 'deployment')[0].status, 'success');
    assert.equal(byKind(data, 'web-test').length, 0, path);
  }
});

test('records the reviewed production checks only for the exact repo, revision, public asset, digest and attempt', async () => {
  const data = await fixture().read();
  for (const kind of ['deployment','release','asset','web-test','candidate-signature','candidate-notarization','download','signature','notarization','installation']) {
    assert.equal(byKind(data,kind)[0]?.status,'success',kind);
    assert.equal(byKind(data,kind)[0]?.sha,mergeSha);
  }
  assert.equal(byKind(data,'installation')[0].url, byKind(data,'download')[0].url);
  assert.match(byKind(data,'installation')[0].detail, /macos-15.*sha256:/);
  assert.equal(byKind(data,'ux')[0].status,'unknown');
  assert.deepEqual(data.unavailable,[]);
  assert.equal(data.latestRelease.sha,mergeSha);
  assert.match(byKind(data,'asset')[0].url, /\/releases\/download\/.*\.zip$/);
});

test('a filename, similar job name, changed verifier, changed digest, wrong event or moved tag cannot prove installation', async () => {
  for (const change of [
    f => {f.table.get(`git/trees/${mergeSha}?recursive=1`).tree.find(e=>e.path===mac).sha = headSha;},
    f => {f.table.get(`git/trees/${mergeSha}?recursive=1`).tree.find(e=>e.path==='scripts/macos-first-launch').sha = headSha;},
    f => {f.asset.digest = 'sha256:'+ '0'.repeat(64);}, f => {f.job.head_sha = headSha;}, f => {f.asset.id++;},
    f => {f.run.event = 'pull_request';}, f => {f.run.head_repository.id = 12;}, f => {f.run.run_attempt = 2;},
    f => {f.table.get(`git/tags/${'d'.repeat(40)}`).object.sha = headSha;},
  ]) {
    const f = fixture(); change(f); const result = await f.read();
    assert.equal(byKind(result,'release').length,1); assert.equal(byKind(result,'installation').length,0);
  }
});

test('reports ad hoc signature, stops at failed or pending steps and preserves independent releases and deployments',async () => {
  const f = fixture(); f.job.steps.splice(1,0,{...done('Ad hoc signature detected on the downloaded app'),conclusion:'failure'});
  f.candidate.steps[1] = {...f.candidate.steps[1],status:'in_progress',conclusion:null};
  f.siteJob.steps[0].conclusion = 'failure';
  const data = await f.read();
  assert.equal(byKind(data,'download')[0].status,'success'); assert.equal(byKind(data,'signature')[0].status,'failure');
  assert.match(byKind(data,'signature')[0].label,/ad hoc/); assert.equal(byKind(data,'installation').length,0);
  assert.equal(byKind(data,'candidate-signature')[0].status,'success'); assert.equal(byKind(data,'candidate-notarization')[0].status,'running');
  assert.equal(byKind(data,'web-test')[0].status,'failure'); assert.equal(byKind(data,'deployment')[0].status,'success');
});

test('keeps the last available version separate from the target, and distinguishes optional data access failures',async () => {
  const f = fixture(); f.table.get(`git/tags/${'d'.repeat(40)}`).object.sha = '9'.repeat(40);
  f.table.delete(`actions/runs?head_sha=${headSha}&per_page=15`);
  const result = await f.read();
  assert.equal(result.latestRelease.sha,'9'.repeat(40)); assert.deepEqual(byKind(result,'release'),[]); assert.deepEqual(byKind(result,'installation'),[]);
  assert.ok(byKind(result,'deployment').length); assert.deepEqual(result.unavailable,['actions']);
});
