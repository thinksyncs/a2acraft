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
  Object.assign(env,{CODEX_BIN:path.join(root,'test/fake-codex.mjs'),A2ACRAFT_FIXTURE_CONTROL:control});
  const app=await electron.launch({args:[root,'--validation-data-dir='+profile], executablePath:require('electron'), env, timeout:45000});
  try {
    const p=await app.firstWindow({timeout:40000});
    await p.waitForURL(url=>url.hostname==='127.0.0.1' && url.searchParams.get('desktop')==='1',{timeout:35000});
    const url=p.url();
    p.setDefaultTimeout(12500);
    const window=await app.browserWindow(p);
    await window.evaluate(w=>{w.setContentSize(1088,716);w.center()});
    const wait=t=>p.waitForTimeout(t);
    await p.locator('#prompt').waitFor();
    await p.evaluate(()=>document.fonts.ready);
    await wait(950);
    async function snap(name,preview=false){
      assert.equal(p.url(),url);
      assert.equal(await p.locator('html').getAttribute('lang'),lang);
      const filename=lang+'-'+name+'.jpg';
      const image=await p.screenshot({type:'jpeg',quality:91,scale:'css',path:path.join(dir,filename)});
      console.log('SHOT',filename,image.length);
      if(preview){
        const thumb=await app.evaluate(({nativeImage},b)=>nativeImage.createFromBuffer(Buffer.from(b,'base64')).resize({width:640}).toJPEG(72).toString('base64'),image.toString('base64'));
        console.log('PREVIEW',filename,thumb);
      }
    }
    const click=sel=>p.locator(sel).first().click();
    const inspect=async()=>console.log('VIEW',JSON.stringify(await p.evaluate(()=>({w:innerWidth,h:innerHeight,view:document.body.dataset.view,labels:document.body.innerText.slice(0,350),buttons:Array.from(document.querySelectorAll('button')).filter(e=>e.offsetWidth&&e.offsetHeight).slice(0,28).map(b=>b.id||b.innerText.slice(0,25))}))));
    await script({lang,control,p,app,wait,snap,click,inspect});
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
async function rehearse({p,wait,click,snap,inspect,control,lang},n){
 const take=async (name,ms=650)=>{await wait(ms);await inspect();await snap(name,true)};
 const map=async()=>{await click('#workspace-map-tab');await p.locator('#village-population').waitFor();await wait(850)};
 const online=async()=>{await click('#chat-chatgpt-login');await click('#inline-cloud-choice-accept');await p.locator('#chat-switch-local').waitFor();await wait(400)};
 try{
 if(n==='work'){
   await online();await p.fill('#prompt',sales[lang].messages[0].text);
   await take('request');await click('#send-btn');await wait(900);await map();await take('progress');
   const v=JSON.parse(read(control));v.holdTurnCompletions=false;write(control,v);await take('done',1300);
   await click('#village-work-board .work-record');await take('details');
   if(await p.isVisible('.village-work-dialog'))await click('.village-work-dialog footer button');
   await take('answer')
 }else if(n==='new'){
   await take('local');await online();await take('online');await click('#chat-scope');await take('king');
   await click('#royal-confirm');await take('grant');
 }else{
   await map();await take('island'+n);
   if(n===4){await click('#village-resident-twin');await take('growth')}
   if(n===5){
     await click('#birth-notice');await take('arrive',3500);
     await click('[data-chat-group="group-finn"]');await take('question')
   }
 }
 }catch(e){console.log('FAIL',n,lang,e.message.slice(0,260));await take('problem'+n)}
}
(async()=>{for(const lang of ['ja','en'])for(const n of ['work','new',4,5]){console.log('CHECK',lang,n);await run(lang,fixture(n),ctx=>rehearse(ctx,n))}})().catch(e=>{console.error('ERROR',e.message.slice(0,350));process.exitCode=1})