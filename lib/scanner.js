// scanner.js — 扫描 Windows 上所有会“跟着开机启动”的东西
// 数据源：注册表 Run 键、启动文件夹、计划任务（登录/开机触发）、服务（自动启动）
// 全部通过系统自带命令采集，不写死任何路径，不依赖第三方库

const { execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

// 调试日志：开发版写项目 data/，打包版由 main.js 通过环境变量指到 AppData
const DEBUG_DIR = process.env.STARTPOINT_DATA || path.join(__dirname, '..', 'data');

function debugWrite(name, content) {
  try {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
    fs.writeFileSync(path.join(DEBUG_DIR, name), content, 'utf8');
  } catch { /* 调试日志写不进去不影响主流程 */ }
}

const PS = 'powershell.exe';
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];

// PowerShell 采集脚本：统一输出 UTF-8 JSON，中文不乱码
const SCAN_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$out = @{ run = @(); folder = @(); task = @(); service = @(); taskError = '' }

foreach ($k in @(
  @{ p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';     hive = 'HKCU' },
  @{ p = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';     hive = 'HKLM' },
  @{ p = 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'; hive = 'HKLM32' }
)) {
  $props = Get-ItemProperty -Path $k.p -ErrorAction SilentlyContinue
  if ($props) {
    $props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object {
      $out.run += [pscustomobject]@{
        name = $_.Name; command = [string]$_.Value; hive = $k.hive; location = $k.p
      }
    }
  }
}

foreach ($d in @(
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Startup'),
  (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs\\Startup')
)) {
  Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue | ForEach-Object {
    $out.folder += [pscustomobject]@{ name = $_.Name; command = $_.FullName; location = $d }
  }
}

$taskList = @()
try { $taskList = @(Get-ScheduledTask -ErrorAction Stop) }
catch { $out.taskError = ('' + $_.Exception.Message) }
$taskList | ForEach-Object {
  $t = $_
  $triggers = @($t.Triggers | Where-Object { $_.CimClass.CimClassName -match 'Logon|Boot' })
  if ($triggers.Count -gt 0) {
    $action = (@($t.Actions) | ForEach-Object { ('' + $_.Execute + ' ' + $_.Arguments).Trim() }) -join ' ; '
    $out.task += [pscustomobject]@{
      name = $t.TaskName; path = $t.TaskPath; state = ('' + $t.State); command = $action; location = $t.TaskPath
    }
  }
}

Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | Where-Object { $_.StartMode -eq 'Auto' } | ForEach-Object {
  $out.service += [pscustomobject]@{
    name = $_.Name; display = $_.DisplayName; command = $_.PathName; state = $_.State; location = '服务'
  }
}

$out | ConvertTo-Json -Depth 6 -Compress
`;

function runPs(command, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile(PS, [...PS_ARGS, command], {
      encoding: 'buffer',
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).slice(0, 500)));
      resolve(Buffer.from(stdout));
    });
  });
}

/** 从命令行里猜出可执行文件路径（带引号 / 不带引号 / 环境变量） */
function guessExe(command) {
  const s = String(command || '').trim();
  if (!s) return '';
  const expand = (v) => v.replace(/%([^%]+)%/g, (m, n) => process.env[n] || m);
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1);
    if (end > 1) return expand(s.slice(1, end));
  }
  const first = s.split(/\s+/)[0];
  if (/\.(exe|dll|bat|cmd|vbs|js|lnk)$/i.test(first)) return expand(first);
  // 路径里有空格但没加引号：从第一个空格往前找到存在的文件
  const parts = s.split(/\s+/);
  for (let i = parts.length; i > 0; i--) {
    const cand = expand(parts.slice(0, i).join(' '));
    if (/\.[a-z0-9]{2,4}$/i.test(cand)) return cand;
  }
  return expand(first);
}

function baseName(p) {
  if (!p) return '';
  const b = p.split(/[\\/]/).pop() || '';
  return b;
}

/** 给启动项打风险等级，并给出判定依据（why 是文案 key）
 *  返回 { level: critical|hardware|system|safe, why: key } */
function riskOf(item) {
  const cmd = String(item.command || '').toLowerCase();
  const loc = String(item.location || '');
  const name = String(item.name || '').toLowerCase();
  const text = name + ' ' + cmd;

  if (item.type === 'service') {
    // svchost 是 Windows 的系统服务宿主，禁掉一个可能连带一片
    if (cmd.includes('\\windows\\system32\\svchost.exe')) return { level: 'critical', why: 'whySvchost' };
    // 安全组件
    if (/defender|securityhealth|antivirus|windefend|mpssvc|wscsvc/.test(text)) return { level: 'critical', why: 'whySecurity' };
    if (cmd.includes('\\driverstore\\')) return { level: 'hardware', why: 'whyDriverStore' };
    if (/nvidia|amd|intel|realtek|rtk|audio|bluetooth|wifi|wlan|network|display|graphics|chipset|touchpad|mouse|keyboard/.test(text)) return { level: 'hardware', why: 'whyHardware' };
    if (cmd.includes('\\windows\\system32\\') || cmd.includes('\\windows\\syswow64\\')) return { level: 'system', why: 'whySystem32' };
    return { level: 'safe', why: 'whyThirdParty' };
  }

  if (item.type === 'task') {
    if (loc.toLowerCase().startsWith('\\microsoft\\windows\\')) return { level: 'system', why: 'whyMsTask' };
    if (/defender|securityhealth|windows update|wmi|disk|defrag|backup/.test(text)) return { level: 'system', why: 'whySystemTask' };
    return { level: 'safe', why: 'whyThirdParty' };
  }

  if (item.type === 'run') {
    if (/defender|securityhealth/.test(text)) return { level: 'critical', why: 'whySecurity' };
    if (cmd.includes('\\windows\\system32\\') || cmd.includes('\\windows\\syswow64\\')) return { level: 'system', why: 'whySystem32' };
    return { level: 'safe', why: 'whyThirdParty' };
  }

  return { level: 'safe', why: 'whyThirdParty' };
}

/** 扫描全部启动项 */
async function scanAll() {
  const raw = await runPs(SCAN_PS);
  const rawText = raw.toString('utf8').replace(/^\uFEFF/, '');
  debugWrite('last-scan-raw.json', rawText);
  let data;
  try {
    data = JSON.parse(rawText);
  } catch (e) {
    throw new Error('扫描结果解析失败: ' + e.message);
  }

  const items = [];
  const push = (item) => items.push({
    id: `${item.type}:${item.location}:${item.name}`.replace(/\s+/g, ' '),
    path: item.path || guessExe(item.command),
    publisher: '',
    ...item,
  });

  for (const r of data.run || []) {
    push({ type: 'run', name: r.name, command: r.command, location: r.hive, enabled: true, scope: r.hive });
  }
  for (const f of data.folder || []) {
    // 我们自己禁用的项会被改名成 xxx.lnk.disabled，扫描时按“已禁用”展示
    const isDisabled = /\.disabled$/i.test(f.name);
    const displayName = isDisabled ? f.name.replace(/\.disabled$/i, '') : f.name;
    push({
      type: 'startup-folder', name: displayName, command: f.command, location: f.location,
      enabled: !isDisabled, scope: 'user', disabled: isDisabled,
    });
  }
  for (const t of data.task || []) {
    push({
      type: 'task', name: t.name, command: t.command,
      location: t.path || '\\', enabled: !/^Disabled$/i.test(t.state || ''),
      scope: t.path.startsWith('\\Microsoft\\') ? 'system' : 'user', state: t.state,
    });
  }
  for (const s of data.service || []) {
    push({
      type: 'service', name: s.display || s.name, command: s.command,
      location: '服务', enabled: true, scope: 'system', serviceName: s.name, state: s.state,
      system: /\\Windows\\/i.test(String(s.command || '')),
    });
  }

  // 风险分级 + 判定依据
  for (const it of items) {
    const r = riskOf(it);
    it.risk = r.level;
    it.riskWhy = r.why;
  }

  // 签名查询单独做（慢），先返回结果
  return { items, scannedAt: Date.now(), taskError: data.taskError || '' };
}

/** 查一个 exe 的数字签名发布者（懒加载用） */
async function getPublisher(filePath) {
  if (!filePath || !/\.exe$/i.test(filePath)) return '';
  const cmd = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; try { $s = Get-AuthenticodeSignature -LiteralPath '${String(filePath).replace(/'/g, "''")}'; if ($s.SignerCertificate) { $s.SignerCertificate.Subject } elseif ($s.Status -ne 'NotSigned') { '[' + $s.Status + ']' } else { '' } } catch { '' }`;
  try {
    const buf = await runPs(cmd, 15000);
    return buf.toString('utf8').trim();
  } catch {
    return '';
  }
}

module.exports = { scanAll, getPublisher, guessExe, baseName };
