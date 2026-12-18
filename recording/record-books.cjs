const { _electron: electron }=require('playwright-core');
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const dir=path.resolve('frames');
fs.mkdirSync(dir,{recursive:true});
(async()=>{
 for(const lang of ['ja','en']){
  const env=Object.fromEntries(['HOME','PATH','TMPDIR','LANG','RUNNER_TEMP','USER','LOGNAME'].map(k=>[k,process.env[k]]).filter(([,v])=>v));
  env.FILM_LANG=lang;
  const app=await electron.launch({args:[path.resolve('recording/library.cjs')],executablePath:require('electron'),env});
  try{
   const p=await app.firstWindow();
   p.setDefaultTimeout(5000);
   await p.locator('#reserve').waitFor();await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(320);
   const window=await app.browserWindow(p);
   for(const width of [1088,390]){
    const mobile=width===390;
    if(mobile){await window.evaluate(w=>w.setContentSize(390,740));await p.waitForTimeout(400)}
    const take=async(name,control,ms=0)=>{
     assert.equal(new URL(p.url()).protocol,'file:');
     assert.equal(await p.locator('html').getAttribute('lang'),lang);
     const visible=await p.evaluate(()=>({text:document.body.innerText,w:innerWidth,h:innerHeight,x:document.documentElement.scrollWidth}));
     if(lang==='en')assert(!/[\u3040-\u30ff\u3400-\u9fff]/.test(visible.text));
     assert(visible.x<=visible.w);
     let meta={point:await p.locator(control).boundingBox(),times:[]};
     const max=meta.point.y+meta.point.height;
     console.log('CHECK',lang,width,name,'action fits',max,visible.h);
     const f=lang+'-'+name;
     const at=Date.now();
     let img;
     if(ms)await p.locator(control).click();
     do{
      const i=meta.times.length;
      meta.times.push(Date.now()-at);
      img=await p.screenshot({type:'jpeg',quality:96,scale:'css'});
      if(!mobile)fs.writeFileSync(path.join(dir,f+'-'+i+'.jpg'),img);
      if(ms)await p.waitForTimeout(28);
     }while(Date.now()-at<ms);
     if(!mobile)fs.writeFileSync(path.join(dir,f+'.json'),JSON.stringify(meta));
     if(!mobile||lang==='en'){
      const thumb=await app.evaluate(({nativeImage},b)=>nativeImage.createFromBuffer(Buffer.from(b,'base64')).resize({width:480}).toJPEG(78).toString('base64'),img.toString('base64'));
      console.log('PREVIEW',f+width+'.jpg',thumb)
     }
    };
    for(let i=0;i<3;i++){
     await p.locator('.book').nth(i).click();
     if(!i)await take('shelf','#reserve');
     await p.locator('#reserve').click();
     assert.equal(await p.locator('.locker.ready .numeral').innerText(),['03','01','02'][i]);
     await p.locator('.locker:not(.ready)').first().click();
     assert(await p.locator('.ready').isVisible());
     if(!i){
      await p.reload();await p.locator('#reserve').click();
      await take('locker','.locker.ready');await take('open','.locker.ready',1150)
     }else await p.locator('.ready').click();
     await p.locator('#another').waitFor();
     if(!i)await take('page','#another');
     const title=await p.locator('.story h2').innerText();
     assert.equal(title,(lang==='ja'?['星を運ぶ列車','海をしまう瓶','森の郵便屋']:['The Star Train','A Bottle of Sea','Forest Post'])[i]);
     await p.locator('#another').click()
    }
    console.log('PROTOTYPE',lang,width,'all three titles and lockers verified');
   }
  }finally{await app.close()}
 }
})().catch(e=>{console.error('ERROR',String(e.stack).slice(0,500));process.exitCode=1})
