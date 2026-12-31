// Synthetic workload: real server, on-disk snapshots and HTTP. The fixture is
// a local protocol peer and never contacts a model provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {moduleFixture} from './modules-fixture.mjs';

test('ED-02–09 two generations survive concurrent commands, retries and restarts', {timeout:180000}, async t => {
  const f = await moduleFixture(t,{turnDelay:1});
  const founders = 48, checkpointSize = 6;
  const file = path.join(f.dir,'data','conversations.json');
  const totals = {households:0, duplicateBirthsRejected:0, conflictingProposalsRejected:0,
    retriesRejected:0, staleGrowthRejected:0, readChecks:0, restarts:0, turns:0};
  const childIds = new Set(), oldBirths = [], books = new Map();
  const post = async (route, body) => {
    const reply = await f.post(route,body);
    assert.equal(reply.status,200,`${route} ${body?.action ?? ''} after ${totals.households} births: ${reply.body.error}`);
    return reply.body;
  };
  const view = async () => {
    const res = await fetch(f.origin+'/api/resident-family');
    assert.equal(res.status,200);
    return await res.json();
  };
  const command = (book,action,data={}) => ({id:book.id,revision:book.revision,action,...data});
  const advance = async (book,action,params={}) => {
    const {families} = await post('resident-family',command(book,action,params));
    const next = families.find(item=>item.id===book.id);
    assert.ok(next,`${book.id} missing after ${action}`);
    assert.equal(next.revision,book.revision+1,`${action} in ${book.id}`);
    return next;
  };
  async function talk(id,text,approval={}) {
    await post('send',{id,text,model:'fixture-model',...approval});
    await f.until(state => state.conversations.some(row=>row.id===id && row.status==='completed' &&
      row.messages.some(m=>m.role==='user' && m.text===text)));
    totals.turns++;
  }
  async function household(a,b) {
    const promise = 'Share a project together '+totals.households;
    const proposal = {action:'propose',parentIds:[a.id,b.id],promise,locale:totals.households%2?'en':'ja'};
    const requests = await Promise.all([proposal,{...proposal,parentIds:[b.id,a.id]}].map(req=>f.post('resident-family',req)));
    assert.deepEqual(requests.map(r=>r.status).sort(),[200,400],`conflicting proposals for ${a.id} and ${b.id}`);
    totals.conflictingProposalsRejected++;
    const winner = requests.find(r=>r.status===200).body.families.find(x=>x.promise===promise);
    assert.equal(winner.stage,'proposed');
    const [first,second]=winner.parentIds[0]===a.id?[a,b]:[b,a];
    let book = await advance(winner,'accept',{actorId:second.id});
    for(const parent of [first,second]) {
      const source = book.options.find(o=>o.excerpt.includes(parent.focus));
      assert.ok(source, 'parent has a selectable note');
      book = await advance(book,'write',{actorId:parent.id,focus:parent.focus,skill:parent.skill,
        messageId:source.messageId,digest:source.digest});
    }
    const birth = command(book,'birth');
    oldBirths.push(birth);
    const attempts = await Promise.all(Array.from({length:3},()=>f.post('resident-family',birth)));
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,400,400],`concurrent births in ${book.id}`);
    totals.duplicateBirthsRejected+=2;
    book = attempts.find(r=>r.status===200).body.families.find(x=>x.id===book.id);
    assert.equal(book.stage,'infant');
    assert.equal(book.revision,5);
    assert.ok(book.childId && !childIds.has(book.childId),`duplicate or missing child in ${book.id}`);
    childIds.add(book.childId);
    assert.deepEqual(book.traits.interests,[first.focus,second.focus]);
    assert.deepEqual(book.traits.skills,[first.skill,second.skill]);
    if(first.traits) assert.equal(book.traits.hair,first.traits.hair);
    if(second.traits) assert.equal(book.traits.eyes,second.traits.eyes);
    const child=(await f.state()).conversations.find(c=>c.id===book.childId);
    assert.ok(child,`child missing for ${book.id}`);
    assert.equal(child.familyOriginId,book.id);
    assert.equal(child.messages.length,1);
    assert.equal(child.messages[0].text,book.question);
    assert.ok(book.question.includes(first.focus) && book.question.includes(second.focus));
    assert.doesNotMatch(JSON.stringify(child),/not-for-sharing/);
    assert.equal(child.workPermitFor,undefined);
    assert.equal(child.migration.shareApproved,false);
    totals.households++;
    books.set(book.id,book);
    return {book,digest:child.migration.sourceDigest};
  }
  async function grow({book,digest},index) {
    const id=book.childId, focus='map-'+index;
    await talk(id,'How would you start?',{allowImportedContext:true,importedContextVersion:digest});
    book=await advance(book,'grow');
    assert.equal(book.stage,'child');
    book=await advance(book,'learn',{mentorId:book.parentIds[0],lesson:'We drew a map together.'});
    assert.equal(book.stage,'youth');
    const stale=await f.post('resident-family',command(book,'complete',{result:'No new work yet'}));
    assert.equal(stale.status,400,`a stale reply must not count in ${book.id}`);
    totals.staleGrowthRejected++;
    await talk(id,'Plan '+focus+' on your own. Keep not-for-sharing private.');
    book=await advance(book,'complete',{result:'Finished a map.'});
    assert.equal(book.stage,'adult');
    book=await advance(book,'leave');
    assert.equal(book.stage,'independent');
    assert.equal(book.revision,9);
    assert.notEqual(book.firstTurn.userId,book.soloTurn.userId);
    books.set(book.id,book);
    return {id,focus,skill:'design',traits:book.traits};
  }
  async function checkpoint() {
    const label = `checkpoint ${totals.restarts+1}, ${books.size} households`;
    const before=await view();
    // Live state can say "completed" before the last atomic rename. Reading
    // the inbox waits for pending writes without forcing another chat save.
    const early = await readFile(file,'utf8');
    const live = JSON.stringify((await f.state()).conversations);
    await post('inbox');
    const rows=await readFile(file,'utf8');
    assert.ok(rows===live,`${label}: last completed turn was not persisted`);
    if(early!==rows) t.diagnostic(`${label}: observed pending write before inbox barrier`);
    assert.equal(before.families.length,books.size,label);
    for(const b of before.families) assert.deepEqual(b,books.get(b.id),`${label}: family ${b.id}`);
    const persisted=JSON.parse(rows);
    const born=persisted.filter(c=>c.familyOriginId);
    assert.equal(born.length,childIds.size);
    assert.deepEqual(new Set(born.map(c=>c.id)),childIds);
    for(const c of born) {
      const b=books.get(c.familyOriginId);
      assert.equal(b.childId,c.id);
      assert.deepEqual(b.traits,c.familyTraits);
    }
    await f.restart();
    totals.restarts++;
    for(const req of oldBirths) {
      assert.equal((await f.post('resident-family',req)).status,400,`${label}: replay ${req.id}`);
      totals.retriesRejected++;
    }
    const reads=await Promise.all(Array.from({length:5},view));
    for(const result of reads) assert.deepEqual(result,before,label);
    totals.readChecks+=reads.length;
    assert.ok(await readFile(file,'utf8')===rows,`${label}: restart or replay changed the snapshot`);
    const births=(await post('inbox')).items.filter(row=>row.type==='chat.born');
    assert.equal(births.length,childIds.size,`${label}: birth notices`);
    assert.deepEqual(new Set(births.map(row=>row.source.conversationId)),childIds);
    assert.equal((await f.state()).residentTwin.population,founders+childIds.size);
    assert.equal((await f.log()).filter(row=>row.method==='turn/start').length,totals.turns);
  }
  await post('resident-twin/configure',{enabled:false,sourceIds:[]});
  let adults=[];
  for(let i=0;i<founders;i++) {
    const {id}=f.chats[i]||await post('conversations',{title:'Resident '+i,locale:'en'});
    const focus=(i%2?'locker-':'library-')+i;
    await talk(id,'I work on '+focus+'. Keep not-for-sharing private.');
    adults.push({id,focus,skill:i%2?'build':'research'});
  }
  await checkpoint();
  for(let generation=0;generation<2;generation++) {
    const children=[];
    for(let i=0;i<adults.length;i+=2) {
      children.push(await household(adults[i],adults[i+1]));
      if(children.length%checkpointSize===0) await checkpoint();
    }
    adults=[];
    for(const child of children) {
      adults.push(await grow(child,adults.length));
      if(adults.length%checkpointSize===0) await checkpoint();
    }
    assert.deepEqual(new Set((await view()).candidates.map(c=>c.id)),new Set(adults.map(a=>a.id)));
  }
  // Pin the workload as well as its outcomes. Each checkpoint replays *all* past births.
  assert.deepEqual(totals,{households:36, duplicateBirthsRejected:72, conflictingProposalsRejected:36,
    retriesRejected:294, staleGrowthRejected:36, readChecks:65, restarts:13, turns:120});
  assert.equal(books.size,36);
  assert.equal(childIds.size,36);
  assert.equal(adults.length,12);
  t.diagnostic(JSON.stringify({...totals,population:founders+childIds.size,eligibleAdults:adults.length}));
});
