'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const userData = path.join(app.getPath('appData'), 'GilFate Client Preview');
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  process.env.GILFATE_CLIENT_PREVIEW = '1';
  let mainWindow;
  let timer;
  let restartPending = false;
  const watchers = [];

  app.on('browser-window-created', (_event, window) => {
    if (mainWindow) return;
    mainWindow = window;
    window.once('closed', () => { mainWindow = null; });
  });
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  function refresh(restart) {
    restartPending ||= restart;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (restartPending) {
        app.relaunch();
        app.quit();
      } else if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reloadIgnoringCache();
      }
    }, 300);
  }
  function watch(directory, recursive, onFile) {
    const watcher = fs.watch(directory, { recursive }, (_event, filename) => {
      if (filename) onFile(filename);
    });
    watcher.on('error', error => console.warn('实时预览无法监视文件：', directory, error.message));
    watchers.push(watcher);
  }

  watch(root, false, filename => {
    if (filename === 'package.json') refresh(true);
    else if (/\.(?:css|html|js|json)$/i.test(filename)) refresh(false);
  });
  watch(path.join(root, 'electron'), true, () => refresh(true));
  for (const directory of ['assets', 'data']) watch(path.join(root, directory), true, () => refresh(false));
  app.once('will-quit', () => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  });

  require('../electron/main.cjs');
}
