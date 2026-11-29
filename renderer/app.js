// app.js — StartPoint 界面逻辑（中英文切换）
const $ = (id) => document.getElementById(id);

const I18N = {
  zh: {
    tagline: '看清每一个跟着开机偷偷启动的东西',
    search: '搜索名称 / 路径…',
    refresh: '重新扫描',
    export: '导出报告',
    all: '全部',
    typeRun: '注册表',
    typeFolder: '启动文件夹',
    typeTask: '计划任务',
    typeService: '服务',
    emptyDefault: '还没有扫描结果',
    emptyNoMatch: '没有匹配的启动项',
    loading: '正在扫描启动项…（服务与计划任务可能需要几秒）',
    statusScanning: '正在扫描…',
    statusCount: '共 {n} 项，显示 {m} 项',
    statusTaskError: '计划任务扫描失败：{err}',
    enabled: '已启用',
    disabled: '已禁用',
    restorable: '已禁用（备份可恢复）',
    enable: '启用',
    disable: '禁用',
    openLocation: '位置',
    cmdPath: '命令 / 路径',
    publisher: '发布者',
    location: '位置',
    delete: '删除',
    backup: '备份：',
    toastDisabled: '已禁用：{name}',
    toastEnabled: '已启用：{name}',
    toastFailed: '失败：{err}',
    toastRemoved: '已删除：{name}',
    toastExportOk: '已导出：{path}',
    toastExportFail: '导出失败：{err}',
    toastCanceled: '已取消',
    toastOpenFail: '打不开：{err}',
    toastTaskFail: '计划任务读不到：{err}',
    toastNotAdmin: '当前不是管理员：计划任务会读不到，禁用注册表/服务可能失败。请关掉后用「以管理员身份运行」重开。',
    confirmDisable: '「{name}」是{risk}。\n{tip}\n\n确定要禁用它吗？',
    confirmDelete: '确定删除「{name}」？\n（会先备份，可在备份文件里找回）',
    riskCritical: '系统关键',
    riskHardware: '硬件驱动',
    riskSystem: '系统组件',
    riskSafe: '可安全关闭',
    tipCritical: '这是 Windows 核心组件，禁用它可能导致系统不稳定或功能失效。',
    tipHardware: '这是硬件驱动相关的启动项，禁用它可能导致设备功能异常（比如没声音、没网络）。',
    tipSystem: '这是 Windows 自带的组件，禁用它可能影响某项系统功能。',
    tipSafe: '这是第三方程序或更新器，关掉一般不影响系统。',
    unknown: '未知 / 未签名',
    querying: '查询中…',
  },
  en: {
    tagline: 'See everything that starts with Windows — and take it back.',
    search: 'Search name / path…',
    refresh: 'Rescan',
    export: 'Export',
    all: 'All',
    typeRun: 'Registry',
    typeFolder: 'Startup folder',
    typeTask: 'Scheduled task',
    typeService: 'Service',
    emptyDefault: 'Nothing scanned yet',
    emptyNoMatch: 'No matching items',
    loading: 'Scanning startup items… (services and tasks may take a few seconds)',
    statusScanning: 'Scanning…',
    statusCount: '{n} items, showing {m}',
    statusTaskError: 'Scheduled task scan failed: {err}',
    enabled: 'Enabled',
    disabled: 'Disabled',
    restorable: 'Disabled (backed up)',
    enable: 'Enable',
    disable: 'Disable',
    openLocation: 'Location',
    cmdPath: 'Command / path',
    publisher: 'Publisher',
    location: 'Location',
    delete: 'Delete',
    backup: 'Backup: ',
    toastDisabled: 'Disabled: {name}',
    toastEnabled: 'Enabled: {name}',
    toastFailed: 'Failed: {err}',
    toastRemoved: 'Deleted: {name}',
    toastExportOk: 'Exported: {path}',
    toastExportFail: 'Export failed: {err}',
    toastCanceled: 'Canceled',
    toastOpenFail: 'Cannot open: {err}',
    toastTaskFail: 'Cannot read scheduled tasks: {err}',
    toastNotAdmin: 'Not running as administrator: scheduled tasks will be missing and some changes may fail. Restart with "Run as administrator".',
    confirmDisable: '"{name}" is {risk}.\n{tip}\n\nDisable it anyway?',
    confirmDelete: 'Delete "{name}"?\n(A backup is kept and can be restored)',
    riskCritical: 'system critical',
    riskHardware: 'a hardware driver',
    riskSystem: 'a system component',
    riskSafe: 'safe to disable',
    tipCritical: 'This is a core Windows component. Disabling it may destabilize the system.',
    tipHardware: 'This startup item belongs to a hardware driver. Disabling it may break a device (no sound, no network, etc.).',
    tipSystem: 'This is a built-in Windows component. Disabling it may break a system feature.',
    tipSafe: 'Third-party program or updater — usually safe to disable.',
    unknown: 'Unknown / unsigned',
    querying: 'Querying…',
  },
};

