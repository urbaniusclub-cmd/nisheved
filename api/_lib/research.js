/*
 * research.js — настоящие исследования через Claude (research.md, раздел 5.2, упрощённо):
 *   1. Новостной агент — веб-поиск: законы, рынок, спрос, конкуренты, технологии за 90 дней.
 *      Результат кэшируется по нише (news_cache) — одни новости для всех клиентов ниши.
 *   2. Верификатор — код: ссылка открывается, дата настоящая и не старше 180 дней.
 *   3. Стратег — выводы, рынок, SWOT, метрики, риски, план и «что это значит для вас» под цель клиента.
 * Формат результата совпадает с Report.build() в js/report.js — экраны не меняются.
 */
import Anthropic from '@anthropic-ai/sdk';
import { ENV, HAS } from './env.js';
import { db, v } from './db.js';
import { DATA, nicheTitle } from './shared.js';
import { record, overBudget, BudgetError } from './usage.js';

const TAGS = DATA.TAGS;   // Закон, Рынок, Спрос, Конкуренты, Технологии
const DAY = 86400000;

/* ---------- Вызов Claude ---------- */
function client(timeoutMs, retries) {
  return new Anthropic({ apiKey: ENV.ANTHROPIC_API_KEY, timeout: timeoutMs, maxRetries: retries });
}

// Запрос с запасной моделью при отказе и продолжением «паузы» веб-поиска (pause_turn).
// kind — для учёта расходов (ai_usage): news, strategy. Перед каждым вызовом — проверка дневного бюджета
async function ask(params, timeoutMs, retries, kind) {
  const c = client(timeoutMs, retries);
  let messages = params.messages;
  for (let i = 0; i < 4; i++) {
    if (await overBudget()) throw new BudgetError();
    const res = await c.beta.messages.create(Object.assign({}, params, {
      model: ENV.ANTHROPIC_MODEL,
      messages,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default'
    }));
    await record(kind || 'other', res);
    if (res.stop_reason === 'pause_turn') { messages = messages.concat([{ role: 'assistant', content: res.content }]); continue; }
    if (res.stop_reason === 'refusal') throw new Error('Модель отказалась отвечать');
    return res;
  }
  throw new Error('Агент не закончил поиск');
}

const textOf = (res) => res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');

// JSON из ответа: целиком или первый {...} блок
function parseJson(text) {
  try { return JSON.parse(text); } catch (e) { /* ищем блок */ }
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(text.slice(a, b + 1));
  throw new Error('Агент вернул не JSON');
}

const str = (x, max) => String(x == null ? '' : x).trim().slice(0, max || 400);
const arr = (x, n, max) => (Array.isArray(x) ? x : []).map((s) => str(s, max)).filter(Boolean).slice(0, n);

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/* ---------- 1. Новостной агент ---------- */
const NEWS_SYSTEM =
  'Ты — новостной аналитик для малого и среднего бизнеса в России. Ищешь только реальные публикации через веб-поиск. ' +
  'Никогда не выдумывай новости, ссылки и даты: если не нашёл — верни меньше новостей. ' +
  'Ссылка — на саму статью или документ, не на главную страницу сайта. Пиши по-русски, коротко и по делу.';

function newsPrompt(label) {
  const today = new Date().toISOString().slice(0, 10);
  return 'Сегодня ' + today + '. Найди 8–10 самых важных новостей за последние 90 дней для бизнеса в нише: «' + label + '» (Россия).\n' +
    'Темы: законы и регулирование, рынок и цены, спрос клиентов, конкуренты и сделки, технологии.\n' +
    'Для каждой новости: что произошло, что это значит для бизнеса в этой нише и 2 конкретных действия.\n\n' +
    'Ответь ТОЛЬКО JSON без пояснений:\n' +
    '{"news":[{"tag":"одно из: ' + TAGS.join(', ') + '","title":"заголовок до 120 символов","summary":"1–2 предложения",' +
    '"forYou":"что это значит для бизнеса в нише, 1 предложение","todo":["действие 1","действие 2"],' +
    '"source":"название издания","url":"https://…","date":"ГГГГ-ММ-ДД"}],' +
    '"weekTip":"главное, что стоит сделать бизнесу в нише на этой неделе, 1 предложение"}';
}

async function runNewsAgent(label) {
  const res = await ask({
    max_tokens: 16000,
    system: NEWS_SYSTEM,
    output_config: { effort: 'medium' },
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 6, user_location: { type: 'approximate', country: 'RU' } }],
    messages: [{ role: 'user', content: newsPrompt(label) }]
  }, 150000, 0, 'news');
  return parseJson(textOf(res));
}

/* ---------- 2. Верификатор ---------- */
async function urlAlive(url) {
  if (!/^https?:\/\/[^/]+\.[^/]+/i.test(url)) return false;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 7000);
  try {
    const r = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NishevedBot/1.0)' } });
    try { if (r.body) await r.body.cancel(); } catch (e) { /* ок */ }
    // Многие сайты закрываются от роботов (401/403/429) — это не значит, что статьи нет
    return r.status < 400 || r.status === 401 || r.status === 403 || r.status === 429;
  } catch (e) {
    return false;
  } finally {
    clearTimeout(t);
  }
}

