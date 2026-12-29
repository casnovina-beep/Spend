'use strict';
const L = window.Logic;
const CATS = ['อาหาร', 'เดินทาง', 'ช้อปปิ้ง', 'บิลและบริการ', 'สุขภาพ', 'บันเทิง', 'อื่นๆ'];
const DUE_WINDOW_DAYS = 7;
const DEFAULT_MODEL = 'claude-haiku-5-5';
const $ = (s) => document.querySelector(s);
const fmt = (n) => Math.round(n).toLocaleString('th-TH');
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---------- settings (localStorage) ----------
const SKEY = 'spend-settings-v1';
const DEFAULTS = { budget: 0, fixedBills: 0, payday: 25, proxyUrl: '', token: '', apiKey: '', model: '' };
function loadSettings() {
  try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(SKEY) || '{}')); }
  catch (e) { return Object.assign({}, DEFAULTS); }
}
let S = loadSettings();

// ---------- storage (IndexedDB v2: tx, bills, cards) ----------
const STORES = ['tx', 'bills', 'cards'];
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('spend-db', 2);
    r.onupgradeneeded = () => STORES.forEach((n) => {
      if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, { keyPath: 'id' });
    });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function store(name, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(name, mode);
    const req = fn(t.objectStore(name));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
  });
}
const dbAll = (n) => store(n, 'readonly', (s) => s.getAll());
const dbPut = (n, o) => store(n, 'readwrite', (s) => s.put(o));
const dbDel = (n, id) => store(n, 'readwrite', (s) => s.delete(id));

// ---------- render ----------
const view = { y: new Date().getFullYear(), m: new Date().getMonth() };
function shiftMonth(delta) {
  const d = new Date(view.y, view.m + delta, 1);
  view.y = d.getFullYear(); view.m = d.getMonth();
  render();
}
$('#mPrev').addEventListener('click', () => shiftMonth(-1));
$('#mNext').addEventListener('click', () => shiftMonth(1));

async function render() {
  const [all, bills, cards] = await Promise.all([dbAll('tx'), dbAll('bills'), dbAll('cards')]);
  const now = new Date();
  const txs = L.inMonth(all, view.y, view.m).sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));

  // month navigator
  $('#mLabel').textContent = new Date(view.y, view.m, 1).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
  $('#mTotal').textContent = '฿' + fmt(L.sum(txs));
  $('#mNext').disabled = view.y === now.getFullYear() && view.m === now.getMonth();

  // safe-to-spend: only shown once a budget is set
  const today = $('#today');
  $('#homeCard').hidden = !(S.budget > 0);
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

  renderDue(bills, cards, now);

  // categories
  const cats = L.byCategory(txs);
  $('#catCard').hidden = cats.length === 0;
  const catsEl = $('#cats');
  catsEl.replaceChildren();
  const max = cats.length ? cats[0].total : 1;
  cats.forEach((c) => {
    const row = el('div');
    const head = el('div'); head.className = 'tx'; head.style.cssText = 'cursor:default;border:0;padding:0';
    head.append(el('span', c.category), el('span', '฿' + fmt(c.total)));
    const bar = el('div', null, 'bar'); const i = el('i'); i.style.width = Math.round((c.total / max) * 100) + '%'; bar.append(i);
    row.append(head, bar);
    catsEl.append(row);
  });

  // transactions
  const cardName = {}; cards.forEach((c) => { cardName[c.id] = c.name; });
  const list = $('#list');
  list.replaceChildren();
  if (!txs.length) list.append(el('div', 'ยังไม่มีรายการในเดือนนี้', 'mute'));
  txs.forEach((t) => {
    const row = el('div', null, 'tx');
    const left = el('div');
    left.append(el('div', t.merchant || t.category),
      el('div', t.category + ' · ' + t.date + (t.cardId && cardName[t.cardId] ? ' · ' + cardName[t.cardId] : ''), 'mute'));
    row.append(left, el('div', '฿' + fmt(t.amount)));
    row.addEventListener('click', () => openForm(t));
    list.append(row);
  });
  const rw = L.rewards(txs, cards);
  $('#rewardLine').textContent = rw > 0 ? 'คืนเงิน/แต้มโดยประมาณเดือนนี้ ≈ ฿' + rw.toLocaleString('th-TH', { maximumFractionDigits: 2 }) + ' (คำนวณจากอัตราที่ตั้งเอง ไม่ใช่ยอดจริงจากธนาคาร)' : '';

  // bills list
  const billList = $('#billList'); billList.replaceChildren();
  const activeBills = bills.filter((b) => b.active !== false);
  if (!activeBills.length) billList.append(el('div', 'ยังไม่มีบิลหรืองวดผ่อน', 'mute'));
  activeBills.sort((a, b) => a.day - b.day).forEach((b) => {
    const row = el('div', null, 'tx');
    const left = el('div');
    left.append(el('div', b.name),
      el('div', 'ทุกวันที่ ' + b.day + (typeof b.remaining === 'number' ? ' · เหลือ ' + b.remaining + ' งวด' : ''), 'mute'));
    row.append(left, el('div', '฿' + fmt(b.amount)));
    row.addEventListener('click', () => openBill(b));
    billList.append(row);
  });

  // cards list
  const cardList = $('#cardList'); cardList.replaceChildren();
  if (!cards.length) cardList.append(el('div', 'ยังไม่มีบัตร เพิ่มบัตรเพื่อให้แอปแนะนำว่าควรรูดใบไหน', 'mute'));
  cards.forEach((c) => {
    const row = el('div', null, 'tx');
    const left = el('div');
    const nRules = Object.keys(c.rules || {}).length;
    left.append(el('div', c.name), el('div', 'ครบกำหนดวันที่ ' + c.day + ' · คืน ' + (c.defaultRate || 0) + '%' + (nRules ? ' + ' + nRules + ' หมวดพิเศษ' : ''), 'mute'));
    row.append(left);
    row.addEventListener('click', () => openCard(c));
    cardList.append(row);
  });
}

