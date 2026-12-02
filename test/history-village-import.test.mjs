import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {initHistory} from '../public/history.js';
import {parseCodexRolloutBundle} from '../codex-history.mjs';

const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
const markup=html.match(/<dialog id="history-dialog"[\s\S]*?<\/dialog>/)[0];

class Control extends EventTarget {
  children=[];
  dataset={};
  attributes=new Map();
  value='';
  open=false;
  checked=false;
  setAttribute(key,value){this.attributes.set(key,value);}
  append(...items){this.children.push(...items);}
  replaceChildren(){this.children=[];}
  get childElementCount(){return this.children.length;}
  focus(){document.activeElement=this;}
  showModal(){this.open=true;}
  close(){this.open=false;}
}

function historyDocument(t){
  const elements=new Map();
  for(const [tag,id] of markup.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)){
    const control=new Control();
    control.hidden=/\shidden(?:\s|>)/.test(tag);
    control.open=/\sopen(?:\s|>)/.test(tag);
    elements.set(id,control);
  }
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
  globalThis.document={
    getElementById:id=>elements.get(id),querySelector:selector=>elements.get(selector.slice(1)),
    querySelectorAll:()=>[],createElement:()=>new Control()
  };
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'document',previous);else delete globalThis.document;});
  return elements;
}

for(const data of [[],[{id:'fixture-chat',title:'Island journal'}]]){
  test(`village history loads only on request and ${data.length?'shows its candidate':'opens the file picker section when empty'}`,async t=>{
    const elements=historyDocument(t),requests=[];
    const history=initHistory({
      getChats:()=>[],getSelected:()=>null,isLoaded:()=>true,getError:()=>null,isLocal:()=>false,
      api:async(endpoint,params)=>{requests.push({endpoint,params});return {data,nextCursor:null};}
    });
    history.render();
    history.open();
    assert.equal(requests.length,0);
    assert.equal(elements.get('history-file-source').open,false);
    elements.get('history-dialog').close();

    history.open({fromVillage:true});
    history.render();
    elements.get('history-show-import').dispatchEvent(new Event('click'));
    await setImmediate();
    assert.deepEqual(requests,[{endpoint:'history/codex/list',params:{cursor:null,archived:false}}]);
    assert.equal(elements.get('history-migration').hidden,false);
    assert.equal(elements.get('history-codex-list').childElementCount,data.length);
    assert.equal(elements.get('history-file-source').open,data.length===0);
  });
}

test('local imports open the file picker without a connection and batch all explicitly selected pages',async t=>{
  const elements=historyDocument(t),requests=[],imported=[];
  const history=initHistory({
    getChats:()=>[],getSelected:()=>null,isLoaded:()=>true,getError:()=>null,
    api:async(route,options)=>{
      requests.push([route,options]);
      if(route==='history/codex/list'){
        const offset=options.cursor===null?0:Number(options.cursor);
        return {data:Array.from({length:Math.min(15,43-offset)},(_,i)=>({id:'id-'+(i+offset)})),
          nextCursor:offset+15<43?String(offset+15):null};
      }
      assert.equal(route,'history/codex/import');
      imported.push(...options.threadIds);
      return {imported:options.threadIds.length,skipped:0,warnings:[]};
    }
  });
  history.open({fromVillage:true});
  assert.deepEqual(requests,[]);
  assert.equal(elements.get('history-file-source').open,true);
  assert.equal(elements.get('history-codex-load').hidden,false);
  const click=async id=>{elements.get(id).dispatchEvent(new Event('click'));await setImmediate();};
  await click('history-codex-load');
  await click('history-codex-select');
  assert.equal(requests.length,3);
  assert.deepEqual(imported,[]);
  await click('history-codex-import');
  assert.equal(new Set(imported).size,43);
  assert.deepEqual(requests.slice(3).map(([,request])=>request.threadIds.length),[20,20,3]);
  assert.equal(elements.get('history-finish').hidden,false);
});

