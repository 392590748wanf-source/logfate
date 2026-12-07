'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {worlds} = require('../inventory-sources.js');

function parseRoster(bytes) {
  const data=Buffer.from(bytes).map(b=>b^0x73);
  if (data[0]!==0x8c) return [];
  const records=[];
  let entry;
  for (let pos=1; pos<data.length;) {
    if (pos+3>data.length) return [];
    const tag=String.fromCharCode(data[pos]), size=data.readUInt16LE(pos+1);
    pos+=3;
    if (pos+size>data.length) return [];
    const value=data.subarray(pos,pos+size);
    pos+=size;
    if (tag==='N') {
      if (entry) records.push(entry);
      const name=value.subarray(0,-1).toString('utf8');
      entry={name:value.at(-1)===0 && /^[\p{L}\p{M}\p{N}·'’ -]{1,32}$/u.test(name)?name:'',parts:[]};
    } else if (entry && tag==='W' && size===2) {
      entry.worldId=value.readUInt16LE();
    } else if (entry && tag==='I') {
      entry.parts.push(value.at(-1)===0?value.subarray(0,-1).toString('latin1'):'');
    }
  }
  if (entry) records.push(entry);
  return records.filter(r=>r.name && r.worldId && r.parts.length===3 && r.parts.every((v,i)=>(i===0?/^[0-9a-f]{4}$/i:/^[0-9a-f]{6}$/i).test(v)))
    .map(r=>({hex:r.parts.join('').toUpperCase(),character:r.name,world:worlds[r.worldId]||('服务器 '+r.worldId)}));
}

async function readRoster(roots, signal) {
  const sources=[];
  for (const root of roots) {
    signal?.throwIfAborted();
    const dir=path.join(root,'cfgcopy');
    let entries;
    try { entries=await fs.readdir(dir,{withFileTypes:true}); } catch { continue; }
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (!entry.isFile() || !/^FFXIV_CFGCPY[0-9a-f]{16}\.dat(?:\.old)?$/i.test(entry.name)) continue;
      const file=path.join(dir,entry.name);
      try {
        const stat=await fs.stat(file);
        if (!stat.size || stat.size>1024*1024) continue;
        sources.push({backup:entry.name.toLowerCase().endsWith('.old'),time:stat.mtimeMs,rows:parseRoster(await fs.readFile(file,{signal}))});
      } catch { /* The game may be replacing this file. */ }
    }
  }
  signal?.throwIfAborted();
  sources.sort((a,b)=>Number(a.backup)-Number(b.backup)||b.time-a.time);
  const names=new Map();
  for (const source of sources) for (const row of source.rows) {
    if (!names.has(row.hex)) names.set(row.hex,row);
  }
  return names;
}
module.exports={readRoster,parseRoster};
