// main.js — StartPoint 主进程
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// 业务数据和 Electron 的缓存分开放：userData 归 Electron，data 归应用
const APPDATA = process.env.APPDATA || path.join(require('node:os').homedir(), 'AppData', 'Roaming');
app.setPath('userData', path.join(APPDATA, 'StartPoint', 'userdata'));
app.setPath('sessionData', path.join(APPDATA, 'StartPoint', 'userdata'));

// 程序以管理员权限运行（改 HKLM / 服务必须提权），而 Windows 上管理员 + Chromium
// 沙箱会让 renderer 进程直接 launch-failed（exitCode 18）→ 白屏。这里关掉沙箱。
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu-sandbox');

// 数据目录：打包后 app.asar 是只读文件，不能用 __dirname/../data，改用 userData 旁边
const DATA_DIR = app.isPackaged
  ? path.join(APPDATA, 'StartPoint', 'data')
  : path.join(__dirname, 'data');
process.env.STARTPOINT_DATA = DATA_DIR;

const { scanAll, verifySignatures, getPublisher } = require('./lib/scanner.js');
const { setEnabled, removeItem, readBackups, BACKUP_FILE } = require('./lib/actions.js');

let win = null;

// 启动日志：打包后没有控制台，靠这个看崩溃原因
const BOOT_LOG = path.join(require('node:os').tmpdir(), 'startpoint-boot.log');
function bootLog(msg) {
  try { fs.appendFileSync(BOOT_LOG, new Date().toISOString() + ' ' + msg + '\n'); } catch { /* ignore */ }
}
process.on('uncaughtException', (e) => bootLog('uncaughtException: ' + ((e && e.stack) || e)));
process.on('unhandledRejection', (e) => bootLog('unhandledRejection: ' + ((e && e.stack) || e)));

function createWindow() {
  win = new BrowserWindow({
    width: 1020,
    height: 720,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#0f141c',
    title: 'StartPoint',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => bootLog('did-fail-load ' + code + ' ' + desc + ' ' + url));
  win.webContents.on('render-process-gone', (_e, d) => bootLog('render-process-gone ' + JSON.stringify(d)));
  win.webContents.on('console-message', (_e, level, msg) => bootLog('console[' + level + ']: ' + msg));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
    .then(() => bootLog('loaded renderer ok'))
    .catch((e) => bootLog('loadFile failed: ' + ((e && e.stack) || e)));
}

app.whenReady().then(() => {
  bootLog('app ready; userData=' + app.getPath('userData') + ' exe=' + app.getPath('exe'));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  bootLog('window-all-closed');
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', () => bootLog('before-quit'));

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
    // 先用路径级扫描把列表吐出来（首屏不等签名）
    const res = await scanAll({ verify: false });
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
          ...b.item, id, enabled: false, restorable: true, backupId: b.id, oldValue: b.oldValue, sigKind: 'pending',
        });
      }
    } catch { /* 备份读不到不影响扫描 */ }

    // 后台验签（带缓存、并行），结果推给界面原地升级
    const paths = res.items.map((it) => it.path).filter(Boolean);
    if (paths.length) {
      setTimeout(() => {
        verifySignatures(paths).then((sigMap) => {
          const payload = {};
          for (const [p, s] of Object.entries(sigMap)) {
            payload[p] = { kind: s.kind, cn: s.cn, subject: s.subject };
          }
          if (win && !win.isDestroyed()) win.webContents.send('sigUpdate', payload);
        }).catch(() => { /* ignore */ });
      }, 60);
    }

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
    if (canceled || !filePath) return { ok: false, canceled: true };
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
