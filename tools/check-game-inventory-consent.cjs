const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createInventoryService } = require('../electron/game-inventory-service.cjs');
const profiles = require('../electron/game-profiles.cjs');
const index = require('../electron/game-item-index.cjs');
const retainers = require('../electron/game-live-retainers.cjs');

(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gilfate-inventory-consent-'));
  const filename = path.join(directory, 'game-inventory-sync.json');
  const makeService = () => createInventoryService(() => filename, () => directory);
  const calls = [];
  let resolveIndex, activeIndex, activeRetainers;
  profiles.detectProfiles = async (_documents, roots, signal) => {
    calls.push('profiles');
    assert.equal(signal.aborted, false);
    roots.add(directory);
    return { count: 1 };
  };
  index.readGameIndex = async (roots, key, signal) => {
    calls.push(key);
    assert.ok(roots.has(directory));
    activeIndex = signal;
    if (key === 'pending') return new Promise(resolve => { resolveIndex = resolve; });
    return { players: ['fixture'] };
  };
  retainers.readLiveRetainers = signal => {
    calls.push('retainers');
    activeRetainers = signal;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  try {
    const service = makeService();
    assert.deepEqual(await service.status(), { enabled: false });
    await assert.rejects(service.profiles(), /未开启/);
    await assert.rejects(service.index('game'), /未开启/);
    await assert.rejects(service.retainers(), /未开启/);
    assert.deepEqual(calls, []);

    assert.deepEqual(await service.setEnabled(true), { enabled: true });
    assert.deepEqual(await makeService().status(), { enabled: true });
    assert.deepEqual(await service.index('game', 'snapshot'), { players: ['fixture'] });
    const lateIndex = assert.rejects(service.index('game', 'pending'), { name: 'AbortError' });
    const lateRetainers = assert.rejects(service.retainers(), { name: 'AbortError' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(await service.setEnabled(false), { enabled: false });
    assert.equal(activeIndex.aborted, true);
    assert.equal(activeRetainers.aborted, true);
    resolveIndex({ players: ['late result'] });
    await Promise.all([lateIndex, lateRetainers]);
    assert.deepEqual(await makeService().status(), { enabled: false });
    await assert.rejects(service.index('game'), /未开启/);
    assert.deepEqual(calls, ['profiles', 'snapshot', 'retainers', 'pending']);
    await fs.writeFile(filename, '{"enabled":true}');
    assert.deepEqual(await makeService().status(), { enabled: false });
    console.log('Game inventory starts disabled, rejects unauthorized reads, aborts active reads and preserves local consent across restart.');
  } finally {
    await fs.rm(filename, { force: true });
    await fs.rmdir(directory);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
