// Reads charges out of a PDF, inside the browser. Nothing is uploaded.
// readPdf(bytes, askPassword) -> [{date, type:'out'|'in', amount, cur, note}]
// Handles table statements (credit card / bank) and single invoices or receipts.

const SUM = /סה"כ|סך הכל|סיכום|יתרת פתיחה|יתרה קודמת|\btotal\b|opening balance/i;
const HEB = /[\u05d0-\u05ea]/;
const pad = n => String(n).padStart(2, '0');
const norm = s => String(s ?? '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[״”“]/g, '"').replace(/[׳’]/g, "'").replace(/[−–]/g, '-').replace(/\u00a0/g, ' ');

/* currency of a symbol, code or Hebrew name. null = nothing recognised */
export function curOf(v) {
  const s = norm(v).trim();
  if (/₪|ש"ח|שח(?![\u05d0-\u05ea])|שקל|\b(NIS|ILS)\b/i.test(s)) return 'ILS';
  if (/€|יורו|אירו|\bEUR\b/i.test(s)) return 'EUR';
  if (/£|ליש"ט|לירה שטרלינג|\bGBP\b/i.test(s)) return 'GBP';
  if (/\$|דולר|\bUSD\b/i.test(s)) return 'USD';
  return null;
}

const MONEY = /^[-+]?(?:₪|\$|€|£|US\$)?[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?:₪|\$|€|£)?-?$/;
const moneyOf = w => {
  if (!MONEY.test(w) || !(/\.\d{1,2}(?!\d)/.test(w) || /[₪$€£]/.test(w))) return null;
  const n = parseFloat(w.replace(/[^\d.]/g, ''));
  return isNaN(n) ? null : { v: /-/.test(w) ? -n : n, cur: curOf(w) };
};
const mk = (y, m, d) => {
  if (m > 12 && d <= 12) [m, d] = [d, m];
  if (y < 100) y += 2000;
  return m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1999 && y < 2100 ? y + '-' + pad(m) + '-' + pad(d) : null;
};
const dateOf = w => {
  let m = w.match(/^(\d{1,2})([\/.\-])(\d{1,2})\2(\d{4}|\d{2})$/);
  if (m) return mk(+m[4], +m[3], +m[1]);
  m = w.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  return m ? mk(+m[1], +m[2], +m[3]) : null;
};
const shortDate = w => { const m = w.match(/^(\d{1,2})\/(\d{1,2})$/); return m && +m[2] <= 12 && +m[2] > 0 && +m[1] > 0 && +m[1] <= 31 ? [+m[2], +m[1]] : null; };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const HMON = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
function textDate(s) {
  let m = s.match(/\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{4}|\d{2})\b/); if (m) return mk(+m[3], +m[2], +m[1]);
  m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (m) return mk(+m[1], +m[2], +m[3]);
  const M = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  m = s.match(new RegExp('\\b' + M + '\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})', 'i')); if (m) return mk(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  m = s.match(new RegExp('\\b(\\d{1,2})[\\s-]+' + M + ',?[\\s-]+(\\d{4})', 'i')); if (m) return mk(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = s.match(new RegExp('(\\d{1,2})\\s+ב?(' + HMON.join('|') + '),?\\s+(\\d{4})')); if (m) return mk(+m[3], HMON.indexOf(m[2]) + 1, +m[1]);
  return null;
}

/* ---- layout: words with positions, grouped into lines ---- */
function toLines(items) {
  const its = items.filter(i => i.str && i.str.trim()).map(i => ({ s: norm(i.str), x: i.transform[4], y: i.transform[5], w: i.width, h: i.height || Math.abs(i.transform[3]) || 9 }));
  its.sort((a, b) => b.y - a.y);
  const lines = [];
  for (const it of its) {
    const l = lines.find(l => Math.abs(l.y - it.y) <= Math.min(l.h, it.h) * .45);
    if (l) l.items.push(it); else lines.push({ y: it.y, h: it.h, items: [it] });
  }
  for (const l of lines) {
    l.heb = l.items.some(i => HEB.test(i.s));
    l.words = [];
    for (const it of l.items) {
      // an item can hold several words, so each gets its share of the item's width
      const rtl = HEB.test(it.s), n = it.s.length || 1;
      for (const m of it.s.matchAll(/\S+/g)) {
        const a = m.index / n * it.w, b = (m.index + m[0].length) / n * it.w;
        l.words.push({ s: m[0], it, i: m.index, x0: rtl ? it.x + it.w - b : it.x + a, x1: rtl ? it.x + it.w - a : it.x + b });
      }
    }
    for (const w of l.words) { w.c = (w.x0 + w.x1) / 2; w.date = dateOf(w.s); w.sd = w.date ? null : shortDate(w.s); const m = w.date || w.sd ? null : moneyOf(w.s); if (m) w.money = m; }
    attach(l);
    l.text = lineText(l.words, l.heb);
  }
  return lines;
}
/* a sign or a currency written as its own word belongs to the nearest number */
function attach(l) {
  for (const w of l.words) {
    if (w.money || w.date || w.used) continue;
    const cur = w.s.length <= 4 && !/\d/.test(w.s) ? curOf(w.s) : null, minus = w.s === '-';
    if (!cur && !minus) continue;
    const near = l.words.filter(o => o.money).map(o => [Math.max(o.x0 - w.x1, w.x0 - o.x1), o]).sort((a, b) => a[0] - b[0])[0];
    if (near && near[0] < l.h * 1.2) { if (cur) near[1].money.cur ||= cur; else near[1].money.v = -Math.abs(near[1].money.v); w.used = true; }
  }
}
/* In tables with wrapped cells, the parts of a row sit a little above and below its date. Bring them together. */
function mergeWrapped(lines) {
  const anchors = lines.filter(l => l.words.some(w => w.date || w.sd));
  if (anchors.length < 2) return lines;
  const gap = Math.min(...anchors.slice(1).map((a, i) => anchors[i].y - a.y));
  const out = [];
  for (const l of lines) {
    if (!anchors.includes(l) && !SUM.test(l.text)) {
      const a = anchors.map(a => [Math.abs(a.y - l.y), a]).sort((x, y) => x[0] - y[0])[0];
      if (a[0] < Math.min(gap / 2, l.h * 1.1)) { a[1].words.push(...l.words); a[1].heb ||= l.heb; a[1].merged = true; continue; }
    }
    out.push(l);
  }
  for (const a of anchors) if (a.merged) { attach(a); a.text = lineText(a.words, a.heb); }
  return out;
}
/* reading order: right to left for Hebrew lines, with runs of Latin text kept left to right */
function lineText(words, heb) {
  const ys = [...new Set(words.map(w => w.it.y))].sort((a, b) => b - a), g = [];
  for (const y of ys) { const p = g[g.length - 1]; if (p && p[0] - y < 4) p.push(y); else g.push([y]); }
  if (g.length > 1) return g.map(q => lineText(words.filter(w => q.includes(w.it.y)), heb)).join(' ');
  const its = [...new Set(words.map(w => w.it))].sort((a, b) => heb ? b.x - a.x : a.x - b.x);
  if (heb) for (let i = 0; i < its.length; i++) {
    let j = i; while (j < its.length && !HEB.test(its[j].s)) j++;
    if (j - i > 1) its.splice(i, j - i, ...its.slice(i, j).reverse());
    if (j > i) i = j - 1;
  }
  return its.map(it => words.filter(w => w.it === it).sort((a, b) => a.i - b.i).map(w => w.s).join(' ')).join(' ').replace(/\s+/g, ' ').trim();
}

/* ---- table header: which column is the date, the business, the amount ---- */
const HK = [/תאריך|מועד|\bdate\b/i, /סכום|חובה|זכות|amount|debit|credit|charge/i, /בית ה?עסק|תיאור|פרטים|פעולה|description|merchant|details/i];
function roleOf(t) {
  if (/יתרה|balance/i.test(t)) return 'bal';
  if (/תאריך|מועד|\bdate\b/i.test(t)) return /חיוב|ערך|post|value/i.test(t) ? 'date2' : 'date';
  if (/מטבע|currency/i.test(t)) return /חיוב|billing/i.test(t) ? 'ccur' : 'ocur';
  if (/עמלה|הנחה|שער|\bfee\b|\brate\b/i.test(t)) return 'skip';
  if (/חובה|debit/i.test(t)) return 'deb';
  if (/זכות|credit/i.test(t)) return 'cre';
  if (/סכום|amount|charge/i.test(t)) return /מקור|עסקה|original/i.test(t) && !/חיוב/.test(t) ? 'orig' : 'chg';
  if (/סוג|קטגוריה|ענף|אסמכתא|הערות|\btype\b/i.test(t)) return 'other';
  if (/בית ה?עסק|תיאור|פרטים|פעולה|description|merchant|details/i.test(t)) return 'desc';
  if (/^ה?חיוב/.test(t)) return 'chg';
  return 'other';
}
function headerOf(lines) {
  const isData = l => l.words.some(w => w.date || w.money);
  const cells = l => {
    const ws = [...l.words].sort((a, b) => a.x0 - b.x0), out = [];
    for (const w of ws) { const p = out[out.length - 1]; if (p && (w.x0 - p.x1 < l.h * .55 || p.ws.some(o => o.it === w.it))) { p.x1 = Math.max(p.x1, w.x1); p.ws.push(w); } else out.push({ x0: w.x0, x1: w.x1, ws: [w] }); }
    return out.map(c => ({ x0: c.x0, x1: c.x1, t: [{ y: l.y, s: lineText(c.ws, c.ws.some(w => HEB.test(w.s))) }] }));
  };
  // the header is the band of lines with the most header words; its widest line sets the columns
  const cand = lines.filter(l => !isData(l)), near = (a, b) => Math.abs(a.y - b.y) <= a.h * 2.2;
  let best = null, bs = [1, 0];
  for (const l of cand) {
    const band = cand.filter(o => near(l, o)).map(o => o.text).join(' '), s = HK.filter(r => r.test(band)).length, n = cells(l).length;
    if (n > 1 && s > 1 && (s > bs[0] || (s === bs[0] && n > bs[1]))) { bs = [s, n]; best = l; }
  }
  if (!best) return null;
  const cols = cells(best);
  // headers are often broken over two or three lines
  for (const l of lines) {
    if (l === best || isData(l) || !near(best, l)) continue;
    for (const c of cells(l)) {
      const hit = cols.filter(k => Math.min(k.x1, c.x1) - Math.max(k.x0, c.x0) > 0);
      if (hit.length === 1) { hit[0].t.push(...c.t); hit[0].x0 = Math.min(hit[0].x0, c.x0); hit[0].x1 = Math.max(hit[0].x1, c.x1); }
      else if (!hit.length && HK.some(r => r.test(c.t[0].s))) cols.push(c);
    }
  }
  for (const c of cols) { c.label = c.t.sort((a, b) => b.y - a.y).map(t => t.s).join(' '); c.role = roleOf(c.label); c.cur = curOf(c.label); }
  cols.y = Math.min(...lines.filter(l => cand.includes(l) && near(best, l)).map(l => l.y));
  return cols;
}
const colAt = (cols, w) => cols.map(c => [Math.max(0, c.x0 - w.x1, w.x0 - c.x1), Math.abs((c.x0 + c.x1) / 2 - w.c), c]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0]?.[2];

function tableRows(pages) {
  const out = []; let cols = null;
  const ref = pages.flat().flatMap(l => l.words.map(w => w.date)).filter(Boolean).sort().pop();
  const heads = pages.map(headerOf), first = heads.findIndex(Boolean);
  out.skipped = 0;
  for (let p = 0; p < pages.length; p++) {
    if (p < first) continue; // cover page or summary before the table
    cols = heads[p] || cols;
    const has = r => cols?.some(c => c.role === r);
    for (const l of mergeWrapped(heads[p] ? pages[p].filter(l => l.y < cols.y) : pages[p])) {
      if (SUM.test(l.text)) continue;
      if (cols) for (const w of l.words) w.col = colAt(cols, w);
      const role = w => w.col?.role;
      const ds = l.words.filter(w => w.date || (w.sd && ref)).sort((a, b) => l.heb || !cols ? b.c - a.c : a.c - b.c);
      const money = l.words.filter(w => w.money && role(w) !== 'bal' && role(w) !== 'skip');
      if (!ds.length) continue;
      if (!money.length) { if (cols && ds.some(w => role(w) === 'date')) out.skipped++; continue; }
      const dw = ds.find(w => role(w) === 'date') || ds[0];
      let date = dw.date;
      if (!date) { const y = +ref.slice(0, 4), [m, d] = dw.sd; date = mk(y, m, d); if (date > ref) date = mk(y - 1, m, d); }
      let type, pick;
      if (has('deb') || has('cre')) {
        pick = money.find(w => role(w) === 'deb' && w.money.v) || money.find(w => role(w) === 'cre' && w.money.v);
        if (!pick) { out.skipped++; continue; }
        type = role(pick) === 'deb' ? 'out' : 'in';
      } else {
        const nz = money.filter(w => w.money.v).sort((a, b) => a.c - b.c); // leftmost first: the charged sum in Hebrew tables
        pick = nz.find(w => role(w) === 'chg') || (has('chg') && nz.find(w => role(w) === 'orig')) || nz.find(w => w.money.cur === 'ILS') || (l.heb ? nz[0] : nz[nz.length - 1]);
        if (!pick) { out.skipped++; continue; }
        type = pick.money.v < 0 ? 'in' : 'out';
      }
      const curCell = r => { const w = l.words.filter(w => role(w) === r && !w.money && !w.date); if (!w.length) return null; const t = w.map(w => w.s).join(' '); return curOf(t) || (/^[A-Z]{3}$/.test(t) ? t : null); };
      const cur = pick.money.cur || (role(pick) === 'chg' ? curCell('ccur') || pick.col.cur || (has('orig') ? null : curCell('ocur')) : curCell('ocur') || pick.col?.cur) || 'ILS';
      const rest = l.words.filter(w => !w.date && !w.money && !w.used && !w.sd);
      const inDesc = rest.filter(w => role(w) === 'desc');
      const note = lineText(inDesc.length ? inDesc : rest.filter(w => /[a-z\u05d0-\u05ea]/i.test(w.s)), (inDesc.length ? inDesc : rest).some(w => HEB.test(w.s)));
      out.push({ date, type, amount: Math.abs(pick.money.v), cur, note });
    }
  }
  return out;
}

/* ---- one invoice or receipt ---- */
const TOTAL = [/סה"כ ?לתשלום|סך הכל לתשלום|total (?:due|paid|charged)|amount (?:due|paid|charged)|grand total|לתשלום/i, /סה"כ ?כולל|כולל מע"?מ/i, /(?<!sub ?-?)\btotal\b|סה"כ|סך הכל/i];
function invoice(pages) {
  const lines = pages.flat(), all = lines.map(l => l.text).join('\n');
  let tot = null;
  for (const re of TOTAL) {
    for (let i = 0; i < lines.length && !tot; i++) {
      if (!re.test(lines[i].text) || /subtotal|sub-total|לפני מע|excluding/i.test(lines[i].text)) continue;
      const m = lines[i].words.filter(w => w.money && w.money.v > 0);
      if (m.length) tot = m.sort((a, b) => b.money.v - a.money.v)[0].money;
    }
    if (tot) break;
  }
  if (!tot) return null;
  const dl = lines.filter(l => /date|תאריך|paid|issued|שולם/i.test(l.text) && !/due|לתשלום עד|פירעון/i.test(l.text)).map(l => textDate(l.text)).find(Boolean);
  const date = dl || lines.map(l => textDate(l.text)).find(Boolean);
  if (!date) return null;
  const cur = tot.cur || (HEB.test(all) ? 'ILS' : ['EUR', 'USD', 'GBP'].find(c => curOf(all.match(c === 'EUR' ? /€|\bEUR\b/ : c === 'USD' ? /\$|\bUSD\b/ : /£|\bGBP\b/)?.[0]) === c)) || '?';
  const skip = /^(tax )?(invoice|receipt)|^page\b|חשבונית|קבלה|^מקור$|^העתק|number|date|תאריך|לכבוד|bill to|עמוד|^description|^amount/i;
  const ven = lines.flatMap(l => l.items.map(i => i.s.trim())).find(t => /[a-z\u05d0-\u05ea]{2}/i.test(t) && !skip.test(t) && !textDate(t)) || '';
  return { date, type: 'out', amount: tot.v, cur, note: ven };
}

export function parsePages(pagesItems) {
  const pages = pagesItems.map(toLines);
  const rows = tableRows(pages);
  const head = (pages[0] || []).slice(0, 14).map(l => l.text).join('\n');
  if (!rows.length || (rows.length <= 3 && /חשבונית|קבלה|\binvoice\b|\breceipt\b/i.test(head))) { const inv = invoice(pages); if (inv) return [inv]; }
  return rows;
}

/* askPassword(wrong) -> Promise<string|null> */
export async function readPdf(bytes, askPassword) {
  const pdfjs = await import('./pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.js', import.meta.url).href;
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
  let cancelled = false;
  task.onPassword = async (update, reason) => {
    const p = await askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    if (p === null) { cancelled = true; task.destroy(); } else update(p);
  };
  try {
    const doc = await task.promise, pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items);
    if (!pages.some(p => p.some(i => i.str?.trim()))) throw new Error('scan');
    return parsePages(pages);
  } catch (e) { throw cancelled ? new Error('cancelled') : e; }
  finally { task.destroy(); }
}
