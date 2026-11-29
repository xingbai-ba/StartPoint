// actions.js — 禁用 / 启用 / 删除启动项，全部先备份再动手
// 备份落在 %APPDATA%\StartPoint\backups.json，可一键恢复

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

// 数据放在可写目录：开发版用项目下的 data/，打包版由 main.js 通过环境变量指到 AppData
const APP_DIR = process.env.STARTPOINT_DATA || path.join(__dirname, '..', 'data');
const BACKUP_FILE = path.join(APP_DIR, 'backups.json');

const PS = 'powershell.exe';
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];

function ensureDir() {
  fs.mkdirSync(APP_DIR, { recursive: true });
}

function runPs(command, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    execFile(PS, [...PS_ARGS, command], {
      encoding: 'buffer', windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).slice(0, 400)));
      resolve(Buffer.from(stdout));
    });
  });
}

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

function readBackups() {
  try {
    return JSON.parse(fs.readFileSync(BACKUP_FILE, 'utf8'));
  } catch {
    return { backups: [] };
  }
}

function writeBackups(data) {
  ensureDir();
  fs.writeFileSync(BACKUP_FILE, JSON.stringify(data, null, 2), 'utf8');
}

/** 记录一条操作前的状态，返回备份 id */
function recordBackup(entry) {
  const data = readBackups();
  const rec = { id: Date.now() + '-' + Math.random().toString(16).slice(2, 8), ts: Date.now(), ...entry };
  data.backups.push(rec);
  // 只留最近 500 条
  if (data.backups.length > 500) data.backups = data.backups.slice(-500);
  writeBackups(data);
  return rec.id;
}

function hivePath(item) {
  const hive = item.scope === 'HKLM' ? 'HKLM:' : item.scope === 'HKLM32' ? 'HKLM:' : 'HKCU:';
  const key = item.scope === 'HKLM32'
    ? 'Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'
    : 'Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  return `${hive}\\${key}`;
}

/** 启用 / 禁用一项 */
async function setEnabled(item, enabled) {
  if (!item || !item.type) throw new Error('缺少启动项信息');

  // 从备份恢复（禁用时被删掉的注册表项）
  if (enabled && item.restorable && item.oldValue) {
    const hive = hivePath(item);
    await runPs(`New-ItemProperty -Path ${psQuote(hive)} -Name ${psQuote(item.name)} -Value ${psQuote(item.oldValue)} -PropertyType String -Force -ErrorAction Stop`);
    recordBackup({ action: 'enable', type: item.type, item, oldValue: item.oldValue });
    return { ok: true, note: '已从备份恢复' };
  }

  if (item.type === 'run') {
    const hive = hivePath(item);
    const old = await runPs(`(Get-ItemProperty -Path ${psQuote(hive)} -Name ${psQuote(item.name)} -ErrorAction Stop).${psQuote(item.name)}`).catch(() => null);
    const oldValue = old ? old.toString('utf8').trim() : item.command;
    if (!enabled) {
      recordBackup({ action: 'disable', type: 'run', item, oldValue });
      await runPs(`Remove-ItemProperty -Path ${psQuote(hive)} -Name ${psQuote(item.name)} -ErrorAction Stop`);
      return { ok: true, note: '已从注册表移除（备份可恢复）' };
    }
    recordBackup({ action: 'enable', type: 'run', item, oldValue });
    await runPs(`New-ItemProperty -Path ${psQuote(hive)} -Name ${psQuote(item.name)} -Value ${psQuote(oldValue)} -PropertyType String -Force`);
    return { ok: true, note: '已写回注册表' };
  }

  if (item.type === 'startup-folder') {
    const p = item.command;
    if (!enabled) {
      if (!fs.existsSync(p)) throw new Error('文件不存在: ' + p);
      const target = p + '.disabled';
      if (fs.existsSync(target)) throw new Error('已存在 .disabled 文件: ' + target);
      recordBackup({ action: 'disable', type: 'startup-folder', item, oldValue: p });
      fs.renameSync(p, target);
      return { ok: true, note: '已重命名为 .disabled（可恢复）' };
    }
    // 启用：列表里的路径可能还是原名，实际文件已经被改名成 .disabled
    const origin = p.toLowerCase().endsWith('.disabled') ? p : p + '.disabled';
    if (!fs.existsSync(origin)) throw new Error('找不到被禁用的文件: ' + origin);
    const target = origin.replace(/\.disabled$/i, '');
    if (fs.existsSync(target)) throw new Error('目标文件已存在（可能已经启用）: ' + target);
    recordBackup({ action: 'enable', type: 'startup-folder', item, oldValue: origin });
    fs.renameSync(origin, target);
    return { ok: true, note: '已恢复文件名' };
  }

  if (item.type === 'task') {
    const name = psQuote(item.name);
    const tpath = psQuote(item.location || '\\');
    if (!enabled) {
      recordBackup({ action: 'disable', type: 'task', item, oldValue: 'Ready' });
      await runPs(`Disable-ScheduledTask -TaskName ${name} -TaskPath ${tpath} -ErrorAction Stop | Out-Null`);
      return { ok: true, note: '计划任务已禁用' };
    }
    await runPs(`Enable-ScheduledTask -TaskName ${name} -TaskPath ${tpath} -ErrorAction Stop | Out-Null`);
    return { ok: true, note: '计划任务已启用' };
  }

  if (item.type === 'service') {
    const name = psQuote(item.serviceName || item.name);
    if (!enabled) {
      recordBackup({ action: 'disable', type: 'service', item, oldValue: 'Auto' });
      await runPs(`Set-Service -Name ${name} -StartupType Manual -ErrorAction Stop`);
      return { ok: true, note: '服务改为手动启动（需要停掉的话可在 services.msc 停）' };
    }
    await runPs(`Set-Service -Name ${name} -StartupType Automatic -ErrorAction Stop`);
    return { ok: true, note: '服务已恢复自动启动' };
  }

  throw new Error('未知的启动项类型: ' + item.type);
}

/** 彻底删除（先备份） */
async function removeItem(item) {
  if (item.type === 'run') {
    const hive = hivePath(item);
    const old = await runPs(`(Get-ItemProperty -Path ${psQuote(hive)} -Name ${psQuote(item.name)} -ErrorAction Stop).${psQuote(item.name)}`).catch(() => null);
    recordBackup({ action: 'remove', type: 'run', item, oldValue: old ? old.toString('utf8').trim() : item.command });
    await runPs(`Remove-ItemProperty -Path ${psQuote(hive)} -Name ${psQuote(item.name)} -ErrorAction Stop`);
    return { ok: true, note: '已删除（备份可恢复）' };
  }
  if (item.type === 'startup-folder') {
    recordBackup({ action: 'remove', type: 'startup-folder', item, oldValue: item.command });
    fs.unlinkSync(item.command);
    return { ok: true, note: '已删除（备份可恢复）' };
  }
  if (item.type === 'task') {
    recordBackup({ action: 'remove', type: 'task', item, oldValue: 'Ready' });
    await runPs(`Unregister-ScheduledTask -TaskName ${psQuote(item.name)} -TaskPath ${psQuote(item.location || '\\')} -Confirm:$false -ErrorAction Stop`);
    return { ok: true, note: '计划任务已删除（备份可恢复）' };
  }
  throw new Error('这类项暂不支持直接删除，请用禁用');
}

module.exports = { setEnabled, removeItem, readBackups, BACKUP_FILE };
