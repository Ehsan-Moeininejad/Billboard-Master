// Category campaign engine: from what is being advertised (a Digikala category), find the hotspots where that audience
// gathers and rank billboard structures by how close they sit to those hotspots, combined with the structure's own score.
// Used by the campaign assistant (chat) and the hotspot panel. Pure functions; no network.
import { distToShape } from './hotspots.js';
import { CITIES } from './cities.js';

const KX = 111320 * Math.cos((CITIES[new URLSearchParams(globalThis.location?.search || '').get('city')]?.center?.[0] ?? 35.7) * Math.PI / 180), KY = 110540; // metres per degree at this city's latitude
const dm = (a, b) => Math.hypot((a.lat - b.lat) * KY, (a.lng - b.lng) * KX);
const toLatin = s => String(s).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));

// words that point to each preset (see PRESETS in hotlayer.js)
const WORDS = {
  digital: ['موبایل', 'گوشی', 'لپ‌تاپ', 'لپتاپ', 'لپ تاپ', 'دیجیتال', 'کامپیوتر', 'تبلت', 'هدفون', 'هندزفری', 'ساعت هوشمند', 'کنسول', 'آیفون', 'سامسونگ', 'شیائومی', 'گجت', 'الکترونیک'],
  appliance: ['لوازم خانگی', 'یخچال', 'لباسشویی', 'ظرفشویی', 'تلویزیون', 'جاروبرقی', 'کولر', 'اجاق', 'مایکروویو', 'برقی', 'اسپلیت', 'بخاری'],
  home: ['خانه', 'آشپزخانه', 'مبل', 'دکور', 'ظروف', 'فرش', 'روشنایی', 'لوستر', 'دکوراسیون', 'سرویس خواب', 'پرده'],
  fashion: ['پوشاک', 'لباس', 'کفش', 'کیف', 'طلا', 'جواهر', 'اکسسوری', 'مانتو', 'فشن', 'ساعت مچی'],
  beauty: ['آرایشی', 'بهداشتی', 'عطر', 'ادکلن', 'پوست', 'سلامت', 'دارو', 'مکمل', 'آرایش', 'شوینده', 'شامپو'],
  fmcg: ['سوپرمارکت', 'خوراکی', 'مواد غذایی', 'غذا', 'نوشیدنی', 'خواربار', 'دیجی‌کالا فرش', 'دیجیکالا فرش', 'fresh', 'میوه', 'لبنیات', 'تنقلات', 'کالای اساسی'],
  kids: ['کودک', 'بچه', 'نوزاد', 'اسباب‌بازی', 'اسباب بازی', 'مادر', 'سیسمونی', 'پوشک'],
  sport: ['ورزش', 'ورزشی', 'سفر', 'کمپینگ', 'دوچرخه', 'کوهنوردی', 'فیتنس', 'باشگاه', 'تناسب اندام'],
  books: ['کتاب', 'لوازم‌التحریر', 'لوازم التحریر', 'نوشت‌افزار', 'هنر', 'موسیقی', 'ساز موسیقی', 'بازگشایی مدارس', 'مدرسه'],
  tools: ['ابزار', 'صنعتی', 'تجهیزات', 'دریل', 'یراق'],
  auto: ['خودرو', 'ماشین', 'موتور', 'لاستیک', 'قطعات', 'لوازم یدکی', 'روغن موتور'],
  pet: ['حیوان', 'حیوانات', 'پت‌شاپ', 'پت شاپ', 'سگ', 'گربه'],
  youth: ['جوان', 'دانشجو', 'نوجوان', 'نسل z', 'gen z'],
  b2b: ['سازمانی', 'شرکتی', 'b2b', 'کارمند', 'شاغل', 'اداری', 'بیزینس', 'کسب‌وکار', 'کسب و کار'],
  reach: ['آگاهی', 'برندینگ', 'عمومی', 'حداکثر دیده', 'رفت‌وآمد', 'پربازدید'],
};