async function waitForImport(elements){
  const fields=elements.get('history-migration-fields');
  for(let i=0;i<500&&fields.attributes.get('aria-busy')==='true';i++)
    await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(fields.attributes.get('aria-busy'),'false');
}
const fixtureOptions={getChats:()=>[],getSelected:()=>null,isLoaded:()=>true,getError:()=>null};
const portable=(id,text='message')=>[
  JSON.stringify({type:'session_meta',payload:{id}}),
  ...(text?[JSON.stringify({type:'event_msg',payload:{type:'user_message',message:text}})]:[]),
].join('\n');
const historyFile=(name,rows)=>Object.assign(new Blob([rows.join('\n')]),{name});

test('portable imports batch across files, isolate invalid sessions, and replay in order without duplicates',async t=>{
  const elements=historyDocument(t),saved=new Map(),attempts=[];
  const history=initHistory({...fixtureOptions,api:async(route,{text})=>{
    assert.equal(route,'history/codex/file');
    attempts.push(text.split('\n').filter(line=>JSON.parse(line).type==='session_meta').length);
    const histories=parseCodexRolloutBundle(text);let imported=0,skipped=0;
    for(const row of histories){
      if(saved.has(row.sourceThreadId))skipped++;
      else{saved.set(row.sourceThreadId,row.title);imported++;}
    }
    return {imported,skipped};
  }});
  history.open({fromVillage:true});
  const selected=Array.from({length:48},(_,i)=>historyFile('file-'+i+'.jsonl',[portable('id-'+i)]));
  selected.splice(27,0,historyFile('bad.jsonl',[portable('empty',null),portable('id-26')]));
  const control=elements.get('history-codex-files');
  async function run(){control.files=selected;control.dispatchEvent(new Event('change'));await waitForImport(elements);}
  await run();
  assert.equal(attempts[0],20);assert(Math.max(...attempts)<=20);assert(attempts.length<20);
  assert.deepEqual([...saved.keys()],Array.from({length:48},(_,i)=>'id-'+i));
  assert.match(elements.get('history-migration-error').textContent,/bad\.jsonl #1/);
  await run();
  assert.equal(saved.size,48);assert.match(elements.get('history-migration-status').textContent,/49件は取り込み済み/);
});

test('portable batches bound UTF-8 bytes and keep diagnostic text bounded',async t=>{
  const elements=historyDocument(t),sizes=[],large='港'.repeat(760000);
  const history=initHistory({...fixtureOptions,api:async(_route,{text})=>{
    sizes.push(Buffer.byteLength(text));return {imported:1,skipped:0};
  }});
  history.open({fromVillage:true});
  const files=elements.get('history-codex-files');
  files.files=[historyFile('large.jsonl',[portable('one',large),portable('two',large)]),
    ...Array.from({length:22},(_,i)=>historyFile('bad-'+i+'.txt',[]))];
  files.dispatchEvent(new Event('change'));await waitForImport(elements);
  assert.equal(sizes.length,2);assert(sizes.every(n=>n<4*1024*1024));
  const details=elements.get('history-migration-error').textContent;
  assert.match(details,/bad-0\.txt/);assert.doesNotMatch(details,/bad-21\.txt/);assert.match(details,/…/);
  assert.match(elements.get('history-migration-status').textContent,/22件でエラー/);
});

test('an unreadable selected app thread leaves only that item selected for retry',async t=>{
  const elements=historyDocument(t),saved=[],requests=[];let available=false;
  const ids=Array.from({length:27},(_,i)=>'thread-'+i);
  const history=initHistory({...fixtureOptions,api:async(route,options)=>{
    if(route==='history/codex/list')return {data:ids.map(id=>({id,title:id})),nextCursor:null};
    requests.push(options.threadIds);
    if(!available&&options.threadIds.includes('thread-3'))throw Error('Unreadable history');
    saved.push(...options.threadIds);return {imported:options.threadIds.length};
  }});
  history.open({fromVillage:true});
  async function click(id){elements.get(id).dispatchEvent(new Event('click'));await waitForImport(elements);}
  await click('history-codex-load');await click('history-codex-select');await click('history-codex-import');
  assert.deepEqual(saved,ids.filter(id=>id!=='thread-3'));assert.match(elements.get('history-migration-error').textContent,/thread-3/);
  assert.deepEqual(requests.at(-1),ids.slice(20));
  available=true;await click('history-codex-import');
  assert.deepEqual(requests.at(-1),['thread-3']);assert.equal(new Set(saved).size,27);
});
