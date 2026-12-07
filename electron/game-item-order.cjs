'use strict';

function parseItemOrder(file) {
  if (file.length<23 || file.readUInt16LE(0)!==7) throw Error('未知的格位配置格式');
  const end=16+file.readUInt32LE(8);
  if (end>file.length || end<23) throw Error('格位配置不完整');
  const data=Buffer.from(file.subarray(16,end)).map(b=>b^0x73);
  let pos=1;
  function field(tag,size) {
    if (pos+size+2>data.length || data[pos]!==tag.charCodeAt(0) || data[pos+1]!==size) throw Error('格位配置字段无效');
    const value=data.subarray(pos+2,pos+2+size);
    pos+=2+size;
    return value;
  }
  function coordinates(pageSize,pageCount) {
    const count=field('n',4).readUInt32LE();
    if (count>200) throw Error('格位配置数量无效');
    const order=new Map();
    let valid=count===pageSize*pageCount;
    for (let visual=0;visual<count;visual++) {
      const item=field('i',4);
      const slot=item.readUInt16LE(), page=item.readUInt16LE(2), physical=page*pageSize+slot;
      if (slot>=pageSize || page>=pageCount || order.has(physical)) valid=false;
      order.set(physical,visual);
    }
    return valid?order:null;
  }
  if (data[0]!==0x8c) throw Error('格位配置头无效');
  field('V',4);
  // Skip the player inventory and armoury sort tables. Their lengths vary.
  while (data[pos]===0x6e) coordinates(0,0);
  const count=field('N',4).readUInt32LE();
  if (count>10) throw Error('雇员格位配置数量无效');
  const retainers=new Map();
  for (let index=0;index<count;index++) {
    const id=field('R',8).readBigUInt64LE().toString(16).toUpperCase();
    retainers.set(id,coordinates(25,7));
  }
  return {retainers};
}
module.exports={parseItemOrder};
