// Campaign assistant: a chat where the marketer describes the campaign («گوشی موبایل، 2 میلیارد، 1 ماه، منطقه 3 و 6»).
// The site's own engine (campaign.js) always picks the hotspots and billboards, so every answer rests on real
// structures and prices. A free language model then writes the strategy, timing and creative ideas around them.
// Models are tried in order — the viewer's own free keys (OpenRouter, Gemini, Groq) first, then keyless
// Pollinations — and if none answers, a built-in writer produces the text, so a reply always comes back.
import { PRESETS } from './hotlayer.js';
import { parseBrief, planCampaign, fmtToman, cityOf } from './campaign.js';
import { CITIES } from './cities.js';
import { compact, num } from './fmt.js';
const fmtCount = v => compact(v);
const fmtNum = v => (v >= 10 ? num(v) : (Math.round(v * 10) / 10).toString());
import { TYPE_BY_KEY, BOURSE } from './hotspots.js';
import { CITY, IS_TEHRAN, cityKey, CITY_SLUG, cityUrl } from './city.js';

const KEY_STORE = 'billboard-insight:ai-keys:v1';
const CHAT_STORE = cityKey('billboard-insight:ai-chat:v1');
const MODELS_STORE = 'billboard-insight:ai-or-models:v1';
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } },
};

// short creative starters per category (the model writes better ones when it answers)
const IDEAS = {
  digital: ['«جدیدترین گوشی‌ها، همین امروز در دیجی‌کالا»', '«ارتقا بده؛ اقساطی و با ارسال سریع»'],
  appliance: ['«خانه‌ات را به‌روز کن؛ لوازم خانگی با گارانتی اصلی»', '«خرید اقساطی لوازم خانگی، تحویل درب منزل»'],
  home: ['«هر چه خانه لازم دارد، یک‌جا»', '«آشپزخانه‌ات را تازه کن»'],
  fashion: ['«استایل این فصل، با تخفیف»', '«برندهای محبوب، ارسال رایگان»'],
  beauty: ['«مراقبت روزانه‌ات را کامل کن»', '«عطر و آرایشی اصل، با ضمانت اصالت»'],
  fmcg: ['«خرید هفتگی، بدون صف و ترافیک»', '«سبد خریدت تا در خانه»'],
  kids: ['«هر چه کوچولوها لازم دارند»', '«از سیسمونی تا اسباب‌بازی، یک‌جا»'],
  sport: ['«آماده سفر بعدی‌ات باش»', '«تجهیزات ورزشی، با تخفیف ویژه»'],
  books: ['«بازگشایی مدارس، همه لوازم یک‌جا»', '«کتاب بعدی‌ات اینجاست»'],
  tools: ['«ابزار حرفه‌ای، قیمت منصفانه»', '«هر ابزاری که کارگاهت لازم دارد»'],
  auto: ['«لوازم و قطعات اصلی خودرو، با ارسال سریع»', '«مراقبت از ماشینت را جدی بگیر»'],
  pet: ['«هر چه دوست کوچکت لازم دارد»', '«غذا و لوازم حیوانات خانگی، تحویل سریع»'],
  youth: ['«سبک تو، قیمت دانشجویی»', '«هر چیزی، هر وقت، با یک کلیک»'],
  b2b: ['«خرید سازمانی ساده، با فاکتور رسمی»', '«تجهیز دفتر کار، یک‌جا و سریع»'],
  reach: ['«هر چیزی که بخواهی، دیجی‌کالا»', `«خرید آنلاین، تحویل سریع در سراسر ${CITY.fa}»`],
};
const SUGGEST = [
  IS_TEHRAN ? 'کمپین گوشی موبایل با بودجه 20 میلیارد برای 1 ماه در منطقه 3 و 6' : `کمپین گوشی موبایل در ${CITY.fa} با بودجه 10 میلیارد برای 1 ماه`,
  'برای محصولات مادر و کودک کجا بیلبورد بزنیم؟',
  'لوازم خانگی، 10 بیلبورد، یک ماه',
  'کمپین آرایشی و بهداشتی نزدیک مال‌ها با بودجه 8 میلیارد',
];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// minimal, safe markdown: **bold**, lists, line breaks
const md = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').split(/\n{2,}/).map(block => {
  const lines = block.split('\n');
  if (lines.every(l => /^\s*([-*•]|\d+[.)])\s+/.test(l))) return `<ul>${lines.map(l => `<li>${l.replace(/^\s*([-*•]|\d+[.)])\s+/, '')}</li>`).join('')}</ul>`;
  return `<p>${lines.map(l => l.replace(/^#+\s*/, '')).join('<br>')}</p>`;
}).join('');
const latin = s => String(s).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));

