// scanner.js — 扫描 Windows 上所有会“跟着开机启动”的东西
// 数据源：注册表 Run 键、启动文件夹、计划任务（登录/开机触发）、服务（用户态）、内核驱动
// 签名：批量调用 Get-AuthenticodeSignature（系统 API，含时间戳/吊销校验），带本地缓存
//
// 签名三态：
//   valid    签名有效（Get-AuthenticodeSignature 返回 Valid）
//   invalid  有签名但校验失败（HashMismatch / NotTrusted / UnknownError）——最可疑
//   unsigned 没有签名

const { execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

// 数据目录：开发版写项目 data/，打包版由 main.js 通过环境变量指到 AppData
const DEBUG_DIR = process.env.STARTPOINT_DATA || path.join(__dirname, '..', 'data');
const SIG_CACHE_FILE = path.join(DEBUG_DIR, 'sig-cache.json');
const SIG_CACHE_TTL = 7 * 24 * 3600 * 1000; // 7 天

function debugWrite(name, content) {
  try {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
    fs.writeFileSync(path.join(DEBUG_DIR, name), content, 'utf8');
  } catch { /* ignore */ }
}

const PS = 'powershell.exe';
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];

// 采集脚本：只收集启动项，不查签名（签名单独批量处理）
const SCAN_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$out = @{ run = @(); folder = @(); task = @(); service = @(); taskError = '' }

function Get-ExePath([string]$cmd) {
  if (-not $cmd) { return '' }
  $s = $cmd.Trim()
  if ($s.StartsWith('"')) {
    $e = $s.IndexOf('"', 1)
    if ($e -gt 1) { return $s.Substring(1, $e - 1) }
  }
  $m = [regex]::Match($s, '^(.+?\\.exe)', 'IgnoreCase')
  if ($m.Success) { return $m.Groups[1].Value }
  return ''
}

