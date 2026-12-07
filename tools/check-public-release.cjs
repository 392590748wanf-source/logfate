const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');

const privateNames = /(?:^|\/)(?:account-items\.js|inventory-sources\.js|read-retainer-roster\.ps1|game-(?:inventory[^/]*|profiles|character-names|item-index|item-order|live-retainers)\.cjs|inventory-preview[^/]*|private-client-build\.cjs|game-inventory-sync\.json|\.pnpm-store|\.cache)(?:$|\/)/i;
const privateCode = /account-items[:.#'"\s]|equipment-stock-(?:settings|details|row)|getInventorySyncStatus|setInventorySyncEnabled|readAccountInventory|账号道具数量|游戏库存设置/;
const inspectable = /\.(?:html|js|cjs|mjs|css|ps1)$/i;

function inspectFile(relative, read) {
  const normalized = relative.replaceAll('\\', '/');
  assert.ok(!privateNames.test(normalized), `公开产物包含私人文件 ${relative}`);
  if (inspectable.test(normalized) && !normalized.includes('/node_modules/') && !normalized.startsWith('node_modules/')) {
    assert.ok(!privateCode.test(read().toString('utf8')), `公开产物仍包含游戏库存入口或接口 ${relative}`);
  }
}

function inspectDirectory(root) {
  assert.ok(fs.statSync(root).isDirectory());
  for (const entry of fs.readdirSync(root, { withFileTypes: true, recursive: true })) {
    const absolute = path.join(entry.parentPath, entry.name);
    inspectFile(path.relative(root, absolute), () => entry.isFile() ? fs.readFileSync(absolute) : Buffer.alloc(0));
  }
}

function inspectWindows(root) {
  const fromBuilder = createRequire(require.resolve('electron-builder/package.json'));
  const fromPackager = createRequire(fromBuilder.resolve('app-builder-lib/package.json'));
  const asar = fromPackager('@electron/asar');
  const resources = path.join(root, 'win-unpacked', 'resources');
  const archive = path.join(resources, 'app.asar');
  inspectDirectory(resources);
  for (const entry of asar.listPackage(archive, { isPack: false })) {
    const relative = entry.replace(/^[/\\]/, '');
    inspectFile(relative, () => {
      const stat = asar.statFile(archive, relative, false);
      return stat.size && !stat.link ? asar.extractFile(archive, relative) : Buffer.alloc(0);
    });
  }
  const metadata = JSON.parse(asar.extractFile(archive, 'package.json'));
  const installer = `GilFate-Setup-${metadata.version}.exe`;
  const binary = fs.readFileSync(path.join(root, installer));
  const manifest = fs.readFileSync(path.join(root, 'latest.yml'), 'utf8');
  assert.ok(!metadata.gilfatePrivate);
  assert.equal(binary.subarray(0, 2).toString(), 'MZ');
  assert.equal(manifest.match(/^version: (.+)$/m)?.[1], metadata.version);
  assert.equal(manifest.match(/^path: (.+)$/m)?.[1], installer);
  assert.equal(manifest.match(/^sha512: (.+)$/m)?.[1], createHash('sha512').update(binary).digest('base64'));
}

module.exports = { inspectDirectory };

if (require.main === module) {
  const [kind, root] = process.argv.slice(2);
  assert.ok(root && (kind === 'web' || kind === 'windows'), '用法：check-public-release.cjs web|windows 产物目录');
  (kind === 'web' ? inspectDirectory : inspectWindows)(path.resolve(root));
  console.log(`GilFate 公开产物检查通过 (${kind})`);
}