// ── language models ─────────────────────────────────────────
async function post(url, body, headers = {}, ms = 35000) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const openaiText = j => { const t = j?.choices?.[0]?.message?.content; if (!t || !t.trim()) throw new Error('empty'); return t; };
// Free models sometimes leak their own machinery into the reply: an end-of-message token (<|im_end|>, </s>…)
// followed by notes to themselves, a <think> block, or English self-talk. Keep only the answer; an empty
// result counts as no answer, so the next model (or the built-in writer) is used instead.
export function cleanModelText(t) {
  let s = String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  const stop = s.search(/<\|[a-z_]*\|>|<\/?s>|<\/\|im_end\|>|<\|endoftext\|>/i);
  if (stop >= 0) s = s.slice(0, stop);
  const lines = s.split('\n');
  // drop lines that are mostly English (brand names like IRBillboard inside Persian text stay)
  const keep = lines.filter(l => {
    const lat = (l.match(/[A-Za-z]/g) || []).length, fa = (l.match(/[\u0600-\u06FF]/g) || []).length;
    return !(lat >= 20 && lat > fa * 1.5);
  });
  s = keep.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[\s?"'`]+$/, '');
  if ((s.match(/\*\*/g) || []).length % 2) s = s.replace(/\s*\*\*[\s"'`]*$/, ''); // an unpaired ** left at the cut
  s = s.trim();
  return (s.match(/[\u0600-\u06FF]/g) || []).length >= 40 ? s : '';
}

async function openrouterFree(key) {
  const c = store.get(MODELS_STORE);
  if (c && Date.now() - c.at < 6 * 3600e3) return c.ids;
  const r = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(15000) });
  const all = (await r.json()).data || [];
  const pref = [/deepseek/i, /qwen/i, /llama-(3\.3|4)/i, /gpt-oss/i, /gemma/i, /mistral/i];
  const ids = all.filter(m => m.id.endsWith(':free') && (m.context_length || 0) >= 8000)
    .map(m => ({ id: m.id, rank: pref.findIndex(p => p.test(m.id)) }))
    .sort((a, b) => (a.rank < 0 ? 99 : a.rank) - (b.rank < 0 ? 99 : b.rank)).slice(0, 5).map(m => m.id);
  store.set(MODELS_STORE, { at: Date.now(), ids });
  return ids;
}

// Each provider is a chain of attempts (its models, best first). All chains run side by side and the first reply
// that matches the plan is shown, so a slow or busy model never holds the answer up; a chain moves on at once
// when a model fails, times out (ATTEMPT_MS) or writes something the plan check rejects. When nothing usable
// arrives within ANSWER_MS, the built-in writer answers: there is always a reply.
const ATTEMPT_MS = 22000, ANSWER_MS = 45000;
const oa = (url, model, headers = {}) => async (sys, user) => ({ text: openaiText(await post(url, { model, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.5, max_tokens: 1100 }, headers, ATTEMPT_MS)), model });
function providers(keys) {
  const chains = [];
  if (keys.openrouter) chains.push({ name: 'OpenRouter', attempts: async () => (await openrouterFree(keys.openrouter)).map(id => ({ model: id.replace(/:free$/, ''), run: oa('https://openrouter.ai/api/v1/chat/completions', id, { Authorization: `Bearer ${keys.openrouter}`, 'X-Title': 'Billboard-Master' }) })) });
  if (keys.gemini) chains.push({ name: 'Gemini', attempts: async () => ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.0-flash'].map(m => ({ model: m, run: async (sys, user) => {
    const j = await post(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(keys.gemini)}`, { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { temperature: 0.5, maxOutputTokens: 1100 } }, {}, ATTEMPT_MS);
    const t = j?.candidates?.[0]?.content?.parts?.map(p => p.text).join(''); if (!t?.trim()) throw new Error('empty'); return { text: t, model: m };
  } })) });
  if (keys.groq) chains.push({ name: 'Groq', attempts: async () => ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant'].map(m => ({ model: m, run: oa('https://api.groq.com/openai/v1/chat/completions', m, { Authorization: `Bearer ${keys.groq}` }) })) });
  // keyless: Pollinations (shared free tier, about one reply per 30 s per network); its models one after another,
  // the plain endpoint last with the short form of the data (a cut JSON would hide the structures)
  chains.push({ name: 'Pollinations', attempts: async () => [
    { model: 'openai', run: async (sys, user) => ({ text: openaiText(await post('https://text.pollinations.ai/openai', { model: 'openai', messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }, {}, ATTEMPT_MS)), model: 'openai' }) },
    { model: 'openai-fast', run: async (sys, user) => ({ text: openaiText(await post('https://text.pollinations.ai/openai', { model: 'openai-fast', messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }, {}, ATTEMPT_MS)), model: 'openai-fast' }) },
    { model: 'openai-fast', run: async (sys, user, short) => {
      const q = short || user; if (q.length > 2600) throw new Error('request too long for the plain endpoint');
      const r = await fetch(`https://text.pollinations.ai/${encodeURIComponent(q)}?model=openai-fast&system=${encodeURIComponent(sys.slice(0, 1500))}`, { signal: AbortSignal.timeout(ATTEMPT_MS) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const t = await r.text(); if (!t.trim() || /^\s*\{"status"/.test(t)) throw new Error('empty');
      return { text: t, model: 'openai-fast' };
    } },
  ] });
  return chains;
}

const SYSTEM = `تو مشاور رسانه و تبلیغات محیطی تیم مارکتینگ دیجی‌کالا در شهر ${CITY.fa} هستی. فقط به فارسی و با اعداد لاتین (0-9) جواب بده، کوتاه و کاربردی (حداکثر 230 کلمه).
داده‌ای که در پیام کاربر به شکل JSON می‌آید از موتور خود سایت است: هات‌اسپات‌های مرتبط (محل تجمع مخاطب) و سازه‌های بیلبورد پیشنهادی با قیمت ماهانه. فقط از همین سازه‌ها و محل‌ها نام ببر؛ سازه، قیمت، منطقه، سرعت یا عدد دیگری از خودت نساز. شهر همیشه همان فیلد city در JSON است (${CITY.fa})؛ از شهر دیگری نام نبر. شماره منطقه را فقط اگر در JSON آمده بنویس. تیترهای طراحی درباره دسته کالای کمپین باشند، نه درباره نام محل‌ها؛ تخفیف، درصد، قیمت یا وعده‌ای که در درخواست نیامده در تیتر ننویس. اگر goal برابر imps است هدف بیشترین ایمپرشن با کمترین هزینه است؛ همین را توضیح بده. اگر period یا requested_days آمده، بگو اجاره سازه‌ها ماهانه است و هزینه بر پایه months حساب شده. عددها را با جداکننده هزارگان «,» بنویس (مثل 3,100,000)، نه با فاصله.
ساختار پاسخ: 1) **استراتژی** در 2-3 جمله؛ 2) **سازه‌های اولویت‌دار** (3 تا 5 مورد با دلیل کوتاه، با همان نام‌ها و هزینه هر ایمپرشن هرکدام از JSON)؛ در استراتژی ایمپرشن کل کمپین و هزینه هر ایمپرشن کل را هم بگو؛ 3) **محل‌های هدف و زمان‌بندی**؛ 4) **ایده طراحی بیلبورد**: 2 تا 3 تیتر کوتاه (حداکثر 7 کلمه) و یک نکته طراحی متناسب با سرعت عبور. اگر سؤال ربطی به کمپین ندارد، کوتاه و بر اساس همین داده جواب بده.`;

