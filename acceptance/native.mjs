import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {ensureAgentWorkspace} from '../codex-workspace-policy.mjs';
const tmp=process.env.RUNNER_TEMP, profile=fs.mkdtempSync(path.join(tmp,'webkit-work-'));
const data=path.join(profile,'data'), workspace=path.join(data,'workspace','chats','nina');
fs.copyFileSync(path.join(process.env.HOME,'.codex/AGENTS.md'),path.join(profile,'AGENTS.md'));
assert(fs.readFileSync(path.join(profile,'AGENTS.md'),'utf8').includes('Never access'));
await ensureAgentWorkspace(workspace);
assert(fs.readFileSync(path.join(workspace,'AGENTS.md'),'utf8').includes('Standing security instructions'));
const {html,message}=JSON.parse(fs.readFileSync(path.join(tmp,'delivery.json'),'utf8'));
assert.equal(createHash('sha256').update(html).digest('hex'),'9a3f0c295d04ba23bacc284abd19c3e713651bc1fee5a99952a712454b033d89');
fs.writeFileSync(path.join(workspace,'index.html'),html+fs.readFileSync('acceptance/check-frame.html','utf8'));
const now=Date.now();
fs.writeFileSync(path.join(data,'conversations.json'),JSON.stringify([{
 id:'nina',title:'月夜文庫 Webアプリ',characterName:'ニーナ',locale:'ja',createdAt:now,updatedAt:now,status:'completed',workMode:'work',workPermitFor:'nina',
 messages:[{role:'user',text:'Webアプリを作って',id:'q',createdAt:now},{role:'assistant',text:message,id:'r',createdAt:now}]
}]));
const env=Object.fromEntries(['HOME','PATH','TMPDIR','LANG','USER','LOGNAME'].map(k=>[k,process.env[k]]));
const child=spawn('src-tauri/target/debug/chat-ui-tauri',['--smoke-test'],{
 env:{...env,CHAT_UI_TAURI_TEST_DIR:profile,CODEX_BIN:path.resolve('test/fake-codex.mjs')},stdio:['ignore','pipe','pipe']});
let printed='';
child.stdout.on('data',c=>{printed+=String(c);if(String(c).includes('TAURI_QA'))console.log('WEBKIT',String(c).slice(0,410))});
child.stderr.on('data',c=>{if(/error|fail|panic/i.test(c))console.log('NATIVE',String(c).slice(0,310))});
const timer=setTimeout(()=>child.kill('SIGTERM'),70000);
await new Promise(resolve=>child.on('exit',resolve));clearTimeout(timer);
assert(printed.includes('TAURI_QA')&&printed.includes('"ok":true'),'Expected a WebKit confirmation of reader interaction and return');
