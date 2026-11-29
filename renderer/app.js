// app.js — StartPoint 界面逻辑
const $ = (id) => document.getElementById(id);
const TYPE_LABEL = {
  run: '注册表',
  'startup-folder': '启动文件夹',
  task: '计划任务',
  service: '服务',
};

let all = [];
let filterType = 'all';
let keyword = '';
let current = null; // 详情抽屉里显示的项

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
      $('empty').textContent = '没有匹配的启动项';
    }
    return;
  }
  $('empty').classList.add('hidden');

  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'row' + (it.enabled ? '' : ' off');
    row.innerHTML = `
      <span class="dot"></span>
      <div class="row-main">
        <div class="name-line">
          <span class="name">${esc(it.name)}</span>
          <span class="tag ${it.type}">${TYPE_LABEL[it.type] || it.type}</span>
          ${it.system ? '<span class="tag sys">系统</span>' : ''}
          ${it.enabled ? '' : '<span class="tag">已禁用</span>'}
        </div>
        <div class="cmd mono">${esc(shortPath(it.path || it.command))}</div>
      </div>
      <div class="row-actions">
        <button class="btn toggle">${it.enabled ? '禁用' : '启用'}</button>
        <button class="btn open">位置</button>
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
  $('status').textContent = `共 ${all.length} 项，显示 ${items.length} 项`;
}

function showDrawer(it) {
  current = it;
  $('drawer').classList.remove('hidden');
  $('dName').textContent = it.name;
  $('dType').textContent = TYPE_LABEL[it.type] || it.type;
  $('dType').className = 'tag ' + it.type;
  $('dState').textContent = it.restorable ? '已禁用（备份可恢复）' : (it.enabled ? '已启用' : '已禁用');
  $('dCmd').textContent = it.command || '—';
  $('dLoc').textContent = it.location || '—';
  $('dPub').textContent = it.publisher || '查询中…';
  $('dToggle').textContent = it.enabled ? '禁用' : '启用';
  $('dRemove').style.display = it.type === 'run' || it.type === 'startup-folder' || it.type === 'task' ? '' : 'none';

  if (!it.publisher && it.path) {
    window.api.publisher(it.path).then((r) => {
      if (current !== it) return;
      it.publisher = (r && r.publisher) || '';
      $('dPub').textContent = it.publisher || '未知 / 未签名';
    }).catch(() => { $('dPub').textContent = '未知'; });
  }
}

async function toggleItem(it) {
  const target = !it.enabled;
  const btn = event && event.target;
  try {
    const r = await window.api.setEnabled(it, target);
    if (r.ok) {
      it.enabled = target;
      toast((target ? '已启用：' : '已禁用：') + it.name);
      render();
      if (current === it) showDrawer(it);
    } else {
      toast('失败：' + (r.error || '未知错误'), 3500);
    }
  } catch (e) {
    toast('失败：' + e.message, 3500);
  }
}

async function openLocation(it) {
  const r = await window.api.openLocation(it);
  if (!r.ok) toast('打不开：' + (r.error || ''), 3000);
}

async function scan() {
  $('loading').classList.remove('hidden');
  $('empty').classList.add('hidden');
  $('list').innerHTML = '';
  $('status').textContent = '正在扫描…';
  try {
    const res = await window.api.scan();
    if (!res.ok) {
      $('status').textContent = '扫描失败：' + res.error;
      toast('扫描失败：' + res.error, 4000);
      return;
    }
    all = res.items || [];
    counts();
    render();
    if (res.taskError) {
      $('status').textContent = `计划任务扫描失败：${String(res.taskError).slice(0, 80)}（可试试以管理员身份运行）`;
      toast('计划任务读不到：' + String(res.taskError).slice(0, 60), 5000);
    }
  } catch (e) {
    $('status').textContent = '扫描失败：' + e.message;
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
  if (r.ok) toast('已导出：' + r.filePath, 3000);
  else if (r.error !== '已取消') toast('导出失败：' + r.error);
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
  if (!confirm(`确定删除「${current.name}」？\n（会先备份，可在备份文件里找回）`)) return;
  const r = await window.api.remove(current);
  if (r.ok) {
    toast('已删除：' + current.name);
    $('drawer').classList.add('hidden');
    current = null;
    scan();
  } else {
    toast('删除失败：' + (r.error || ''), 4000);
  }
});

window.api.backupPath().then((p) => {
  $('backupHint').textContent = '备份：' + p;
  $('backupHint').title = p;
});

// 启动时自动扫描
(async () => {
  try {
    const a = await window.api.isAdmin();
    if (!a.admin) {
      toast('当前不是管理员：计划任务会读不到，禁用注册表/服务可能失败。请关掉后用「以管理员身份运行」重开。', 8000);
    }
  } catch { /* ignore */ }
  scan();
})();