// ── plan check ──────────────────────────────────────────────
// Every plan is checked against the request and the data before it is shown: budget, city, districts, spacing,
// count and how fresh the prices are. The model's text is checked too: every structure it names must be in the
// plan and every amount it gives must come from the data (with rounding); a text that invents either is not shown.
const DAY = 864e5;
export function checkPlan(params, R, districtOf, now = Date.now()) {
  const items = [], plan = R.plan;
  const ok = (good, t) => items.push({ s: good ? 'ok' : 'warn', t });
  if (params.budget) {
    ok(R.spent <= params.budget * 1.0001, R.spent <= params.budget * 1.0001
      ? `هزینه ${fmtToman(R.spent)} تومان از بودجه ${fmtToman(params.budget)} (${Math.round(100 * R.spent / params.budget)}٪)`
      : `هزینه ${fmtToman(R.spent)} تومان از بودجه ${fmtToman(params.budget)} بیشتر است`);
  } else items.push({ s: 'info', t: 'بودجه در درخواست نیامده؛ بهترین سازه‌ها بدون سقف هزینه آمده‌اند' });
  if (!plan.length) {
    // an empty plan is never «correct»: say what is missing instead of the budget line
    return [{ s: 'warn', t: R.minBudget ? `بودجه از ارزان‌ترین سازه مرتبط (${fmtToman(R.minBudget)} تومان برای ${R.months} ماه) کمتر است`
      : !R.spots.length ? 'محل مرتبطی با این دسته و منطقه پیدا نشد؛ منطقه یا دسته را تغییر دهید' : 'سازه‌ای با قیمت مشخص نزدیک این محل‌ها پیدا نشد' }];
  }
  const [[s, w], [n, e]] = CITY.bounds;
  const outCity = plan.filter(b => b.st.lat < s || b.st.lat > n || b.st.lng < w || b.st.lng > e);
  ok(!outCity.length, outCity.length ? `${outCity.length} سازه بیرون از محدوده ${CITY.fa}` : `همه سازه‌ها در ${CITY.fa}`);
  if (params.districts?.length) {
    const out = plan.filter(b => !params.districts.includes(districtOf(b.st.lat, b.st.lng)));
    ok(!out.length, out.length ? `${out.length} سازه بیرون از منطقه ${params.districts.join('، ')}` : `همه در منطقه ${params.districts.join('، ')}`);
  }
  if (params.count) ok(plan.length <= params.count, `${plan.length} سازه از ${params.count} سازه خواسته‌شده`);
  let close = 0;
  plan.forEach((a, i) => plan.slice(i + 1).forEach(b => { if (Math.hypot((a.st.lat - b.st.lat) * 110540, (a.st.lng - b.st.lng) * 111320 * Math.cos(a.st.lat * Math.PI / 180)) < 300) close++; }));
  ok(!close, close ? `${close} جفت سازه کمتر از 300 متر از هم` : 'سازه‌ها دست‌کم 300 متر از هم فاصله دارند');
  const unpriced = plan.filter(b => !b.price).length;
  if (unpriced) ok(false, `${unpriced} سازه قیمت ندارد و در هزینه حساب نشده`);
  const est = plan.filter(b => b.st.priceEstimated).length;
  const ages = plan.map(b => b.st.priceUpdated && Date.parse(b.st.priceUpdated)).filter(Boolean);
  const oldest = ages.length ? Math.floor((now - Math.min(...ages)) / DAY) : null;
  if (est || (oldest != null && oldest > 45)) ok(false, `قیمت‌ها${est ? `: ${est} مورد برآوردی` : ''}${oldest != null && oldest > 45 ? `${est ? '،' : ':'} قدیمی‌ترین ${oldest} روز پیش` : ''}؛ قبل از خرید استعلام بگیرید`);
  else ok(true, 'قیمت‌ها اعلام‌شده و تازه‌اند');
  if (R.notForSale) items.push({ s: 'info', t: `${R.notForSale} سازه به‌خاطر قوانین مجری (فقط باندل) کنار گذاشته شد` });
  if (params.budget && R.spent < params.budget * 0.6) items.push({ s: 'info', t: `${fmtToman(params.budget - R.spent)} تومان از بودجه خرج نشد: سازه مناسب دیگری با قیمت مشخص در این محدوده نماند. ماه یا منطقه را بیشتر کنید، یا همین مبلغ را کنار بگذارید.` });
  if (params.days) items.push({ s: 'info', t: `اجاره ماهانه است؛ ${params.days} روز درخواستی = ${R.months} ماه اجاره` });
  return items;
}

