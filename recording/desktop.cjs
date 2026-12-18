// Desktop capture driver. Use the product's isolated validation profile and its bundled UI, without DOM modifications.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { _electron: electron } = require('playwright-core');
const read=f=>fs.readFileSync(f,"utf8");
const root = process.cwd(), tmp = process.env.RUNNER_TEMP;
const dir = path.join(root,'frames');
fs.mkdirSync(dir,{recursive:true});
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v));
async function run(lang, fixture, script) {
  const profile=fs.mkdtempSync(path.join(tmp,'film-'));
  const data=path.join(profile,'data');
  fs.mkdirSync(data);
  const control=path.join(profile,'turn.json');
  write(control,{autoComplete:true});
  write(path.join(profile,'desktop-settings.json'),{uiLanguage:lang});
  fs.copyFileSync(path.join(process.env.HOME,'.codex/AGENTS.md'),path.join(profile,'AGENTS.md'));
  assert(fs.readFileSync(path.join(profile,'AGENTS.md'),'utf8').includes('Never access'));
  await fixture(data,lang,control);
  const env=Object.fromEntries(['HOME','PATH','TMPDIR','LANG','RUNNER_TEMP','USER','LOGNAME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  const replay=path.join(profile,'replay.mjs');
  fs.writeFileSync(replay,read(path.join(root,'test/fake-codex.mjs')).replace('#!/usr/bin/env node','#!'+process.execPath).replace("displayName:'Fixture'",lang==='ja'?"displayName:'Codex · 再現'":"displayName:'Codex · Replay'"),{mode:0o700});
  Object.assign(env,{CODEX_BIN:replay,A2ACRAFT_FIXTURE_CONTROL:control});
  const app=await electron.launch({args:[root,'--validation-data-dir='+profile], executablePath:require('electron'), env, timeout:45000});
  try {
    const p=await app.firstWindow({timeout:40000});
    await p.waitForURL(url=>url.hostname==='127.0.0.1' && url.searchParams.get('desktop')==='1',{timeout:35000});
    const url=p.url();
    p.setDefaultTimeout(6000);
    const window=await app.browserWindow(p);
    await window.evaluate(w=>{w.setContentSize(1088,716);w.center()});
    const wait=t=>p.waitForTimeout(t);
    await p.locator('#prompt').waitFor();
    await p.evaluate(()=>document.fonts.ready);
    await wait(1050);
    const safe=async name=>{
 assert.equal(p.url(),url);
 assert.equal(await p.locator('html').getAttribute('lang'),lang);
 let state=await p.evaluate(()=>({w:innerWidth,h:innerHeight,text:document.body.innerText}));
 if(lang==='en'&&/[\u3041-\u30fe\u3400-\u9fff]/.test(state.text)) console.log('CHECK LANGUAGE',lang,name,state.text.split('\n').filter(x=>/[\u3041-\u30fe\u3400-\u9fff]/.test(x)).slice(0,4).join(' / ').slice(0,140));
 if(/Fixture result|エラーが発生|読み込めません|Could not load|準備できません/i.test(state.text))console.log('CHECK WARNING',name);
};
const loc=selector=>typeof selector==='string'?p.locator(selector).first():selector;
const target=async selector=>{
  const el=loc(selector);await el.waitFor();await el.scrollIntoViewIfNeeded();
  let r=await el.boundingBox();assert(r&&r.width>0&&r.height>0);
  return Object.fromEntries(Object.entries(r).map(([k,v])=>[k,Math.round(v)]));
};
const sheet={},record={};
async function snap(name, opts={}){
 const {point,focus,ms=0,animate,preview=true}=opts;
 if(name==='error')console.log('ISSUE',JSON.stringify((await p.locator('body').innerText()).slice(-410)));
 await safe(name);
 let meta={};
 if(point)meta.point=await target(point);
 if(focus)meta.focus=await target(focus);
 const start=Date.now();
 const times=[];
 const loop=async()=>{
  do{
   const i=times.length;
   const at=Date.now()-start;
   const image=await p.screenshot({type:'jpeg',quality:96,scale:'css'});
   fs.writeFileSync(path.join(dir,lang+'-'+name+'-'+i+'.jpg'),image);
   times.push(at);
   if(ms>0)await wait(Math.max(1,Math.min(100,100-(Date.now()-start-at))));
  }while(Date.now()-start<ms)
 };
 await Promise.all([loop(),animate?animate():Promise.resolve()]);
 meta.times=times;record[name]=meta;
 write(path.join(dir,lang+'-'+name+'.json'),meta);
 console.log('SHOT',lang,name,times.length,times.at(-1),JSON.stringify(meta.point||{}));
 if(preview)sheet[name]=Math.floor(times.length*.52);
}
const preview=async()=>{
 for (const [name,i] of Object.entries(sheet)){
  const filename=lang+'-'+name+'-'+i+'.jpg';
  const image=fs.readFileSync(path.join(dir,filename));
  const thumb=await app.evaluate(({nativeImage},b)=>nativeImage.createFromBuffer(Buffer.from(b,'base64')).resize({width:480}).toJPEG(68).toString('base64'),image.toString('base64'));
  console.log('PREVIEW',lang+'-'+name+'.jpg',thumb)
 }
};
const click=async sel=>{await loc(sel).click();await wait(280)};
try{await script({lang,control,p,app,wait,snap,click,loc,preview,target,data})}
catch(e){console.log('FAIL',lang,String(e.stack||e).slice(0,860));await snap('error');console.log('BODY', (await p.locator('body').innerText()).slice(-530))}
await preview();
  }finally{await app.close()}
}
const story={
 ja:{a:['ユイ','帰り道','仕事帰り、青葉駅に着くのは23時半。もう図書館は閉まっている。'],b:['レン','駅のロッカー','青葉駅に夜も使える空きロッカーがある。'],
 prompt:'「月夜文庫」というWebアプリを作って。図書館で本を予約し、夜の青葉駅のロッカーで受け取れる試作にして。',
 result:'「月夜文庫」の試作アプリが完成しました。本を選んで予約すると、青葉駅のロッカーが開き、物語の最初のページを読めます。'},
 en:{a:['Yui','After work','I reach Aoba Station at 11:30 p.m. after work. The library is closed.'],b:['Ren','Station lockers','The lockers at Aoba Station sit empty all night.'],
 prompt:'Build a web app called Moonlit Library. Let me reserve a library book and pick it up from a locker at Aoba Station after hours.',
 result:'The Moonlit Library app is complete. Reserve a book, open the locker at Aoba Station and read the first page of the story.'}};
function fixture(data,lang,control){
 const {a,b,result}=story[lang];const time=Date.now()-3*86400000;
 const chats=[a,b].map(([characterName,title,text],i)=>{
  const id=i?'station':'book',createdAt=time+86400000*i;
  return {id,characterName,title,locale:lang,status:'idle',threadId:null,turnId:null,model:null,error:null,chatGroup:{id:'group-'+id,title,revision:1},createdAt,updatedAt:createdAt,messages:[{id:'msg'+i,role:'user',text,createdAt}]};
 });
 write(control,{autoComplete:true,localWork:true,holdTurnCompletions:true,encounterReplies:{},encounterTask:{title:lang==='ja'?'月夜文庫':'Moonlit Library',result}});
 write(path.join(data,'conversations.json'),chats);
 write(path.join(data,'resident-twin.json'),{version:1,revision:1,enabled:false,sourceMode:'selected',sourceIds:chats.map(c=>c.id),locale:lang,growthTarget:0});
}
async function storyRun({lang,control,p,wait,snap,click,loc,data}){
 const ja=lang==='ja',subject=story[lang],village='#history-village',pop='#village-population',map='#workspace-map-tab',people='#village-resident-twin',flag='#birth-notice';
 const summary='.chat-panel.selected [data-twin-origin]:visible summary';
 const selected='.chat-panel.selected';
 const q=sel=>p.locator(sel).first();
 const jump=async()=>{await click(map);await q(pop).waitFor();await wait(680)};
 const city=async tag=>{const r=await p.evaluate(()=>({m:document.querySelector('#history-village').dataset.population,s:[...document.querySelectorAll('[data-village-project]')].map(n=>n.dataset.stage),w:document.querySelector('#village-roadworks')?.title}));console.log('CITY',lang,tag,JSON.stringify(r))};
 const back='#town-nav-chat';
 const snapshot=async(label,button)=>snap(label,{point:button});
 const first='[data-chat-group="group-book"]',second='[data-chat-group="group-station"]';
 await click(first);await wait(400);await snapshot('yui',second);await click(second);await wait(420);await snapshot('ren',map);
 await jump();await city('two');await snap('village',{ms:3500,point:people});
 await click(people);await wait(440);await snapshot('pair','#resident-twin-sources');await snapshot('settings','#resident-twin-resume');
 await click('#resident-twin-resume');await snap('go',{point:'#resident-twin-close'});
 await click('#resident-twin-close');await q(flag).waitFor({timeout:20000});await wait(450);
 let child=JSON.parse(read(path.join(data,'conversations.json'))).find(x=>x.residentTwin);
 assert(child&&child.residentTwin.sources.length===2);
 console.log('NEW',lang,child.characterName,JSON.stringify(child.messages.map(m=>m.text)).slice(0,550));
 write(path.join(dir,lang+'-name.json'),{name:child.characterName,method:child.residentTwin.method});
 await city('three');await snap('birth',{ms:2900,point:flag,focus:pop});
 await snap('flight',{ms:4300,animate:async()=>{await wait(180);await click(flag)}});
 await snap('arrival',{ms:2300,point:back,focus:'#village-visit-marker'});
 await click(back);await wait(640);
 const childTab='[data-chat-group="'+child.chatGroup.id+'"]';await snapshot('three',childTab);await click(childTab);await wait(650);
 await snap('child');
 const notice=loc('.chat-panel.selected [data-twin-origin]:visible');
 if(await notice.isVisible()){
    if(!await notice.evaluate(d=>d.open))await click(summary);
    await snap('parents',{point:notice.locator('button').last()});
    await click(notice.locator('button').last());await wait(450);await snapshot('origin',childTab);
    await click(childTab);await wait(550)
 }
 await snapshot('idea','#chat-chatgpt-login');await click('#chat-chatgpt-login');await snapshot('consent','#inline-cloud-choice-accept');
 await click('#inline-cloud-choice-accept');await q('#chat-switch-local').waitFor({timeout:12000});await wait(600);
 if(await q(childTab).isVisible())await click(childTab);
 await snapshot('codex','#chat-scope');await click('#chat-scope');await snapshot('king','#royal-confirm');await click('#royal-confirm');await wait(650);
 if(await q('#royal-permissions').isVisible()){await snapshot('allowed','#royal-back');await click('#royal-back')}
 await p.fill('#prompt',subject.prompt);await wait(400);await snapshot('ask','#send-btn');await click('#send-btn');await wait(350);
 if(await q('#cloud-choice-accept').isVisible()){await snapshot('share','#cloud-choice-accept');await click('#cloud-choice-accept')}
 await wait(550);await snapshot('wait',map);await jump();
 const record=p.locator('#village-work-board .work-record').filter({hasText:child.characterName}).first();
 await snap('working',{ms:3400,point:record,focus:record});await city('progress');
 await click(people);await wait(320);
 const visit=p.locator('#resident-twin-results .twin-result button').first();
 await visit.scrollIntoViewIfNeeded();await snapshot('find',visit);await click(visit);
 await wait(2900);await snap('plan',{ms:3800});await city('plans');
 const v=JSON.parse(read(control));v.holdTurnCompletions=false;write(control,v);
 await snap('build',{ms:4600});await wait(250);await city('complete');await snap('done',{ms:2400,point:record,focus:record});
 const building='[data-village-project="'+child.id+'"]';
 if(await q(building).count()){
   console.log('BUILDING',lang,await q(building).getAttribute('data-stage'),await q(building).isVisible());
   await city('onsite');await snap('house',{ms:3200});
   if(await q('#village-zoom-in').isVisible()){
    await click('#village-zoom-in');await click('#village-zoom-in');await wait(360);await snap('closeup',{ms:2300})
   }
 }
 await click(record);await wait(480);await snap('details');
 const link='.village-work-dialog footer button';if(await q(link).isVisible())await click(link);else{await p.keyboard.press('Escape');await click(back);await click(childTab)}
 await wait(580);await snap('receipt');console.log('OK',lang,(await p.locator('body').innerText()).includes(subject.result.slice(0,11)));
}
(async()=>{for(const lang of ['ja','en']){
 try{await run(lang,fixture,storyRun)}catch(e){console.error('ERROR',lang,String(e.stack||e).slice(0,530))}
}})().catch(e=>{console.error('ERROR',e.message.slice(0,280));process.exitCode=1})