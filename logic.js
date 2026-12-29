'use strict';
// Pure logic (no DOM) so it can be tested with node.
// Dates are 'YYYY-MM-DD' strings in local time. Amounts are THB numbers.
(function (root) {
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtYMD(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseYMD(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return fmtYMD(d) === s ? d : null; // rejects 2026-02-31 etc.
  }
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function clampDay(y, m, day) { return Math.min(day, new Date(y, m + 1, 0).getDate()); }

  // Pay period containing `now`: [start, next). Payday > month length is clamped to month end.
  function periodFor(now, payday) {
    const today = startOfDay(now);
    let start = new Date(today.getFullYear(), today.getMonth(), clampDay(today.getFullYear(), today.getMonth(), payday));
    if (start > today) {
      const pm = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      start = new Date(pm.getFullYear(), pm.getMonth(), clampDay(pm.getFullYear(), pm.getMonth(), payday));
    }
    const nm = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    const next = new Date(nm.getFullYear(), nm.getMonth(), clampDay(nm.getFullYear(), nm.getMonth(), payday));
    return { start: start, next: next, today: today };
  }

  function inPeriod(txs, p) {
    return txs.filter(function (t) {
      const d = parseYMD(t.date);
      return d && d >= p.start && d < p.next;
    });
  }

  // Calendar month (m0 = 0..11). Dates are 'YYYY-MM-DD' so a prefix match is exact.
  function inMonth(txs, y, m0) {
    const prefix = y + '-' + pad(m0 + 1) + '-';
    return txs.filter(function (t) { return typeof t.date === 'string' && t.date.indexOf(prefix) === 0; });
  }

  function sum(txs) { return txs.reduce(function (a, t) { return a + (+t.amount || 0); }, 0); }

  // Daily allowance = (budget - fixed bills - spent before today) / days left (today included).
  // Using "spent before today" keeps the daily number stable through the day.
  function safeToSpend(o) {
    const p = periodFor(o.now, o.payday);
    const txs = inPeriod(o.txs, p);
    const todayStr = fmtYMD(p.today);
    const spent = sum(txs);
    const spentToday = sum(txs.filter(function (t) { return t.date === todayStr; }));
    const daysLeft = Math.max(1, Math.round((p.next - p.today) / 86400000));
    const remaining = o.budget - o.fixedBills - spent;
    const dailyBase = (o.budget - o.fixedBills - (spent - spentToday)) / daysLeft;
    return {
      periodStart: p.start, nextPayday: p.next, daysLeft: daysLeft,
      spent: spent, spentToday: spentToday, remaining: remaining,
      dailyBase: dailyBase, leftToday: dailyBase - spentToday
    };
  }

  function byCategory(txs) {
    const m = {};
    txs.forEach(function (t) { m[t.category] = (m[t.category] || 0) + (+t.amount || 0); });
    return Object.keys(m).map(function (k) { return { category: k, total: m[k] }; })
      .sort(function (a, b) { return b.total - a.total; });
  }

  // Sanitise what the AI returned. Never trust it blindly.
  function cleanExtraction(x, cats, now) {
    const out = { amount: null, merchant: '', date: null, category: 'อื่นๆ' };
    if (!x || typeof x !== 'object') return out;
    const a = Number(x.amount);
    if (isFinite(a) && a > 0 && a < 10000000) out.amount = Math.round(a * 100) / 100;
    if (typeof x.merchant === 'string') out.merchant = x.merchant.trim().slice(0, 80);
    if (typeof x.date === 'string') {
      let s = x.date.trim();
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (m && +m[1] > 2400) s = (+m[1] - 543) + '-' + m[2] + '-' + m[3]; // Buddhist Era slipped through
      const d = parseYMD(s);
      const tomorrow = new Date(startOfDay(now).getTime() + 2 * 86400000);
      if (d && d < tomorrow) out.date = s; // ignore future dates
    }
    if (cats.indexOf(x.category) >= 0) out.category = x.category;
    return out;
  }

  // ---------- bills / installments / card due dates ----------
  // An item is { day: 1..31, since?: 'YYYY-MM-DD', paidFor?: 'YYYY-MM-DD', remaining?: number, active?: bool }.
  // `paidFor` = the due date that was last marked paid. Used for bills AND credit cards (day = card due day).
  function monthDue(y, m, day) {
    const base = new Date(y, m, 1); // normalises m outside 0..11
    return new Date(base.getFullYear(), base.getMonth(), clampDay(base.getFullYear(), base.getMonth(), day));
  }
  function nextDue(now, day) {
    const t = startOfDay(now);
    const d = monthDue(t.getFullYear(), t.getMonth(), day);
    return d >= t ? d : monthDue(t.getFullYear(), t.getMonth() + 1, day);
  }
  // The due date the user should act on: an unpaid one up to 10 days overdue, else the next unpaid one.
  function currentDue(item, now) {
    const t = startOfDay(now), day = +item.day;
    const nd = nextDue(now, day);
    const prev = monthDue(nd.getFullYear(), nd.getMonth() - 1, day);
    const prevS = fmtYMD(prev);
    const overdueDays = Math.round((t - prev) / 86400000);
    const paidPrev = item.paidFor && item.paidFor >= prevS;
    if (!paidPrev && overdueDays >= 1 && overdueDays <= 10 && (!item.since || prevS >= item.since)) {
      return { due: prev, daysUntil: -overdueDays };
    }
    let due = nd;
    if (item.paidFor && item.paidFor >= fmtYMD(nd)) due = monthDue(nd.getFullYear(), nd.getMonth() + 1, day);
    return { due: due, daysUntil: Math.round((due - t) / 86400000) };
  }
  function upcoming(items, now, windowDays) {
    const out = [];
    items.forEach(function (it) {
      const day = +it.day;
      if (it.active === false || !(day >= 1 && day <= 31)) return;
      const c = currentDue(it, now);
      if (c.daysUntil <= windowDays) out.push({ item: it, due: c.due, daysUntil: c.daysUntil });
    });
    return out.sort(function (a, b) { return a.daysUntil - b.daysUntil; });
  }
  function markPaid(item, now) {
    const c = currentDue(item, now);
    const n = Object.assign({}, item, { paidFor: fmtYMD(c.due) });
    if (typeof n.remaining === 'number') {
      n.remaining = Math.max(0, n.remaining - 1);
      if (n.remaining === 0) n.active = false;
    }
    return n;
  }

  // ---------- credit cards: rules + best card ----------
  // "อาหาร=5" lines (newline or comma separated) -> { อาหาร: 5 }
  function parseRules(text) {
    const rules = {}, bad = [];
    String(text || '').split(/[\n,]+/).forEach(function (line) {
      const s = line.trim();
      if (!s) return;
      const m = /^(.+?)\s*=\s*(\d+(?:\.\d+)?)\s*%?$/.exec(s);
      if (m && +m[2] <= 100) rules[m[1].trim()] = +m[2]; else bad.push(s);
    });
    return { rules: rules, bad: bad };
  }
  function rateFor(card, category) {
    const r = card.rules && card.rules[category];
    return typeof r === 'number' ? r : (+card.defaultRate || 0);
  }
  function bestCards(cards, category) {
    return cards.map(function (c) { return { card: c, rate: rateFor(c, category) }; })
      .sort(function (a, b) { return b.rate - a.rate; });
  }
  function rewards(txs, cards) {
    const byId = {};
    cards.forEach(function (c) { byId[c.id] = c; });
    let total = 0;
    txs.forEach(function (t) {
      const c = t.cardId && byId[t.cardId];
      if (c) total += (+t.amount || 0) * rateFor(c, t.category) / 100;
    });
    return Math.round(total * 100) / 100;
  }

  // ---------- AI slip reading ----------
  function buildSlipPrompt(cats) {
    return 'This is a Thai bank transfer or payment slip (for example from Krungthai NEXT or another bank app). ' +
      'Return ONLY a JSON object, no other text: ' +
      '{"amount": number in THB, "merchant": "recipient or shop name", ' +
      '"date": "YYYY-MM-DD in the Gregorian calendar (subtract 543 if the slip shows a Buddhist Era year) or null", ' +
      '"category": one of ' + JSON.stringify(cats) + '}. ' +
      'Do not include account numbers or any personal identifiers. ' +
      'If this is not a slip or the amount is unreadable, return {"amount": null}.';
  }
  function extractJson(text) {
    const m = /\{[\s\S]*\}/.exec(String(text || ''));
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch (e) { return null; }
  }

  // ---------- free on-device OCR: turn raw slip text into {amount, merchant, date, category} ----------
  const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
  function normThai(s) { // OCR writes sara am as nikhahit+sara aa; Thai digits -> ASCII
    return String(s || '').replace(/\u0E4D\u0E32/g, '\u0E33')
      .replace(/[๐-๙]/g, function (c) { return String(THAI_DIGITS.indexOf(c)); });
  }
  // For fuzzy month matching only: drop sara u/uu, tone marks and thanthakhat that OCR adds or loses.
  function monthKey(s) { return normThai(s).replace(/[\u0E38\u0E39\u0E48-\u0E4C]/g, ''); }

  const MONTHS_TH = [
    ['ม.ค.', 'มกราคม'], ['ก.พ.', 'กุมภาพันธ์'], ['มี.ค.', 'มีนาคม'], ['เม.ย.', 'เมษายน'],
    ['พ.ค.', 'พฤษภาคม'], ['มิ.ย.', 'มิถุนายน'], ['ก.ค.', 'กรกฎาคม'], ['ส.ค.', 'สิงหาคม'],
    ['ก.ย.', 'กันยายน'], ['ต.ค.', 'ตุลาคม'], ['พ.ย.', 'พฤศจิกายน'], ['ธ.ค.', 'ธันวาคม']];
  const MONTH_PATTERNS = (function () {
    const out = [];
    MONTHS_TH.forEach(function (names, i) {
      names.forEach(function (n) { out.push({ key: monthKey(n), num: i + 1 }); });
    });
    ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].forEach(function (n, i) {
      out.push({ key: n, num: i + 1, en: true });
    });
    return out.sort(function (a, b) { return b.key.length - a.key.length; });
  })();

  function parseSlipDate(text, now) {
    const t = monthKey(text);
    const lower = t.toLowerCase();
    for (let i = 0; i < MONTH_PATTERNS.length; i++) {
      const mp = MONTH_PATTERNS[i];
      const src = mp.en ? lower : t;
      const re = new RegExp('(\\d{1,2})\\s*' + mp.key.replace(/\./g, '\\.?') + (mp.en ? '[a-z]*\\.?,?' : '') + '\\s*(\\d{2,4})');
      const m = re.exec(src);
      if (!m) continue;
      let y = +m[2];
      const thisYear = now.getFullYear();
      if (y < 100) { y += 1957; if (y > thisYear + 1) y -= 1957 - 2000; } // 69 -> BE 2569 -> 2026
      else if (y > 2400) y -= 543;
      const s = y + '-' + pad(mp.num) + '-' + pad(+m[1]);
      if (parseYMD(s)) return s;
    }
    return null;
  }

  const AMOUNT_RE = /(\d{1,3}(?:[,.]\d{3})+|\d+)[.,](\d{2})(?!\d)/g;
  function numbersIn(line) {
    const out = []; let m; AMOUNT_RE.lastIndex = 0;
    while ((m = AMOUNT_RE.exec(line))) out.push(parseFloat(m[1].replace(/[,.]/g, '') + '.' + m[2]));
    return out.filter(function (v) { return v > 0 && v < 10000000; });
  }
  function parseSlipAmount(lines) {
    const info = lines.map(function (l) {
      const c = l.replace(/\s+/g, '');
      return { nums: numbersIn(l), skip: /ธรรมเนียม|คงเหลือ|fee|balance/i.test(c), baht: /บาท|thb|baht/i.test(c), label: /จำนวน|amount/i.test(c) };
    });
    for (let i = 0; i < info.length; i++) if (!info[i].skip && info[i].baht && info[i].nums.length) return info[i].nums[0];
    // OCR sometimes drops the decimal point on a baht line: "30 00 บาท" (seen on a real slip)
    for (let i = 0; i < lines.length; i++) {
      if (info[i].skip || !info[i].baht) continue;
      const m = /(\d{1,3}(?:,\d{3})*|\d+)\s(\d{2})\s*(?:บาท|thb|baht)/i.exec(lines[i]);
      if (m) { const v = parseFloat(m[1].replace(/,/g, '') + '.' + m[2]); if (v > 0) return v; }
    }
    for (let i = 0; i < info.length; i++) {
      if (!info[i].label) continue;
      const cand = info[i].nums.length ? info[i] : info[i + 1];
      if (cand && !cand.skip && cand.nums.length) return cand.nums[0];
    }
    let best = null;
    info.forEach(function (x) { if (!x.skip) x.nums.forEach(function (v) { if (best == null || v > best) best = v; }); });
    return best;
  }

  const ACCOUNT_LIKE = /^[\dxX*%\-\s๐-๙]+$/;
  function parseSlipMerchant(lines) {
    const re = /^\s*(ไปยัง|ผู้รับเงิน|ผู้รับ|ถึง|ร้านค้า|ชื่อร้านค้า|ชื่อร้าน|to|merchant|payee)\s*[:：]?\s*(.*)$/i;
    // Real slips put an icon before the label, which OCR turns into a stray character: "5  ไปยัง"
    const loose = /(?:^|\s)(ไปยัง|ผู้รับเงิน|ผู้รับ)\s*[:：]?\s*(.*)$/;
    for (let i = 0; i < lines.length; i++) {
      const m = re.exec(lines[i]) || loose.exec(lines[i]);
      if (!m) continue;
      let name = m[2].trim();
      if (!name || ACCOUNT_LIKE.test(name)) {
        name = '';
        for (let j = i + 1; j < lines.length && j <= i + 2; j++) {
          const l = lines[j].trim();
          if (l && !ACCOUNT_LIKE.test(l)) { name = l; break; }
        }
      }
      if (name) return name.slice(0, 80);
    }
    return '';
  }

  const CATEGORY_WORDS = [
    ['อาหาร', ['restaurant', 'kitchen', 'bistro', 'grill', 'steak', 'noodle', 'อาหาร', 'กาแฟ', 'คาเฟ่', 'cafe', 'coffee', 'ข้าว', 'ก๋วยเตี๋ยว', 'ส้มตำ', 'หมูกระทะ', 'ชานม', 'เบเกอรี่', 'bakery', 'kfc', 'mcdonald', 'starbucks', 'pizza', 'ชาบู', 'ซูชิ']],
    ['เดินทาง', ['grab', 'bolt', 'taxi', 'แท็กซี่', 'รถไฟ', 'bts', 'mrt', 'ปตท', 'ptt', 'shell', 'บางจาก', 'น้ำมัน', 'ทางด่วน', 'easy pass', 'airasia', 'nok air', 'ที่จอดรถ']],
    ['ช้อปปิ้ง', ['shopee', 'lazada', '7-eleven', 'seven', 'เซเว่น', 'โลตัส', 'lotus', 'บิ๊กซี', 'big c', 'tops', 'makro', 'แมคโคร', 'ห้างสรรพสินค้า', 'central', 'เซ็นทรัล', 'ซูเปอร์มาร์เก็ต']],
    ['บิลและบริการ', ['ไฟฟ้า', 'ประปา', 'การไฟฟ้า', 'ais', 'true', 'dtac', 'ทรู', 'อินเทอร์เน็ต', 'internet', 'ค่าน้ำ', 'ค่าไฟ', 'โทรศัพท์', 'ประกัน', 'insurance']],
    ['สุขภาพ', ['โรงพยาบาล', 'คลินิก', 'ร้านขายยา', 'เภสัช', 'ฟิตเนส', 'fitness', 'ทันตก', 'ยา']],
    ['บันเทิง', ['netflix', 'spotify', 'youtube', 'เกม', 'steam', 'โรงภาพยนตร์', 'major', 'sf cinema', 'disney', 'karaoke', 'คาราโอเกะ']]];
  function guessCategory(merchant) {
    const m = normThai(merchant).toLowerCase().replace(/\s+/g, ' ');
    const compact = m.replace(/\s+/g, '');
    for (let i = 0; i < CATEGORY_WORDS.length; i++) {
      const words = CATEGORY_WORDS[i][1];
      for (let j = 0; j < words.length; j++) {
        const w = words[j].toLowerCase();
        if (w.length <= 2 ? compact === w : (m.indexOf(w) >= 0 || compact.indexOf(w.replace(/\s+/g, '')) >= 0)) return CATEGORY_WORDS[i][0];
      }
    }
    return 'อื่นๆ';
  }

  function parseSlipText(text, now) {
    const clean = normThai(text);
    const lines = clean.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    const merchant = parseSlipMerchant(lines);
    return { amount: parseSlipAmount(lines), merchant: merchant, date: parseSlipDate(clean, now || new Date()), category: guessCategory(merchant) };
  }

  const api = { parseSlipText: parseSlipText, guessCategory: guessCategory, fmtYMD: fmtYMD, parseYMD: parseYMD, periodFor: periodFor, inPeriod: inPeriod,
    safeToSpend: safeToSpend, byCategory: byCategory, cleanExtraction: cleanExtraction, sum: sum,
    inMonth: inMonth, nextDue: nextDue, currentDue: currentDue, upcoming: upcoming, markPaid: markPaid,
    parseRules: parseRules, rateFor: rateFor, bestCards: bestCards, rewards: rewards,
    buildSlipPrompt: buildSlipPrompt, extractJson: extractJson };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof window !== 'undefined' ? window : globalThis);
