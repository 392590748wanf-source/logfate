'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function createInventoryService(settingsPath, documentsPath) {
  let initialized, session;
  let settingsWrites = Promise.resolve();

  const startSession = () => ({ controller: new AbortController(), roots: new Set(), profiles: null, nextScan: 0 });
  const initialize = () => initialized ||= fs.readFile(settingsPath(), 'utf8').then(raw => {
    const settings = JSON.parse(raw);
    if (settings?.version === 1 && settings.enabled === true) session = startSession();
  }).catch(() => {});

  async function status() {
    await initialize();
    return { enabled: Boolean(session) };
  }

  function setEnabled(enabled) {
    if (typeof enabled !== 'boolean') throw Error('无效的游戏库存同步设置。');
    const change = settingsWrites.then(async () => {
      await initialize();
      if (!enabled) {
        session?.controller.abort();
        session = null;
      }
      const filename = settingsPath();
      const temporary = `${filename}.${randomUUID()}.tmp`;
      try {
        await fs.mkdir(path.dirname(filename), { recursive: true });
        await fs.writeFile(temporary, JSON.stringify({ version: 1, enabled }), { flag: 'wx' });
        await fs.rename(temporary, filename);
      } catch {
        await fs.rm(temporary, { force: true }).catch(() => {});
        return { enabled: Boolean(session), error: '无法保存游戏库存同步设置，请检查客户端数据目录。' };
      }
      if (enabled && !session) session = startSession();
      return { enabled };
    });
    settingsWrites = change.catch(() => {});
    return change;
  }

  async function read(run) {
    await initialize();
    const active = session;
    if (!active) throw Error('游戏库存同步未开启。');
    const signal = active.controller.signal;
    const result = await run(active, signal);
    signal.throwIfAborted();
    return result;
  }

  function profiles(active, signal) {
    if (!active.profiles || Date.now() >= active.nextScan) {
      active.nextScan = Date.now() + 30000;
      active.profiles = require('./game-profiles.cjs').detectProfiles(documentsPath(), active.roots, signal)
        .catch(() => {
          signal.throwIfAborted();
          return { count: null, incomplete: true, running: null };
        });
    }
    return active.profiles;
  }

  return {
    status, setEnabled,
    profiles: () => read(profiles),
    retainers: () => read((_active, signal) => require('./game-live-retainers.cjs').readLiveRetainers(signal)),
    index: (source, previous) => read(async (active, signal) => {
      if (source !== 'game') return { error: '未知库存来源。' };
      try {
        await profiles(active, signal);
        signal.throwIfAborted();
        return await require('./game-item-index.cjs').readGameIndex(active.roots, previous, signal);
      } catch (error) {
        signal.throwIfAborted();
        return { error: error.message };
      }
    })
  };
}

module.exports = { createInventoryService };
