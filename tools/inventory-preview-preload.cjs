const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('ff14Desktop',{
  getInventorySyncStatus:()=>ipcRenderer.invoke('preview:status'),
  setInventorySyncEnabled:enabled=>ipcRenderer.invoke('preview:set-enabled',enabled),
  getLiveRetainers:()=>ipcRenderer.invoke('preview:retainers'),
  getGameProfiles:()=>ipcRenderer.invoke('preview:profiles'),
  readAccountInventory:(source,key)=>ipcRenderer.invoke('preview:inventory',source,key)
});
