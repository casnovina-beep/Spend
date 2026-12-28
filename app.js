'use strict';
const L = window.Logic;
const CATS = ['อาหาร', 'เดินทาง', 'ช้อปปิ้ง', 'บิลและบริการ', 'สุขภาพ', 'บันเทิง', 'อื่นๆ'];
const $ = (s) => document.querySelector(s);
const fmt = (n) => Math.round(n).toLocaleString('th-TH');

// ---------- settings (localStorage) ----------
const SKEY = 'spend-settings-v1';
const DEFAULTS = { budget: 0, fixedBills: 0, payday: 25, proxyUrl: '', token: '' }; // budget 0 = "not set yet"
function loadSettings() {
  try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(SKEY) || '{}')); }
  catch (e) { return Object.assign({}, DEFAULTS); }
}
let S = loadSettings();

// ---------- storage (IndexedDB) ----------
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('spend-db', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('tx', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function store(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('tx', mode);
    const req = fn(t.objectStore('tx'));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
  });
}
const dbAll = () => store('readonly', (s) => s.getAll());
const dbPut = (tx) => store('readwrite', (s) => s.put(tx));
const dbDel = (id) => store('readwrite', (s) => s.delete(id));

// ---------- render ----------
async function render() {
  const all = await dbAll();
  const now = new Date();
  const p = L.periodFor(now, S.payday);
  const txs = L.inPeriod(all, p).sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));

  const today = $('#today');
  if (S.budget > 0) {
    const r = L.safeToSpend({ txs: all, now: now, budget: S.budget, fixedBills: S.fixedBills, payday: S.payday });
    today.textContent = (r.leftToday < 0 ? '-' : '') + '฿' + fmt(Math.abs(r.leftToday));
    today.className = 'big' + (r.leftToday < 0 ? ' over' : '');
    $('#sub').textContent = 'เหลือรอบนี้ ฿' + fmt(r.remaining) + ' · อีก ' + r.daysLeft + ' วันถึงเงินเดือน';
  } else {
    today.textContent = '–';
    today.className = 'big';
    $('#sub').textContent = 'ตั้งงบในเมนูตั้งค่าก่อน แล้วตัวเลขนี้จะขึ้น';
  }

  const cats = L.byCategory(txs);
  $('#catCard').hidden = cats.length === 0;
  const catsEl = $('#cats');
  catsEl.replaceChildren();
  const max = cats.length ? cats[0].total : 1;
  cats.forEach((c) => {
    const row = document.createElement('div');
    const head = document.createElement('div');
    head.className = 'tx';
    head.style.cursor = 'default';
    head.style.border = '0';
    head.style.padding = '0';
    const a = document.createElement('span'); a.textContent = c.category;
    const b = document.createElement('span'); b.textContent = '฿' + fmt(c.total);
    head.append(a, b);
    const bar = document.createElement('div'); bar.className = 'bar';
    const i = document.createElement('i'); i.style.width = Math.round((c.total / max) * 100) + '%';
    bar.append(i);
    row.append(head, bar);
    catsEl.append(row);
  });

  const list = $('#list');
  list.replaceChildren();
  if (!txs.length) { list.textContent = 'ยังไม่มีรายการในรอบนี้'; list.className = 'mute'; }
  else list.className = '';
  txs.forEach((t) => {
    const row = document.createElement('div');
    row.className = 'tx';
    const left = document.createElement('div');
    const name = document.createElement('div'); name.textContent = t.merchant || t.category;
    const meta = document.createElement('div'); meta.className = 'mute'; meta.textContent = t.category + ' · ' + t.date;
    left.append(name, meta);
    const amt = document.createElement('div'); amt.textContent = '฿' + fmt(t.amount);
    row.append(left, amt);
    row.addEventListener('click', () => openForm(t));
    list.append(row);
  });
}

// ---------- form ----------
const dlg = $('#dlg');
let editing = null;   // tx being edited, or null for new
let source = 'manual';

$('#fCat').replaceChildren(...CATS.map((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c; return o; }));

function setStatus(msg) { $('#status').textContent = msg || ''; }

function openForm(tx) {
  editing = tx;
  source = tx ? tx.source : 'manual';
  $('#fAmount').value = tx ? tx.amount : '';
  $('#fMerchant').value = tx ? tx.merchant : '';
  $('#fCat').value = tx ? tx.category : CATS[0];
  $('#fDate').value = tx ? tx.date : L.fmtYMD(new Date());
  $('#fNote').value = tx ? tx.note : '';
  $('#fDelete').hidden = !tx;
  $('#slipPrev').hidden = true;
  setStatus('');
  dlg.showModal();
}

