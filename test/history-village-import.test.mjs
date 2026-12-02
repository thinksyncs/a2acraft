import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {initHistory} from '../public/history.js';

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