async function verifyNews(list) {
  const now = Date.now();
  const items = (Array.isArray(list) ? list : []).map((n) => {
    const date = Date.parse(n && n.date);
    return {
      tag: TAGS.includes(n && n.tag) ? n.tag : 'Рынок',
      title: str(n && n.title, 160),
      summary: str(n && n.summary, 500),
      forYou: str(n && n.forYou, 300),
      todo: arr(n && n.todo, 3, 200),
      source: str(n && n.source, 60),
      url: str(n && n.url, 500),
      date
    };
  }).filter((n) => n.title && n.url && n.date && n.date <= now + DAY && now - n.date <= 180 * DAY);
  const alive = await Promise.all(items.map((n) => urlAlive(n.url)));
  return items.filter((n, i) => alive[i])
    .map((n) => Object.assign(n, { id: 'n' + hash(n.url + n.title) }))
    .sort((a, b) => b.date - a.date);
}

/* ---------- Кэш новостей по нише ---------- */
// maxAgeMs — насколько старый кэш ещё годится; force — обновить в любом случае
export async function getNicheNews(key, label, maxAgeMs) {
  const row = await db.one('news_cache', 'niche_key=eq.' + v(key));
  if (row && Date.now() - Date.parse(row.updated_at) < maxAgeMs) return row;
  if (!HAS.ai) return row;
  const raw = await runNewsAgent(label);
  let items = await verifyNews(raw.news);
  // Ничего не прошло проверку — оставляем прежние новости, если были
  if (!items.length && row && row.items && row.items.length) items = row.items;
  const saved = await db.insert('news_cache', [{
    niche_key: key, label, items, week_tip: str(raw.weekTip, 300), updated_at: new Date().toISOString()
  }], { upsert: true, onConflict: 'niche_key' });
  return saved[0];
}

export const ALL_BUSINESS = { key: 'all-business', label: 'малый и средний бизнес в целом: налоги, законы, ставки, кадры, маркетплейсы, ИИ' };

// Подпись ниши для агента: «Стоматология · Имплантация» + B2B/B2C
export function nicheLabel(p) {
  return nicheTitle(p) + (p.clients ? ' (клиенты: ' + p.clients + ')' : '');
}

/* ---------- 3. Стратег ---------- */
const STEP = {
  type: 'object', additionalProperties: false, required: ['t', 'effect', 'effort', 'how'],
  properties: {
    t: { type: 'string' },
    effect: { type: 'string', enum: ['высокий', 'средний', 'низкий'] },
    effort: { type: 'string', enum: ['низкие', 'средние', 'высокие'] },
    how: { type: 'array', items: { type: 'string' } }
  }
};
const STRS = { type: 'array', items: { type: 'string' } };
const STRATEGY_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['insights', 'risks', 'market', 'swot', 'kpis', 'news', 'plan'],
  properties: {
    insights: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['icon', 'b', 't'],
      properties: { icon: { type: 'string' }, b: { type: 'string' }, t: { type: 'string' } } } },
    risks: STRS,
    market: { type: 'object', additionalProperties: false, required: ['m', 'trends', 'opps'], properties: {
      m: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'value', 'tone'],
        properties: { label: { type: 'string', enum: ['Спрос', 'Конкуренция', 'Порог входа', 'Маржинальность'] },
          value: { type: 'string' }, tone: { type: 'string', enum: ['up', 'mid', 'down'] } } } },
      trends: STRS, opps: STRS } },
    swot: { type: 'object', additionalProperties: false, required: ['s', 'w', 'o', 't'],
      properties: { s: STRS, w: STRS, o: STRS, t: STRS } },
    kpis: STRS,
    news: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['i', 'forYou', 'todo'],
      properties: { i: { type: 'integer' }, forYou: { type: 'string' }, todo: STRS } } },
    plan: { type: 'object', additionalProperties: false, required: ['week', 'month', 'quarter'],
      properties: { week: { type: 'array', items: STEP }, month: { type: 'array', items: STEP }, quarter: { type: 'array', items: STEP } } }
  }
};

const STRATEGY_SYSTEM =
  'Ты — бизнес-стратег для малого и среднего бизнеса в России. По профилю компании, её цели и свежим новостям ниши ' +
  'готовишь короткий практичный отчёт. Опирайся на новости и общеизвестные факты о рынке, не выдумывай цифр и названий. ' +
  'Пиши по-русски, простыми словами, без воды и пафоса. Советы — конкретные, выполнимые небольшой командой.';

