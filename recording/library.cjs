const {app,BrowserWindow}=require('electron'),p=require('node:path'),fs=require('node:fs');
app.setPath('userData',fs.mkdtempSync(p.join(process.env.RUNNER_TEMP,'books-')));
let w;
app.whenReady().then(async()=>{
 w=new BrowserWindow({width:1088,height:680,useContentSize:true,frame:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}});
 w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 await w.loadFile(p.resolve('site/moonlight.html'),{query:{lang:process.env.FILM_LANG}});
});
app.on('window-all-closed',()=>app.quit())