function renderDue(bills, cards, now) {
  const items = bills.map((b) => Object.assign({ kind: 'bills', label: b.name, amount: b.amount }, { item: b }))
    .concat(cards.map((c) => ({ kind: 'cards', label: 'บัตร ' + c.name, amount: null, item: c })));
  const rows = L.upcoming(items.map((x) => Object.assign({}, x.item, { _x: x })), now, DUE_WINDOW_DAYS);
  $('#dueCard').hidden = rows.length === 0;
  const box = $('#dueList'); box.replaceChildren();
  rows.forEach((r) => {
    const x = r.item._x;
    const row = el('div', null, 'tx'); row.style.cursor = 'default';
    const left = el('div');
    const when = r.daysUntil < 0 ? 'เลยกำหนด ' + (-r.daysUntil) + ' วัน' : r.daysUntil === 0 ? 'วันนี้' : 'อีก ' + r.daysUntil + ' วัน';
    left.append(el('div', x.label + (x.amount != null ? ' ฿' + fmt(x.amount) : '')),
      el('div', when + ' (' + L.fmtYMD(r.due) + ')', 'due' + (r.daysUntil < 0 ? ' late' : '')));
    const btn = el('button', 'จ่ายแล้ว', 'small');
    btn.addEventListener('click', async () => {
      await dbPut(x.kind, L.markPaid(x.item, new Date()));
      render();
    });
    row.append(left, btn);
    box.append(row);
  });
}

// ---------- transaction form ----------
const dlg = $('#dlg');
let editing = null;   // tx being edited, or null for new
let source = 'manual';
let cardTouched = false;
let cardsCache = [];

$('#fCat').replaceChildren(...CATS.map((c) => { const o = el('option', c); o.value = c; return o; }));
function setStatus(msg) { $('#status').textContent = msg || ''; }

function fillCardSelect(selected) {
  const sel = $('#fCard');
  sel.replaceChildren(...[{ id: '', name: 'ไม่ระบุ / เงินสด / โอน' }].concat(cardsCache).map((c) => { const o = el('option', c.name); o.value = c.id; return o; }));
  sel.value = selected || '';
}
function updateHint() {
  const hint = $('#fHint');
  const ranked = L.bestCards(cardsCache, $('#fCat').value);
  if (!ranked.length || ranked[0].rate <= 0) { hint.hidden = true; return; }
  hint.hidden = false;
  hint.textContent = 'แนะนำบัตร: ' + ranked[0].card.name + ' (คืน ' + ranked[0].rate + '%)';
  if (!editing && !cardTouched) $('#fCard').value = ranked[0].card.id;
}

async function openForm(tx) {
  cardsCache = await dbAll('cards');
  editing = tx;
  cardTouched = !!tx;
  source = tx ? tx.source : 'manual';
  fillCardSelect(tx ? tx.cardId : '');
  $('#fAmount').value = tx ? tx.amount : '';
  $('#fMerchant').value = tx ? tx.merchant : '';
  $('#fCat').value = tx ? tx.category : CATS[0];
  $('#fDate').value = tx ? tx.date : L.fmtYMD(new Date());
  $('#fNote').value = tx ? tx.note : '';
  $('#fDelete').hidden = !tx;
  $('#slipPrev').hidden = true;
  setStatus('');
  updateHint();
  if (!dlg.open) dlg.showModal();
}