// amounts in a text: «7,576»، «2.6 میلیون»، «19.64 میلیارد»
function amounts(text) {
  const out = [];
  // «4 094 7441» or «5 000 000 0000»: digits split by spaces are read as one number, so a garbled amount is caught
  const t = latin(text).replace(/(\d)[ \u00a0\u202f](?=\d)/g, '$1');
  for (const m of t.matchAll(/(\d[\d,٬]*(?:\.\d+)?)\s*(میلیارد|بیلیون|میلیون|هزار)?/g)) {
    const v = parseFloat(m[1].replace(/[,٬]/g, '')) * ({ میلیارد: 1e9, بیلیون: 1e9, میلیون: 1e6, هزار: 1e3 }[m[2]] || 1);
    if (v >= 1000 && !(v >= 1395 && v <= 1415 && !m[2])) out.push({ v, s: m[0].trim() }); // skip Persian years
  }
  return out;
}
export function checkText(text, params, R, allNames) {
  const sent = R.plan.slice(0, 10);
  const known = [params.budget, params.budget && R.spent && params.budget - R.spent, R.spent, R.imps, R.cpi, R.cpi && R.cpi * 1000, R.minBudget, R.spent && R.spent / R.months, R.imps && R.imps / R.months];
  sent.forEach(b => known.push(b.price, b.price && b.price * R.months, b.mImp, b.mImp && b.mImp * R.months, b.cpi, b.cpi && b.cpi * 1000, b.why?.d));
  const near = v => known.some(k => k && Math.abs(k - v) <= Math.max(1, k * 0.03));
  const badNums = amounts(text).filter(a => !near(a.v)).map(a => a.s);
  const planNames = sent.map(b => b.st.name), spotNames = R.spots.slice(0, 8).map(h => h.title);
  const badNames = [...new Set(allNames)].filter(nm => nm && nm.length >= 6 && text.includes(nm) && !planNames.includes(nm)
    && !planNames.some(p => p.includes(nm)) && !spotNames.some(t => t.includes(nm)));
  // a reply that names none of the planned structures, or says the data has none, does not describe this plan
  const namesPlan = !sent.length || sent.slice(0, 5).some(b => text.includes(b.st.name) || text.includes(b.st.name.split(/[،,]/)[0].trim()));
  const deniesData = sent.length > 0 && /(?:داده|اطلاعات)[^.\n]{0,40}(?:هیچ|وجود ندارد|ندارد|نیست|ثبت نشده)|هیچ سازه/.test(text);
  return { badNums, badNames, namesPlan, deniesData, ok: !badNums.length && badNames.length < 2 && namesPlan && !deniesData };
}