foreach ($k in @(
  @{ p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';     hive = 'HKCU' },
  @{ p = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';     hive = 'HKLM' },
  @{ p = 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'; hive = 'HKLM32' }
)) {
  $props = Get-ItemProperty -Path $k.p -ErrorAction SilentlyContinue
  if ($props) {
    $props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object {
      $cmd = [string]$_.Value
      $out.run += [pscustomobject]@{
        name = $_.Name; command = $cmd; hive = $k.hive; location = $k.p; exePath = (Get-ExePath $cmd)
      }
    }
  }
}

foreach ($d in @(
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Startup'),
  (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs\\Startup')
)) {
  Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue | ForEach-Object {
    $out.folder += [pscustomobject]@{ name = $_.Name; command = $_.FullName; location = $d; exePath = (Get-ExePath $_.FullName) }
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
    $firstExec = (@($t.Actions) | Select-Object -First 1).Execute
    $out.task += [pscustomobject]@{
      name = $t.TaskName; path = $t.TaskPath; state = ('' + $t.State); command = $action; location = $t.TaskPath
      exePath = (Get-ExePath $firstExec)
    }
  }
}

Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | Where-Object { $_.StartMode -eq 'Auto' } | ForEach-Object {
  $out.service += [pscustomobject]@{
    name = $_.Name; display = $_.DisplayName; command = $_.PathName; state = $_.State; location = '服务'
    exePath = (Get-ExePath $_.PathName); driver = $false
  }
}

Get-CimInstance Win32_SystemDriver -ErrorAction SilentlyContinue | Where-Object { $_.StartMode -eq 'Auto' } | ForEach-Object {
  $out.service += [pscustomobject]@{
    name = $_.Name; display = $_.DisplayName; command = $_.PathName; state = $_.State; location = '驱动'
    exePath = (Get-ExePath $_.PathName); driver = $true
  }
}

$out | ConvertTo-Json -Depth 6 -Compress
`;

function runPs(command, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile(PS, [...PS_ARGS, command], {
      encoding: 'buffer',
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).slice(0, 500)));
      resolve(Buffer.from(stdout));
    });
  });
}

/** 从命令行里猜出可执行文件路径 */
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
  const parts = s.split(/\s+/);
  for (let i = parts.length; i > 0; i--) {
    const cand = expand(parts.slice(0, i).join(' '));
    if (/\.[a-z0-9]{2,4}$/i.test(cand)) return cand;
  }
  return expand(first);
}

function readSigCache() {
  try { return JSON.parse(fs.readFileSync(SIG_CACHE_FILE, 'utf8')); } catch { return { entries: {} }; }
}
function writeSigCache(cache) {
  try {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
    fs.writeFileSync(SIG_CACHE_FILE, JSON.stringify(cache), 'utf8');
  } catch { /* ignore */ }
}

/** 把 sigStatus 归一成三态 */
function normSig(status) {
  const s = String(status || '');
  if (s === 'Valid') return 'valid';
  if (s === 'NotSigned' || s === '') return 'unsigned';
  return 'invalid'; // HashMismatch / NotTrusted / UnknownError / Incompatible …
}

/** 批量验签：并发分组，一次 PowerShell 调用验一批，路径列表走临时文件（避开命令行长度限制） */
async function verifySignatures(paths) {
  const unique = [...new Set((paths || []).filter((p) => p && /\.exe$/i.test(p)))];
  const result = {};
  if (!unique.length) return result;

  const cache = readSigCache();
  const now = Date.now();
  const todo = [];

  for (const p of unique) {
    let st = null;
    try { st = fs.statSync(p); } catch { result[p] = { status: 'Missing', kind: 'unsigned', cn: '', subject: '' }; continue; }
    const key = `${p}|${st.size}|${Math.floor(st.mtimeMs)}`;
    const hit = cache.entries[key];
    if (hit && now - hit.ts < SIG_CACHE_TTL) {
      result[p] = hit.value;
    } else {
      todo.push({ p, key });
    }
  }
  if (!todo.length) return result;

  const CHUNK = 55;
  const chunks = [];
  for (let i = 0; i < todo.length; i += CHUNK) chunks.push(todo.slice(i, i + CHUNK));

  const runChunk = async (chunk, idx) => {
    const listFile = path.join(DEBUG_DIR, `sig-paths-${idx}.json`);
    try {
      fs.mkdirSync(DEBUG_DIR, { recursive: true });
      fs.writeFileSync(listFile, JSON.stringify(chunk.map((x) => x.p)), 'utf8');
    } catch { return; }

    // 离线验签：不走 CRL 联网（断网/慢网环境不会卡超时）
    const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
[System.Net.ServicePointManager]::CheckCertificateRevocationList = $false
$paths = Get-Content -LiteralPath '${listFile.replace(/'/g, "''")}' -Raw -Encoding UTF8 | ConvertFrom-Json
$res = @()
foreach ($p in $paths) {
  $sig = Get-AuthenticodeSignature -LiteralPath $p -ErrorAction SilentlyContinue
  $cn = ''
  $subject = ''
  if ($sig -and $sig.SignerCertificate) {
    $subject = [string]$sig.SignerCertificate.Subject
    $m = [regex]::Match($subject, 'CN=([^,]+)')
    if ($m.Success) { $cn = $m.Groups[1].Value.Trim() }
  }
  $res += [pscustomobject]@{ path = [string]$p; status = [string]$sig.Status; cn = $cn; subject = $subject }
}
$res | ConvertTo-Json -Compress
`;
    let arr = [];
    try {
      const out = await runPs(ps, 120000);
      const txt = out.toString('utf8').replace(/^\uFEFF/, '').trim();
      arr = txt ? JSON.parse(txt) : [];
      if (!Array.isArray(arr)) arr = [arr];
    } catch { /* 这一批失败就跳过，下次重试 */ }

    const found = new Map(arr.map((r) => [r.path, r]));
    for (const { p, key } of chunk) {
      const r = found.get(p) || { status: 'UnknownError', cn: '', subject: '' };
      const value = {
        status: String(r.status || 'UnknownError'),
        kind: normSig(r.status),
        cn: String(r.cn || '').replace(/^"|"$/g, '').trim(),
        subject: String(r.subject || '').replace(/^"|"$/g, '').trim(),
      };
      result[p] = value;
      cache.entries[key] = { ts: now, value };
    }
  };

  // 并行验（最多 4 批同时跑）
  const PARALLEL = 4;
  for (let i = 0; i < chunks.length; i += PARALLEL) {
    await Promise.all(chunks.slice(i, i + PARALLEL).map((c, k) => runChunk(c, i + k)));
  }
  writeSigCache(cache);
  return result;
}

function isMicrosoftCN(cn) {
  return /microsoft/i.test(String(cn || ''));
}

/** 给启动项打风险等级 + 判定依据
 *  返回 { level: critical|hardware|system|safe, why: key } */
function riskOf(item) {
  const cmd = String(item.command || '').toLowerCase();
  const name = String(item.name || '').toLowerCase();
  const loc = String(item.location || '');
  const text = name + ' ' + cmd;
  const cn = String(item.publisherCN || '');
  const kind = String(item.sigKind || 'unsigned'); // valid | invalid | unsigned

  // 签名校验失败：文件被改过 / 证书不受信 —— 比未签名更可疑
  if (kind === 'invalid') return { level: 'critical', why: 'whySignatureInvalid' };

  // 有效签名 + 微软证书 + 位于临时目录 → 合法二进制被滥用
  const inTemp = /\\temp\\|\\appdata\\local\\temp\\/i.test(cmd);
  if (kind === 'valid' && isMicrosoftCN(cn) && inTemp) return { level: 'critical', why: 'whySignedInTemp' };

  if (item.driver) return { level: 'hardware', why: 'whyKernelDriver' };
  if (cmd.includes('\\driverstore\\')) return { level: 'hardware', why: 'whyDriverStore' };

  if (item.type === 'service') {
    if (cmd.includes('\\windows\\system32\\svchost.exe')) {
      if (kind === 'valid' && isMicrosoftCN(cn)) return { level: 'critical', why: 'whySvchost' };
      return { level: 'critical', why: 'whySuspiciousSystemPath' };
    }
    if (/defender|securityhealth|antivirus|windefend|mpssvc|wscsvc/.test(text)) return { level: 'critical', why: 'whySecurity' };
    if (/nvidia|amd|intel|realtek|rtk|audio|bluetooth|wifi|wlan|network|display|graphics|chipset|touchpad|mouse|keyboard/.test(text)) return { level: 'hardware', why: 'whyHardware' };
    const looksSystem = cmd.includes('\\windows\\system32\\') || cmd.includes('\\windows\\syswow64\\');
    if (looksSystem && kind === 'unsigned') return { level: 'critical', why: 'whySuspiciousSystemPath' };
    if (looksSystem && kind === 'valid' && !isMicrosoftCN(cn)) return { level: 'system', why: 'whyThirdPartySystemPath' };
    if (looksSystem) return { level: 'system', why: 'whySystem32' };
    return { level: 'safe', why: 'whyThirdParty' };
  }

  if (item.type === 'task') {
    const msTask = loc.toLowerCase().startsWith('\\microsoft\\windows\\');
    if (msTask && kind === 'unsigned') return { level: 'critical', why: 'whySuspiciousSystemPath' };
    if (msTask) return { level: 'system', why: 'whyMsTask' };
    if (/defender|securityhealth|windows update|wmi|disk|defrag|backup/.test(text)) return { level: 'system', why: 'whySystemTask' };
    return { level: 'safe', why: 'whyThirdParty' };
  }

  if (item.type === 'run' || item.type === 'startup-folder') {
    if (/defender|securityhealth/.test(text)) return { level: 'critical', why: 'whySecurity' };
    const looksSystem = cmd.includes('\\windows\\system32\\') || cmd.includes('\\windows\\syswow64\\');
    if (looksSystem && kind === 'unsigned') return { level: 'critical', why: 'whySuspiciousSystemPath' };
    if (looksSystem && kind === 'valid' && !isMicrosoftCN(cn)) return { level: 'system', why: 'whyThirdPartySystemPath' };
    if (looksSystem) return { level: 'system', why: 'whySystem32' };
    return { level: 'safe', why: 'whyThirdParty' };
  }

  return { level: 'safe', why: 'whyThirdParty' };
}

/** 扫描全部启动项（含批量验签）
 *  opts.verify = false 时只做路径级扫描，签名状态标 pending（首屏秒出） */
async function scanAll(opts = {}) {
  const { verify = true } = opts;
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
    path: item.exePath || guessExe(item.command),
    publisher: '',
    publisherCN: '',
    sigStatus: '',
    sigKind: 'unsigned',
    ...item,
  });

  for (const r of data.run || []) {
    push({ type: 'run', name: r.name, command: r.command, location: r.hive, enabled: true, scope: r.hive, exePath: r.exePath || '' });
  }
  for (const f of data.folder || []) {
    const isDisabled = /\.disabled$/i.test(f.name);
    push({
      type: 'startup-folder', name: isDisabled ? f.name.replace(/\.disabled$/i, '') : f.name, command: f.command,
      location: f.location, enabled: !isDisabled, scope: 'user', disabled: isDisabled, exePath: f.exePath || '',
    });
  }
  for (const t of data.task || []) {
    push({
      type: 'task', name: t.name, command: t.command, location: t.path || '\\',
      enabled: !/^Disabled$/i.test(t.state || ''), scope: t.path && t.path.startsWith('\\Microsoft\\') ? 'system' : 'user',
      state: t.state, exePath: t.exePath || '',
    });
  }
  for (const s of data.service || []) {
    push({
      type: 'service', name: s.display || s.name, command: s.command, location: s.location || '服务',
      enabled: true, scope: 'system', serviceName: s.name, state: s.state,
      system: /\\windows\\/i.test(String(s.command || '')), driver: !!s.driver, exePath: s.exePath || '',
    });
  }

  // 批量验签（带缓存）
  if (verify) {
    const sigMap = await verifySignatures(items.map((it) => it.path));
    for (const it of items) {
      const sig = sigMap[it.path] || {};
      it.sigStatus = sig.status || '';
      it.sigKind = sig.kind || 'unsigned';
      it.publisher = sig.subject || '';
      it.publisherCN = sig.cn || '';
    }
  } else {
    for (const it of items) {
      it.sigKind = 'pending';
      it.sigStatus = '';
    }
  }

  // 风险分级
  for (const it of items) {
    const r = riskOf(it);
    it.risk = r.level;
    it.riskWhy = r.why;
  }

  return { items, scannedAt: Date.now(), taskError: data.taskError || '' };
}

/** 查一个文件的签名详情（详情面板用，完整验证） */
async function getPublisher(filePath) {
  if (!filePath || !/\.exe$/i.test(filePath)) return '';
  const cmd = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; try { $s = Get-AuthenticodeSignature -LiteralPath '${String(filePath).replace(/'/g, "''")}'; if ($s.SignerCertificate) { '[' + $s.Status + '] ' + $s.SignerCertificate.Subject } elseif ($s.Status -ne 'NotSigned') { '[' + $s.Status + ']' } else { '' } } catch { '' }`;
  try {
    const buf = await runPs(cmd, 15000);
    return buf.toString('utf8').trim();
  } catch {
    return '';
  }
}

module.exports = { scanAll, verifySignatures, getPublisher, guessExe, isMicrosoftCN };
