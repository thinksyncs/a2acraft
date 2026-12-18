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
  const bridge=path.join(profile,'handoff.mjs');
  fs.writeFileSync(bridge,read(path.join(root,'acceptance/handoff.mjs')).replace('#!/usr/bin/env node','#!'+process.execPath),{mode:0o700});
  Object.assign(env,{CODEX_BIN:bridge});
  const app=await electron.launch({args:[root,'--validation-data-dir='+profile], executablePath:require('electron'), env, timeout:45000});
  try {
    const p=await app.firstWindow({timeout:40000});
    await p.waitForURL(url=>url.hostname==='127.0.0.1' && url.searchParams.get('desktop')==='1',{timeout:35000});
    const url=p.url();
    p.on('pageerror',e=>console.log('PAGE ERROR',String(e).slice(0,180)));
    p.on('response',res=>{ if(res.url().includes('/api/resident-work/')) console.log('WORK API',res.status(),res.url().split('/api/resident-work/')[1].split('/')[0]); });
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
  const thumb=await app.evaluate(({nativeImage},b)=>nativeImage.createFromBuffer(Buffer.from(b,'base64')).resize({width:650}).toJPEG(68).toString('base64'),image.toString('base64'));
  console.log('PREVIEW',lang+'-'+name+'.jpg',thumb)
 }
};
const click=async sel=>{await loc(sel).click();await wait(280)};
try{await script({lang,control,p,app,wait,snap,click,loc,preview,target,data})}
catch(e){process.exitCode=1;console.log('FAIL',lang,String(e.stack||e).slice(0,860));await snap('error');console.log('BODY', (await p.locator('body').innerText()).slice(-530))}
await preview();
  }finally{await app.close()}
}

const number=process.env.REPLAY_NUMBER?Number(process.env.REPLAY_NUMBER):require('node:crypto').randomInt(1000,9999);
const task='青葉駅で夜に本を受け取れる「月夜文庫」を、オフラインで使える単体のindex.htmlで作って。本を選んで予約し、指定ロッカーを開いて物語の最初のページを読み、返却できるように。ロッカー番号は'+number+'。';
function fixture(data,lang,control){
 const a=['ユイ','帰り道','青葉駅に着くのは23時半、図書館はもう閉まっている。'],b=['レン','駅のロッカー','青葉駅に夜も使える空きロッカーがある。'];const time=Date.now()-3*86400000;
 const chats=[a,b].map(([characterName,title,text],i)=>{
  const id=i?'station':'book',createdAt=time+86400000*i;
  return {id,characterName,title,locale:lang,status:'idle',threadId:null,turnId:null,model:null,error:null,chatGroup:{id:'group-'+id,title,revision:1},createdAt,updatedAt:createdAt,messages:[{id:'msg'+i,role:'user',text,createdAt}]};
 });
 write(control,{number,task});
 write(path.join(data,'conversations.json'),chats);
 write(path.join(data,'resident-twin.json'),{version:1,revision:1,enabled:false,sourceMode:'selected',sourceIds:chats.map(c=>c.id),locale:lang,growthTarget:0});
}

