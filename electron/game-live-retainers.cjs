'use strict';
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const run = promisify(execFile);

const inactiveStates = new Set(['stopped','multiple','unsupported','login','bell','denied','unavailable','loading']);
function validInventoryRows(rows,location,limit,pageSize) {
  return Array.isArray(rows) && rows.length<=limit && rows.every(r=>r && Number.isSafeInteger(r.itemId) &&
    r.itemId>0 && r.itemId<500000 && Number.isSafeInteger(r.quantity) && r.quantity>0 && r.quantity<=9999 &&
    ['HQ','NQ','收藏品'].includes(r.quality) && location.test(r.location) &&
    Number.isInteger(r.position) && r.position>=0 && r.position<limit &&
    Number.isInteger(r.slot) && r.slot>=1 && r.slot<=pageSize) && new Set(rows.map(r=>r.position)).size===rows.length;
}
function validateRoster(result) {
  if (inactiveStates.has(result?.state) && result.state!=='bell') return {state:result.state,version:result.version};
  const validName = name => typeof name==='string' && /^[\p{L}\p{M}\p{N}·'’ -]{1,32}$/u.test(name);
  if (!['ready','bell'].includes(result?.state) || !Number.isSafeInteger(result.processId) || result.processId<1 ||
      !/^[1-9]\d{0,19}$/.test(result.characterId) || !validName(result.characterName)) return {state:'unavailable'};
  const inventory={};
  for (const [name,location,limit] of [['bags',/^物品栏 [1-4]$/,140],['company',/^部队箱 [1-5]$/,250],
    ['saddle',/^陆行鸟鞍囊$/,70],['premiumSaddle',/^额外陆行鸟鞍囊$/,70]]) {
    const rows=result.inventory?.[name]?.rows;
    if (validInventoryRows(rows,location,limit,name==='company'?50:35)) inventory[name]=rows;
  }
  if (result.state==='bell') return {...result,inventory,retainerInventory:undefined};
  if (!Array.isArray(result.retainers) || result.retainers.length>10) return {state:'unavailable'};
  const ids = new Set();
  const retainers = [];
  for (const entry of result.retainers) {
    const {id,name}=entry||{};
    if (!/^[1-9A-F][0-9A-F]{0,15}$/.test(id) || ids.has(id) || !validName(name)) return {state:'unavailable'};
    ids.add(id);
    retainers.push({id,name});
  }
  const retainer=result.inventory?.retainer;
  const retainerInventory=ids.has(retainer?.id) &&
    validInventoryRows(retainer.rows,new RegExp('^雇员背包 · '+retainer.id+'$'),175,25) &&
    retainer.rows.every(row=>row.slot===row.position%25+1) ? {id:retainer.id,rows:retainer.rows} : undefined;
  return {...result,retainers,inventory,retainerInventory};
}

let pending, previousKey, accepted, inventoryOwner, previousOpenRetainer, lastSignal;
const loadedSaddles=new Set();
async function readLiveRetainers(signal) {
  if (process.platform!=='win32') return {state:'unsupported'};
  signal?.throwIfAborted();
  if (signal!==lastSignal) {
    pending=previousKey=accepted=inventoryOwner=previousOpenRetainer=null;
    loadedSaddles.clear();
    lastSignal=signal;
  }
  if (pending) return pending;
  const exe = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const script = path.join(__dirname,'read-retainer-roster.ps1').replace(/app\.asar(?=[\\/])/,'app.asar.unpacked');
  const args = ['-NoProfile','-NonInteractive','-File',script];
  const request=run(exe,args,{windowsHide:true,timeout:8000,maxBuffer:131072,signal})
    .then(({stdout})=>validateRoster(JSON.parse(stdout.trim())))
    .catch(()=>({state:'unavailable'}))
    .then(result=>{
      signal?.throwIfAborted();
      const owner=result.characterId ? result.processId+'/'+result.characterId : null;
      if (owner!==inventoryOwner) {
        inventoryOwner=owner;
        loadedSaddles.clear();
        previousOpenRetainer=null;
      }
      // The game initializes saddle containers before loading their contents.
      // An empty array is a readable result only after this session populated that container.
      for (const name of ['saddle','premiumSaddle']) {
        const contents=result.inventory?.[name];
        if (contents?.length) loadedSaddles.add(name);
        else if (contents && !loadedSaddles.has(name)) delete result.inventory[name];
      }
      if (result.state!=='ready') {
        previousKey=accepted=null;
        previousOpenRetainer=null;
        return result;
      }
      // Allow the loaded containers to settle when the game's active retainer changes.
      const openRetainer=result.retainerInventory?.id;
      if (openRetainer!==previousOpenRetainer) {
        previousOpenRetainer=openRetainer;
        delete result.retainerInventory;
      }
      const key=JSON.stringify([result.processId,result.characterId,result.characterName,result.retainers]);
      if (key!==previousKey) {
        previousKey=key;
        accepted=null;
        return {...result,state:'loading',retainerInventory:undefined};
      }
      if (!accepted) accepted={...result,at:Date.now()};
      return {...result,at:accepted.at};
    })
    .finally(()=>{if (pending===request) pending=null;});
  pending=request;
  return request;
}
module.exports = {readLiveRetainers,validateRoster};
