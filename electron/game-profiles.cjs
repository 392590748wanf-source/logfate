const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const run = promisify(execFile);

async function windowsLocations(signal) {
  const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = [
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
    "$games=@(Get-Process -Name 'ffxiv_dx11','ffxiv' -ErrorAction SilentlyContinue)",
    "$drives=@([IO.DriveInfo]::GetDrives() | Where-Object DriveType -eq Fixed | ForEach-Object Name)",
    '[pscustomobject]@{running=($games.Count -gt 0);paths=@($games | ForEach-Object Path | Where-Object {$_});drives=$drives} | ConvertTo-Json -Compress'
  ].join(';');
  const {stdout} = await run(exe,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:8000,signal});
  return JSON.parse(stdout.trim());
}

async function scanProfiles(roots, signal) {
  const ids = new Set();
  let found = false, incomplete = false;
  for (const root of new Set(roots)) {
    signal?.throwIfAborted();
    let entries;
    try { entries = await fs.readdir(root,{withFileTypes:true}); }
    catch (error) {
      if (!['ENOENT','ENOTDIR'].includes(error.code)) incomplete=true;
      continue;
    }
    signal?.throwIfAborted();
    found=true;
    for (const entry of entries) {
      const match=/^FFXIV_CHR([0-9a-f]{16})$/i.exec(entry.name);
      if (entry.isDirectory() && match) ids.add(match[1].toUpperCase());
    }
  }
  return {count:found ? ids.size : null,incomplete};
}

async function detectProfiles(documents, knownRoots, signal) {
  let locations={running:null,paths:[],drives:[]};
  if (process.platform==='win32') {
    try { locations=await windowsLocations(signal); } catch { /* Standard locations can still be checked. */ }
  }
  signal?.throwIfAborted();
  const suffix=path.join('My Games','FINAL FANTASY XIV - A Realm Reborn');
  knownRoots.add(path.join(documents,suffix));
  if (process.env['ProgramFiles(x86)']) knownRoots.add(path.join(process.env['ProgramFiles(x86)'],'上海数龙科技有限公司','最终幻想XIV','game',suffix));
  for (const exe of locations.paths) knownRoots.add(path.join(path.dirname(exe),suffix));
  for (const drive of locations.drives) knownRoots.add(path.join(drive,'WeGameApps','rail_apps','ffxiv(2000340)','game',suffix));
  return {...await scanProfiles(knownRoots,signal),running:locations.running};
}
module.exports={scanProfiles,detectProfiles};