$('#addBtn').addEventListener('click', () => openForm(null));
$('#fCancel').addEventListener('click', () => dlg.close());
$('#fCat').addEventListener('change', updateHint);
$('#fCard').addEventListener('change', () => { cardTouched = true; });
$('#fDelete').addEventListener('click', async () => {
  if (editing && confirm('ลบรายการนี้?')) { await dbDel('tx', editing.id); dlg.close(); render(); }
});
$('#form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const amount = Math.round(parseFloat($('#fAmount').value) * 100) / 100;
  const date = $('#fDate').value;
  if (!(amount > 0) || !L.parseYMD(date)) { setStatus('ยอดหรือวันที่ไม่ถูกต้อง'); return; }
  await dbPut('tx', {
    id: editing ? editing.id : newId(),
    amount: amount, date: date,
    merchant: $('#fMerchant').value.trim(), category: $('#fCat').value,
    cardId: $('#fCard').value, note: $('#fNote').value.trim(), source: source,
  });
  dlg.close();
  render();
});

// ---------- bills ----------
const billDlg = $('#billDlg');
let editingBill = null;
function openBill(b) {
  editingBill = b;
  $('#bName').value = b ? b.name : '';
  $('#bAmount').value = b ? b.amount : '';
  $('#bDay').value = b ? b.day : '';
  $('#bRemain').value = b && typeof b.remaining === 'number' ? b.remaining : '';
  $('#bDelete').hidden = !b;
  billDlg.showModal();
}
$('#billAdd').addEventListener('click', () => openBill(null));
$('#bCancel').addEventListener('click', () => billDlg.close());
$('#bDelete').addEventListener('click', async () => {
  if (editingBill && confirm('ลบ "' + editingBill.name + '"?')) { await dbDel('bills', editingBill.id); billDlg.close(); render(); }
});
$('#billForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const day = parseInt($('#bDay').value, 10);
  if (!(day >= 1 && day <= 31)) return;
  const remain = parseInt($('#bRemain').value, 10);
  const b = Object.assign({}, editingBill || { id: newId(), since: L.fmtYMD(new Date()) }, {
    name: $('#bName').value.trim(), amount: Math.max(0, parseFloat($('#bAmount').value) || 0), day: day, active: true,
  });
  if (remain >= 1) b.remaining = remain; else delete b.remaining;
  await dbPut('bills', b);
  billDlg.close();
  render();
});

// ---------- cards ----------
const cardDlg = $('#cardDlg');
let editingCard = null;
function rulesToText(rules) { return Object.keys(rules || {}).map((k) => k + '=' + rules[k]).join('\n'); }
function openCard(c) {
  editingCard = c;
  $('#cName').value = c ? c.name : '';
  $('#cDay').value = c ? c.day : '';
  $('#cRate').value = c ? c.defaultRate : 0;
  $('#cRules').value = c ? rulesToText(c.rules) : '';
  $('#cStatus').textContent = 'หมวดที่ใช้ได้: ' + CATS.join(', ');
  $('#cDelete').hidden = !c;
  cardDlg.showModal();
}
$('#cardAdd').addEventListener('click', () => openCard(null));
$('#cCancel').addEventListener('click', () => cardDlg.close());
$('#cDelete').addEventListener('click', async () => {
  if (editingCard && confirm('ลบบัตร "' + editingCard.name + '"? (รายการเก่ายังอยู่ แต่จะไม่ผูกกับบัตรนี้)')) {
    await dbDel('cards', editingCard.id); cardDlg.close(); render();
  }
});
$('#cardForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const day = parseInt($('#cDay').value, 10);
  if (!(day >= 1 && day <= 31)) return;
  const parsed = L.parseRules($('#cRules').value);
  const unknown = Object.keys(parsed.rules).filter((k) => CATS.indexOf(k) < 0);
  if (parsed.bad.length || unknown.length) {
    $('#cStatus').textContent = 'แก้ก่อนบันทึก: ' + parsed.bad.concat(unknown.map((k) => k + ' (ไม่มีหมวดนี้)')).join(' | ');
    return;
  }
  await dbPut('cards', Object.assign({}, editingCard || { id: newId() }, {
    name: $('#cName').value.trim(), day: day,
    defaultRate: Math.min(100, Math.max(0, parseFloat($('#cRate').value) || 0)), rules: parsed.rules,
  }));
  cardDlg.close();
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

// Returns the raw object the AI produced. Direct API if a key is set, else the proxy.
async function askAI(image) {
  if (S.apiKey) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json', 'x-api-key': S.apiKey, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: S.model || DEFAULT_MODEL, max_tokens: 300,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
          { type: 'text', text: L.buildSlipPrompt(CATS) },
        ] }],
      }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    return L.extractJson(data.content && data.content[0] && data.content[0].text);
  }
  const res = await fetch(S.proxyUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-app-token': S.token },
    body: JSON.stringify({ image: image, media_type: 'image/jpeg', categories: CATS }),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// ---------- free on-device OCR (tesseract.js, files in ./vendor) ----------
let tessLoading;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tessLoading) tessLoading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/tesseract.min.js';
    s.onload = () => res(window.Tesseract);
    s.onerror = () => { tessLoading = null; rej(new Error('โหลดตัวอ่านสลิปไม่ได้')); };
    document.head.append(s);
  });
  return tessLoading;
}
async function fileToCanvas(file, max) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // flatten transparency
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}
// Returns { text, parsed }. Page-segmentation mode 3 first (mode 6, the library default, missed an amount
// in testing); if no amount is found, one retry in sparse-text mode (11).
async function ocrSlip(file, onStatus) {
  const T = await loadTesseract();
  const abs = (p) => new URL(p, document.baseURI).href;
  onStatus('กำลังโหลดตัวอ่านสลิป (ครั้งแรกอาจช้า)…');
  // Thai + English: Thai-only misread English shop names ("A la carte restaurant") in real-slip testing.
  const worker = await T.createWorker('tha+eng', 1, {
    workerPath: abs('vendor/worker.min.js'), corePath: abs('vendor/core'), langPath: abs('vendor/lang'), gzip: true,
  });
  try {
    const canvas = await fileToCanvas(file, 2200);
    let text = '', parsed = null;
    for (const psm of ['3', '11']) {
      onStatus('กำลังอ่านสลิป…');
      await worker.setParameters({ tessedit_pageseg_mode: psm });
      text = (await worker.recognize(canvas)).data.text;
      parsed = L.parseSlipText(text, new Date());
      if (parsed.amount != null) break;
    }
    return { text: text, parsed: parsed };
  } finally {
    worker.terminate();
  }
}

