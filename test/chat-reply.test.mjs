import {strict as assert} from 'node:assert';
import test from 'node:test';
import {createDraftOffer} from '../public/chat-reply.js';

const local = {id:'chat-1', actor:'a', squad:'group', owner:'local-profile', text:'line 1\n下書き\n'};
const signed = {...local, owner:'account-a', signedIn:true, text:''};

function captured(source = local) {
  const offer = createDraftOffer();
  offer.capture(source);
  return offer;
}

test('only an explicit restore copies the current local draft, once, including line breaks', () => {
  const offer = captured();
  assert.equal(offer.available(local), false);
  assert.equal(offer.available(signed), true);
  assert.equal(signed.text, '');
  assert.equal(offer.take(signed), local.text);
  assert.equal(offer.take(signed), '');
});

test('a draft offer expires and can be dismissed without changing either account', t => {
  t.mock.timers.enable({apis:['Date'], now:1234});
  const offer = captured();
  t.mock.timers.tick(300_000);
  assert.equal(offer.take(signed), '');
  const dismissed = captured();
  dismissed.clear();
  assert.equal(dismissed.take(signed), '');
  assert.equal(local.text, 'line 1\n下書き\n');
  assert.equal(signed.text, '');
});

test('pending sends, signed-in sources, blank drafts and different actors cannot cross boundaries', () => {
  for (const change of [{pending:true}, {owner:'other'}, {id:''}, {text:' \n'}]) {
    assert.equal(captured({...local,...change}).available(signed), false);
  }
  for (const change of [{pending:true}, {actor:'b'}, {squad:'other'}, {id:'chat-2'}, {text:'new input'}, {owner:'account-b'}]) {
    const offer = captured();
    assert.equal(offer.available(signed), true);
    assert.equal(offer.available({...signed,...change}), false);
    assert.equal(offer.take(signed), '');
  }
  assert.equal(captured().take({...signed,signedIn:false}), '');
});
