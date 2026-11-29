import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext, Script} from 'node:vm';

import {createSampleWalkScenario} from '../src-tauri/sample-walk-scenario.mjs';
const {recordWalkingFrames, recordResidentMeeting} = createSampleWalkScenario();

const driver = await readFile(new URL('../src-tauri/sample-walk.js', import.meta.url), 'utf8');
const scenario = await readFile(new URL('../src-tauri/sample-walk-scenario.mjs', import.meta.url), 'utf8');
const guard = await readFile(new URL('../src-tauri/sample-input-guard.js', import.meta.url), 'utf8');

test('the bundled native scenario can be injected as a script', () => {
  assert.ok(scenario.startsWith('export function createSampleWalkScenario()'));
  new Script('(() => {' + scenario.slice('export '.length) + '\n' + driver + '\n})()');
});

test('capture forwards only sample regions and retains native pixel evidence', async () => {
  const calls = [];
  const signatures = {mapImage:'map-native',eyeImage:'eye-native',chatImage:null};
  const scene = {bounds:{width:1280,height:800},mapBounds:{},eyeBounds:{},chatBounds:null,
    resident:'fictional-name',reply:'fictional-reply'};
  const context = {
    location:{origin:'http://127.0.0.1:49152'},document:{hidden:false},
    createSampleWalkScenario:() => ({readSampleMap:() => scene, async run({frame, frames, state}) {
      await frame('overview', state());
      assert.equal(frames[0].mapImage, signatures.mapImage);
    }}),
    window:{__TAURI__:{core:{async invoke(command, {action,value}) {
      assert.equal(command,'desktop_request');
      calls.push({action, keys:Object.keys(value).sort(), verified:value.verified});
      return signatures;
    }}}}
  };
  await runInNewContext(driver, context);
  assert.deepEqual(calls,[{action:'sampleFrame',keys:['bounds','chatBounds','eyeBounds','mapBounds','phase'],verified:undefined},
    {action:'sampleDone',keys:['stage','verified'],verified:true}]);
  calls.length=0;
  context.document.hidden=true;
  await runInNewContext(driver,context);
  assert.deepEqual(calls,[{action:'sampleDone',keys:['stage','verified'],verified:false}]);
});

test('trusted gestures cannot import personal content into a fictional recording', () => {
  const handlers = new Map();
  runInNewContext(guard, {window:{addEventListener(name, callback, options) {
    assert.equal(options.capture,true);
    handlers.set(name,callback);
  }}});
  for (const name of ['click','keydown','paste','drop','submit','beforeinput']) {
    let stopped = false;
    const event = {isTrusted:true, preventDefault(){},stopImmediatePropagation(){stopped=true;}};
    handlers.get(name)(event);
    assert.equal(stopped,true,name);
    stopped=false;
    handlers.get(name)({...event,isTrusted:false});
    assert.equal(stopped,false,name);
  }
});

test('a fast compositor records the end of a one-minute walk within the frame budget', async () => {
  let elapsed = 0;
  const frames = [];
  const clock = {now: () => elapsed, wait: async milliseconds => { elapsed += milliseconds; }};
  await recordWalkingFrames(() => ({arrived: elapsed >= 60_000}),
    phase => { frames.push(phase); }, clock);
  assert.equal(frames.at(-1), 'arrival');
  assert.ok(elapsed >= 60_000 && elapsed < 61_000);
  assert.ok(frames.length <= 240);
});

function encounter({wrongReply = false, nearby = false, noMeeting = false} = {}) {
  let time = 0, phase = 'arrival', returnedAt = 0;
  const resident = 'village-demo-4', actions = [], captures = [];
  const timing = {now:() => time, wait:async ms => {time += ms;}};
  async function read(action, id, question) {
    assert.equal(id, resident);
    assert.ok(question);
    if (action !== 'read') actions.push(action);
    if (action === 'return' || action === 'close') returnedAt = time;
    if (action !== 'read') phase = action;
    const visibleChat = ['talk','type','send'].includes(phase);
    const permittedMeeting = !noMeeting && phase === (nearby ? 'close' : 'return') && time - returnedAt >= 3_000;
    return {
      chatId:visibleChat ? id : '', arrived:phase === 'nearby', draft:phase === 'type',
      // An old reply present before the new user message is insufficient.
      sent:phase === 'send' && !wrongReply, reply:phase === 'send' ? '用意しておきましょう。' : '',
      ambient:permittedMeeting ? ['ユアン　次は何を？','スピカ　最新の返答より「雨具を。」'] : [],
    };
  }
  return {actions, captures, run:() => recordResidentMeeting(read, phase => captures.push(phase), resident, timing)};
}

test('records the resident composer, its reply and an ambient exchange following the return to town', async () => {
  const direct = encounter();
  await direct.run();
  assert.deepEqual(direct.actions, ['talk','type','send','return']);
  assert.deepEqual(direct.captures, ['chat-input','chat-reply','ambient']);
  const walkToNeighbor = encounter({nearby:true});
  await walkToNeighbor.run();
  assert.deepEqual(walkToNeighbor.actions, ['talk','type','send','return','nearby','close']);
  assert.deepEqual(walkToNeighbor.captures, direct.captures);
});

test('the recorder fails when no new reply or spontaneous exchange is visible', async () => {
  const stale = encounter({wrongReply:true});
  await assert.rejects(stale.run(), /No completed reply/);
  assert.deepEqual(stale.captures, ['chat-input']);
  const silent = encounter({noMeeting:true});
  await assert.rejects(silent.run(), /No spontaneous companion exchange/);
  assert.deepEqual(silent.captures, ['chat-input','chat-reply']);
});
