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
    const p=await app.firstWindow({timeout:25000});
    await p.waitForURL(url=>url.hostname==='127.0.0.1' && url.searchParams.get('desktop')==='1',{timeout:35000});
    const url=p.url();
    p.setDefaultTimeout(12500);
    const window=await app.browserWindow(p);
    await window.evaluate(w=>{w.setContentSize(1152,720);w.center()});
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
(async()=>{
for (const lang of ['ja','en']) await run(lang,()=>{},async({inspect,snap})=>{await inspect();await snap('opening',true)});
})().catch(error=>{console.error(error.message.slice(0,800));process.exitCode=1});