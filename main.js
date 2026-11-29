// main.js — StartPoint 主进程
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// 业务数据和 Electron 的缓存分开放：userData 归 Electron，data 归应用
const APPDATA = process.env.APPDATA || path.join(require('node:os').homedir(), 'AppData', 'Roaming');
app.setPath('userData', path.join(APPDATA, 'StartPoint', 'userdata'));
app.setPath('sessionData', path.join(APPDATA, 'StartPoint', 'userdata'));

const { scanAll, getPublisher } = require('./lib/scanner.js');
const { setEnabled, removeItem, readBackups, BACKUP_FILE } = require('./lib/actions.js');

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1020,
    height: 720,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#0f141c',
    title: 'StartPoint',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ── IPC ──
ipcMain.handle('isAdmin', async () => {
  try {
    require('node:child_process').execSync('net session', { stdio: 'ignore', windowsHide: true });
    return { admin: true };
  } catch {
    return { admin: false };
  }
});

ipcMain.handle('scan', async () => {
  try {
    const res = await scanAll();
    // 把「被禁用但还能恢复」的注册表项也列出来，方便一键恢复
    try {
      const { backups } = readBackups();
      const last = new Map();
      for (const b of backups) {
        if (!b.item || !b.item.id) continue;
        if (b.action === 'disable' || b.action === 'enable' || b.action === 'remove') last.set(b.item.id, b);
      }
      for (const [id, b] of last) {
        if (b.action !== 'disable' || !b.oldValue || b.type !== 'run') continue;
        if (res.items.some((it) => it.id === id)) continue;
        res.items.push({
          ...b.item, id, enabled: false, restorable: true, backupId: b.id, oldValue: b.oldValue,
        });
      }
    } catch { /* 备份读不到不影响扫描 */ }
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('publisher', async (_e, filePath) => {
  const pub = await getPublisher(filePath);
  return { ok: true, publisher: pub };
});

ipcMain.handle('setEnabled', async (_e, item, enabled) => {
  try {
    const r = await setEnabled(item, enabled);
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('remove', async (_e, item) => {
  try {
    const r = await removeItem(item);
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('openLocation', async (_e, item) => {
  try {
    const p = item.path || item.command;
    if (!p) return { ok: false, error: '没有路径' };
    if (fs.existsSync(p)) {
      shell.showItemInFolder(p);
    } else if (p.includes('\\')) {
      const dir = path.dirname(p);
      if (fs.existsSync(dir)) shell.openPath(dir);
      else return { ok: false, error: '路径不存在: ' + p };
    } else {
      return { ok: false, error: '路径不存在: ' + p };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('openTaskScheduler', async () => {
  try { await shell.openPath('C:\\Windows\\System32\\taskschd.msc'); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('openServices', async () => {
  try { await shell.openPath('C:\\Windows\\System32\\services.msc'); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('backups', async () => readBackups());

ipcMain.handle('export', async (_e, items) => {
  try {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: '导出启动项报告',
      defaultPath: path.join(app.getPath('desktop'), `startpoint-${new Date().toISOString().slice(0, 10)}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }, { name: '文本', extensions: ['txt'] }],
    });
    if (canceled || !filePath) return { ok: false, error: '已取消' };
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.txt') {
      const lines = items.map((i) => `[${i.type}] ${i.enabled ? 'ON ' : 'OFF'} ${i.name} — ${i.publisher || '未知发布者'} — ${i.command}`);
      fs.writeFileSync(filePath, lines.join('\r\n'), 'utf8');
    } else {
      fs.writeFileSync(filePath, JSON.stringify({ exportedAt: new Date().toISOString(), items }, null, 2), 'utf8');
    }
    return { ok: true, filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('backupPath', async () => BACKUP_FILE);
