(function () {
  'use strict';
  const storageKey = 'ff14-account-item-counts-v1';
  // Universalis /api/v2/data-centers and /api/v2/worlds. Evaluate the selected world only.
  const worlds = {
    陆行鸟: '红玉海 神意之地 拉诺西亚 幻影群岛 萌芽池 宇宙和音 沃仙曦染 晨曦王座',
    莫古力: '白银乡 白金幻象 神拳痕 潮风亭 旅人栈桥 拂晓之间 龙巢神殿 梦羽宝境',
    猫小胖: '紫水栈桥 延夏 静语庄园 摩杜纳 海猫茶屋 柔风海湾 琥珀原',
    豆豆柴: '水晶塔 银泪湖 太阳海岸 伊修加德 红茶川'
  };
  const regionOf = world => Object.keys(worlds).find(region => worlds[region].split(' ').includes(world));
  const tidy = value => String(value || '').normalize('NFKC').trim();
  const keyOf = (...parts) => JSON.stringify(parts);
  const blank = () => ({ rows: [], pending: [], filters: {} });
  function read() {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return blank();
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved.rows) || !Array.isArray(saved.pending)) throw Error('盘点数据格式异常，请先备份。');
    return saved;
  }
  async function change(update) {
    function commit() {
      const state = read();
      update(state);
      localStorage.setItem(storageKey, JSON.stringify(state));
    }
    if (navigator.locks) await navigator.locks.request(storageKey, commit);
    else commit();
  }
  const populated = id => Boolean(id.accountKey && regionOf(id.world) && id.character);
  async function accountFrom(text) {
    const lines = tidy(text).split(/\n/).map(tidy).filter(Boolean);
    const labelled = lines.map(line => line.match(/^(?:盛趣(?:通行证|账号)|游戏账号|登录账[号户]|账[号户]|帐号|通行证)\s*[:：]?\s*(.+)$/)?.[1]).filter(Boolean);
    const ids = [...new Set(labelled.length ? labelled : lines)];
    if (ids.length !== 1 || !/^[A-Za-z0-9][A-Za-z0-9@._+-]{3,79}$/.test(ids[0]) || /\.{2}/.test(ids[0])) throw Error('账号待识别。请选择只包含同一完整账号标识的截图，可裁掉密码区域。');
    const value = ids[0];
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    const accountKey = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    return { accountKey, account: `${value.slice(0,2)}…${value.slice(-2)} · ${accountKey.slice(0,6)}` };
  }
  function worldFrom(text) {
    const visible = tidy(text).replace(/\s+/g,'');
    const matches = Object.values(worlds).flatMap(list => list.split(' ')).filter(name => visible.includes(name));
    return matches.length === 1 ? matches[0] : '';
  }
  function characterFrom(text) {
    const clean = tidy(text).replace(/^(?:角色名(?:称)?|角色)\s*[:：]\s*/, '').replace(/([\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu,'$1');
    return /^[\p{L}][\p{L}\p{M}·' -]{1,23}$/u.test(clean) && !worldFrom(clean) && !/角色|服务器|选择|登录/.test(clean) ? clean : '';
  }
  const rowKey = row => keyOf(row.accountKey, row.world, row.character, row.location, row.itemId, row.quality);
  function applyBatch(db, draft, rows) {
    if (!rows.length) throw Error('请至少选中一个已核对的道具。');
    const byItem = new Map();
    for (const row of rows) {
      if (!row.itemId || !row.location || !Number.isSafeInteger(row.quantity) || row.quantity < 0) throw Error('请核对物品、位置和数量。');
      const key = keyOf(row.itemId, row.quality, row.location);
      const previous = byItem.get(key);
      if (previous) {
        previous.quantity += row.quantity;
        if (!Number.isSafeInteger(previous.quantity)) throw Error('合计数量过大，请核对。');
      }
      else byItem.set(key, {...row});
    }
    db.pending = db.pending.filter(entry => entry.id !== draft.id);
    if (!populated(draft.identity)) {
      db.pending.push({id:draft.id, at:draft.at, identity:{...draft.identity}, rows:[...byItem.values()]});
      return;
    }
    const inventory = new Map(db.rows.map(row => [rowKey(row), row]));
    for (const row of byItem.values()) {
      const record = {...row, ...draft.identity, at:draft.at};
      if ((inventory.get(rowKey(record))?.at || 0) > draft.at) throw Error('已有更新的盘点，请重新核对当前数量。');
      inventory.set(rowKey(record), record);
    }
    db.rows = [...inventory.values()];
  }

  const loaded = new Map();
  function script(path) {
    if (!loaded.has(path)) loaded.set(path,new Promise((resolve,reject) => {
      const tag = document.createElement('script');
      tag.src = path;
      tag.onload = resolve;
      tag.onerror = () => { loaded.delete(path); tag.remove(); reject(Error('无法加载本地组件，请检查资料文件后重试。')); };
      document.head.append(tag);
    }));
    return loaded.get(path);
  }
  let dictionary, itemNamesById;
  async function itemNames() {
    if (!window.FF14_ITEM_INDEX) await script('item-index.js');
    if (!dictionary) {
      dictionary=new Map(window.FF14_ITEM_INDEX.map(([id,name])=>[name,id]));
      itemNamesById=new Map(window.FF14_ITEM_INDEX);
    }
    return dictionary;
  }
  function gridOf(canvas) {
    const {width:w,height:h}=canvas;
    const px=canvas.getContext('2d').getImageData(0,0,w,h).data;
    function boundaries(vertical) {
      const lines = vertical ? w : h, length = vertical ? h : w;
      const dark=[];
      for (let a=0;a<lines;a++) {
        let sum=0;
        for(let b=0;b<length;b+=2) {
          const i=4*(vertical ? b*w+a : a*w+b);
          sum+=(px[i]+px[i+1]+px[i+2])/3;
        }
        if (sum/Math.ceil(length/2)<42) dark.push(a);
      }
      return dark;
    }
    const ys=boundaries(false).filter((v,i,a)=>!i || v-a[i-1]>1);
    const steps=ys.slice(1).map((y,i)=>y-ys[i]).filter(v=>v>=20 && v<=128).sort((a,b)=>a-b);
    if (steps.length<2) return [];
    const pitch=steps[Math.floor(steps.length/2)];
    const ends=values=>values.filter((v,i,a)=>(!i || v-a[i-1]>pitch*.31) && v>=pitch*.55);
    const xs=ends(boundaries(true));
    const bottoms=ends(boundaries(false));
    if (xs.length<2 || xs.length>16 || bottoms.length<2 || bottoms.length>12) return [];
    if (xs.slice(1).some((v,i)=>Math.abs(v-xs[i]-pitch)>pitch*.36) || bottoms.slice(1).some((v,i)=>Math.abs(v-bottoms[i]-pitch)>pitch*.30)) return [];
    const size=Math.round(pitch*.91);
    return bottoms.flatMap(y=>xs.map(x=>({x:Math.max(0,x-size),y:Math.max(0,y-size),w:Math.min(size,x),h:Math.min(size,y)})));
  }
  function listRows(text,names) {
    const rows=[];
    for (const line of text.split(/\r?\n/)) {
      const m=tidy(line).replace(/\s/g,'').match(/^(.+?)(HQ|NQ|\uE03C)?[×xX:：]?(\d[\d,]*)个?$/i);
      if (!m || !names.has(m[1])) continue;
      const quantity=Number(m[3].replace(/,/g,''));
      if(Number.isSafeInteger(quantity)) rows.push({name:m[1],itemId:names.get(m[1]),quantity,quality:m[2] ? (m[2].toUpperCase()==='NQ'?'NQ':'HQ'):'未区分',selected:true});
    }
    return rows;
  }
  const saddleLocations=[['saddle','陆行鸟鞍囊'],['premiumSaddle','额外陆行鸟鞍囊']];
  const stockSources={bags:'物品',saddle:'陆行鸟鞍囊',retainers:'雇员',company:'部队箱'};
  function equipmentStockRoles(db,currentRole) {
    const roles=(db.trackedRoles||[]).filter(role=>!db.removedRoles?.[role.id]);
    if (!currentRole || db.removedRoles?.[currentRole.id]) return roles;
    return [{...roles.find(role=>role.id===currentRole.id),...currentRole},...roles.filter(role=>role.id!==currentRole.id)];
  }
  function equipmentStockSettings(db, input=db.equipmentStockCheck, currentRole) {
    const roles=equipmentStockRoles(db,currentRole);
    const allowed=new Set(roles.map(role=>role.id));
    const roleIds=[...new Set((Array.isArray(input?.roleIds)?input.roleIds:[]).filter(id=>allowed.has(id)))];
    const selectedSources=Array.isArray(input?.sources)?input.sources:['bags'];
    const sources=Object.keys(stockSources).filter(key=>selectedSources.includes(key));
    const companyRoleId=sources.includes('company') && roleIds.includes(input?.companyRoleId)?input.companyRoleId:'';
    return {roleIds,sources,companyRoleId};
  }
  function storeEquipmentStockSettings(db,input,currentRole) {
    const settings=equipmentStockSettings(db,input,currentRole);
    if (currentRole && settings.roleIds.includes(currentRole.id) && !db.trackedRoles?.some(role=>role.id===currentRole.id)) {
      db.trackedRoles||=[];
      db.trackedRoles.push(currentRole);
    }
    db.equipmentStockCheck=settings;
    return settings;
  }
  function resolveRoleStock(db,id,player,indexedRows,liveRoster,liveAt) {
    const live=liveRoster?.characterId===id?liveRoster:null;
    const saved=db.liveItemInventories?.[id];
    const roster=live?.state==='ready'?live:db.liveRetainerRosters?.[id];
    const named=roster && new Set(roster.retainers.map(entry=>entry.id));
    const indexedRetainers=new Set(player?.retainers);
    const indexedAt=player?.inventoryAt||0;
    const fromInventory=key=>{
      if (live?.inventory?.[key]) return {rows:live.inventory[key],at:liveAt,live:true,complete:true};
      if (saved?.[key]?.rows) return {rows:saved[key].rows,at:saved[key].at,live:false,complete:true};
      return {rows:[],at:0,live:false,complete:false};
    };
    const saddles=saddleLocations.map(([key,label])=>{
      const stock=fromInventory(key);
      return {...(stock.complete?stock:{...stock,rows:indexedRows.filter(row=>row.location===label),at:indexedAt,complete:Boolean(indexedAt)}),label,loaded:stock.complete};
    });
    const checkExtra=saddles[1].loaded || saddles[1].rows.length>0;
    const usedSaddles=checkExtra?saddles:saddles.slice(0,1);
    const indexedByRetainer=new Map();
    for (const row of indexedRows) {
      if (!row.location.startsWith('雇员')) continue;
      const owner=retainerId(row.location);
      if (!owner) continue;
      if (!indexedByRetainer.has(owner)) indexedByRetainer.set(owner,[]);
      indexedByRetainer.get(owner).push(row);
    }
    const lastRetainers=db.liveRetainerInventories?.[id]||{};
    const active=live?.state==='ready'?live.retainerInventory:null;
    const retainerIds=named || new Set([...indexedRetainers,...indexedByRetainer.keys(),...Object.keys(lastRetainers)]);
    const retainerStocks=new Map();
    for (const owner of retainerIds) {
      const savedBag=lastRetainers[owner];
      if (active?.id===owner) retainerStocks.set(owner,{rows:active.rows,at:liveAt,live:true,complete:true});
      else if (savedBag) retainerStocks.set(owner,{at:savedBag.at,live:false,complete:true,
        rows:savedBag.slots.map(([position,itemId,quantity,quality])=>({position,itemId,quantity,quality,location:'雇员背包 · '+owner}))});
      else retainerStocks.set(owner,{rows:indexedByRetainer.get(owner)||[],at:indexedRetainers.has(owner)?indexedAt:0,
        live:false,complete:indexedRetainers.has(owner)});
    }
    const retainerSources=[...retainerStocks.values()];
    const retainerTimes=retainerSources.map(source=>source.at).filter(Boolean);
    return {roster,saddles,retainerStocks,sources:{
      bags:fromInventory('bags'),
      saddle:{rows:usedSaddles.flatMap(stock=>stock.rows),at:Math.min(...usedSaddles.map(stock=>stock.at)),
        live:usedSaddles.every(stock=>stock.live),complete:usedSaddles.every(stock=>stock.complete)},
      retainers:{rows:retainerSources.flatMap(source=>source.rows),
        at:named?.size===0?roster.at:retainerTimes.length?Math.min(...retainerTimes):0,
        live:Boolean(named) && (retainerSources.length?retainerSources.every(source=>source.live):live===roster),
        complete:Boolean(named) && retainerSources.every(source=>source.complete)},
      company:fromInventory('company')
    }};
  }
  function equipmentStockTotals(components,characters,quality='HQ') {
    const required=new Map();
    for (const component of components) {
      const id=Number(component.itemId || component.item?.itemId), quantity=Number(component.qty);
      if (!Number.isSafeInteger(id) || id<=0 || !Number.isSafeInteger(quantity) || quantity<=0) continue;
      const entry=required.get(id);
      required.set(id,{itemId:id,name:component.item?.n||String(id),required:quantity+(entry?.required||0)});
    }
    const roles=characters.map(({role,sources,counts})=>{
      const parts=[...required.values()].map(part=>({...part,available:counts.get(quality+':'+part.itemId)||0}));
      const sets=parts.length?Math.min(...parts.map(part=>Math.floor(part.available/part.required))):0;
      return {role,sources,sets,parts,complete:sources.every(source=>source.complete)};
    });
    return {roles,sets:roles.reduce((sum,role)=>sum+role.sets,0),complete:roles.every(role=>role.complete),
      hasData:roles.some(role=>role.sources.some(source=>source.at || source.complete))};
  }
  const api={regionOf,worldFrom,characterFrom,accountFrom,applyBatch,gridOf,listRows,equipmentStockRoles,equipmentStockSettings,storeEquipmentStockSettings,resolveRoleStock,equipmentStockTotals};
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  if (typeof window==='undefined') return;
  window.AccountItems={open,stockSources,getEquipmentStock,saveEquipmentStock,watchEquipmentStock,equipmentStockTotals,
    isSyncEnabled:()=>syncEnabled,onSyncChange:listener=>syncListeners.add(listener)};

  let host, activeRole, activeCategory, activeRetainer, autoShownRole, roleChosen=false, retainerChosen=false;
  let previewRetainerNames={}, liveRoster, readingRoster=false, archiveError=false;
  let marketSnapshot;
  const equipmentStockListeners=new Set();
  const syncListeners=new Set();
  let liveAt=0;
  let roleOptions=new Map();
  const rosterStates={
    login:'登录角色后，打开传唤铃同步雇员名单。',
    bell:'请在游戏内打开传唤铃，等候同步雇员名单。',
    loading:'正在核对游戏内雇员名单…',
    denied:'Windows 没有授予读取游戏进程的权限。',
    unsupported:'当前国服版本的雇员名单读取待适配。',
    multiple:'检测到多个游戏进程，暂时无法确定当前角色。',
    stopped:'游戏未运行，可查看已同步的历史名单。',
    unavailable:'暂时无法读取游戏雇员名单。'
  };
  function indexArchive(result, roleIds) {
    const players=new Map(result.players.filter(p=>roleIds.has(p.id)).map(p=>[p.id,{player:p,rows:[],saddlePositionsVerified:true}]));
    for (const row of result.rows) {
      const entry=players.get(row.id);
      if (entry) entry.rows.push([row.itemId,row.quantity,row.quality,row.location,row.position]);
    }
    return players;
  }
  async function rememberIndex(result, ids) {
    if (!syncEnabled || !result?.players) return;
    const requested=generation;
    const saved=read();
    const updates=[...indexArchive(result,new Set(ids))]
      .filter(([id,entry])=>JSON.stringify(entry)!==JSON.stringify(saved.gameIndexArchive?.[id]));
    if (!updates.length) return;
    try {
      await change(db=>{
        if (requested!==generation) return;
        db.gameIndexArchive||={};
        for (const [id,entry] of updates) {
          if (!(db.gameIndexArchive[id]?.player.inventoryAt>entry.player.inventoryAt)) db.gameIndexArchive[id]=entry;
        }
      });
    } catch { archiveError=true; }

  }
  async function refreshLiveRoster() {
    if (!window.ff14Desktop?.getLiveRetainers || readingRoster || !needsInventorySync()) return;
    readingRoster=true;
    const requested=generation;
    try {
      const result=await window.ff14Desktop.getLiveRetainers();
      if (requested!==generation) return;
      const statusChanged=liveRoster?.state!==result.state || liveRoster?.at!==result.at ||
        liveRoster?.characterId!==result.characterId ||
        JSON.stringify(liveRoster?.inventory)!==JSON.stringify(result.inventory) ||
        JSON.stringify(liveRoster?.retainerInventory)!==JSON.stringify(result.retainerInventory);
      if (result.characterId) {
        const localPlayer=snapshot?.players.find(p=>p.id===result.characterId);
        if (localPlayer && !localPlayer.character.startsWith('角色 ') && localPlayer.character!==result.characterName) {
          liveRoster={state:'unavailable'};
          publishInventory();
          return;
        }
        if (statusChanged) {
          const saved=read();
          const existing=saved.liveRetainerRosters?.[result.characterId];
          const oldInventory=saved.liveItemInventories?.[result.characterId];
          const updateRoster=result.state==='ready' && existing?.at!==result.at
            ? {at:result.at,characterName:result.characterName,retainers:result.retainers} : null;
          const updateInventory=Object.fromEntries(Object.entries(result.inventory||{})
            .filter(([key,rows])=>liveRoster?.characterId!==result.characterId ||
              JSON.stringify(rows)!==JSON.stringify(oldInventory?.[key]?.rows))
            .map(([key,rows])=>[key,{at:Date.now(),rows}]));
          const bag=result.retainerInventory;
          const slots=bag?.rows.map(row=>[row.position,row.itemId,row.quantity,row.quality]);
          const former=bag && saved.liveRetainerInventories?.[result.characterId]?.[bag.id];
          const updateRetainerBag=bag && (liveRoster?.characterId!==result.characterId || liveRoster?.retainerInventory?.id!==bag.id ||
            JSON.stringify(slots)!==JSON.stringify(former?.slots)) ? {at:Date.now(),slots} : null;
          if (updateRoster || updateRetainerBag || Object.keys(updateInventory).length) {
            try {
              await change(db=>{
                if (requested!==generation) return;
                db.syncedRoles||={};
                db.syncedRoles[result.characterId]={id:result.characterId,character:result.characterName,
                  world:localPlayer?.world||db.syncedRoles[result.characterId]?.world||''};
                if (updateRoster) {
                  db.liveRetainerRosters||={};
                  if (!(db.liveRetainerRosters[result.characterId]?.at>updateRoster.at)) db.liveRetainerRosters[result.characterId]=updateRoster;
                }
                if (updateRetainerBag) {
                  db.liveRetainerInventories||={};
                  const stock=db.liveRetainerInventories[result.characterId]||={};
                  if (!(stock[bag.id]?.at>updateRetainerBag.at)) stock[bag.id]=updateRetainerBag;
                }
                if (Object.keys(updateInventory).length) {
                  db.liveItemInventories||={};
                  const stock=db.liveItemInventories[result.characterId]||={};
                  for (const [key,value] of Object.entries(updateInventory)) {
                    if (!(stock[key]?.at>value.at)) stock[key]=value;
                  }
                }
              });
            } catch { archiveError=true; }
          }
          await rememberIndex(snapshot,[result.characterId]);
        }
      }
      if (requested!==generation) return;
      liveRoster=result;
      if (statusChanged) { liveAt=Date.now(); publishInventory(); }
    } catch {
      if (requested===generation && liveRoster?.state!=='unavailable') {
        liveRoster={state:'unavailable'};
        publishInventory();
      }
    } finally { readingRoster=false; }
  }
  const bridge=window.ff14Desktop;
  const desktop=bridge?.getInventorySyncStatus && bridge.readAccountInventory;
  let syncEnabled=false, syncChanging=false, syncStatusReady=false;
  let syncError='';
  let snapshot, reading=false, generation=0, poll;
  let indexError='';
  let latestProfiles, checkingProfiles=false;
  function showProfiles() {
    const field=host?.querySelector('#ai-profiles');
    if (!field || !desktop) return;
    const label=latestProfiles?.count==null?'尚未定位角色配置目录':'本机角色记录 '+latestProfiles.count+' 个';
    field.textContent=[label,latestProfiles?.incomplete?'部分目录未能读取':''].filter(Boolean).join(' · ');
  }
  async function checkDesktop() {
    if (!syncEnabled || !accountPageVisible() || checkingProfiles) return;
    checkingProfiles=true;
    const requested=generation;
    try {
      const profiles=await bridge.getGameProfiles();
      if (requested===generation) {latestProfiles=profiles;showProfiles();}
    } catch { if (requested===generation) {latestProfiles=null;showProfiles();} }
    finally {checkingProfiles=false;}
  }
  async function refreshInventory() {
    if (!desktop || reading || !needsInventorySync()) return;
    reading=true;
    const requested=generation;
    try {
      const result=await desktop('game',snapshot?.key);
      if (requested!==generation) return;
      if (result.error) throw Error(result.error);
      indexError='';
      if (!result.unchanged) {
        const saved=read();
        const ids=[...(saved.trackedRoles||[]).map(p=>p.id),...Object.keys(saved.syncedRoles||{}),
          ...Object.keys(saved.liveItemInventories||{}),...Object.keys(saved.liveRetainerRosters||{})];
        if (liveRoster?.characterId) ids.push(liveRoster.characterId);
        await rememberIndex(result,ids);
        if (requested!==generation) return;
        snapshot=result;
        publishInventory();
      }
      showInventorySyncStatus();
    } catch (error) {
      if (requested===generation) {
        indexError=error.message;
        showInventorySyncStatus();
      }
    } finally {
      reading=false;
      if (requested!==generation) void refreshInventory();
    }
  }
  const accountPageVisible=()=>Boolean(host?.isConnected && host.getClientRects().length);
  const needsInventorySync=()=>syncEnabled && (accountPageVisible() || equipmentStockListeners.size>0);
  function showInventorySyncStatus() {
    if (!syncEnabled || !accountPageVisible()) return;
    $('sync-status').textContent=[indexError,snapshot?.skipped?'部分角色库存读取失败，稍后重试。':'',
      archiveError?'部分库存未能保存到本机。':''].filter(Boolean).join(' ');
  }
  function publishInventory() {
    if (syncEnabled && accountPageVisible()) overview();
    for (const listener of equipmentStockListeners) listener();
  }
  function pollInventory() {
    if (!needsInventorySync()) {
      clearInterval(poll);
      poll=null;
      liveRoster=null;
      generation++;
      return;
    }
    void checkDesktop();
    void refreshInventory();
    void refreshLiveRoster();
  }
  function startInventorySync() {
    if (!needsInventorySync()) return;
    poll||=setInterval(pollInventory,5000);
    pollInventory();
  }
  function watchEquipmentStock(listener) {
    equipmentStockListeners.add(listener);
    startInventorySync();
    return ()=>equipmentStockListeners.delete(listener);
  }
  function getRoleIndex(db,id) {
    const observed=snapshot?.players.find(player=>player.id===id);
    const saved=db.gameIndexArchive?.[id];
    const archive=saved && (!observed || saved.player.inventoryAt>observed.inventoryAt)?saved:null;
    return {player:archive?.player||observed,archived:Boolean(archive),rows:archive
      ? archive.rows.map(([itemId,quantity,quality,location,position])=>({itemId,quantity,quality,location,
          position:!archive.saddlePositionsVerified && categoryOf(location)==='陆行鸟囊'?undefined:position}))
      : (snapshot?.rows||[]).filter(row=>row.id===id)};
  }
  function currentEquipmentRole(db) {
    const id=liveRoster?.characterId, character=liveRoster?.characterName;
    if (!id || !character) return null;
    const player=snapshot?.players.find(role=>role.id===id);
    const world=player?.world || db.syncedRoles?.[id]?.world || db.trackedRoles?.find(role=>role.id===id)?.world;
    return {id,character,world};
  }
  function getEquipmentStock() {
    if (!syncEnabled) return {roles:[],settings:equipmentStockSettings(blank()),characters:[]};
    let db;
    try { db=read(); }
    catch { return {roles:[],settings:equipmentStockSettings(blank()),characters:[],error:'账号道具数量数据暂时无法读取。'}; }
    const currentRole=currentEquipmentRole(db);
    const roles=equipmentStockRoles(db,currentRole);
    const settings=equipmentStockSettings(db,db.equipmentStockCheck,currentRole);
    const characters=roles.filter(role=>settings.roleIds.includes(role.id)).map(role=>{
      const {player,rows}=getRoleIndex(db,role.id);
      const {sources}=resolveRoleStock(db,role.id,player,rows,liveRoster,liveAt);
      const counts=new Map();
      const selectedSources=settings.sources.filter(key=>key!=='company' || role.id===settings.companyRoleId).map(key=>{
        const {rows,at,live,complete}=sources[key];
        for (const row of rows) {
          const itemKey=row.quality+':'+row.itemId;
          counts.set(itemKey,(counts.get(itemKey)||0)+row.quantity);
        }
        return {key,at,live,complete};
      });
      return {role:role.id===currentRole?.id || !player?role:{...role,...player},counts,sources:selectedSources};
    });
    return {roles,settings,characters,currentRoleId:currentRole?.id};
  }
  async function saveEquipmentStock(input) {
    if (!syncEnabled) throw Error('游戏库存同步未开启。');
    let settings;
    await change(db=>{
      if (!syncEnabled) throw Error('游戏库存同步未开启。');
      settings=storeEquipmentStockSettings(db,input,currentEquipmentRole(db));
    });
    await rememberIndex(snapshot,settings.roleIds);
    publishInventory();
  }
  function showSyncControls() {
    if (!desktop || !host?.isConnected) return;
    const toggle=$('sync-toggle');
    toggle.setAttribute('aria-checked',String(syncEnabled));
    toggle.disabled=!syncStatusReady || syncChanging;
    toggle.textContent=syncStatusReady?(syncEnabled?'已开启':'已关闭'):'读取设置中…';
    $('sync-content').hidden=!syncEnabled;
    $('profiles').hidden=!syncEnabled;
    $('sync-error').textContent=syncError;
    $('sync-error').hidden=!syncError;
  }
  function updateAccountPage() {
    showSyncControls();
    if (!syncEnabled || !accountPageVisible()) return;
    overview();
    showProfiles();
    showInventorySyncStatus();
    if (!itemNamesById) void itemNames().then(()=>{if (syncEnabled && accountPageVisible()) overview();}).catch(()=>{});
  }
  function applySyncEnabled(enabled) {
    const changed=syncEnabled!==enabled;
    syncEnabled=enabled;
    if (changed && !enabled) {
      generation++;
      clearInterval(poll);
      poll=null;
      snapshot=liveRoster=latestProfiles=null;
      indexError='';
      if (host?.isConnected) {
        hideItemDetail();
        $('items').replaceChildren();
        updateMarkup($('characters'),'');
        updateMarkup($('retainers'),'');
        $('role').replaceChildren();
        roleOptions.clear();
      }
    }
    updateAccountPage();
    if (changed) for (const listener of syncListeners) listener(enabled);
    startInventorySync();
  }
  async function changeSyncEnabled(enabled) {
    if (syncChanging) return;
    syncChanging=true;
    syncError='';
    if (!enabled) applySyncEnabled(false);
    showSyncControls();
    try {
      const status=await bridge.setInventorySyncEnabled(enabled);
      syncError=status.error||'';
      applySyncEnabled(status.enabled===true);
    } catch {
      syncError='游戏库存同步设置暂时无法保存。';
    } finally {
      syncChanging=false;
      showSyncControls();
      $('sync-toggle')?.focus();
    }
  }
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $=id=>host.querySelector('#ai-'+id);
  const renderedMarkup=new WeakMap();
  function updateMarkup(element,markup) {
    if (renderedMarkup.get(element)===markup) return;
    element.innerHTML=markup;
    renderedMarkup.set(element,markup);
  }
  function setPressed(container,attribute,active) {
    for (const button of container.querySelectorAll('['+attribute+']')) {
      button.setAttribute('aria-pressed',String(button.getAttribute(attribute)===active));
    }
  }
  function showInventoryMessage(message) {
    hideItemDetail();
    if ($('items').textContent!==message) $('items').textContent=message;
  }
  const categories=['物品','陆行鸟囊','雇员','部队箱'];
  function categoryOf(location) {
    if (location==='背包' || location.startsWith('物品栏 ')) return '物品';
    if (location.includes('鞍囊') || location==='陆行鸟囊') return '陆行鸟囊';
    if (location.startsWith('雇员')) return '雇员';
    if (location.startsWith('部队箱') || location.startsWith('部队储物柜')) return '部队箱';
  }
  function retainerId(location) {
    const separator=location.indexOf(' · ');
    return separator<0?'':location.slice(separator+3);
  }
  const catalogIcons=new Map(), catalogDetails=new Map(), fetchingIcons=new Set();
  const inventoryMarketKey='ff14-account-item-market-v1';
  const marketRequests=new Map(), marketFailures=new Map();
  let marketQuotes;
  let inventoryTotals=new Map();
  let inventoryPage=0, hovered, hoverTimer, tooltipCloseTimer, gridViewKey, gridContentKey;
  const iconHost='https://www.garlandtools.org';
  function iconSource(id) {
    const known=Number(window.FF14_ITEM_ICON_INDEX?.[id]);
    return known>0 ? iconHost+'/files/icons/item/'+known+'.png' : catalogIcons.get(id);
  }
  function putIcon(container,id) {
    const source=iconSource(id);
    if (!source || container.querySelector('img')) return;
    const img=document.createElement('img');
    img.alt='';
    img.decoding='async';
    img.onerror=()=>img.remove();
    img.src=source;
    container.prepend(img);
  }
  async function loadGridIcons(grid, ids) {
    if (!window.FF14_ITEM_ICON_INDEX) {
      try { await script('item-icon-index.js'); } catch { /* Use the public item catalog. */ }
    }
    const refresh=()=>grid.querySelectorAll('[data-item-icon]').forEach(slot=>putIcon(slot,Number(slot.dataset.itemIcon)));
    refresh();
    const missing=[...new Set(ids)].filter(id=>!iconSource(id)&&!fetchingIcons.has(id));
    if (!missing.length) return;
    missing.forEach(id=>fetchingIcons.add(id));
    try {
      const batches=[];
      for (let start=0;start<missing.length;start+=45) batches.push(missing.slice(start,start+45));
      await Promise.allSettled(batches.map(async ids=>{
        const query=new URLSearchParams({rows:ids.join(','),fields:'Icon'});
        const response=await fetch('https://v2.xivapi.com/api/sheet/Item?'+query,{signal:AbortSignal.timeout(8000)});
        if (!response.ok) return;
        const data=await response.json();
        for (const row of data.rows||[]) {
          const path=row.fields?.Icon?.path_hr1;
          if (typeof path==='string' && /^ui\/icon\/\d+\/\d+_hr1\.tex$/.test(path)) {
            catalogIcons.set(row.row_id,'https://v2.xivapi.com/api/asset?'+new URLSearchParams({path,format:'png'}));
          }
        }
      }));
      if (grid.isConnected) refresh();
      else $('items')?.querySelectorAll('[data-item-icon]').forEach(slot=>putIcon(slot,Number(slot.dataset.itemIcon)));
    } catch { /* Slots still identify items by name and quantity. */ }
    finally {missing.forEach(id=>fetchingIcons.delete(id));}
  }
  async function itemDetail(id) {
    if (catalogDetails.has(id)) return catalogDetails.get(id);
    const request=fetch(iconHost+'/db/doc/item/en/3/'+id+'.json',{signal:AbortSignal.timeout(6000)})
      .then(r=>r.ok?r.json():null).then(data=>data?.item||null).catch(()=>null);
    catalogDetails.set(id,request);
    return request;
  }
  function lastMarketQuote(item) {
    const shared=marketSnapshot?.(item.itemId);
    if (item.quality==='收藏品' || shared?.status==='untradeable') return {status:'untradeable'};
    if (!marketQuotes) {
      try { marketQuotes=new Map(Object.entries(JSON.parse(localStorage.getItem(inventoryMarketKey) || '{}'))); }
      catch { marketQuotes=new Map(); }
    }
    const saved=marketQuotes.get(String(item.itemId));
    return shared?.at>(saved?.at||0)?shared:(saved||null);
  }
  function requestMarketQuote(itemId, previous) {
    if (previous?.status==='untradeable' || Date.now()-previous?.at<300000) return Promise.resolve(previous);
    const pending=marketRequests.get(itemId);
    if (pending) return pending;
    const failure=marketFailures.get(itemId);
    if (failure?.until>Date.now()) return Promise.resolve(previous||failure);
    const unavailable=status=>{
      const result={status,until:Date.now()+60000};
      marketFailures.set(itemId,result);
      return previous||result;
    };
    const request=fetch(`https://universalis.app/api/v2/China/${itemId}?listings=999&entries=0`,{signal:AbortSignal.timeout(8000)})
      .then(async response=>{
        if (response.status===404) return unavailable('empty');
        if (!response.ok) return unavailable('error');
        const result=await response.json();
        if (Number(result.itemID)!==itemId || !Array.isArray(result.listings)) return unavailable('error');
        const {average,listings}=window.MarketWatch.summarizeListings(result.listings,'all',999,true);
        if (!(average>0)) return unavailable('empty');
        const quote={average,at:Date.now(),listings:listings.slice(0,3).map(({hq,pricePerUnit,quantity,worldName})=>({hq,pricePerUnit,quantity,worldName}))};
        marketFailures.delete(itemId);
        const key=String(itemId);
        marketQuotes.delete(key);
        marketQuotes.set(key,quote);
        if (marketQuotes.size>80) marketQuotes.delete(marketQuotes.keys().next().value);
        try { localStorage.setItem(inventoryMarketKey,JSON.stringify(Object.fromEntries(marketQuotes))); }
        catch { /* Keep the successful quote available in this session. */ }
        return quote;
      }).catch(()=>unavailable('error')).finally(()=>marketRequests.delete(itemId));
    marketRequests.set(itemId,request);
    return request;
  }
  const marketNumber=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0});
  function renderItemMarket(tooltip,quote) {
    const avg=tooltip.querySelector('[data-market-average]');
    const detail=tooltip.querySelector('[data-market-listings]');
    const statuses={untradeable:'不可交易',empty:'暂无挂单',error:'暂未取得报价'};
    avg.textContent=quote?.average>0?marketNumber.format(quote.average)+' G':statuses[quote?.status]||'查询中…';
    const listings=quote?.listings||[];
    detail.hidden=!listings.length;
    detail.innerHTML=listings.length?`<div class="ai-market-label">价格明细</div><ul>${listings.map(listing=>
      `<li><small>${listing.hq?'HQ':'NQ'}</small><span>${marketNumber.format(listing.pricePerUnit)} G × ${marketNumber.format(listing.quantity)}</span><small>${esc(listing.worldName)}</small></li>`
    ).join('')}</ul>`:'';
  }
  function hideItemDetail() {
    hovered=null;
    clearTimeout(hoverTimer);
    clearTimeout(tooltipCloseTimer);
    const tooltip=$('item-tooltip');
    if (tooltip) tooltip.hidden=true;
  }
  function scheduleItemDetailClose(event) {
    const button=hovered;
    const tooltip=$('item-tooltip');
    if (!button || button.contains(event.relatedTarget) || tooltip.contains(event.relatedTarget)) return;
    clearTimeout(tooltipCloseTimer);
    tooltipCloseTimer=setTimeout(()=>{
      if (hovered===button && !button.matches(':hover, :focus-visible') && !tooltip.matches(':hover')) hideItemDetail();
    },180);
  }
  function positionItemDetail(tooltip,button) {
    const margin=8;
    const rect=button.getBoundingClientRect();
    tooltip.style.maxHeight='';
    let left=rect.right, top=rect.top;
    if (left+tooltip.offsetWidth+margin>innerWidth) {
      left=rect.left-tooltip.offsetWidth;
      if (left<margin) {
        left=rect.left;
        const below=innerHeight-rect.bottom-margin;
        const above=rect.top-margin;
        const placeBelow=below>=above;
        tooltip.style.maxHeight=Math.max(0,placeBelow?below:above)+'px';
        top=placeBelow?rect.bottom:rect.top-tooltip.offsetHeight;
      }
    }
    // Keep the card next to the slot so the pointer can cross without entering another slot.
    tooltip.style.left=Math.max(margin,Math.min(left,innerWidth-tooltip.offsetWidth-margin))+'px';
    tooltip.style.top=Math.max(margin,Math.min(top,innerHeight-tooltip.offsetHeight-margin))+'px';
  }
  function itemTotal(itemId) {
    return (inventoryTotals.get(itemId)||0).toLocaleString()+' 个';
  }
  function showItemDetail(button,item) {
    clearTimeout(tooltipCloseTimer);
    if (hovered===button) return;
    hideItemDetail();
    hovered=button;
    const tooltip=$('item-tooltip');
    const previousQuote=lastMarketQuote(item);
    tooltip.innerHTML=`<div class="ai-tip-heading"><div data-tip-icon></div><div class="ai-tip-title"><strong>${esc(item.name)}</strong><div class="ai-tip-meta sub"><span>${item.itemId}</span><span data-item-level hidden></span></div></div></div>
      <dl><dt>品质</dt><dd>${esc(item.quality)}</dd><dt>数量</dt><dd>${item.quantity.toLocaleString()} 个</dd><dt>总数量</dt><dd data-item-total>${itemTotal(item.itemId)}</dd></dl>
      <section class="ai-tip-market"><div class="ai-market-average"><span>市场平均价 <small>中国区</small></span><b data-market-average></b></div><div data-market-listings hidden></div></section>
      <div data-item-recipe></div>`;
    const fields=tooltip.querySelector('dl');
    const current=()=>hovered===button && button.isConnected && fields.isConnected;
    putIcon(tooltip.querySelector('[data-tip-icon]'),item.itemId);
    renderItemMarket(tooltip,previousQuote);
    tooltip.hidden=false;
    positionItemDetail(tooltip,button);
    const renderItemDetail=detail=>{
      if (!current() || !detail) return;
      const recipe=detail?.craft?.[0];
      const ingredients=recipe?.ingredients?.map(x=>`<li>${esc(itemNamesById?.get(Number(x.id))||('物品 '+x.id))} × ${esc(x.amount)}</li>`).join('');
      const crafting=recipe && [recipe.durability&&'耐久 '+recipe.durability,recipe.progress&&'难度 '+recipe.progress,
        recipe.quality&&'品质 '+recipe.quality].filter(Boolean).join(' · ');
      if (detail.ilvl) {
        const level=tooltip.querySelector('[data-item-level]');
        level.textContent='物品品级 '+detail.ilvl;
        level.hidden=false;
      }
      if (ingredients) tooltip.querySelector('[data-item-recipe]').innerHTML=`<b>制作材料</b>${recipe.lvl?` <small>${esc(recipe.lvl)} 级配方</small>`:''}${crafting?`<div class="sub">${esc(crafting)}</div>`:''}<ul>${ingredients}</ul>`;
      positionItemDetail(tooltip,button);
    };
    hoverTimer=setTimeout(()=>{
      void requestMarketQuote(item.itemId,previousQuote).then(quote=>{
        if (!current()) return;
        renderItemMarket(tooltip,quote);
        positionItemDetail(tooltip,button);
      });
      void itemDetail(item.itemId).then(detail=>{
        const icon=Number(detail?.icon);
        if (!iconSource(item.itemId) && Number.isInteger(icon) && icon>0) {
          catalogIcons.set(item.itemId,iconHost+'/files/icons/item/'+icon+'.png');
        }
        if (!current()) return;
        putIcon(button,item.itemId);
        putIcon(tooltip.querySelector('[data-tip-icon]'),item.itemId);
        renderItemDetail(detail);
      });
    },220);
  }
  function appendInventoryPage(panel,rows,tab,ids) {
    const title=tab.name+' '+(tab.page+1);
    const section=document.createElement('section');
    section.className='ai-inventory-page';
    section.innerHTML=`<h3>${esc(title)}</h3><div class="ai-slot-grid" style="--inventory-columns:${tab.columns}" aria-label="${esc(title)}"></div>`;
    const grid=section.lastElementChild;
    const slots=new Map(rows.filter(row=>activeCategory!=='陆行鸟囊' || row.location===tab.name).map(row=>[row.position,row]));
    for (let i=0;i<tab.size;i++) {
      const item=slots.get(tab.page*tab.size+i);
      const slot=document.createElement(item?'button':'span');
      slot.className='ai-slot';
      if (!item) { slot.setAttribute('aria-hidden','true'); grid.append(slot); continue; }
      slot.type='button';
      slot.dataset.itemIcon=item.itemId;
      slot.setAttribute('aria-label',item.name+'，'+item.quality+'，'+item.quantity+' 个');
      slot.setAttribute('aria-describedby','ai-item-tooltip');
      slot.innerHTML=`<span class="ai-slot-fallback">${esc(item.name.slice(0,3))}</span>${item.quality==='HQ'?'<small class="ai-slot-hq">HQ</small>':''}${item.quantity>1?`<b class="ai-slot-quantity">${item.quantity}</b>`:''}`;
      const open=()=>showItemDetail(slot,item);
      slot.onpointerenter=slot.onfocus=slot.onclick=open;
      slot.onpointerleave=slot.onblur=event=>{if (hovered===slot) scheduleItemDetailClose(event);};
      slot.onkeydown=event=>{if (event.key==='Escape') hideItemDetail();};
      grid.append(slot);
      ids.push(item.itemId);
    }
    panel.append(section);
  }
  function renderInventoryGrid(rows, emptyKnown=false, saddleGroups) {
    if ((!rows.length && !emptyKnown) || rows.some(row=>!Number.isInteger(row.position))) return false;
    const category=activeCategory;
    const groups=category==='陆行鸟囊'
      ? saddleGroups.map(name=>({name,size:35,pages:2,columns:5}))
      : [{name:category==='物品'?'物品栏':category==='雇员'?'雇员背包':'部队箱',
          size:category==='部队箱'?50:35,pages:category==='物品'?4:5,columns:category==='部队箱'?10:5}];
    const tabs=groups.flatMap(group=>Array.from({length:group.pages},(_,page)=>({...group,page})));
    const stored=Number(read().inventoryExpandedPages?.[category]);
    const count=Number.isInteger(stored)?Math.max(1,Math.min(stored,tabs.length)):1;
    inventoryPage=Math.floor(Math.min(inventoryPage,tabs.length-1)/count)*count;
    const choices=Array.from({length:tabs.length},(_,index)=>index+1);
    const buttons=[];
    for (let index=0;index<tabs.length;index+=count) {
      const last=Math.min(index+count,tabs.length);
      const label=last===index+1?`${index+1}`:`${index+1}–${last}`;
      buttons.push(`<button type="button" class="btn secondary" data-inventory-page="${index}" aria-label="第 ${label} 栏" aria-pressed="${index===inventoryPage}">${label}</button>`);
    }
    const totalSlots=tabs.reduce((sum,tab)=>sum+tab.size,0);
    const box=$('items');
    const displayed=tabs.slice(inventoryPage,inventoryPage+count);
    const viewKey=JSON.stringify([activeRole,category,activeRetainer,inventoryPage,count,tabs.length]);
    const contentKey=JSON.stringify([viewKey,rows.length,displayed.map(tab=>rows.filter(row=>
      (category!=='陆行鸟囊'||row.location===tab.name) && Math.floor(row.position/tab.size)===tab.page)
      .map(row=>[row.position,row.itemId,row.name,row.quantity,row.quality]))]);
    if (contentKey===gridContentKey && box.querySelector('.ai-slot-grid')) return true;
    const changedView=viewKey!==gridViewKey;
    gridViewKey=viewKey;gridContentKey=contentKey;
    hideItemDetail();
    box.innerHTML=`<div class="ai-tools ai-grid-pages">
      <label class="ai-control">展开栏数 <select aria-label="${esc(category)}展开栏数" id="ai-expanded-pages">${choices.map(value=>`<option value="${value}" ${value===count?'selected':''}>${value} 栏</option>`).join('')}</select></label>
      <div class="ai-tools" aria-label="物品页码">${buttons.join('')}</div>
    </div><div class="ai-inventory-display"><div class="ai-inventory-pages" data-expanded="${count}"></div>
    <div class="ai-inventory-capacity" aria-label="已使用 ${rows.length} 格，共 ${totalSlots} 格"><strong>${rows.length}</strong>/${totalSlots}</div></div>`;
    const panel=box.querySelector('.ai-inventory-pages');
    const ids=[];
    for (const tab of displayed) appendInventoryPage(panel,rows,tab,ids);
    if (changedView && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      panel.animate([{opacity:.55,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],
        {duration:155,easing:'ease-out'});
    }
    box.firstElementChild.onclick=event=>{
      const button=event.target.closest('[data-inventory-page]');
      if (!button) return;
      inventoryPage=Number(button.dataset.inventoryPage);
      hideItemDetail();
      renderInventoryGrid(rows,emptyKnown,saddleGroups);
      box.querySelector('[data-inventory-page][aria-pressed=true]').focus();
    };
    $('expanded-pages').onchange=async event=>{
      const value=Number(event.target.value);
      try {
        await change(db=>{
          db.inventoryExpandedPages||={};
          db.inventoryExpandedPages[category]=value;
        });
        hideItemDetail();
        overview();
        if (activeCategory===category) $('expanded-pages')?.focus();
      } catch(error) {$('sync-status').textContent=error.message;}
    };
    void loadGridIcons(panel,ids);
    return true;
  }
  function overview() {
    const saved=read();
    const tracked=saved.trackedRoles||[];
    const roster=new Map((snapshot?.players||[]).map(p=>[p.id,p]));
    const currentId=liveRoster?.characterId;
    const currentPlayer=currentId && {...roster.get(currentId),id:currentId,character:liveRoster.characterName};
    const removed=saved.removedRoles||{};
    const visible=tracked.filter(p=>!removed[p.id]).map(stored=>
      stored.id===currentId?{...stored,...currentPlayer}:roster.get(stored.id)||stored);
    const synced=new Set([...Object.keys(saved.syncedRoles||{}),...Object.keys(saved.liveItemInventories||{}),
      ...Object.keys(saved.liveRetainerRosters||{})]);
    for (const id of synced) {
      if (removed[id] || visible.some(p=>p.id===id) || id===currentId) continue;
      visible.push(roster.get(id)||saved.gameIndexArchive?.[id]?.player||saved.syncedRoles?.[id]||
        {id,character:saved.liveRetainerRosters?.[id]?.characterName||'已同步角色'});
    }
    const shownCurrentId=currentPlayer&&!removed[currentId]?currentId:null;
    if (shownCurrentId && !visible.some(p=>p.id===shownCurrentId)) visible.unshift(currentPlayer);
    roleOptions=new Map(Object.values(removed).map(p=>[p.id,p]));
    for (const p of roster.values()) if (!tracked.some(t=>t.id===p.id)) roleOptions.set(p.id,p);
    const available=[...roleOptions.values()];
    const label=p=>[p.world,p.character].filter(Boolean).join(' · ');
    const options=[['',available.length?'选择角色添加':snapshot?'暂无可添加角色':'等待读取角色'],
      ...available.sort((a,b)=>label(a).localeCompare(label(b),'zh-CN')).map(p=>[p.id,label(p)])];
    const roleSelect=$('role');
    if (roleSelect.options.length!==options.length || options.some(([id,title],i)=>roleSelect.options[i].value!==id || roleSelect.options[i].text!==title)) {
      roleSelect.replaceChildren(...options.map(([id,title])=>new Option(title,id)));
    }
    $('role').disabled=!available.length;
    if (!visible.some(p=>p.id===activeRole)) {
      activeRole=shownCurrentId||visible[0]?.id;
      activeCategory=activeRetainer=null;
      roleChosen=false;
      retainerChosen=false;
    }
    if (shownCurrentId && !roleChosen && autoShownRole!==shownCurrentId) {
      activeRole=autoShownRole=shownCurrentId;
      inventoryPage=0;
      activeCategory=liveRoster.state==='ready'?'雇员':'物品';
      activeRetainer=null;
      retainerChosen=false;
    }
    updateMarkup($('characters'),visible.map(p=>{
      const current=p.id===currentId?'<span class="ai-current-role" role="img" aria-label="当前登录" title="当前登录"></span>':'';
      return `<span class="ai-character"><button type="button" class="btn secondary" data-role="${esc(p.id)}"><span>${esc(label(p))}</span>${current}</button><button type="button" class="btn secondary ai-remove-role" data-remove-role="${esc(p.id)}" data-role-name="${esc(p.character)}" data-role-world="${esc(p.world||'')}" aria-label="移除 ${esc(label(p))}" title="移除 ${esc(label(p))}">×</button></span>`;
    }).join(''));
    setPressed($('characters'),'data-role',activeRole);
    $('inventory').hidden=!activeRole;
    if (!activeRole) {hideItemDetail();return;}
    const {player,archived,rows:indexedRows}=getRoleIndex(saved,activeRole);
    activeCategory||=categories.find(c=>indexedRows.some(r=>categoryOf(r.location)===c))||categories[0];
    updateMarkup($('categories'),categories.map(c=>`<button type="button" class="btn secondary" data-category="${c}">${c}</button>`).join(''));
    setPressed($('categories'),'data-category',activeCategory);
    const itemState=$('item-status');
    itemState.textContent='';
    const liveInventory=activeRole===currentId?liveRoster?.inventory:null;
    const savedInventory=saved.liveItemInventories?.[activeRole];
    const {roster:gameRoster,saddles,retainerStocks,sources}=resolveRoleStock(saved,activeRole,player,indexedRows,liveRoster,liveAt);
    const rows=Object.values(sources).flatMap(stock=>stock.rows.map(row=>({...row,
      name:itemNamesById?.get(row.itemId)||('物品 '+row.itemId)})));
    inventoryTotals=new Map();
    for (const {itemId,quantity} of rows) inventoryTotals.set(itemId,(inventoryTotals.get(itemId)||0)+quantity);
    const shownTotal=hovered && $('item-tooltip').querySelector('[data-item-total]');
    if (shownTotal) shownTotal.textContent=itemTotal(Number(hovered.dataset.itemIcon));
    const saddleGroups=[];
    let saddleKnown=false;
    if (activeCategory==='陆行鸟囊') {
      const status=[];
      for (const [index,stock] of saddles.entries()) {
        if (index===0 || stock.loaded || stock.rows.length) saddleGroups.push(stock.label);
        if (!stock.live && stock.at && saddleGroups.includes(stock.label)) status.push(stock.label+' · 上次同步 '+new Date(stock.at).toLocaleString('zh-CN'));
      }
      saddleKnown=sources.saddle.complete;
      itemState.textContent=status.join('  ');
    }
    const inventoryKey=activeCategory==='物品'?'bags':activeCategory==='部队箱'?'company':null;
    const gameStock=inventoryKey ? savedInventory?.[inventoryKey] : null;
    if (gameStock && !liveInventory?.[inventoryKey]) itemState.textContent='上次同步 · '+new Date(gameStock.at).toLocaleString('zh-CN');
    const retainerPanel=$('retainers');
    retainerPanel.hidden=activeCategory!=='雇员';
    let selectedRetainerStock;
    if (activeCategory==='雇员') {
      const confirmed=previewRetainerNames[activeRole]||{};
      const current=liveRoster?.state==='ready' && liveRoster.characterId===activeRole && liveRoster.at===gameRoster?.at;
      const named=gameRoster ? gameRoster.retainers : [...retainerStocks.keys()].map(id=>({id,name:confirmed[id]}))
        .filter(retainer=>retainer.name && /^[\p{L}]/u.test(retainer.name));
      if (!named.some(retainer=>retainer.id===activeRetainer)) { activeRetainer=null; retainerChosen=false; }
      if (!retainerChosen && current && liveRoster.retainerInventory?.id && activeRetainer!==liveRoster.retainerInventory.id) {
        activeRetainer=liveRoster.retainerInventory.id;
        inventoryPage=0;
      }
      const buttons=named.map(({id,name})=>
        `<button type="button" class="btn secondary" data-retainer="${esc(id)}">${esc(name)}</button>`
      ).join('');
      const time=player?.inventoryAt ? (archived?'已保存的库存索引 · ':'该角色游戏库存索引更新于 ')+new Date(player.inventoryAt).toLocaleString('zh-CN') : '';
      const summary=gameRoster
        ? (current?'当前游戏名单':'上次同步名单')+' · '+new Date(gameRoster.at).toLocaleString('zh-CN')
        : rosterStates[liveRoster?.state];
      const status=[summary,time].filter(Boolean).join(' · ');
      updateMarkup(retainerPanel,buttons+(status?`<p class="sub">${esc(status)}</p>`:''));
      setPressed(retainerPanel,'data-retainer',activeRetainer);
      if (gameRoster && !named.length) {
        showInventoryMessage(current?'游戏内名单为空。':'上次同步时没有雇员。');
        return;
      }
      if (!activeRetainer) {
        showInventoryMessage(named.length?'请选择雇员查看道具。':!snapshot&&!archived?'等待读取库存':'当前数据没有可核实的雇员名单。');
        return;
      }
      selectedRetainerStock=retainerStocks.get(activeRetainer);
      if (selectedRetainerStock?.live) itemState.textContent='游戏内 · 实时同步';
      else if (selectedRetainerStock?.at) itemState.textContent='上次同步 · '+new Date(selectedRetainerStock.at).toLocaleString('zh-CN');
    }
    const visibleRows=rows.filter(row=>categoryOf(row.location)===activeCategory &&
      (activeCategory!=='雇员' || retainerId(row.location)===activeRetainer));
    const emptyKnown=inventoryKey ? Boolean(gameStock || (activeRole===currentId && liveRoster?.inventory?.[inventoryKey]))
      : activeCategory==='雇员' ? Boolean(selectedRetainerStock?.complete) : saddleKnown;
    if (renderInventoryGrid(visibleRows,emptyKnown,saddleGroups)) return;
    const items=new Map();
    for (const row of visibleRows) {
      const key=keyOf(row.itemId,row.quality,row.location);
      if (!items.has(key)) items.set(key,{...row,quantity:0});
      items.get(key).quantity+=row.quantity;
    }
    const ordered=[...items.values()];
    if (ordered.length) itemState.textContent=[itemState.textContent,'此记录未保存格位'].filter(Boolean).join(' · ');
    if (!ordered.length) {
      if (activeCategory==='雇员') {
        showInventoryMessage('请在游戏内打开这名雇员的物品栏进行同步。');
        return;
      }
      if (inventoryKey) {
        const checked=gameStock || (activeRole===currentId && liveRoster?.inventory?.[inventoryKey]);
        showInventoryMessage(checked?'这一栏没有物品。':inventoryKey==='company'
          ? '请在游戏内打开部队储物柜。暂未取得可核实的部队箱物品。'
          : '登录此角色后同步随身物品。');
        return;
      }
      showInventoryMessage(!snapshot&&!archived?'等待读取库存':'此角色暂无'+activeCategory+'道具记录');
      return;
    }
    hideItemDetail();
    $('items').innerHTML=`<table class="ledger"><thead><tr><th>道具</th><th>品质</th><th>数量</th><th>存放位置</th></tr></thead><tbody>${ordered.map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(r.quality)}</td><td>${r.quantity.toLocaleString()}</td><td>${esc(activeCategory==='雇员'?r.location.split(' · ')[0]:r.location)}</td></tr>`).join('')}</tbody></table>`;
  }
  function open(root, options={}) {
    if (host===root && root.childElementCount) {
      if (desktop) {updateAccountPage();startInventorySync();}
      return;
    }
    host=root;
    previewRetainerNames=options.retainerNames||{};
    marketSnapshot=options.marketSnapshot;
    if (!desktop) {
      host.innerHTML='<div class="header"><h1>账号道具数量</h1></div><p class="sub">游戏库存同步和装备核对需要 GilFate Windows 客户端。</p><a class="btn secondary ai-download" href="https://github.com/392590748wanf-source/logfate/releases/latest" target="_blank" rel="noopener noreferrer">下载 Windows 客户端</a>';
      return;
    }
    host.innerHTML=`<header class="ai-heading"><h1>账号道具数量</h1><p id="ai-profiles" class="sub" role="status" hidden></p></header>
    <div class="ai-sync-controls"><span id="ai-sync-label">游戏库存同步</span><button id="ai-sync-toggle" type="button" role="switch" aria-labelledby="ai-sync-label" aria-checked="false" class="btn secondary" disabled>读取设置中…</button><button id="ai-sync-about" type="button" class="btn secondary">使用说明</button></div>
    <p id="ai-sync-error" class="status" role="alert" hidden></p>
    <dialog id="ai-sync-agreement" aria-labelledby="ai-agreement-title"><div class="modal"><h2 id="ai-agreement-title">游戏库存同步说明</h2><p>本功能为非官方辅助工具，用于在本机读取游戏客户端已加载的角色和库存，以及游戏保存的本地库存索引，供查看和核对使用。本功能不会修改游戏数据，也不会代替你操作游戏。库存快照保存在本机。查询市场价格或物品资料时，仅向对应服务发送查询所需的物品编号。</p><p>请在开启前自行了解并遵守游戏服务协议及运营方规则。是否开启由你决定，因使用本功能产生的账号风险由你自行承担。你可以随时关闭同步。</p><div class="modal-actions"><button id="ai-sync-cancel" class="btn secondary" type="button" autofocus>取消</button><button id="ai-sync-confirm" type="button" class="btn">了解并开启</button></div></div></dialog>
    <div id="ai-sync-content" hidden>
    <p class="sub" id="ai-sync-status" role="status"></p>
    <section class="ai-panel ai-role-card"><div class="ai-tools"><label class="ai-control">添加角色 <select id="ai-role"></select></label></div>
    <div id="ai-characters" class="ai-tools" aria-label="已添加角色"></div></section>
    <section id="ai-inventory" class="ai-panel ai-inventory-card" hidden><div class="ai-tools" id="ai-categories" aria-label="库存分类"></div><div class="ai-tools" id="ai-retainers" aria-label="当前角色的雇员" hidden></div><p id="ai-item-status" class="sub"></p><div class="table-wrap" id="ai-items"></div></section><div id="ai-item-tooltip" role="tooltip" hidden></div></div>`;
    const agreement=$('sync-agreement');
    const showAgreement=()=>{
      $('sync-confirm').hidden=syncEnabled;
      $('sync-cancel').textContent=syncEnabled?'关闭':'取消';
      agreement.showModal();
    };
    $('sync-toggle').onclick=()=>{ if (syncEnabled) void changeSyncEnabled(false); else showAgreement(); };
    $('sync-about').onclick=showAgreement;
    $('sync-cancel').onclick=()=>agreement.close();
    $('sync-confirm').onclick=()=>{agreement.close();void changeSyncEnabled(true);};
    $('item-tooltip').onpointerenter=()=>clearTimeout(tooltipCloseTimer);
    $('item-tooltip').onpointerleave=scheduleItemDetailClose;
    activeRetainer=null;retainerChosen=false;inventoryPage=0;autoShownRole=null;
    showProfiles();
    $('role').onchange=async e=>{
      const player=roleOptions.get(e.target.value);
      if (!player) return;
      try {
        await change(db=>{
          db.trackedRoles||=[];
          if (db.removedRoles) delete db.removedRoles[player.id];
          if (!db.trackedRoles.some(p=>p.id===player.id)) db.trackedRoles.push({id:player.id,character:player.character,world:player.world});
        });
        await rememberIndex(snapshot,[player.id]);
        activeRole=player.id;activeCategory=null;inventoryPage=0;activeRetainer=null;retainerChosen=false;roleChosen=true;publishInventory();
      } catch(error) { $('sync-status').textContent=error.message; }
    };
    $('characters').onclick=async e=>{
      const remove=e.target.closest('[data-remove-role]');
      if (remove) {
        const {removeRole:id,roleName:character,roleWorld:world}=remove.dataset;
        try {
          await change(db=>{
            db.trackedRoles=(db.trackedRoles||[]).filter(p=>p.id!==id);
            db.removedRoles||={};
            db.removedRoles[id]={id,character,world};
            if (db.equipmentStockCheck) {
              const previous=db.equipmentStockCheck;
              const next=equipmentStockSettings(db);
              if (previous.companyRoleId===id) next.sources=next.sources.filter(source=>source!=='company');
              db.equipmentStockCheck=next;
            }
          });
          publishInventory();
          $('role').focus();
        } catch(error) { $('sync-status').textContent=error.message; }
        return;
      }
      const button=e.target.closest('[data-role]');
      if (button) {
        activeRole=button.dataset.role;inventoryPage=0;
        activeCategory=liveRoster?.characterId===activeRole?(liveRoster.state==='ready'?'雇员':'物品'):null;
        activeRetainer=null;retainerChosen=false;roleChosen=true;overview();
      }
    };
    $('categories').onclick=e=>{
      const button=e.target.closest('[data-category]');
      if (button) {activeCategory=button.dataset.category;activeRetainer=null;retainerChosen=false;inventoryPage=0;overview();}
    };
    $('retainers').onclick=e=>{
      const button=e.target.closest('[data-retainer]');
      if (button) {activeRetainer=button.dataset.retainer;retainerChosen=true;inventoryPage=0;overview();}
    };
    updateAccountPage();startInventorySync();
  }
  if (desktop) {
    void bridge.getInventorySyncStatus().then(status=>{
      syncStatusReady=true;
      applySyncEnabled(status.enabled===true);
    }).catch(()=>{
      syncError='无法读取游戏库存同步设置。';
      showSyncControls();
    });
  }
})();
