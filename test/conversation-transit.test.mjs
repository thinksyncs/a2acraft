import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationTransit} from '../public/conversation-transit.js';

const user = text => ({role:'user', text});
const detect = (text, title='') => conversationTransit({title, messages:[user(text)]});
const association = (kind, name='', toyamaTimetable=false) => ({kind, name, toyamaTimetable});

test('projects a named line, operator, cycling route or hiking place from the actual request', () => {
  for (const [text, kind, name] of [
    ['山手線の時刻表を見たい', 'rail', '山手線'],
    ['When does the Yamanote Line depart?', 'rail', 'Yamanote Line'],
    ['京王線の始発を調べる', 'rail', '京王線'],
    ['Look up the Piccadilly Line timetable.', 'rail', 'Piccadilly Line'],
    ['佐渡汽船で島へ渡る', 'ferry', '佐渡汽船'],
    ['When does the Staten Island Ferry sail?', 'ferry', 'Staten Island Ferry'],
    ['京都市バスの時刻表', 'bus', '京都市バス'],
    ['Take bus route 42 to work', 'bus', 'bus route 42'],
    ['高尾山の登山道を調べる', 'trail', '高尾山'],
    ['Hiking on Mount Fuji', 'trail', 'Mount Fuji'],
    ['しまなみ海道でサイクリング', 'cycle', 'しまなみ海道'],
  ]) assert.deepEqual(detect(text), association(kind,name), text);
});

test('generic physical movement establishes a mode without fabricating a place or service', () => {
  for (const [text, kind] of [
    ['東京で電車を使う', 'rail'], ['Find the train schedule', 'rail'],
    ['船で島へ渡る。船便を調べる', 'ferry'], ['Check ferry departures', 'ferry'],
    ['富山で高速バスに乗る', 'bus'], ['Check the bus timetable', 'bus'],
    ['朝から尾根を歩く予定だよ', 'trail'], ['Packing for a hike', 'trail'],
    ['自転車で港へ', 'cycle'], ['Plan a bike route', 'cycle'],
  ]) assert.deepEqual(detect(text), association(kind), text);
});

test('an island-hopping trip can suggest an unnamed ferry unless the context establishes air travel or software', () => {
  for (const text of ['離島巡り', '島巡りの旅を計画中', '島の港から港を巡る', 'Plan an island-hopping trip']) {
    assert.deepEqual(detect(text),association('ferry'),text);
  }
  for (const text of ['飛行機で離島巡り', '島巡りの旅を計画。島の間は空路で移動。',
    'Plan an island-hopping trip by helicopter', 'Deploy our Island Harbor package', '「離島巡り」アプリのコードをレビュー']) {
    assert.equal(detect(text),null,text);
  }
  assert.equal(detect('Check our flights between islands','Island-hopping trip'),null);
  assert.equal(detect('島巡りの旅','空路で移動する'),null);
  assert.deepEqual(detect('自転車で島巡りの旅'),association('cycle'));
});

test('only a credible local tram service or stop unlocks its timetable', () => {
  for (const text of [
    '富山港線の出発時刻', 'Toyama Port Line', '富山駅から市電で移動', '富山市内電車',
    'Take the tram from Toyama Station', 'Toyama City Tram',
    '岩瀬浜電停から市電で移動しよう', '富山駅から岩瀬浜へ行く', '南富山駅前で降りよう',
  ]) {
    assert.equal(detect(text)?.kind,'rail',text);
    assert.equal(detect(text).toyamaTimetable,true,text);
  }
  for (const text of [
    '富山新幹線で旅行', '北陸新幹線で富山駅へ', '富山駅の時刻表', '西富山駅の時刻表',
    'Take the Shinkansen to Toyama', '富山の地下鉄', '富山駅からバスで行く',
    '富山旅行と広島市電の時刻表を調べる', '岩瀬浜電停と東京駅の時刻表を比較', '岩瀬浜の海で泳ぎたい',
  ]) assert.notEqual(detect(text)?.toyamaTimetable,true,text);
  assert.deepEqual(detect('富山旅行と広島市電の時刻表を調べる'),association('rail','広島市電'));
  assert.deepEqual(detect('岩瀬浜電停と東京駅の時刻表を比較'),association('rail','岩瀬浜電停'));
  assert.deepEqual(detect('堀川小泉バス停の時刻表'),association('bus'));
});

test('ordinary cities, unrelated topics, technical vocabulary, or incidental place names have no mode', () => {
  for (const text of [
    '富山市の天気', '東京に行きたい', '大阪で食事を予約', '添付の請求書を確認',
    'Deploy an event bus with a message bus', 'データバスの速度とイベントバスの運用',
    'Train a model, profile each cycle, and inspect the audit trail.', '価格と光回線の速度を比較',
    'Use route 66 in the HTTP router', 'plan for a price hike', 'Ruby on Rails',
    '資金繰りが自転車操業だ', 'しまなみ海道の写真', 'Photograph Mount Fuji', '登場人物の目線について話そう',
  ]) assert.equal(detect(text),null,text);
});

test('rejects a negated example without resurrecting an older topic and handles explicit replacements', () => {
  for (const [text, expected] of [
    ['富山港線を調べよう。やっぱり富山港線は使わない。', null],
    ['例：富山港線',null], ['富山港線は使わない', null], ['Do not take the Toyama City Tram.',null],
    ['富山港線ではなく山手線に乗りたい', association('rail','山手線')],
    ['富山港線は使わない。佐渡汽船で行こう。', association('ferry','佐渡汽船')],
    ['Instead of taking the train, take the ferry.', association('ferry')],
    ['Take the ferry instead of the train.', association('ferry')],
    ['変更。話題を変えて写真を見よう', null],
  ]) assert.deepEqual(detect(text,'富山港線'),expected,text);
});

test('uses current user context ahead of the title, keeps explicit continuations, and ignores suggested examples', () => {
  assert.deepEqual(detect('東京で地下鉄に乗る','富山港線'),association('rail'));
  assert.deepEqual(detect('雨具と水をどこに入れる？','山歩きの準備'),association('trail'));
  assert.deepEqual(conversationTransit({messages:[user('山手線に乗る'),user('佐渡汽船の時刻表'),user('続けて'),
    {role:'assistant',text:'You could take the Toyama City Tram'}]}),association('ferry','佐渡汽船'));
  assert.equal(conversationTransit({messages:[{role:'assistant',text:'Try the Toyama City Tram'},
    {role:'tool',text:'佐渡汽船'}, {role:'user',channel:'analysis',text:'山手線'}]}),null);
});

test('code, attachments, ambient context and quotations do not supply route evidence', () => {
  for (const text of [
    '# Files mentioned by the user:\n## 富山港線.png\n\n## My request:\n花の図を描く',
    '<environment_context>富山港線</environment_context>\n花を描く',
    '# AGENTS.md instructions for this workspace\nTake the ferry',
    '> Take the Yamanote Line\n文章の長さを数えて',
    'Use the exact literal `佐渡汽船`.', '```js\nconst example = "Toyama City Tram";\n```',
    'https://example.invalid/山手線 を調べて',
  ]) assert.equal(detect(text),null,text);
  assert.deepEqual(detect('<environment_context>山手線</environment_context>\n佐渡汽船で島へ'),association('ferry','佐渡汽船'));
  assert.equal(conversationTransit(null),null);
  assert.equal(conversationTransit({title:3,messages:true}),null);
});
