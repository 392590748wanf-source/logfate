'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

// ITEMFDR contains the game's item-search cache. The character's four live bag pages
// are not serialized here. Only read the two container formats verified on CN files.
function parseIndex(file, hex, order) {
  const invalid = () => { throw Error('物品索引格式未识别'); };
  if (file.length < 32 || file.readUInt16LE(0) !== 8 || ![202,203].includes(file.readUInt16LE(2))) invalid();
  const length = file.readUInt32LE(8);
  if (length < 12 || length > file.length-16) invalid();
  const data = Buffer.from(file.subarray(16,16+length));
  for (let i=0; i<data.length; i++) data[i] ^= 0x73;
  const id = BigInt('0x'+hex).toString();
  if (data[0] !== 0x8c || data[1] !== 67 || data.readUInt16LE(2) !== 8 || data.readBigUInt64LE(4).toString() !== id) invalid();
  const rows=[];
  function add(raw,quantity,location,position) {
    if (!raw && !quantity) return;
    if (!raw || !quantity) invalid();
    const quality=raw>=1000000?'HQ':raw>=500000?'收藏品':'NQ';
    const itemId=raw%500000;
    if (!itemId || raw>=1500000) invalid();
    rows.push({id,itemId,quality,location,quantity,position});
  }
  let section='', retainers=null, seenBag=false;
  const visited=new Set();
  for (let pos=12; pos<data.length;) {
    if (data.length-pos<3) invalid();
    const tag=String.fromCharCode(data[pos]), size=data.readUInt16LE(pos+1);
    pos+=3;
    if (pos+size>data.length) invalid();
    const field=data.subarray(pos,pos+size);
    pos+=size;
    if (['R','B','M','A'].includes(tag)) {
      section=tag;
      if (['R','B'].includes(tag) && (size!==2 || field.readUInt16LE()!==200)) invalid();
    } else if (section==='R' && tag==='N' && size===4) {
      retainers=field.readUInt32LE();
    } else if (section==='R' && tag==='I' && size===1152) {
      const retainer=field.readBigUInt64LE().toString(16).toUpperCase();
      if (visited.has(retainer)) invalid();
      visited.add(retainer);
      const positions=order?.retainers.get(retainer);
      for (let i=0;i<175;i++) add(field.readUInt32LE(64+i*4),field.readUInt16LE(764+i*2),'雇员背包 · '+retainer,positions?.get(i));
    } else if (section==='B' && tag==='I' && size===840 && !seenBag) {
      seenBag=true;
      // The item-search cache already stores both saddlebags in display order.
      for (let i=0;i<140;i++) {
        add(field.readUInt32LE(i*4),field.readUInt16LE(560+i*2),i<70?'陆行鸟鞍囊':'额外陆行鸟鞍囊',i%70);
      }
    } else if (section==='R' || section==='B') invalid();
  }
  if (!seenBag || visited.size!==retainers) invalid();
  return {rows,retainers:[...visited]};
}

function lastCharacter(cfg) {
  const value = key => {
    const match=cfg.match(new RegExp('^\\s*'+key+'[ \\t]+(-?\\d+)\\s*$','m'));
    if (!match) return null;
    const n=BigInt(match[1]);
    return n>=-2147483648n && n<=4294967295n ? BigInt.asUintN(32,n) : null;
  };
  const lo=value('LastLogin0'),hi=value('LastLogin1');
  if (lo===null || hi===null) return null;
  return ((hi<<32n)|lo).toString(16).toUpperCase().padStart(16,'0');
}

async function readGameIndex(roots, previous, signal) {
  const files=new Map(), last=new Set();
  let skipped=0;
  for (const root of roots) {
    signal?.throwIfAborted();
    let entries;
    try { entries=await fs.readdir(root,{withFileTypes:true}); }
    catch (e) { if (!['ENOENT','ENOTDIR'].includes(e.code)) skipped++; continue; }
    let lastId;
    try { lastId=lastCharacter(await fs.readFile(path.join(root,'FFXIV.cfg'),{encoding:'utf8',signal})); } catch { /* optional */ }
    for (const entry of entries) {
      signal?.throwIfAborted();
      const match=/^FFXIV_CHR([0-9a-f]{16})$/i.exec(entry.name);
      if (!entry.isDirectory() || !match) continue;
      const hex=match[1].toUpperCase();
      if (hex===lastId) last.add(hex);
      const filename=path.join(root,entry.name,'ITEMFDR.DAT');
      try {
        const stat=await fs.stat(filename);
        signal?.throwIfAborted();
        if (!stat.isFile() || !stat.size || stat.size>2*1024*1024) { skipped++; continue; }
        if (!files.has(hex) || stat.mtimeMs>files.get(hex).stat.mtimeMs) {
          const orderPath=path.join(path.dirname(filename),'ITEMODR.DAT');
          const orderStat=await fs.stat(orderPath).catch(()=>null);
          files.set(hex,{hex,filename,stat,orderPath,orderStat});
        }
      } catch (e) { if (e.code!=='ENOENT') skipped++; }
    }
  }
  if (!files.size) throw Error('尚未找到可读取的游戏物品索引。');
  const ordered=[...files.values()].sort((a,b)=>a.hex.localeCompare(b.hex));
  signal?.throwIfAborted();
  const names=await require('./game-character-names.cjs').readRoster(roots,signal);
  const key=JSON.stringify([ordered.map(f=>names.get(f.hex)),ordered.map(f=>[f.filename,f.stat.size,f.stat.mtimeMs,f.stat.ctimeMs,f.orderStat?.mtimeMs,f.orderStat?.size]),[...last].sort(),skipped]);
  if (key===previous) return {unchanged:true};
  const rows=[], players=[];
  let at=0;
  for (const {hex,filename,stat,orderPath,orderStat} of ordered) {
    signal?.throwIfAborted();
    try {
      const data=await fs.readFile(filename,{signal});
      signal?.throwIfAborted();
      const after=await fs.stat(filename);
      if (data.length!==stat.size || after.mtimeMs!==stat.mtimeMs || after.ctimeMs!==stat.ctimeMs) throw Error('更新中');
      let order;
      if (orderStat?.isFile() && orderStat.size<=1024*1024) {
        try { order=require('./game-item-order.cjs').parseItemOrder(await fs.readFile(orderPath,{signal})); }
        catch { /* Old or unreadable order files cannot supply verified grid positions. */ }
      }
      const items=parseIndex(data,hex,order);
      rows.push(...items.rows);
      const label=names.get(hex);
      players.push({inventoryAt:stat.mtimeMs,retainers:items.retainers,id:BigInt('0x'+hex).toString(),character:label?.character||('角色 '+hex),world:label?.world||'归属服待核验'});
      at=Math.max(at,stat.mtimeMs);
    } catch { skipped++; }
  }
  signal?.throwIfAborted();
  if (!players.length) throw Error('游戏物品索引暂时无法读取，稍后将自动重试。');
  const lastHex=last.size===1?[...last][0]:null;
  const lastName=names.get(lastHex);
  return {rows,players,key:skipped ? null : key,at,skipped,lastCharacter:lastName?[lastName.world,lastName.character].join(' · '):lastHex};
}
module.exports={parseIndex,lastCharacter,readGameIndex};