async function exercise({lang,control,p,wait,snap,click,loc,data}){
 const map='#workspace-map-tab',people='#village-resident-twin',flag='#birth-notice';
 const q=sel=>p.locator(sel).first();
 const jump=async()=>{await click(map);await q('#village-population').waitFor();await wait(690)};
 await click('[data-chat-group="group-book"]');await click('[data-chat-group="group-station"]');
 await jump();await click(people);await wait(400);
 await click('#resident-twin-resume');await click('#resident-twin-close');
 await q(flag).waitFor({timeout:20000});await wait(600);
 const chats=()=>JSON.parse(read(path.join(data,'conversations.json')));
 const child=chats().find(x=>x.residentTwin);
 assert(child&&child.residentTwin.sources.length===2);
 console.log('RESIDENT',child.characterName,'from',child.residentTwin.sources.length,'sample conversations');
 await click(flag);await wait(3900);
 await click('#town-nav-chat');await wait(640);
 const tab='[data-chat-group="'+child.chatGroup.id+'"]';await click(tab);await wait(650);
 await click('#chat-chatgpt-login');await click('#inline-cloud-choice-accept');
 await q('#chat-switch-local').waitFor({timeout:12000});await wait(650);
 if(await q(tab).isVisible())await click(tab);
 await click('#chat-scope');await click('#royal-confirm');await wait(650);
 if(await q('#royal-permissions').isVisible())await click('#royal-back');
 await p.fill('#prompt',task);await snap('request');await click('#send-btn');await wait(400);
 if(await q('#cloud-choice-accept').isVisible())await click('#cloud-choice-accept');
 await wait(550);await jump();
 const childNow=()=>chats().find(x=>x.id===child.id);
 for(let i=0;i<40&&!fs.existsSync(path.join(tmp,'order'));i++)await wait(500);
 assert(fs.existsSync(path.join(tmp,'order')),'No work request from the UI · '+childNow().status+' '+(childNow().error||''));
 assert.equal(read(path.join(tmp,'order')),task);
 console.log('WORK REQUEST',task);
 await snap('working');
 for(let i=0;i<1050;i++){
  const row=childNow();
  if(row.status==='failed')throw Error(row.error);
  if(row.status==='completed'&&row.workRevisions?.length)break;
  await wait(500);
 }
 const row=childNow();
 assert.equal(row.status,'completed');
 assert.equal(row.workRevisions.length,1);
 const receipt=JSON.parse(read(path.join(tmp,'receipt')));
 assert.equal(receipt.id,child.id);
 const delivery=JSON.parse(read(path.join(tmp,'delivery.json')));
 assert.equal(row.messages.at(-1).text,delivery.message);
 assert.equal(receipt.hash,require('node:crypto').createHash('sha256').update(delivery.html).digest('hex'));
 console.log('DELIVERED',child.characterName,'index.html',receipt.hash,delivery.message);
 await wait(1800);
 await click(people);await wait(340);
 const visit=q('#resident-twin-results .twin-result button');
 await visit.scrollIntoViewIfNeeded();await click(visit);await wait(4100);
 const building=q('[data-village-project="'+child.id+'"]');
 await building.waitFor();
 console.log('BUILDING',await building.getAttribute('aria-label'),await building.boundingBox());
 await snap('building');
 const openSite=async()=>{
  await click(building);
  await q('#village-detail[open]').waitFor();
  assert((await q('#village-detail-title').innerText()).includes(child.characterName));
  await click('#village-open-artifacts');await q('#resident-work[open]').waitFor();
  const open=q('#resident-work [data-open-work]');await open.waitFor();
  assert.equal(await p.locator('#resident-work [data-open-work]').count(),1);
  assert((await q('#resident-work').innerText()).includes('index.html'));
  assert((await q('#resident-work').innerText()).includes('作業で更新'));
  return open;
 };
 const open=await openSite();await snap('files');
 await click(open);
 const app=p.frameLocator('#resident-work iframe');
 await app.locator('#reserve').waitFor({timeout:10000});
 assert.equal(await q('#resident-work iframe').getAttribute('sandbox'),'allow-scripts');
 const allowed=await app.locator('body').evaluate(()=>{
   let parentReadable=false;
   try {parentReadable=!!window.parent.document.body} catch {}
   return {parentReadable,desktop:!!window.desktop};
 });
 assert.deepEqual(allowed,{parentReadable:false,desktop:false});
 console.log('BOUNDARY',JSON.stringify(allowed));
 const bounds=await q('#resident-work').boundingBox();
 const backButton=await q('#resident-work-back').boundingBox();
 assert(backButton.y+backButton.height<bounds.y+bounds.height,'Back button is clipped');
 console.log('FOOTER verified',JSON.stringify({bounds,backButton}));
 await snap('library');
 await app.locator('#book').selectOption({index:1});
 const book=(await app.locator('#book option:checked').innerText()).trim();
 await app.locator('#reserve').click();
 await app.locator('#locker').waitFor();
 assert((await app.locator('body').innerText()).includes(String(number)));
 await snap('reserved');
 await app.locator('#locker').click();
 const page=await app.locator('#receipt').innerText();
 assert(page.length>20);assert(page.includes(book));
 console.log('READ',book,number,page.slice(0,160));
 await snap('read');
 await app.locator('#reset').click();
 await app.locator('#reserve').waitFor();
 assert(!await app.locator('#receipt').isVisible());
 await click('#resident-work-back');
 assert.equal(await p.locator('#resident-work iframe').count(),0);
 await click('#resident-work-close');await click('#village-detail-close');
 await wait(450);
 assert.equal(await q('#history-village').getAttribute('data-visit-phase'),'arrived');
 await click('#village-zoom-out');await wait(480);
 assert.equal(await q('#history-village').getAttribute('data-visit-phase'),'interrupted');
 await snap('reopen');
 await click(await openSite());
 await app.locator('#reserve').waitFor();
 assert(!await app.locator('#receipt').isVisible());
 console.log('OK returned book and reopened the same resident building');
 await p.keyboard.press('Escape');await wait(400);
 assert.equal(await p.locator('#resident-work iframe').count(),0);
}
run('ja',fixture,exercise).catch(e=>{process.exitCode=1;console.log('ERROR',String(e.stack||e).slice(0,590))});
