// Desktop capture driver. Use the product's isolated validation profile and its bundled UI, without DOM modifications.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { _electron: electron } = require('playwright-core');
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
  fs.writeFileSync(replay,read(path.join(root,'test/fake-codex.mjs')).replace('#!/usr/bin/env node','#!'+process.execPath).replace("displayName:'Fixture'","displayName:'Codex · Replay'"),{mode:0o700});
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
await script({lang,control,p,app,wait,snap,click,loc,preview,target});await preview();
  }finally{await app.close()}
}
const sales={ja:{
  "id": "sales-brief",
  "title": "店舗別の売上報告",
  "characterName": "ルカ",
  "status": "completed",
  "updatedAt": 1797591604457,
  "messages": [
    {
      "role": "user",
      "id": "request",
      "text": "sales.csvを集計し、目標未達の店舗と不足額を会議用に1枚にまとめて。",
      "createdAt": 1797591487901
    },
    {
      "role": "assistant",
      "id": "reply",
      "text": "港店は12万円、駅前店は6万円の未達です。2店舗の不足額は合計18万円です。",
      "createdAt": 1797591604457
    }
  ]
},en:{
  "id": "sales-brief",
  "title": "Store sales brief",
  "characterName": "Luca",
  "status": "completed",
  "updatedAt": 1797591604457,
  "messages": [
    {
      "role": "user",
      "id": "request",
      "text": "Turn sales.csv into a one-page brief. Which stores missed target, and by how much?",
      "createdAt": 1797591487901
    },
    {
      "role": "assistant",
      "id": "reply",
      "text": "Harbor missed target by ¥120,000 and Station by ¥60,000, a combined shortfall of ¥180,000.",
      "createdAt": 1797591604457
    }
  ]
}};
const four={
 ja:[['ユイ','朝市の配達','朝市の野菜をどこへ届ける？','朝市の野菜は東の桟橋で受け取り、広場の南口に届けます。'],['レン','朝の船','朝市の野菜を積んだ船は何時に着く？','朝市の野菜を積んだ船は、朝8時に東の桟橋へ着きます。'],['ミオ','灯台の点検','日没までに何をする？','灯台のレンズを日没前に磨いておきます。'],['ハル','沖の霧','沖の見通しは？','夕方は沖の霧が濃くなります。灯台を早めにともそう。']],
 en:[['Yui','Market delivery','Where do the market vegetables go?','Collect the market vegetables at the east pier and take them to the south gate of the square.'],['Ren','Morning ferry','When will the market vegetables arrive?','The ferry carrying market vegetables docks at the east pier at eight in the morning.'],['Mio','Lighthouse lens','What needs doing before sunset?','Polish the lighthouse lens before sunset so the beam stays bright.'],['Haru','Fog offshore','How is visibility out at sea?','Fog will thicken this evening. Turn on the lighthouse early.']]};
