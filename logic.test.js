'use strict';
// Run: node logic.test.js
const L = require('./logic.js');
const assert = require('assert');
const ymd = (d) => L.fmtYMD(d);
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

t('period: mid-month, payday 25', () => {
  const p = L.periodFor(new Date(2026, 11, 21), 25);
  assert.strictEqual(ymd(p.start), '2026-11-25');
  assert.strictEqual(ymd(p.next), '2026-12-25');
});
t('period: after payday rolls into next year', () => {
  const p = L.periodFor(new Date(2026, 11, 26), 25);
  assert.strictEqual(ymd(p.start), '2026-12-25');
  assert.strictEqual(ymd(p.next), '2027-01-25');
});
t('period: payday 31 clamps to short month', () => {
  const p = L.periodFor(new Date(2027, 2, 1), 31);
  assert.strictEqual(ymd(p.start), '2027-02-28');
  assert.strictEqual(ymd(p.next), '2027-03-31');
});
t('period: today is payday starts new period', () => {
  const p = L.periodFor(new Date(2026, 11, 25), 25);
  assert.strictEqual(ymd(p.start), '2026-12-25');
});

t('safe-to-spend: hand-computed example', () => {
  // now 2026-12-21, payday 25 -> daysLeft = 4 (21,22,23,24). budget 20000, fixed 8000.
  // spent before today = 3000 (on 12-01), spent today = 100.
  // dailyBase = (20000-8000-3000)/4 = 2250 ; leftToday = 2150 ; remaining = 8900
  const txs = [
    { date: '2026-12-01', amount: 3000, category: 'อาหาร' },
    { date: '2026-12-21', amount: 100, category: 'อาหาร' },
    { date: '2026-11-20', amount: 999, category: 'อาหาร' }, // previous period, must be ignored
  ];
  const r = L.safeToSpend({ txs, now: new Date(2026, 11, 21, 15, 0), budget: 20000, fixedBills: 8000, payday: 25 });
  assert.strictEqual(r.daysLeft, 4);
  assert.strictEqual(r.spent, 3100);
  assert.strictEqual(r.dailyBase, 2250);
  assert.strictEqual(r.leftToday, 2150);
  assert.strictEqual(r.remaining, 8900);
});
t('safe-to-spend: overspent goes negative', () => {
  const r = L.safeToSpend({ txs: [{ date: '2026-12-21', amount: 5000, category: 'x' }],
    now: new Date(2026, 11, 21), budget: 4000, fixedBills: 0, payday: 25 });
  assert.ok(r.leftToday < 0);
});

t('parseYMD rejects impossible dates', () => {
  assert.strictEqual(L.parseYMD('2026-02-31'), null);
  assert.strictEqual(L.parseYMD('abc'), null);
});

const cats = ['อาหาร', 'อื่นๆ'];
const now = new Date(2026, 11, 21);
t('cleanExtraction: Buddhist year is converted', () => {
  const r = L.cleanExtraction({ amount: '120.5', merchant: ' ร้านA ', date: '2569-12-20', category: 'อาหาร' }, cats, now);
  assert.deepStrictEqual(r, { amount: 120.5, merchant: 'ร้านA', date: '2026-12-20', category: 'อาหาร' });
});
t('cleanExtraction: bad amount / future date / unknown category are dropped', () => {
  const r = L.cleanExtraction({ amount: -5, date: '2030-01-01', category: 'zzz' }, cats, now);
  assert.deepStrictEqual(r, { amount: null, merchant: '', date: null, category: 'อื่นๆ' });
});
t('byCategory sorts descending', () => {
  const r = L.byCategory([{ category: 'a', amount: 1 }, { category: 'b', amount: 5 }, { category: 'a', amount: 2 }]);
  assert.deepStrictEqual(r, [{ category: 'b', total: 5 }, { category: 'a', total: 3 }]);
});

t('inMonth: calendar month only, year boundary safe', () => {
  const txs = [{ date: '2026-12-01', amount: 1 }, { date: '2026-12-31', amount: 2 }, { date: '2027-01-01', amount: 4 },
    { date: '2025-12-15', amount: 8 }, { date: '2026-11-30', amount: 16 }];
  assert.strictEqual(L.sum(L.inMonth(txs, 2026, 11)), 3);   // Dec 2026
  assert.strictEqual(L.sum(L.inMonth(txs, 2027, 0)), 4);    // Jan 2027
  assert.strictEqual(L.inMonth(txs, 2026, 0).length, 0);    // Jan 2026 empty
});