async function handleSlip(file) {
  await openForm(null);
  source = 'slip';
  const prev = $('#slipPrev');
  prev.src = URL.createObjectURL(file);
  prev.hidden = false;
  $('#ocrBox').hidden = true;
  const useAI = !!(S.apiKey || S.proxyUrl);
  setStatus(useAI ? 'กำลังอ่านสลิปด้วย AI…' : 'กำลังอ่านสลิป…');
  try {
    let raw, label;
    if (useAI) { raw = await askAI(await toJpegB64(file, 1280)); label = 'AI อ่านให้แล้ว'; }
    else {
      const r = await ocrSlip(file, setStatus);
      raw = r.parsed; label = 'อ่านในเครื่องให้แล้ว (ฟรี)';
      $('#ocrText').textContent = r.text.trim() || '(อ่านข้อความไม่ได้)';
      $('#ocrBox').hidden = false;
    }
    const d = L.cleanExtraction(raw, CATS, new Date());
    if (d.amount == null) { setStatus('อ่านยอดไม่ได้ — กรอกเอง (ดูข้อความที่อ่านได้ด้านล่าง)'); return; }
    $('#fAmount').value = d.amount;
    $('#fMerchant').value = d.merchant;
    $('#fCat').value = d.category;
    if (d.date) $('#fDate').value = d.date;
    updateHint();
    setStatus(label + ' — ตรวจยอด/วันที่/ร้านให้ดีก่อนกดบันทึก' + (d.date ? '' : ' (อ่านวันที่ไม่ได้ ใช้วันนี้)'));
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
  $('#sKey').value = S.apiKey;
  $('#sModel').value = S.model;
  $('#sProxy').value = S.proxyUrl;
  $('#sToken').value = S.token;
}
$('#sSave').addEventListener('click', () => {
  S = {
    budget: Math.max(0, parseFloat($('#sBudget').value) || 0),
    fixedBills: Math.max(0, parseFloat($('#sFixed').value) || 0),
    payday: Math.min(31, Math.max(1, parseInt($('#sPayday').value, 10) || 25)),
    apiKey: $('#sKey').value.trim(),
    model: $('#sModel').value.trim(),
    proxyUrl: $('#sProxy').value.trim(),
    token: $('#sToken').value,
  };
  localStorage.setItem(SKEY, JSON.stringify(S));
  $('#settings').open = false;
  render();
});

$('#exportBtn').addEventListener('click', async () => {
  const all = (await dbAll('tx')).sort((a, b) => a.date.localeCompare(b.date));
  const cards = {}; (await dbAll('cards')).forEach((c) => { cards[c.id] = c.name; });
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const csv = '\ufeff' + ['date,amount,category,merchant,card,note,source']
    .concat(all.map((t) => [t.date, t.amount, t.category, t.merchant, cards[t.cardId] || '', t.note, t.source].map(q).join(','))).join('\n');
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