function fixture(n) {
 return async (data,lang,control)=>{
  const ja=lang==='ja',time=Date.now()-80000;
  const make=(id,characterName,title,texts,index)=>({id,characterName,title,locale:lang,status:'idle',threadId:null,turnId:null,model:null,error:null,chatGroup:{id:'group-'+id,title,revision:1},createdAt:time+index*8000,updatedAt:time+index*8000+5000,
    messages:texts.map((text,i)=>({id:id+'-'+i,role:i?'assistant':'user',text,createdAt:time+index*8000+i*4000}))});
  let chats=four[lang].map((row,i)=>make(['yui','ren','mio','haru'][i],row[0],row[1],row.slice(2),i));
  const q=sales[lang];
  if(n==='work'){
   const csv=ja?'sales.csv\n各店の目標は100万円です。\n港店 88万円、駅前店 94万円、中央店 105万円、丘の上店 107万円。':'sales.csv\nTarget per store is ¥1,000,000.\nHarbor ¥880,000 · Station ¥940,000 · Central ¥1,050,000 · Hilltop ¥1,070,000.';
   chats=[make(q.id,q.characterName,q.title,[csv],4),...chats];
   write(control,{autoComplete:true,holdTurnCompletions:true,encounterReplies:{},encounterTask:{title:'sales.csv',result:q.messages[1].text}});
  }
  if(n==='new')chats=[make(q.id,q.characterName,q.title,[],0)];
  if(typeof n==='number')for(let i=4;i<n;i++){
   const light=i===5,src=light?[2,3]:[1,0],name=(ja?['フィン','ルナ']:['Finn','Luna'])[i-4];
   const topic=(ja?['朝市','灯台']:['Morning market','Lighthouse'])[i-4];
   const question=(ja?['朝8時に桟橋に着く野菜を、どうやって広場の南口まで届けよう？','霧が濃くなる前に灯台をともすには、何時までにレンズを磨こう？']:['The ferry arrives at eight. How do we get the vegetables to the south gate on time?','When should we finish polishing the lens so we can light the beacon before the fog rolls in?'])[i-4];
   const c=make(light?'luna':'finn',name,topic+(ja?'の次の問い':' · Next question'),[],i);
   const sources=src.map(key=>({id:chats[key].id,name:chats[key].characterName,messageId:chats[key].messages[1].id}));
   c.residentTwin={key:c.id,topic,sourceIds:sources.map(s=>s.id),sources,method:'local-excerpts',question,createdAt:c.createdAt};
   c.messages=sources.map(({id,name},j)=>({id:'quote-'+c.id+j,role:'assistant',origin:'resident-twin',residentSpeaker:{id,name},text:chats[src[j]].messages[1].text,createdAt:c.createdAt}));
   c.messages.push({...c.messages[1],id:'question-'+c.id,text:question,residentQuestion:true});
   chats.push(c);
  }
  write(path.join(data,'conversations.json'),chats);
  write(path.join(data,'resident-twin.json'),{version:1,revision:1,enabled:n>=5,sourceMode:'selected',sourceIds:chats.filter(c=>!c.residentTwin).map(c=>c.id),locale:lang,growthTarget:0});
 }
}
async function performanceScene({p,wait,click,snap,preview,loc,app,lang,control},n) {
 const ja=lang==='ja';
 const map=async()=>{await click('#workspace-map-tab');await p.locator('#village-population').waitFor();await wait(750)};
 const online=async(show=false)=>{
  await click('#chat-chatgpt-login');
  if(show)await snap('consent',{point:'#inline-cloud-choice-accept',focus:'#inline-cloud-choice'});
  await click('#inline-cloud-choice-accept');await p.locator('#chat-switch-local').waitFor();await wait(750)
 };
 const group=id=>'[data-chat-group="group-'+id+'"]';
 const tab=async id=>{await click(group(id));await wait(300)};
 if(n==='new'){
  await snap('local',{point:'#chat-chatgpt-login',focus:'#chat-chatgpt-login'});
  await online(true);await snap('online',{point:'#chat-scope'});
  await click('#chat-scope');
  await snap('king',{point:'#royal-confirm',focus:'#royal-permissions'});
  await click('#royal-confirm');await wait(700);
  if(!await p.isVisible('#royal-permissions'))await click('#chat-scope');
  await snap('granted',{point:'#royal-confirm',focus:'#royal-permissions'});
  return;
 }
 if(n==='work'){
  await online();
  const ask=sales[lang].messages[0].text;
  await p.fill('#prompt',ask);
  await snap('request',{focus:'#prompt',point:'#send-btn'});
  await click('#send-btn');await wait(420);
  await snap('sent',{point:'#workspace-map-tab'});
  await map();
  const record=p.locator('#village-work-board .work-record').filter({hasText:sales[lang].characterName}).first();
  await snap('working',{ms:4300,focus:record});
  const v=JSON.parse(read(control));v.holdTurnCompletions=false;write(control,v);
  await wait(800);
  await snap('done',{ms:2000,focus:record,point:record});
  await click(record);await wait(260);
  const link='.village-work-dialog footer button';
  await snap('detail',{point:link,focus:'.village-work-dialog'});
  await click(link);await wait(450);
  await snap('answer',{focus:p.locator('.chat-panel.selected .msg.assistant').last()});
  // Capture the actual self-contained report returned for this sample as a document, separately from the app.
  const file=path.join(root,'recording','brief-'+lang+'.html');
  const jpg=await app.evaluate(async({BrowserWindow},f)=>{
    const w=new BrowserWindow({width:1060,height:530,useContentSize:true,show:false,frame:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,javascript:false}});
    try{await w.loadFile(f);await new Promise(r=>setTimeout(r,400));return (await w.webContents.capturePage()).resize({width:1060}).toJPEG(96).toString('base64')}finally{w.destroy()}
  },file);
  fs.writeFileSync(path.join(dir,lang+'-brief-0.jpg'),Buffer.from(jpg,'base64'));
  write(path.join(dir,lang+'-brief.json'),{times:[0]});
  return;
 }
 if(n===4){
   await snap('yui',{point:group('ren')});
   await tab('ren');await snap('ren',{point:'#workspace-map-tab'});
   await map();
   await snap('island',{ms:4900,point:'#village-resident-twin',focus:'#village-population'});
   await click('#village-leader-toggle');await wait(1400);
   await snap('leader',{ms:3150});
   await click('#village-resident-twin');await wait(400);
   await snap('growth',{ms:500,point:'#resident-twin-resume',focus:'#resident-twin-growth'});
   await click('#resident-twin-resume');await wait(450);
   await snap('resume',{point:'#resident-twin-close'});
   return;
 }
 const child=n===5?'finn':'luna';
 if(n===5){
   await tab('mio');await snap('mio',{point:group('haru')});
   await tab('haru');await snap('haru',{point:'#workspace-map-tab'});
 }
 await map();
 await snap('notice'+n,{ms:3500,point:'#birth-notice',focus:'#birth-notice'});
 await snap('flight'+n,{ms:5450,animate:async()=>{await wait(190);await p.locator('#birth-notice').click()}});
 await snap('visit'+n,{ms:2900,focus:'#village-visit-marker',point:'#birth-visit-return'});
 await click('#birth-visit-return');await wait(2600);
 await snap('all'+n,{ms:3600,point:'#town-nav-chat',focus:'#village-population'});
 await click('#town-nav-chat');await wait(430);await snap('tabs'+n,{point:group(child)});
 await tab(child);
 const origin='[data-twin-origin]:visible';
 const details=p.locator(origin).first();
 await snap('chat'+n,{point:origin+' summary'});
 if(!await details.evaluate(e=>e.open))await click(origin+' summary');
 const src=details.locator('button').last();
 await snap('source'+n,{focus:origin,point:src});
 await click(src);await wait(500);
 await snap('sourceChat'+n,{point:'#workspace-map-tab'});
}
(async()=>{
for(const lang of ['ja','en'])for(const n of ['work','new',4,5,6]){
 console.log('CHECK',lang,n);
 try{await run(lang,fixture(n),async ctx=>{
  try{await performanceScene(ctx,n)}
  catch(e){console.log('FAIL',lang,n,e.message.slice(0,420));await ctx.snap('issue'+n)}
 })}catch(e){console.log('ERROR',lang,n,e.message.slice(0,360))}
}
})().catch(e=>{console.error('ERROR',e.message.slice(0,350));process.exitCode=1})