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

  const api = { fmtYMD: fmtYMD, parseYMD: parseYMD, periodFor: periodFor, inPeriod: inPeriod,
    safeToSpend: safeToSpend, byCategory: byCategory, cleanExtraction: cleanExtraction, sum: sum };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof window !== 'undefined' ? window : globalThis);