function strategyPrompt(p, goal, news) {
  const geo = p.geo === 'Мой город' && p.city ? p.city : p.geo;
  const profile = [
    'Ниша: ' + nicheTitle(p),
    p.role && 'Роль: ' + p.role, p.clients && 'Клиенты: ' + p.clients, p.size && 'Размер: ' + p.size,
    geo && 'География: ' + geo, p.product && 'Продукт: ' + p.product,
    p.competitors && p.competitors.length && 'Конкуренты: ' + p.competitors.join(', '),
    p.company && 'Компания: ' + p.company
  ].filter(Boolean).join('\n');
  const list = news.map((n, i) => i + '. [' + n.tag + ', ' + new Date(n.date).toISOString().slice(0, 10) + '] ' + n.title + ' — ' + n.summary).join('\n');
  return 'Профиль компании:\n' + profile + '\n\nЦель исследования: ' + goal.title + ' (' + goal.hint + ')\n\n' +
    'Свежие новости ниши (номер. [тема, дата] заголовок — суть):\n' + (list || 'нет') + '\n\n' +
    'Подготовь:\n' +
    '- insights: ровно 5 главных выводов под цель; icon — один эмодзи, b — начало фразы жирным (2–5 слов), t — продолжение (до 160 символов);\n' +
    '- risks: 3 главных риска;\n' +
    '- market.m: 4 показателя с подписями Спрос, Конкуренция, Порог входа, Маржинальность; value — 1–3 слова; tone: up — хорошо для бизнеса, mid — нейтрально, down — плохо;\n' +
    '- market.trends и market.opps: по 3;\n' +
    '- swot: по 3 пункта в s, w, o, t — с учётом профиля компании;\n' +
    '- kpis: 4 метрики, которые стоит отслеживать под цель;\n' +
    '- news: для каждой новости из списка (i — её номер) — forYou: что она значит именно для этой компании (1 предложение) и todo: 2 действия;\n' +
    '- plan: week — 3 шага, month — 2, quarter — 2; t — шаг, how — 2–3 подпункта «как сделать».';
}

async function runStrategist(p, goal, news) {
  const res = await ask({
    max_tokens: 16000,
    system: STRATEGY_SYSTEM,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: STRATEGY_SCHEMA } },
    messages: [{ role: 'user', content: strategyPrompt(p, goal, news) }]
  }, 120000, 1, 'strategy');
  return parseJson(textOf(res));
}

/* ---------- Сборка отчёта ---------- */
// onStage(n) — сообщить этап (0..8) для экрана «Генерация»
export async function buildContent(p, onStage) {
  const goal = DATA.goal(p.goalId) || DATA.GOALS[DATA.GOALS.length - 1];
  await onStage(1);
  const key = p.nicheKey;
  const [niche, common] = await Promise.all([
    getNicheNews(key, nicheLabel(p), DAY).catch((e) => { console.error('news', key, e.message); return null; }),
    getNicheNews(ALL_BUSINESS.key, ALL_BUSINESS.label, DAY).catch((e) => { console.error('news all', e.message); return null; })
  ]);
  await onStage(6);
  const nicheItems = (niche && niche.items) || [];
  const commonItems = ((common && common.items) || []).filter((c) => !nicheItems.some((n) => n.url === c.url));
  const news = nicheItems.slice(0, 8).concat(commonItems.slice(0, 3)).sort((a, b) => b.date - a.date);

  await onStage(7);
  const s = await runStrategist(p, goal, news);

  // Личные «что это значит для вас» поверх общих из кэша
  const personal = {};
  (s.news || []).forEach((x) => { if (news[x.i]) personal[x.i] = x; });
  const outNews = news.map((n, i) => Object.assign({}, n, personal[i]
    ? { forYou: str(personal[i].forYou, 300) || n.forYou, todo: arr(personal[i].todo, 3, 200).length ? arr(personal[i].todo, 3, 200) : n.todo }
    : {}));

  const step = (x, id) => ({ id, t: str(x.t, 200), effect: x.effect, effort: x.effort, how: arr(x.how, 4, 200) });
  const steps = (list, prefix, n) => (Array.isArray(list) ? list : []).slice(0, n).map((x, i) => step(x, prefix + i));
  const market = s.market || {};
  return {
    v: 1,
    generatedAt: Date.now(),
    insights: (s.insights || []).slice(0, 5).map((x) => ({ icon: str(x.icon, 8) || '💡', b: str(x.b, 80), t: str(x.t, 240) })),
    risks: arr(s.risks, 4, 200),
    market: {
      m: (market.m || []).slice(0, 4).map((m) => ({ label: m.label, value: str(m.value, 30), tone: m.tone })),
      trends: arr(market.trends, 4, 200), opps: arr(market.opps, 4, 200)
    },
    swot: { s: arr(s.swot && s.swot.s, 4, 200), w: arr(s.swot && s.swot.w, 4, 200), o: arr(s.swot && s.swot.o, 4, 200), t: arr(s.swot && s.swot.t, 4, 200) },
    kpis: arr(s.kpis, 5, 200),
    news: outNews,
    plan: { week: steps(s.plan && s.plan.week, 'w', 4), month: steps(s.plan && s.plan.month, 'm', 3), quarter: steps(s.plan && s.plan.quarter, 'q', 3) },
    weekTip: (niche && niche.week_tip) || ''
  };
}