// ---------- bills / installments ----------
const D = (y, m, d, h) => new Date(y, m - 1, d, h || 12);
t('nextDue: clamps day 31 in February and rolls to next month', () => {
  assert.strictEqual(ymd(L.nextDue(D(2027, 2, 10), 31)), '2027-02-28');
  assert.strictEqual(ymd(L.nextDue(D(2026, 12, 26), 25)), '2027-01-25');
  assert.strictEqual(ymd(L.nextDue(D(2026, 12, 25), 25)), '2026-12-25'); // today counts
});
t('currentDue: upcoming bill, 4 days away', () => {
  const c = L.currentDue({ day: 25, since: '2026-01-01' }, D(2026, 12, 21));
  assert.strictEqual(ymd(c.due), '2026-12-25');
  assert.strictEqual(c.daysUntil, 4);
});
t('markPaid moves to next month; unpaid-and-late shows overdue until paid', () => {
  const bill = { day: 25, since: '2026-01-01' };
  const paid = L.markPaid(bill, D(2026, 12, 21));
  assert.strictEqual(paid.paidFor, '2026-12-25');
  assert.strictEqual(ymd(L.currentDue(paid, D(2026, 12, 22)).due), '2027-01-25');
  const late = L.currentDue(bill, D(2026, 12, 28));           // 3 days after the 25th, never paid
  assert.strictEqual(late.daysUntil, -3);
  const paidLate = L.markPaid(bill, D(2026, 12, 28));          // pays the overdue one, not next month's
  assert.strictEqual(paidLate.paidFor, '2026-12-25');
  assert.strictEqual(L.currentDue(paidLate, D(2026, 12, 28)).daysUntil, 28);
});
t('currentDue: bill created after this month\'s due date is not shown overdue', () => {
  const c = L.currentDue({ day: 5, since: '2026-12-20' }, D(2026, 12, 21));
  assert.strictEqual(ymd(c.due), '2027-01-05');
});
t('overdue older than 10 days is dropped (rolls to next due)', () => {
  const c = L.currentDue({ day: 5, since: '2026-01-01' }, D(2026, 12, 21));
  assert.strictEqual(ymd(c.due), '2027-01-05');
});
t('markPaid counts down installments and deactivates at 0', () => {
  let b = { day: 10, remaining: 2, since: '2026-01-01' };
  b = L.markPaid(b, D(2026, 12, 8));
  assert.strictEqual(b.remaining, 1); assert.notStrictEqual(b.active, false);
  b = L.markPaid(b, D(2027, 1, 8));
  assert.strictEqual(b.remaining, 0); assert.strictEqual(b.active, false);
  assert.strictEqual(L.upcoming([b], D(2027, 1, 9), 30).length, 0);
});
t('upcoming: window filter + sort order', () => {
  const items = [{ id: 'a', day: 30, since: '2026-01-01' }, { id: 'b', day: 23, since: '2026-01-01' }, { id: 'c', day: 2, since: '2026-01-01' }];
  const r = L.upcoming(items, D(2026, 12, 21), 10);
  assert.deepStrictEqual(r.map((x) => x.item.id), ['b', 'a']); // c is 12 days away
});

// ---------- cards ----------
t('parseRules: parses, accepts % and commas, reports bad lines', () => {
  const r = L.parseRules('อาหาร=5\nเดินทาง = 2.5%, ช้อปปิ้ง=abc, x=150');
  assert.deepStrictEqual(r.rules, { 'อาหาร': 5, 'เดินทาง': 2.5 });
  assert.deepStrictEqual(r.bad, ['ช้อปปิ้ง=abc', 'x=150']);
});
t('bestCards: category rule beats default; sorted desc', () => {
  const cards = [{ id: '1', name: 'A', defaultRate: 1, rules: { 'อาหาร': 5 } }, { id: '2', name: 'B', defaultRate: 2, rules: {} }];
  const food = L.bestCards(cards, 'อาหาร');
  assert.strictEqual(food[0].card.name, 'A'); assert.strictEqual(food[0].rate, 5);
  const other = L.bestCards(cards, 'เดินทาง');
  assert.strictEqual(other[0].card.name, 'B'); assert.strictEqual(other[0].rate, 2);
});
t('rewards: only counts txs with a card', () => {
  const cards = [{ id: '1', defaultRate: 1, rules: { 'อาหาร': 5 } }];
  const txs = [{ amount: 200, category: 'อาหาร', cardId: '1' }, { amount: 1000, category: 'อื่นๆ', cardId: '1' }, { amount: 999, category: 'อาหาร' }];
  assert.strictEqual(L.rewards(txs, cards), 20); // 200*5% + 1000*1%
});