// ── assistant UI ────────────────────────────────────────────
export function createAssistant(ctx) {
  // ctx: { $, icon, toast, copyText, hot, structures(), structInfo(st), districtOf(lat,lng), ensureScores(), focusStructure(id) }
  const { $, icon } = ctx;
  const el = $('#assistant');
  let keys = store.get(KEY_STORE) || {};
  let msgs = store.get(CHAT_STORE) || [];
  let busy = false, showKeys = false;
  const results = new Map(); // message index → engine result (rebuilt on open)

  function save() { store.set(CHAT_STORE, msgs.slice(-30)); }

  async function run(params) {
    const preset = PRESETS.find(p => p.k === params.preset) || PRESETS.find(p => p.k === 'reach');
    const hotspots = await ctx.hot.ready();
    await ctx.ensureScores().catch(() => {});
    // a brief sent right after the page opens could run before the district boundaries arrive and match nothing
    if (params.districts?.length) await ctx.ensureDistricts?.().catch(() => {});
    return { preset, ...planCampaign({ preset, hotspots, structures: ctx.structures(), structInfo: ctx.structInfo, rings: ctx.hot.rings, districtOf: ctx.districtOf, districts: params.districts, budget: params.budget, months: params.months, count: params.count, goal: params.goal, priceOf: ctx.priceOf, canBuy: ctx.canBuy }) };
  }

  function contextJSON(params, R, short = false) {
    const nB = short ? 5 : 10, nH = short ? 4 : 8;
    return JSON.stringify({
      city: CITY.fa, category: R.preset.fa, ...(params.goal ? { goal: params.goal } : {}), districts: params.districts?.length ? params.districts : `کل ${CITY.fa}`, budget_toman: params.budget || null, months: R.months,
      ...(params.weeks && params.weeks < 4.3 * R.months ? { requested_weeks: params.weeks, pricing_note: `اجاره سازه‌ها ماهانه است؛ برای ${params.weeks} هفته، حداقل ${R.months} ماه اجاره حساب شده. همین را به کاربر بگو.` } : {}),
      ...(params.days ? { requested_days: params.days, ...(params.period ? { period: params.period } : {}), pricing_note: `اجاره سازه‌ها ماهانه است؛ برای ${params.days} روز، ${R.months} ماه اجاره حساب شده. همین را به کاربر بگو.` } : {}),
      planned_total_toman: R.spent || null, ...(R.minBudget ? { min_budget_toman: Math.round(R.minBudget), note: 'با این بودجه هیچ سازه‌ای خریدنی نیست؛ حداقل بودجه لازم min_budget_toman است. همین را بگو و سازه‌ای پیشنهاد نکن.' } : {}), campaign_impressions: R.imps ? Math.round(R.imps) : null, cost_per_impression_toman: R.cpi ? Math.round(R.cpi) : null,
      hotspots: R.spots.slice(0, nH).map(h => ({ name: h.title, type: TYPE_BY_KEY[h.t].fa + (h.t === 'bourse' ? ` (${BOURSE[h.sub]?.fa})` : ''), district: h.dist ? `منطقه ${h.dist}` : null, potential: h.score, peak: ctx.hot.peak(h.t) })),
      billboards: R.plan.slice(0, nB).map(b => short ? { name: b.st.name, monthly_toman: b.price, monthly_impressions: b.mImp ? Math.round(b.mImp) : null, cost_per_impression_toman: b.cpi ? Math.round(b.cpi) : null } : { name: b.st.name, type: b.st.type, owner: b.st.owner || '', district: ctx.districtOf(b.st.lat, b.st.lng) ? `منطقه ${ctx.districtOf(b.st.lat, b.st.lng)}` : null, monthly_toman: b.price, monthly_impressions: b.mImp ? Math.round(b.mImp) : null, cost_per_impression_toman: b.cpi ? Math.round(b.cpi) : null, traffic_score: b.score, category_fit: b.fitPct, near: b.why ? `${b.why.h.title} (${b.why.d} m)` : '' }),
    });
  }

  function localText(params, R) {
    const top = R.spots.slice(0, 3).map(h => h.title);
    const where = params.districts?.length ? ` در منطقه ${params.districts.join('، ')}` : '';
    const types = [...new Set(R.spots.slice(0, 6).map(h => h.t))];
    const lines = [
      `**استراتژی:** برای «${R.preset.fa}»${where}، ${R.spots.length} محل تجمع مرتبط پیدا شد${top.length ? `؛ قوی‌ترین‌ها: ${top.join('، ')}` : ''}. پیشنهاد روی سازه‌هایی است که داخل یا در مسیر رسیدن به این محل‌ها هستند و امتیاز ترافیکی بالاتری دارند.`,
      R.plan.length ? `**برنامه:** ${R.plan.length} سازه${R.spent ? `، حدود ${fmtToman(R.spent)} تومان برای ${R.months} ماه${params.budget ? ` از بودجه ${fmtToman(params.budget)}` : ''}` : ''}${R.imps ? `؛ حدود ${fmtCount(R.imps)} ایمپرشن${R.cpi ? `، هر ایمپرشن به‌طور میانگین ${fmtNum(R.cpi)} تومان` : ''}` : ''}. فهرست کامل و دلیل هر انتخاب در کارت پایین است.` : (ctx.structures().length ? `**برنامه:** سازه‌ای با قیمت مشخص که در این محدوده و بودجه جا شود پیدا نشد.${R.minBudget ? ` ارزان‌ترین سازه مرتبط برای ${R.months} ماه حدود ${fmtToman(R.minBudget)} تومان است؛ بودجه را دست‌کم همین‌قدر بگذارید یا منطقه را بازتر کنید.` : ' بودجه یا منطقه را تغییر دهید.'}` : `**برنامه:** فهرست سازه‌های ${CITY.fa} هنوز بارگذاری نشده؛ چند ثانیه بعد «به‌روزرسانی» را بزنید.`),
      `**زمان‌بندی:** ${types.slice(0, 3).map(t => `${TYPE_BY_KEY[t].short}: ${ctx.hot.peak(t)}`).join(' · ')}`,
      `**ایده طراحی:** ${(IDEAS[R.preset.k] || IDEAS.reach).join(' یا ')}. در مسیرهای سریع حداکثر 7 کلمه، لوگو بزرگ و تضاد رنگ بالا؛ کنار بورس‌ها و مال‌ها می‌شود پیشنهاد قیمت یا تخفیف مشخص گذاشت.`,
    ];
    if (params.goal === 'imps') lines[0] = `**استراتژی:** هدف بیشترین ایمپرشن با کمترین هزینه است${where}؛ سازه‌ها به ترتیب ارزان‌ترین هزینه هر ایمپرشن${R.preset.k !== 'reach' ? ` (میان سازه‌های مناسب «${R.preset.fa}»)` : ''} انتخاب شده‌اند و دست‌کم 300 متر از هم فاصله دارند تا مخاطب تکراری کمتر شود.`;
    if (params.days) lines.unshift(`اجاره سازه‌ها ماهانه است؛ برای ${params.period ? `بازه ${params.period} (${params.days} روز)` : `${params.days} روز`}، هزینه و ایمپرشن بر پایه ${R.months} ماه اجاره آمده است.`);
    if (params.weeks && params.weeks < 4.3 * R.months) lines.unshift(`اجاره سازه‌ها ماهانه است؛ برای ${params.weeks} هفته، هزینه و ایمپرشن بر پایه حداقل ${R.months} ماه اجاره آمده است.`);
    if (!params.preset && params.goal !== 'imps') lines.unshift('دسته کالا را از متن تشخیص ندادم؛ پیشنهاد بر اساس «بیشترین رفت‌وآمد» است. دسته را از کارت پایین عوض کنید.');
    return lines.join('\n\n');
  }

  async function answer(text, params) {
    const R = await run(params);
    const names = ctx.structures().map(st => st.name);
    const user = `درخواست: ${text}\n\nداده سایت (JSON):\n${contextJSON(params, R)}`, short = `درخواست: ${text}\n\nداده سایت (JSON):\n${contextJSON(params, R, true)}`;
    let done = false, rejected = null;
    const chain = async c => {
      for (const at of await c.attempts().catch(() => [])) {
        if (done) break;
        try {
          const r = await at.run(SYSTEM, user, short);
          if (done) break;
          const t = cleanModelText(latin(r.text)); if (!t) throw new Error('unusable reply');
          const ck = checkText(t, params, R, names);
          if (!ck.ok) { rejected = { rejected: c.name, ...ck }; console.warn('assistant: reply does not match the data', c.name, at.model, ck); continue; }
          return { reply: t, via: `${c.name} · ${r.model}`, tcheck: { ...ck, model: true } };
        } catch (e) { console.warn('assistant', c.name, at.model, e.message); }
      }
      throw new Error('no reply');
    };
    const deadline = new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ANSWER_MS));
    try {
      const got = await Promise.race([Promise.any(providers(keys).map(chain)), deadline]);
      done = true;
      return { ...got, R };
    } catch {
      done = true;
      return { reply: localText(params, R), via: 'موتور داخلی سایت', R, tcheck: rejected };
    }
  }

  // each city's structures and hotspots live on its own page: a brief for another city is carried over to that page
  const PENDING = 'billboard-insight:assistant-pending';
  function handOff(text, slug) {
    const fa = CITIES[slug].fa;
    msgs.push({ role: 'user', text });
    msgs.push({ role: 'ai', text: `این برنامه برای **${fa}** است و سازه‌ها و هات‌اسپات‌های هر شهر در صفحه خودش است. صفحه ${fa} باز می‌شود و همین درخواست آنجا اجرا می‌شود.`, via: 'موتور داخلی سایت', goto: slug });
    save(); render(); scrollToLast();
    try { sessionStorage.setItem(PENDING, JSON.stringify({ text, slug, at: Date.now() })); } catch { /* the button below still works */ }
    setTimeout(() => { location.href = cityUrl(slug); }, 1400);
  }

  async function send(text, forced = null) {
    text = (text || '').trim(); if (!text || busy) return;
    const target = forced ? null : cityOf(text, CITY_SLUG);
    if (target && target !== CITY_SLUG) { handOff(text, target); return; }
    const params = forced || parseBrief(text);
    msgs.push({ role: 'user', text });
    busy = true; render(); scrollDown();
    try {
      const { reply, via, R, tcheck } = await answer(text, params);
      msgs.push({ role: 'ai', text: reply, via, tcheck, params: { ...params, preset: params.preset || R.preset.k } });
      results.set(msgs.length - 1, R);
    } catch (e) {
      console.error(e);
      msgs.push({ role: 'ai', text: 'داده سازه‌ها یا هات‌اسپات‌ها هنوز بارگذاری نشده؛ چند ثانیه دیگر دوباره بفرستید.', via: 'موتور داخلی سایت' });
    }
    busy = false; save(); render(); scrollToLast();
  }

  // ── rendering ─────────────────────────────────────────────
  function card(i, m) {
    const R = results.get(i);
    if (!m.params) return '';
    if (!R) return `<div class="as-card as-lazy" data-i="${i}"><button class="linkish" data-as="rerun" data-i="${i}">نمایش دوباره سازه‌ها و محل‌ها</button></div>`;
    const P = m.params;
    const shown = expanded.has(i) ? R.plan : R.plan.slice(0, 8);
    const rows = shown.map((b, k) => `<div class="as-row">
        <span class="as-n">${k + 1}</span>
        <button class="as-main" data-as="board" data-id="${esc(b.st.id)}"><b>${esc(b.st.name)}</b><small>${b.price ? fmtToman(b.price) + ' در ماه' : 'بدون قیمت'}${b.cpi ? ` · هر ایمپرشن ${fmtNum(b.cpi)} ت` : ''}${b.score != null ? ` · امتیاز ${b.score}` : ''} · تناسب ${b.fitPct}${b.why ? ` · ${b.why.d ? `${b.why.d} م تا` : 'داخل'} ${esc(b.why.h.title)}` : ''}</small></button>
        <button class="as-mini" title="تحلیل کامل" data-act="analyze-struct" data-lat="${b.st.lat}" data-lng="${b.st.lng}" data-kind="${esc(b.st.type || '')}" data-name="${esc(b.st.name)}" data-price="${b.st.price || ''}">${icon('target')}</button>
      </div>`).join('');
    return `<div class="as-card">
      <div class="as-params">
        <select data-as="preset" data-i="${i}">${PRESETS.map(p => `<option value="${p.k}" ${p.k === P.preset ? 'selected' : ''}>${p.fa}</option>`).join('')}</select>
        <label>بودجه <input data-as="budget" data-i="${i}" type="text" inputmode="numeric" value="${P.budget ? Math.round(P.budget / 1e6) : ''}" placeholder="—"> م</label>
        <label>ماه <input data-as="months" data-i="${i}" type="number" min="1" max="12" value="${P.months || 1}"></label>
        <label>مناطق <input data-as="districts" data-i="${i}" type="text" value="${(P.districts || []).join('، ')}" placeholder="همه"></label>
        <button class="as-redo" data-as="redo" data-i="${i}">${icon('refresh')} به‌روزرسانی</button>
      </div>
      <div class="as-sec">محل‌های هدف <b>${R.spots.length}</b></div>
      <div class="as-spots">${R.spots.slice(0, 8).map(h => `<button data-as="spot" data-i="${i}" data-id="${h.id}" style="--c:${TYPE_BY_KEY[h.t].color}"><i></i>${esc(h.title.length > 30 ? h.title.slice(0, 28) + '…' : h.title)}<small>${h.score}</small></button>`).join('') || '<span class="as-empty">محلی پیدا نشد</span>'}</div>
      <div class="as-sec">سازه‌های پیشنهادی <b>${R.plan.length}</b>${R.spent ? ` · ${fmtToman(R.spent)} تومان برای ${R.months} ماه` : ''}</div>
      ${R.plan.length && R.imps ? `<div class="as-total"><span>ایمپرشن کل کمپین <b>${fmtCount(R.imps)}</b></span>${R.cpi ? `<span>هزینه هر ایمپرشن <b>${fmtNum(R.cpi)}</b> تومان</span><span>CPM <b>${fmtNum(R.cpi * 1000)}</b></span>` : ''}</div>` : ''}
      <div class="as-rows">${rows || '<span class="as-empty">سازه‌ای پیدا نشد</span>'}</div>
      ${checkHTML(m, P, R)}
      ${R.plan.length > 8 ? `<button class="linkish as-more" data-as="more" data-i="${i}">${expanded.has(i) ? 'نمایش کمتر' : `نمایش همه ${R.plan.length} سازه`}</button>` : ''}
      <div class="as-acts">
        <button data-as="show" data-i="${i}">${icon('flame')} محل‌ها روی نقشه</button>
        <button data-as="copy" data-i="${i}">${icon('copy')} کپی برنامه</button>
      </div>
    </div>`;
  }

  function checkHTML(m, P, R) {
    const items = checkPlan(P, R, ctx.districtOf);
    const tc = m.tcheck;
    if (tc?.model) items.push({ s: tc.badNames.length ? 'warn' : 'ok', t: tc.badNames.length ? `متن به «${esc(tc.badNames[0])}» اشاره کرده که در برنامه نیست` : 'نام‌ها و عددهای متن با برنامه می‌خوانند' });
    else if (tc?.rejected) items.push({ s: 'info', t: `پاسخ ${esc(tc.rejected)} با داده‌ها نمی‌خواند (${tc.badNums?.length ? `عدد ${esc(tc.badNums[0])}` : tc.badNames?.length ? `نام «${esc(tc.badNames[0])}»` : 'سازه‌های برنامه را نیاورده بود'})؛ متن از موتور داخلی سایت است` });
    const icon2 = { ok: '✓', warn: '!', info: 'i' };
    return `<details class="as-check" ${items.some(x => x.s === 'warn') ? 'open' : ''}><summary>بررسی برنامه <b class="${items.some(x => x.s === 'warn') ? 'warn' : 'ok'}">${items.some(x => x.s === 'warn') ? 'نیاز به توجه' : 'درست است'}</b></summary>
      <ul>${items.map(x => `<li class="${x.s}"><i>${icon2[x.s]}</i>${x.t}</li>`).join('')}</ul></details>`;
  }

  function render() {
    const list = msgs.map((m, i) => m.role === 'user'
      ? `<div class="as-msg me">${esc(m.text)}</div>`
      : `<div class="as-msg ai"><div class="as-txt">${md(m.text)}</div>${m.goto && CITIES[m.goto] ? `<a class="btn btn-primary btn-block as-goto" href="${cityUrl(m.goto)}">${icon('back')} رفتن به ${CITIES[m.goto].fa}</a>` : ''}<div class="as-via">${esc(m.via || '')}</div>${card(i, m)}</div>`).join('');
    el.innerHTML = `
      <div class="as-head">
        <span class="as-title">${icon('spark')} دستیار کمپین</span>
        <button class="icon-btn" data-as="keys" title="مدل‌های هوش مصنوعی">${icon('settings')}</button>
        ${msgs.length ? `<button class="icon-btn" data-as="clear" title="گفتگوی تازه">${icon('trash')}</button>` : ''}
        <button class="icon-btn" data-as="close" aria-label="بستن">${icon('close')}</button>
      </div>
      ${showKeys ? keysHTML() : ''}
      <div class="as-body" id="asBody">
        ${msgs.length ? list : `<div class="as-intro"><p>بگویید چه چیزی را تبلیغ می‌کنید، با چه بودجه‌ای، چند ماه و کجای ${CITY.fa}. سازه‌ها و محل‌های تجمع مرتبط را پیشنهاد می‌دهم و برای طراحی بیلبورد هم ایده می‌دهم.</p>
          <div class="as-sugg">${SUGGEST.map(s => `<button data-as="sugg">${esc(s)}</button>`).join('')}</div></div>`}
        ${busy ? '<div class="as-msg ai as-wait"><span class="as-typing"><i></i><i></i><i></i></span><small>در حال پیدا کردن سازه‌ها و نوشتن پیشنهاد؛ حداکثر 45 ثانیه</small></div>' : ''}
      </div>
      <form class="as-input" data-as="form"><textarea rows="2" placeholder="مثلاً: کمپین گوشی موبایل، 20 میلیارد، 1 ماه، منطقه 3 و 6" ${busy ? 'disabled' : ''}></textarea><button class="btn btn-primary" ${busy ? 'disabled' : ''}>${icon('back')}</button></form>`;
    if (!busy) el.querySelector('textarea')?.focus({ preventScroll: true });
  }
  function keysHTML() {
    const f = (k, label, link) => `<label class="as-key"><span>${label} <a href="${link}" target="_blank" rel="noopener">ساخت کلید رایگان</a></span><input data-key="${k}" type="password" value="${esc(keys[k] || '')}" placeholder="اختیاری" autocomplete="off"></label>`;
    return `<div class="as-keys">
      <p>بدون کلید هم جواب می‌گیرید (مدل رایگان Pollinations و در صورت قطعی، موتور داخلی سایت). با کلید رایگان، مدل‌های قوی‌تر و بدون صف استفاده می‌شوند. کلیدها فقط در همین مرورگر ذخیره می‌شوند.</p>
      ${f('openrouter', 'OpenRouter', 'https://openrouter.ai/keys')}
      ${f('gemini', 'Google Gemini', 'https://aistudio.google.com/apikey')}
      ${f('groq', 'Groq', 'https://console.groq.com/keys')}
      <button class="btn btn-ghost btn-block" data-as="keys-save">ذخیره</button></div>`;
  }
  const scrollDown = () => { const b = $('#asBody'); if (b) b.scrollTop = b.scrollHeight; };
  // a new answer is read from its first line, not from the bottom of its card
  const scrollToLast = () => { const b = $('#asBody'), m = b?.querySelectorAll('.as-msg.ai'); const last = m?.[m.length - 1]; if (last) b.scrollTop = last.offsetTop - 8; };
  const expanded = new Set();

  function paramsFrom(i) {
    const q = s => el.querySelector(`[data-as="${s}"][data-i="${i}"]`);
    const b = parseFloat(latin(q('budget').value).replace(/,/g, ''));
    return {
      preset: q('preset').value, budget: b > 0 ? b * 1e6 : null, months: Math.max(1, +latin(q('months').value) || 1),
      districts: latin(q('districts').value).split(/[^\d]+/).map(Number).filter(n => n >= 1 && n <= 22), count: msgs[i].params?.count || null,
      goal: msgs[i].params?.goal || null,
    };
  }

  el.addEventListener('submit', e => { e.preventDefault(); send(el.querySelector('textarea').value); });
  el.addEventListener('keydown', e => { if (e.target.matches('textarea') && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e.target.value); } });
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-as]'); if (!b) return;
    const a = b.dataset.as, i = +b.dataset.i;
    if (a === 'close') close();
    else if (a === 'clear') { msgs = []; results.clear(); save(); render(); }
    else if (a === 'keys') { showKeys = !showKeys; render(); }
    else if (a === 'keys-save') { el.querySelectorAll('[data-key]').forEach(x => { keys[x.dataset.key] = x.value.trim(); }); store.set(KEY_STORE, keys); showKeys = false; ctx.toast('ذخیره شد', 'ok'); render(); }
    else if (a === 'sugg') send(b.textContent);
    else if (a === 'board') { ctx.focusStructure(b.dataset.id); if (matchMedia('(max-width: 860px)').matches) close(); }
    else if (a === 'spot') { const h = results.get(i)?.spots.find(x => x.id === b.dataset.id); if (h) { ctx.hot.focus(h); if (matchMedia('(max-width: 860px)').matches) close(); } }
    else if (a === 'show') { const R = results.get(i); if (R) { await ctx.hot.showOnly(R.spots.slice(0, 10)); ctx.toast(`${Math.min(10, R.spots.length)} محل هدف روی نقشه نمایش داده شد`, 'ok'); if (matchMedia('(max-width: 860px)').matches) close(); } }
    else if (a === 'copy') {
      const R = results.get(i); if (!R) return;
      const head = ['#', 'سازه', 'نوع', 'مجری', 'منطقه', 'قیمت ماهانه (تومان)', 'ایمپرشن ماهانه', 'هزینه هر ایمپرشن (تومان)', 'امتیاز', 'تناسب با دسته', 'نزدیک‌ترین محل هدف', 'فاصله (متر)', 'lat', 'lng'];
      const rows = R.plan.map((x, k) => [k + 1, x.st.name, x.st.type || '', x.st.owner || '', ctx.districtOf(x.st.lat, x.st.lng) ?? '', x.price || '', x.mImp ? Math.round(x.mImp) : '', x.cpi ? Math.round(x.cpi) : '', x.score ?? '', x.fitPct, x.why?.h.title || '', x.why?.d ?? '', x.st.lat, x.st.lng]);
      rows.push(['', `جمع کمپین (${R.months} ماه)`, '', '', '', R.spent || '', R.imps ? Math.round(R.imps) : '', R.cpi ? Math.round(R.cpi) : '', '', '', '', '', '', '']);
      ctx.copyText([head, ...rows].map(r => r.join('\t')).join('\n'), 'برنامه کپی شد؛ در اکسل یا گوگل‌شیت Paste کنید');
    }
    else if (a === 'redo') { const p = paramsFrom(i); const label = PRESETS.find(x => x.k === p.preset)?.fa; await send(`${label}${p.budget ? `، بودجه ${fmtToman(p.budget)}` : ''}، ${p.months} ماه${p.districts.length ? `، منطقه ${p.districts.join('، ')}` : ''}`, p); }
    else if (a === 'more') { if (expanded.has(i)) expanded.delete(i); else expanded.add(i); const b0 = $('#asBody'), y = b0.scrollTop; render(); $('#asBody').scrollTop = y; }
    else if (a === 'rerun') { const m = msgs[i]; results.set(i, await run(m.params)); render(); }
  });

  // a brief handed over from another city's page: open and run it here
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING) || 'null');
    if (p && p.slug === CITY_SLUG && Date.now() - p.at < 120000) { sessionStorage.removeItem(PENDING); setTimeout(() => { open(); send(p.text); }, 900); }
  } catch { /* nothing pending */ }

  function open(opts = {}) {
    el.hidden = false; document.body.classList.add('as-open');
    render(); scrollDown();
    // cards of a restored conversation are rebuilt from their saved parameters
    const last = msgs.map((m, i) => [m, i]).filter(([m]) => m.role === 'ai' && m.params).pop();
    if (last && !results.has(last[1]) && !opts.preset) run(last[0].params).then(R => { results.set(last[1], R); render(); scrollDown(); }).catch(() => {});
    if (opts.preset) { const p = PRESETS.find(x => x.k === opts.preset); if (p) send(`پیشنهاد کمپین برای ${p.fa}`, { preset: p.k, budget: null, months: 1, districts: [], count: null }); }
  }
  function close() { el.hidden = true; document.body.classList.remove('as-open'); }
  return { open, close, toggle() { if (el.hidden) open(); else close(); } };
}
