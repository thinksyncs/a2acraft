import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import {createLocalChatControls} from '../public/local-chat.js';

function ui(api) {
  const elements=new Map(),getElementById=id=>{
    if(!elements.has(id))elements.set(id,{value:'',children:[],append(item){this.children.push(item);},replaceChildren(){this.children=[];}});
    return elements.get(id);
  };
  let state={visible:false,chat:{id:'conversation'}};
  const controls=createLocalChatControls({api,root:{getElementById,createElement:()=>({})},onChange:()=>controls.render(state)});
  return {controls,element:getElementById,render(next){state={...state,...next};controls.render(state);}};
}

test('model discovery only runs when the local composer is opened and selects an installed model',async()=>{
  let calls=0;const form=ui(async route=>{
    assert.equal(route,'local/models');calls++;
    return {models:[{name:'local-a',label:'Fixture built-in',provider:'bundled'},{name:'local-b'}],selectedModel:'local-b'};
  });
  form.render({visible:false});assert.equal(calls,0);
  form.render({visible:true});await setImmediate();
  assert.equal(form.controls.model,'local-b');assert.equal(calls,1);
  assert.ok(!form.element('local-chat-settings').open);
  assert.equal(form.element('local-chat-current').textContent,'local-b');
  assert.equal(form.controls.labelFor('local-a'),'Fixture built-in');
  const select=form.element('local-chat-model');assert.equal(select.children[0].textContent,'Fixture built-in');select.value='local-a';select.onchange();
  assert.equal(form.element('local-chat-current').textContent,'Fixture built-in');
  form.render({chat:{id:'other'}});assert.equal(form.controls.model,'local-b');
  form.render({chat:{id:'conversation'}});assert.equal(form.controls.model,'local-a');
  assert.equal(form.element('local-chat-setup').hidden,false);
});

test('unavailable and empty runtimes expose setup and a local retry',async()=>{
  let calls=0;const form=ui(async route=>{
    assert.equal(route,'local/models');if(!calls++)throw Error('unavailable');
    return calls===2?{models:[]}:{models:[{name:'on-device'}]};
  });
  form.render({visible:true});await setImmediate();
  assert.equal(form.controls.model,'');assert.equal(form.element('local-chat-setup').hidden,false);
  const settings=form.element('local-chat-settings');
  assert.equal(settings.open,true);
  settings.open=false;
  form.render({});
  assert.equal(settings.open,false);
  assert.match(form.element('local-chat-status').textContent,/読み込めません/);
  form.element('local-chat-reload').onclick();await setImmediate();assert.equal(form.controls.model,'');
  assert.equal(settings.open,true);
  form.element('local-chat-reload').onclick();await setImmediate();assert.equal(form.controls.model,'on-device');
  assert.equal(form.element('local-chat-current').textContent,'on-device');
});