// city names as people write them (also «اصفهان»/«اصفهانی»، English slugs)
const CITY_WORDS = Object.fromEntries(Object.entries(CITIES).map(([slug, c]) => [slug, [c.fa, slug, ...({ isfahan: ['esfahan'], karaj: ['البرز'], mashhad: ['خراسان'], gorgan: ['گلستان'], sari: ['مازندران'], tabriz: ['آذربایجان', 'تبريز'] }[slug] || [])]]));
/** the city a brief names: the current city if it is named at all («اتوبان تهران-کرج» on the Karaj page stays Karaj),
 *  otherwise the first other city named; null when none is named */
export function cityOf(text, current) {
  const t = toLatin(text || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').toLowerCase();
  const at = w => { const m = new RegExp(`(?:^|[^\u0600-\u06FFa-z])${w.toLowerCase()}(?![\u0600-\u06FF]{0,0}[\u0600-\u06FF]{3})`).exec(t); return m ? m.index : -1; };
  let first = null, firstAt = Infinity;
  for (const [slug, ws] of Object.entries(CITY_WORDS)) {
    const i = Math.min(...ws.map(at).filter(x => x >= 0), Infinity);
    if (i === Infinity) continue;
    if (slug === current) return current;
    if (i < firstAt) { firstAt = i; first = slug; }
  }
  return first;
}

// Persian number words → digits («دو میلیارد»، «یک و نیم ماه»، «پانصد و پنجاه میلیون»): parts joined by «و» add up
const FA_NUM = {
  یک: 1, دو: 2, سه: 3, چهار: 4, پنج: 5, شش: 6, شیش: 6, هفت: 7, هشت: 8, نه: 9, ده: 10, یازده: 11, دوازده: 12, سیزده: 13,
  چهارده: 14, پانزده: 15, پونزده: 15, شانزده: 16, هفده: 17, هجده: 18, نوزده: 19, بیست: 20, سی: 30, چهل: 40, پنجاه: 50,
  شصت: 60, هفتاد: 70, هشتاد: 80, نود: 90, صد: 100, یکصد: 100, دویست: 200, سیصد: 300, چهارصد: 400, پانصد: 500, پونصد: 500,
  ششصد: 600, هفتصد: 700, هشتصد: 800, نهصد: 900, نیم: 0.5,
};
const FA_WORD = Object.keys(FA_NUM).sort((a, b) => b.length - a.length).join('|');
// (no lookbehind: older iPhone Safari cannot parse it; the character before the number is captured and kept)
const NUM_RUN = new RegExp(`(^|[^\u0600-\u06FF])((?:${FA_WORD})(?:\\s+و\\s+(?:${FA_WORD}))*)(?![\u0600-\u06FF])`, 'g');
function wordsToDigits(t) {
  return t.replace(NUM_RUN, (all, pre, run) => {
    const parts = run.split(/\s+و\s+/);
    // «نه» alone is usually «no»; only read it as 9 when it is part of a longer number
    if (parts.length === 1 && parts[0] === 'نه') return all;
    return pre + String(parts.reduce((a, w) => a + FA_NUM[w], 0));
  });
}
// budget in toman from «20 میلیارد»، «3 میلیارد و 500 میلیون»، «3,000,000,000 تومان»، «30 میلیارد ریال»
const UNITS = { میلیارد: 1e9, میلیون: 1e6, هزار: 1e3 };
function readBudget(t) {
  const rial = s => /^\s*ریال/.test(s);
  const m = t.match(/(\d+(?:\.\d+)?)\s*(میلیارد|میلیون|هزار)/);
  if (m) {
    let v = parseFloat(m[1]) * UNITS[m[2]], rest = t.slice(m.index + m[0].length), unit = UNITS[m[2]];
    for (;;) { // «… و 500 میلیون» adds a smaller unit
      const k = rest.match(/^\s*و\s*(\d+(?:\.\d+)?)\s*(میلیون|هزار)/);
      if (!k || UNITS[k[2]] >= unit) break;
      v += parseFloat(k[1]) * UNITS[k[2]]; unit = UNITS[k[2]]; rest = rest.slice(k[0].length);
    }
    return rial(rest.replace(/^\s*تومان/, '')) ? v / 10 : v;
  }
  // a plain amount of a million or more, as digits with or without separators
  const n = t.match(/(\d{7,})\s*(تومان|تومن|ریال)?/);
  if (n) return +n[1] / (n[2] === 'ریال' ? 10 : 1);
  return null;
}

// «ماکسیمم ایمپرشن»، «کمترین هزینه بیشترین ایمپرشن»، «اکسپوژر بالا»: the brief asks for the most impressions per toman
const IMPS_RE = /ایمپرشن|ایمپرشن|impression|اکسپوژر|exposure|دیده ?شدن|بیشترین (?:مخاطب|بازدید|دیده|بیننده)|کمترین هزینه|ارزان‌?ترین|cpm|cpi/;
// Persian month names as people type them (with or without «آ»)
const FA_MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const MONTH_RE = FA_MONTHS.map(m => m.replace(/^آ/, '[آا]')).join('|');
const monthIdx = w => FA_MONTHS.findIndex(m => m.replace(/^آ/, 'ا') === w.replace(/^آ/, 'ا'));
const monthLen = i => i < 6 ? 31 : i < 11 ? 30 : 29;
/** days a brief asks for: «10 روز»، «20 تا 30 آذر»، «از 20 آذر تا 10 دی» (null when none) */
function readDays(t) {
  const r = t.match(new RegExp(`(\\d{1,2})\\s*(${MONTH_RE})?\\s*(?:تا|الی|–|-)\\s*(\\d{1,2})\\s*(${MONTH_RE})`));
  if (r) {
    const a = +r[1], b = +r[3], mb = monthIdx(r[4]), ma = r[2] ? monthIdx(r[2]) : mb;
    if (a >= 1 && a <= 31 && b >= 1 && b <= 31 && ma >= 0 && mb >= 0) {
      let days = 0;
      if (ma === mb && b >= a) days = b - a + 1;
      else for (let m = ma, d = a; ; m = (m + 1) % 12, d = 1) { if (m === mb) { days += b - d + 1; break; } days += monthLen(m) - d + 1; if (days > 400) break; }
      if (days > 0 && days <= 366) return { days, period: `${a} ${FA_MONTHS[ma]} تا ${b} ${FA_MONTHS[mb]}` };
    }
  }
  const d = t.match(/(\d{1,3})[\s\u200c]*روز/);
  return d && +d[1] >= 1 && +d[1] <= 366 ? { days: +d[1], period: null } : null;
}

// read category, budget, months, districts and number of boards from free Persian text
export function parseBrief(text) {
  const t = wordsToDigits(toLatin(text || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').toLowerCase())
    .replace(/(\d)[,٬،](?=\d{3}(?!\d))/g, '$1').replace(/(\d)[,٬،](?=\d{3}(?!\d))/g, '$1').replace(/(\d)[٫/](\d)/g, '$1.$2');
  let preset = null, best = 0;
  for (const [k, ws] of Object.entries(WORDS)) {
    const hits = ws.filter(w => new RegExp(`(?:^|[\\s،,.!؟?:؛()«»"'\\-])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(t)).length;
    if (hits > best) { best = hits; preset = k; }
  }
  // budget: «2 میلیارد»، «800 میلیون»، «1.5 میلیارد تومان»، «3 میلیارد و 500 میلیون»، «3,000,000,000 تومان»
  const budget = readBudget(t);
  const mm = t.match(/(\d+(?:\.\d+)?)[\s\u200c]*ماه/), wm = t.match(/(\d+)[\s\u200c]*هفته/);
  // billboards rent by the month: weeks round up to the months that cover them (6 weeks = 2 months, 4 weeks = 1)
  const span = mm || wm ? null : readDays(t);
  const months = mm ? Math.max(1, Math.ceil(+mm[1])) : wm ? Math.max(1, Math.ceil(+wm[1] * 7 / 30 - 0.1)) : span ? Math.max(1, Math.ceil(span.days / 31 - 0.05)) : null;
  // «منطقه 3»، «مناطق 2، 5 و 22» — a number followed by a unit (تا، بیلبورد، میلیون…) is not a district
  const districts = [], UNIT = /^\s*(?:تا|عدد|بیلبورد|سازه|تابلو|میلیون|میلیارد|هزار|ماه|هفته|روز|درصد|٪)/;
  for (const m of t.matchAll(/(?:منطقه|مناطق)\s*/g)) {
    let rest = t.slice(m.index + m[0].length);
    for (;;) {
      const n = rest.match(/^(\d{1,2})(?!\d)/); if (!n || UNIT.test(rest.slice(n[1].length))) break;
      districts.push(+n[1]); rest = rest.slice(n[1].length);
      const sep = rest.match(/^\s*(?:،|,|و)\s*/); if (!sep) break; rest = rest.slice(sep[0].length);
    }
  }
  const andMore = [];
  const cm = t.match(/(\d+)\s*(?:تا\s*)?(?:بیلبورد|سازه|تابلو)/);
  if (cm && +cm[1] > 60) cm[1] = null; // «3,000,000,000 تومان بیلبورد» is a budget, not a count
  // weeks asked for without a month count: the plan stays monthly (billboards rent by the month), but the
  // assistant says so instead of silently pricing a whole month
  const weeks = wm && !mm ? +wm[1] : null;
  return { preset, goal: IMPS_RE.test(t) ? 'imps' : null, days: span?.days || null, period: span?.period || null, budget, months, weeks, districts: [...new Set([...districts, ...andMore])].filter(n => n >= 1 && n <= 22), count: cm?.[1] ? +cm[1] : null };
}

// Specialty markets come in from the map data as general shopping places («میدان میوه و تره بار»، «بازار مصالح
// ساختمانی»…), and their large area put them at the top of every category. Each serves only its own categories
// (and «بیشترین رفت‌وآمد», which is about crowds of any kind).
const SPECIALTY = [
  [/میوه|تره ?بار|تربار|میدان بار|خشکبار|پروتئینی|قنادی|ذغال|بازار روز|کشاورزی/, ['fmcg']],
  [/گیاهان دارویی/, ['fmcg', 'beauty']],
  [/مصالح|ابزار|سنگ ?فروش|آهن|مسگر/, ['home', 'tools']],
  [/مبل|گل و گیاه/, ['home']],
  [/خودرو|یدکی|اوراق/, ['auto', 'tools']],
  [/طلا/, ['fashion']],
  [/موبایل/, ['digital']],
];
export function specialtyFits(h, presetKey) {
  if (presetKey === 'reach' || !['mall', 'retail', 'hyper'].includes(h.t)) return true;
  const name = String(h.title || h.name || '').replace(/\s+و\s+\d+\s+مرکز دیگر\s*$/, '');
  for (const [rx, keys] of SPECIALTY) if (rx.test(name)) return keys.includes(presetKey);
  return true;
}

// proximity weight of a structure to a hotspot shape
const prox = d => (d <= 0 ? 1 : d <= 250 ? 0.85 : d <= 900 ? 0.15 + 0.55 * (1 - (d - 250) / 650) : 0);

/**
 * @param {object} o { preset, hotspots, structures, structInfo, rings, districtOf, districts, budget, months, count }
 * @returns {{ spots, boards, plan, total }}
 */
export function planCampaign(o) {
  const { preset, hotspots, structures, structInfo, rings, districtOf } = o;
  // the same monthly price and agency rules as the campaign planner (negotiated price, discounts, bundle-only)
  const priceOf = o.priceOf || (st => st.price || null), canBuy = o.canBuy || (() => true);
  let notForSale = 0;
  const inP = h => preset.types.includes(h.t) && (h.t !== 'bourse' || !preset.subs.length || preset.subs.includes(h.sub)) && specialtyFits(h, preset.k);
  const inD = (lat, lng) => !o.districts?.length || o.districts.includes(districtOf(lat, lng));
  const spots = hotspots.filter(h => inP(h) && inD(h.lat, h.lng)).sort((a, b) => b.score - a.score);
  const strong = spots.filter(h => h.lvl >= 2).length >= 6 ? spots.filter(h => h.lvl >= 2) : spots;

  const boards = [];
  structures.forEach(st => {
    if (!inD(st.lat, st.lng)) return;
    let fit = 0, why = null, whyW = 0;
    for (const h of strong) {
      if (dm(h, st) > h.r + 920) continue;
      const d = distToShape(rings(h), st), w = (h.score / 100) * prox(d);
      if (w > 0) { fit += w; if (w > whyW) { whyW = w; why = { h, d: Math.round(d) }; } }
    }
    // most impressions for the money: every priced structure counts, near a target place or not
    if (!fit && o.goal !== 'imps') return;
    if (!canBuy(st)) { notForSale++; return; }
    const info = structInfo(st);
    // monthly impressions and cost per impression (تومان) when the structure is priced
    const mImp = info.mImp || null, price = priceOf(st) || null;
    boards.push({ st, fit, why, score: info.score, valueIdx: info.valueIdx, imp: info.imp, mImp, price, cpi: price && mImp ? price / mImp : null });
  });
  const maxFit = Math.max(1e-9, ...boards.map(b => b.fit));
  // (with goal «imps», structures far from every target place have fit 0 and fitPct 0)
  boards.forEach(b => {
    b.fitPct = Math.round(100 * Math.min(1, b.fit / maxFit) ** 0.6);
    b.total = Math.round(b.score != null ? 0.6 * b.fitPct + 0.4 * b.score : b.fitPct);
  });
  boards.sort((a, b) => b.total - a.total || (a.price || Infinity) - (b.price || Infinity));

  // budget plan: best boards first, skipping ones that no longer fit the budget; no two boards within 300 m
  const months = o.months || 1;
  // «most impressions» spreads the budget over as many cheap structures as it buys; otherwise a plan stays readable
  const cap = o.count || (o.budget ? (o.goal === 'imps' ? 150 : 40) : 8);
  const pick = order => {
    const plan = []; let spent = 0;
    for (const b of order) {
      if (plan.length >= cap) break;
      if (plan.some(p => dm(p.st, b.st) < 300)) continue;
      const cost = (b.price || 0) * months;
      if (o.budget && b.price && spent + cost > o.budget) continue;
      if (o.budget && !b.price) continue;
      plan.push(b); spent += cost;
    }
    return { plan, spent };
  };
  let { plan, spent } = pick(boards);
  // With a budget, the most relevant board first can spend it all on one expensive structure. A second plan
  // orders by relevant impressions per toman (impressions × category fit ÷ price, fit 30+ only); it is used
  // when it reaches clearly more of the right audience (15%+).
  if (o.goal === 'imps') {
    // «بیشترین ایمپرشن»: cheapest impressions first. For a category, only structures that suit it (fit 30+) and
    // their impressions weighted by that fit; for «بیشترین رفت‌وآمد», every structure in the area.
    const anyFit = preset.k === 'reach';
    const val = b => (b.mImp || 0) * (anyFit ? 1 : b.fitPct / 100);
    ({ plan, spent } = pick(boards.filter(b => b.price && b.mImp && (anyFit || b.fitPct >= 30)).sort((a, b) => val(b) / b.price - val(a) / a.price)));
  } else if (o.budget) {
    const reach = b => (b.mImp || 0) * b.fitPct / 100;
    const alt = pick(boards.filter(b => b.price && b.mImp && b.fitPct >= 30).sort((a, b) => reach(b) / b.price - reach(a) / a.price));
    const total = p => p.plan.reduce((a, b) => a + reach(b), 0);
    if (total(alt) > total({ plan }) * 1.15) ({ plan, spent } = alt);
  }
  // whole campaign: impressions over all months and what each costs on average
  const imps = plan.reduce((a, b) => a + (b.mImp || 0) * months, 0);
  const pricedImps = plan.filter(b => b.price && b.mImp).reduce((a, b) => a + b.mImp * months, 0);
  // nothing fits the budget: the smallest budget that buys one relevant structure for these months
  const minBudget = o.budget && !plan.length ? Math.min(...boards.filter(b => b.price).map(b => b.price * months)) : null;
  return { spots, boards, plan, spent, months, imps, cpi: spent && pricedImps ? spent / pricedImps : null, notForSale, minBudget: Number.isFinite(minBudget) ? minBudget : null };
}

export const fmtToman = v => v == null ? '—' : v >= 1e9 ? `${+(v / 1e9).toFixed(2)} میلیارد` : `${Math.round(v / 1e6)} میلیون`;