// ---------- AI helpers ----------
t('extractJson: handles fenced / chatty replies and garbage', () => {
  assert.deepStrictEqual(L.extractJson('```json\n{"amount": 85}\n```'), { amount: 85 });
  assert.deepStrictEqual(L.extractJson('Sure! {"amount": 1, "merchant": "x"} done'), { amount: 1, merchant: 'x' });
  assert.strictEqual(L.extractJson('no json here'), null);
  assert.strictEqual(L.extractJson('{broken'), null);
});
t('buildSlipPrompt includes categories', () => {
  assert.ok(L.buildSlipPrompt(['อาหาร', 'อื่นๆ']).includes('["อาหาร","อื่นๆ"]'));
});

// ---------- free OCR text parsing (inputs copied from real tesseract.js output on synthetic slips) ----------
const NOW = new Date(2026, 11, 29, 12);
const SLIP1 = 'โอนเงินสําเร็จ\n28 ธ.ค. 69 - 10:15 น.\nจํานวน\n1,250.00 บาท\nค่าธรรมเนียม 0.00 บาท\nจาก\nนาย ทดสอบ ระบบ\n2๐๐-%-%1234-%\nไปยัง\nร้านกาแฟ ดอยช้าง\nรหัสอ้างอิง 2026122810150001';
const SLIP2 = 'โอนเงินสําเร็จ\n5 พ.ย. 2569 18:40\nจํานวน\nค่าธรรมเนียม 0.00 บาท\nจาก\nนาย ทดสอบ ระบบ\n2๐๐-%-%1234-%\nไปยัง\nนาย สมชาย ใจดี\nรหัสอ้างอิง 2026110518400002';
const SLIP3 = 'โอนเงินสําเร็จ\n20 ธ.ุค. 69 07:32 น.\nจํานวน\n12,300.50 บาท\nคําธรรมเนียม 0.00 บาท\nจาก\nนาย ทดสอบ ระบบ\nว๐๐๕๓%-%1234-%\nไปยัง\nบริษัท ไฟฟ้า จํากัด\nรหัสอ้างอิง 2026122007320003';
t('parseSlipText: slip1 (amount, BE 2-digit year, merchant on next line, food category)', () => {
  assert.deepStrictEqual(L.parseSlipText(SLIP1, NOW), { amount: 1250, merchant: 'ร้านกาแฟ ดอยช้าง', date: '2026-12-28', category: 'อาหาร' });
});
t('parseSlipText: garbled month "ธ.ุค." still parses; fee line ignored; utility category', () => {
  assert.deepStrictEqual(L.parseSlipText(SLIP3, NOW), { amount: 12300.5, merchant: 'บริษัท ไฟฟ้า จำกัด', date: '2026-12-20', category: 'บิลและบริการ' });
});
t('parseSlipText: missing amount stays null (never invents one from the 0.00 fee); 4-digit BE year; person -> อื่นๆ', () => {
  const r = L.parseSlipText(SLIP2, NOW);
  assert.strictEqual(r.amount, null);
  assert.strictEqual(r.date, '2026-11-05');
  assert.strictEqual(r.merchant, 'นาย สมชาย ใจดี');
  assert.strictEqual(r.category, 'อื่นๆ');
});
t('parseSlipText: label and number on same line, English month, separators garbled by OCR', () => {
  const r = L.parseSlipText('Transfer successful\nDec 28, 2026\nAmount 85.00 THB\nTo: Shopee\n', NOW);
  assert.strictEqual(r.amount, 85); assert.strictEqual(r.merchant, 'Shopee'); assert.strictEqual(r.category, 'ช้อปปิ้ง');
  assert.strictEqual(L.parseSlipText('28 Dec 2026\nจำนวน 1.250.00 บาท', NOW).amount, 1250);
  assert.strictEqual(L.parseSlipText('จำนวน 12,300,50 บาท', NOW).amount, 12300.5);
});
t('parseSlipText: Thai digits, 2-digit year does not land in the future, garbage -> nulls', () => {
  assert.strictEqual(L.parseSlipText('๒๘ ธ.ค. ๖๙\nจำนวน ๑๒๐.๐๐ บาท', NOW).amount, 120);
  assert.strictEqual(L.parseSlipText('๒๘ ธ.ค. ๖๙', NOW).date, '2026-12-28');
  const g = L.parseSlipText('asdf qwer\nnothing here', NOW);
  assert.deepStrictEqual(g, { amount: null, merchant: '', date: null, category: 'อื่นๆ' });
});
t('parseSlipText: result passes through cleanExtraction unchanged for valid data', () => {
  const r = L.cleanExtraction(L.parseSlipText(SLIP1, NOW), ['อาหาร', 'อื่นๆ'], NOW);
  assert.deepStrictEqual(r, { amount: 1250, merchant: 'ร้านกาแฟ ดอยช้าง', date: '2026-12-28', category: 'อาหาร' });
});