const RISK_KEYS = {
  critical: { label: 'riskCritical', tip: 'tipCritical', cls: 'risk-critical' },
  hardware: { label: 'riskHardware', tip: 'tipHardware', cls: 'risk-hardware' },
  system: { label: 'riskSystem', tip: 'tipSystem', cls: 'risk-system' },
  safe: { label: 'riskSafe', tip: 'tipSafe', cls: 'risk-safe' },
};

const TYPE_KEYS = {
  run: 'typeRun',
  'startup-folder': 'typeFolder',
  task: 'typeTask',
  service: 'typeService',
};

let lang = localStorage.getItem('sp-lang') || 'en';
function t(key, vars) {
  const table = I18N[lang] || I18N.zh;
  let s = table[key] != null ? table[key] : (I18N.zh[key] != null ? I18N.zh[key] : key);
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  return s;
}

let all = [];
let filterType = 'all';
let keyword = '';
let current = null;

// ── 工具 ──
function toast(msg, ms = 2200) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shortPath(p, max = 70) {
  const s = String(p || '');
  return s.length > max ? s.slice(0, 28) + ' … ' + s.slice(-max + 31) : s;
}

function typeLabel(it) { return t(TYPE_KEYS[it.type] || it.type); }
function riskMeta(it) { return RISK_KEYS[it.risk] || RISK_KEYS.safe; }

// ── 语言 ──
function applyLang() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  $('lang').textContent = lang === 'zh' ? '中文' : 'English';
  if (all.length) render();
}

$('lang').addEventListener('click', () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  localStorage.setItem('sp-lang', lang);
  applyLang();
});

// ── 渲染 ──
function counts() {
  const c = { all: all.length, run: 0, 'startup-folder': 0, task: 0, service: 0 };
  for (const it of all) if (c[it.type] != null) c[it.type]++;
  $('cAll').textContent = c.all;
  $('cRun').textContent = c.run;
  $('cFolder').textContent = c['startup-folder'];
  $('cTask').textContent = c.task;
  $('cService').textContent = c.service;
}

function visible() {
  const kw = keyword.toLowerCase();
  return all.filter((it) => {
    if (filterType !== 'all' && it.type !== filterType) return false;
    if (!kw) return true;
    return (it.name + ' ' + it.command + ' ' + (it.publisher || '')).toLowerCase().includes(kw);
  });
}

function render() {
  const list = $('list');
  const items = visible();
  list.innerHTML = '';
  $('empty').classList.toggle('hidden', all.length > 0);
  if (!items.length) {
    if (all.length) {
      $('empty').classList.remove('hidden');
      $('empty').textContent = t('emptyNoMatch');
    }
    return;
  }
  $('empty').classList.add('hidden');

  for (const it of items) {
    const row = document.createElement('div');
    const key = riskMeta(it);
    row.className = 'row' + (it.enabled ? '' : ' off');
    row.innerHTML = `
      <span class="dot"></span>
      <div class="row-main">
        <div class="name-line">
          <span class="name">${esc(it.name)}</span>
          <span class="tag ${it.type}">${esc(typeLabel(it))}</span>
          <span class="tag ${key.cls}">${esc(t(key.label))}</span>
          ${it.enabled ? '' : `<span class="tag">${esc(t('disabled'))}</span>`}
        </div>
        <div class="cmd mono">${esc(shortPath(it.path || it.command))}</div>
      </div>
      <div class="row-actions">
        <button class="btn toggle">${esc(it.enabled ? t('disable') : t('enable'))}</button>
        <button class="btn open">${esc(t('openLocation'))}</button>
      </div>`;
    row.querySelector('.toggle').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleItem(it);
    });
    row.querySelector('.open').addEventListener('click', (e) => {
      e.stopPropagation();
      openLocation(it);
    });
    row.addEventListener('click', () => showDrawer(it));
    list.appendChild(row);
  }
  $('status').textContent = t('statusCount', { n: all.length, m: items.length });
}

