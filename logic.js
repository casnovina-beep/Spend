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

  const api = { fmtYMD: fmtYMD, parseYMD: parseYMD, periodFor: periodFor, inPeriod: inPeriod,
    safeToSpend: safeToSpend, byCategory: byCategory, cleanExtraction: cleanExtraction, sum: sum,
    inMonth: inMonth, nextDue: nextDue, currentDue: currentDue, upcoming: upcoming, markPaid: markPaid,
    parseRules: parseRules, rateFor: rateFor, bestCards: bestCards, rewards: rewards,
    buildSlipPrompt: buildSlipPrompt, extractJson: extractJson };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof window !== 'undefined' ? window : globalThis);