// ---------- REAL Krungthai slips (OCR output copied from real runs; people's names replaced with fake ones) ----------
const REAL_TRANSFER = '9 เอน |(หนทยูไทลเ\n[ กรุงไทย\nโอนเงินสําเรือ\nรหัสอฮ้างอิง เธ9๒0ฝ่ส่อ61โ6974ล3ฝ่\n๐  อาก\nนายทดสอบ ระบบ\nกรุงไทย\n%%%-%-%%675-9\n5  ไปยัง\nนาย สมชาย ใจดี\nพร้อมเพย์\n%%%-%%%%%%%%-5919\nจํานวนเงิน                         100.00 บาท\nค่าธรรมเนียม                           0.00 บาท\nนที่ทํารายการ                 28 ธ.ค. 2569 - 19:48';
const REAL_DROPPED_DOT = 'โอนเงินสําเรือ\n๐  อาก\nนายทดสอบ ระบบ\n%%%-%-%%675-9\n๒    ไปยัง\nนางสาว สมหญิง ตัวอย่าง\nพร้อมเพย์\n%%% %%% 3699\nจํานวนเงิน                          30 00 บาท\nค่าธรรมเนียม                           0.00 บาท\nนทีทํารายการ                 28 ธ.ค. 2569 - 18:17';
const REAL_BILL_ENG = 'จ่ายบิลสําเร็อ\nรหัสอ้างอิง\n(26122863621896610414\n๐  อาก\nนายทดสอบ ระบบ\n%%%-%-%%675-9\nต   ไปยัง\nA la carte restaurant\n(010753600031501)\nรหัสร้านค้า                   6<8000002124555\nรหัสธุรกรรม            6๕6250046ธ800000ม21245\n5\nจํานวนเงิน                   70.00 บาท\nค่าธรรมเนียม                            0.00 บาท\nนทีทํารายการ                 28 ธ.ค. 2569 - 18:22';
t('real slip (transfer): amount, date and recipient found despite icon junk before "ไปยัง"', () => {
  assert.deepStrictEqual(L.parseSlipText(REAL_TRANSFER, NOW), { amount: 100, merchant: 'นาย สมชาย ใจดี', date: '2026-12-28', category: 'อื่นๆ' });
});
t('real slip: decimal point lost by OCR ("30 00 บาท") still gives 30', () => {
  const r = L.parseSlipText(REAL_DROPPED_DOT, NOW);
  assert.strictEqual(r.amount, 30); assert.strictEqual(r.merchant, 'นางสาว สมหญิง ตัวอย่าง'); assert.strictEqual(r.date, '2026-12-28');
});
t('real slip (bill payment, English merchant name): restaurant -> อาหาร; merchant-code line is not taken as the name', () => {
  assert.deepStrictEqual(L.parseSlipText(REAL_BILL_ENG, NOW), { amount: 70, merchant: 'A la carte restaurant', date: '2026-12-28', category: 'อาหาร' });
  assert.strictEqual(L.parseSlipText('รหัสร้านค้า KB000002124555\nจำนวนเงิน 5.00 บาท', NOW).merchant, '');
});

console.log('\n' + n + ' tests passed');