$('#addBtn').addEventListener('click', () => openForm(null));
$('#fCancel').addEventListener('click', () => dlg.close());
$('#fDelete').addEventListener('click', async () => {
  if (editing && confirm('ลบรายการนี้?')) { await dbDel(editing.id); dlg.close(); render(); }
});
$('#form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const amount = Math.round(parseFloat($('#fAmount').value) * 100) / 100;
  const date = $('#fDate').value;
  if (!(amount > 0) || !L.parseYMD(date)) { setStatus('ยอดหรือวันที่ไม่ถูกต้อง'); return; }
  const tx = {
    id: editing ? editing.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    amount: amount, date: date,
    merchant: $('#fMerchant').value.trim(), category: $('#fCat').value,
    note: $('#fNote').value.trim(), source: source,
  };
  await dbPut(tx);
  dlg.close();
  render();
});

// ---------- slip -> AI ----------
function blobToB64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}
async function toJpegB64(file, max) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  return blobToB64(blob);
}

async function handleSlip(file) {
  openForm(null);
  source = 'slip';
  const prev = $('#slipPrev');
  prev.src = URL.createObjectURL(file);
  prev.hidden = false;
  if (!S.proxyUrl) { setStatus('ยังไม่ได้ตั้ง proxy — กรอกเองจากรูปด้านบน'); return; }
  setStatus('กำลังอ่านสลิป…');
  try {
    const res = await fetch(S.proxyUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-app-token': S.token },
      body: JSON.stringify({ image: await toJpegB64(file, 1280), media_type: 'image/jpeg', categories: CATS }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = L.cleanExtraction(await res.json(), CATS, new Date());
    if (d.amount == null) { setStatus('อ่านยอดไม่ได้ — กรอกเอง'); return; }
    $('#fAmount').value = d.amount;
    $('#fMerchant').value = d.merchant;
    $('#fCat').value = d.category;
    if (d.date) $('#fDate').value = d.date;
    setStatus('AI อ่านให้แล้ว — ตรวจยอด/วันที่ก่อนกดบันทึก');
  } catch (err) {
    setStatus('อ่านไม่สำเร็จ (' + err.message + ') — กรอกเอง');
  }
}

$('#slipBtn').addEventListener('click', () => $('#slipFile').click());
$('#slipFile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) handleSlip(f);
});

// Image shared from another Android app (via the service worker's share target).
async function checkShared() {
  if (!/[?&]shared=1/.test(location.search) || !('caches' in window)) return;
  history.replaceState(null, '', location.pathname);
  const c = await caches.open('spend-shared');
  const key = new URL('shared-slip', document.baseURI).href;
  const hit = await c.match(key);
  if (!hit) return;
  const blob = await hit.blob();
  await c.delete(key);
  handleSlip(new File([blob], 'slip.jpg', { type: blob.type || 'image/jpeg' }));
}

// ---------- settings UI ----------
function fillSettings() {
  $('#sBudget').value = S.budget || '';
  $('#sFixed').value = S.fixedBills || '';
  $('#sPayday').value = S.payday;
  $('#sProxy').value = S.proxyUrl;
  $('#sToken').value = S.token;
}
$('#sSave').addEventListener('click', () => {
  const payday = Math.min(31, Math.max(1, parseInt($('#sPayday').value, 10) || 25));
  S = {
    budget: Math.max(0, parseFloat($('#sBudget').value) || 0),
    fixedBills: Math.max(0, parseFloat($('#sFixed').value) || 0),
    payday: payday,
    proxyUrl: $('#sProxy').value.trim(),
    token: $('#sToken').value,
  };
  localStorage.setItem(SKEY, JSON.stringify(S));
  $('#settings').open = false;
  render();
});

$('#exportBtn').addEventListener('click', async () => {
  const all = (await dbAll()).sort((a, b) => a.date.localeCompare(b.date));
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const csv = '\ufeff' + ['date,amount,category,merchant,note,source']
    .concat(all.map((t) => [t.date, t.amount, t.category, t.merchant, t.note, t.source].map(q).join(','))).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'spend-' + L.fmtYMD(new Date()) + '.csv';
  a.click();
});

// ---------- boot ----------
fillSettings();
render();
checkShared();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