function showDrawer(it) {
  current = it;
  const key = riskMeta(it);
  $('drawer').classList.remove('hidden');
  $('dName').textContent = it.name;
  $('dType').textContent = typeLabel(it);
  $('dType').className = 'tag ' + it.type;
  $('dState').textContent = it.restorable ? t('restorable') : (it.enabled ? t('enabled') : t('disabled'));
  $('dRisk').textContent = t(key.label);
  $('dRisk').className = 'tag ' + key.cls;
  $('dRiskTip').textContent = t(key.tip);
  $('dCmd').textContent = it.command || '—';
  $('dLoc').textContent = it.location || '—';
  $('dPub').textContent = t('querying');
  $('dToggle').textContent = it.enabled ? t('disable') : t('enable');
  $('dRemove').style.display = it.type === 'run' || it.type === 'startup-folder' || it.type === 'task' ? '' : 'none';

  if (!it.publisher && it.path) {
    window.api.publisher(it.path).then((r) => {
      if (current !== it) return;
      it.publisher = (r && r.publisher) || '';
      $('dPub').textContent = it.publisher || t('unknown');
    }).catch(() => { $('dPub').textContent = t('unknown'); });
  } else {
    $('dPub').textContent = it.publisher || t('unknown');
  }
}

async function toggleItem(it) {
  const target = !it.enabled;
  const key = riskMeta(it);
  if (!target && it.risk !== 'safe') {
    if (!confirm(t('confirmDisable', { name: it.name, risk: t(key.label), tip: t(key.tip) }))) return;
  }
  try {
    const r = await window.api.setEnabled(it, target);
    if (r.ok) {
      it.enabled = target;
      toast(t(target ? 'toastEnabled' : 'toastDisabled', { name: it.name }));
      render();
      if (current === it) showDrawer(it);
    } else {
      toast(t('toastFailed', { err: r.error || '' }), 3500);
    }
  } catch (e) {
    toast(t('toastFailed', { err: e.message }), 3500);
  }
}

async function openLocation(it) {
  const r = await window.api.openLocation(it);
  if (!r.ok) toast(t('toastOpenFail', { err: r.error || '' }), 3000);
}

async function scan() {
  $('loading').classList.remove('hidden');
  $('empty').classList.add('hidden');
  $('list').innerHTML = '';
  $('status').textContent = t('statusScanning');
  try {
    const res = await window.api.scan();
    if (!res.ok) {
      $('status').textContent = res.error;
      toast(res.error, 4000);
      return;
    }
    all = res.items || [];
    counts();
    render();
    if (res.taskError) {
      $('status').textContent = t('statusTaskError', { err: String(res.taskError).slice(0, 80) });
      toast(t('toastTaskFail', { err: String(res.taskError).slice(0, 60) }), 5000);
    }
  } catch (e) {
    $('status').textContent = e.message;
  } finally {
    $('loading').classList.add('hidden');
  }
}

// ── 事件 ──
$('refresh').addEventListener('click', scan);

$('search').addEventListener('input', (e) => {
  keyword = e.target.value.trim();
  render();
});

$('filters').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  filterType = chip.dataset.type;
  document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
  render();
});

$('export').addEventListener('click', async () => {
  const r = await window.api.exportItems(visible());
  if (r.ok) toast(t('toastExportOk', { path: r.filePath }), 3000);
  else if (!r.canceled) toast(t('toastExportFail', { err: r.error || '' }));
});

$('drawerClose').addEventListener('click', () => {
  $('drawer').classList.add('hidden');
  current = null;
});

$('dToggle').addEventListener('click', async () => {
  if (current) await toggleItem(current);
});

$('dOpen').addEventListener('click', async () => {
  if (current) await openLocation(current);
});

$('dRemove').addEventListener('click', async () => {
  if (!current) return;
  if (!confirm(t('confirmDelete', { name: current.name }))) return;
  const r = await window.api.remove(current);
  if (r.ok) {
    toast(t('toastRemoved', { name: current.name }));
    $('drawer').classList.add('hidden');
    current = null;
    scan();
  } else {
    toast(t('toastFailed', { err: r.error || '' }), 4000);
  }
});

window.api.backupPath().then((p) => {
  $('backupHint').textContent = t('backup') + p;
  $('backupHint').title = p;
});

applyLang();
(async () => {
  try {
    const a = await window.api.isAdmin();
    if (!a.admin) toast(t('toastNotAdmin'), 8000);
  } catch { /* ignore */ }
  scan();
})();
