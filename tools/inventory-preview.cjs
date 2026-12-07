const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const page=path.join(__dirname,'inventory-preview.html');
app.setPath('userData',path.join(app.getPath('appData'),'GilFate Inventory Preview'));
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win;
  const inventory=require('../electron/game-inventory-service.cjs').createInventoryService(
    ()=>path.join(app.getPath('userData'),'game-inventory-sync.json'),()=>app.getPath('documents'));
  function checkSender(event) {
    if (event.sender!==win?.webContents || event.senderFrame!==win.webContents.mainFrame || event.senderFrame.url!==pathToFileURL(page).href) throw Error('仅限本地预览窗口');
  }
  for (const [channel,method] of Object.entries({status:'status','set-enabled':'setEnabled',profiles:'profiles',retainers:'retainers',inventory:'index'})) {
    ipcMain.handle('preview:'+channel,(event,...args)=>{checkSender(event);return inventory[method](...args);});
  }
  app.on('second-instance',()=>{if(win){if(win.isMinimized()) win.restore();win.show();win.focus();}});
  app.whenReady().then(()=>{
    win=new BrowserWindow({width:1100,height:800,autoHideMenuBar:true,icon:path.join(root,'build/icon.ico'),webPreferences:{sandbox:true,contextIsolation:true,preload:path.join(__dirname,'inventory-preview-preload.cjs')}});
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',(event,url)=>{if(url!==pathToFileURL(page).href) event.preventDefault();});
    win.loadFile(page);
    const files=['tools/inventory-preview.html','tools/inventory-preview-preload.cjs','account-items.js','app.css','market-watch.js','inventory-sources.js','item-index.js','item-icon-index.js','electron/game-profiles.cjs','electron/game-item-index.cjs','electron/game-item-order.cjs','electron/game-character-names.cjs','electron/game-live-retainers.cjs','electron/read-retainer-roster.ps1'];
    let timer;
    for (const file of files) {
      const filename=path.join(root,file);
      fs.watchFile(filename,{interval:500},()=>{
        clearTimeout(timer);
        timer=setTimeout(()=>{
          if(win.isDestroyed()) return;
          for(const dep of files) delete require.cache[path.join(root,dep)];
          win.webContents.reloadIgnoringCache();
        },250);
      });
    }
    win.once('closed',()=>{clearTimeout(timer);for(const file of files) fs.unwatchFile(path.join(root,file));app.quit();});
  });
}
