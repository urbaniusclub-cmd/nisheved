/*
 * api/index.js — весь API «Нишевед» в одной функции Vercel (лимит функций на бесплатном тарифе).
 * vercel.json перенаправляет /api/<путь> сюда с ?route=<путь>.
 * Список маршрутов, права доступа и переменные окружения — BACKEND.md в корне проекта.
 *
 * Авторизация: заголовок «Authorization: tma <Telegram.WebApp.initData>».
 * id пользователя берётся только из проверенной initData — чужие данные получить нельзя.
 */
import crypto from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { ENV, HAS, WEBHOOK_SECRET } from './_lib/env.js';
import { db, v } from './_lib/db.js';
import { verifyInitData } from './_lib/auth.js';
import { send, sendToUser, appButton, adminChatId, h } from './_lib/tg.js';
import { CONFIG, DATA, Validate, pickProfile, contactsOk, nicheKey, nicheTitle, nicheEmoji } from './_lib/shared.js';
import { getNicheNews, nicheLabel, ALL_BUSINESS } from './_lib/research.js';
import { generate, toClient, isStuck } from './_lib/reports.js';

const DAY = 86400000;
const REPORTS_PER_DAY = CONFIG.REPORTS_PER_DAY || 10;   // решение автора №4
const NEWS_REFRESH_PER_DAY = 5;
const AUDITS_PER_DAY = 5;
const SAVED_MAX = 100;

// База реально доступна и таблицы созданы (а не только заданы ключи). Кэш на минуту в пределах экземпляра функции
let dbCheck = { at: 0, ok: false };
async function dbReady() {
  if (!HAS.db) return false;
  if (Date.now() - dbCheck.at < 60000) return dbCheck.ok;
  let ok = false;
  try { await db.select('settings', 'select=key&limit=1'); ok = true; } catch (e) { console.error('health db', e.message); }
  dbCheck = { at: Date.now(), ok };
  return ok;
}

/* ---------- Ответы и ошибки ---------- */
function json(res, status, body) {
  res.status(status).setHeader('Cache-Control', 'no-store');
  res.json(body);
}
// Ошибка с кодом для приложения: e.code — машинный, e.message — текст для пользователя
function fail(status, code, message) {
  const e = new Error(message || code);
  e.status = status; e.code = code; e.expose = true;
  return e;
}

/* ---------- Пользователь ---------- */
const parseRef = (sp) => (/^ref_(\d{3,15})$/.exec(sp || '') || [])[1] || null;

async function ensureUser(auth) {
  const tu = auth.user;
  let u = await db.one('users', 'id=eq.' + tu.id);
  if (u) return u;
  const ref = parseRef(auth.startParam);
  const rows = await db.insert('users', [{
    id: tu.id, username: tu.username || null, first_name: tu.first_name || null,
    referrer_id: ref && ref !== String(tu.id) ? Number(ref) : null
  }], { ignore: true, onConflict: 'id' });
  return rows[0] || await db.one('users', 'id=eq.' + tu.id);
}

const accessMs = (u) => (u.access_until ? Date.parse(u.access_until) : 0);
const hasAccess = (u) => accessMs(u) > Date.now();

async function addDays(userId, days) {
  const u = await db.one('users', 'id=eq.' + userId);
  const until = new Date(Math.max(Date.now(), accessMs(u)) + days * DAY).toISOString();
  return (await db.update('users', 'id=eq.' + userId, { access_until: until }))[0];
}

async function userState(u) {
  const refs = await db.select('users', 'referrer_id=eq.' + u.id + '&select=referral_credited');
  return {
    accessUntil: accessMs(u),
    bonusClaimed: u.bonus_claimed,
    onboarded: u.onboarded,
    digest: u.digest,
    botStarted: u.bot_started && !u.blocked,
    migrated: u.migrated,
    referrals: { invited: refs.length, credited: refs.filter((r) => r.referral_credited).length }
  };
}

function serverInfo() {
  return { ai: HAS.ai, demoPayments: ENV.DEMO_PAYMENTS, dadata: HAS.dadata };
}

/* ---------- Новости из кэша для лент ---------- */
function newsForFeed(rows) {
  const out = [];
  // Общие новости — последними: при повторе статьи остаётся версия конкретной ниши
  rows = rows.slice().sort((a, b) => (a.niche_key === ALL_BUSINESS.key) - (b.niche_key === ALL_BUSINESS.key));
  rows.forEach((row) => {
    const key = row.niche_key;
    const nicheId = key === ALL_BUSINESS.key ? 'all-business' : key.startsWith('c:') ? 'custom' : key.split(':')[0];
    const n = DATA.niche(nicheId);
    const title = key === ALL_BUSINESS.key ? 'Весь бизнес' : key.startsWith('c:') ? key.slice(2) : (n ? n.title : key);
    const emoji = key === ALL_BUSINESS.key ? '🌐' : n && nicheId !== 'custom' ? n.emoji : '🧩';
    (row.items || []).forEach((x) => out.push(Object.assign({}, x, { nicheId, nicheTitle: title, nicheEmoji: emoji })));
  });
  // Без повторов (одна статья могла попасть в несколько ниш), свежие сверху
  const seen = new Set();
  return out.filter((x) => (seen.has(x.url) ? false : seen.add(x.url))).sort((a, b) => b.date - a.date);
}

/* ---------- Маршруты с авторизацией ---------- */
async function handleAuthed(req, res, route, auth) {
  let u = await ensureUser(auth);
  const uid = u.id;
  const body = req.body || {};
  const m = req.method;
  const parts = route.split('/');

  // Состояние пользователя целиком — при запуске приложения
  if (route === 'me' && m === 'GET') {
    const [profile, reports, saved] = await Promise.all([
      db.one('profiles', 'user_id=eq.' + uid),
      db.select('reports', 'user_id=eq.' + uid + '&order=created_at.desc&limit=50'),
      db.select('saved_news', 'user_id=eq.' + uid + '&order=saved_at.desc&limit=' + SAVED_MAX)
    ]);
    reports.filter(isStuck).forEach((r) => waitUntil(generate(r.id)));
    return json(res, 200, {
      user: await userState(u), profile: profile ? profile.data : {},
      reports: reports.map(toClient), saved: saved.map((s) => Object.assign({}, s.item, { key: s.key })),
      server: serverInfo()
    });
  }

  if (route === 'me' && m === 'PATCH') {
    const patch = {};
    if (body.onboarded != null) patch.onboarded = !!body.onboarded;
    if (body.digest != null) {
      patch.digest = !!body.digest;
      // Включили сводку — бот присылает подтверждение. Не может написать → просим разрешить
      if (patch.digest) {
        const ok = await sendToUser(uid, '📬 <b>Еженедельная сводка включена</b>\nКаждый понедельник утром пришлю главное по вашей нише и что из этого сделать.',
          appButton('Открыть Нишевед'));
        if (!ok) throw fail(409, 'need_write_access', 'Разрешите боту писать вам — туда придёт сводка');
        patch.bot_started = true; patch.blocked = false;
      }
    }
    if (Object.keys(patch).length) u = (await db.update('users', 'id=eq.' + uid, patch))[0];
    return json(res, 200, { user: await userState(u) });
  }

  // «Очистить данные»: доступ, бонус и рефералы остаются (иначе бонус можно получать снова)
  if (route === 'me' && m === 'DELETE') {
    await Promise.all([
      db.remove('profiles', 'user_id=eq.' + uid),
      db.remove('reports', 'user_id=eq.' + uid),
      db.remove('saved_news', 'user_id=eq.' + uid)
    ]);
    u = (await db.update('users', 'id=eq.' + uid, { onboarded: false, digest: false }))[0];
    return json(res, 200, { user: await userState(u) });
  }

  // Разовый перенос данных из Telegram CloudStorage
  if (route === 'migrate' && m === 'POST') {
    if (!u.migrated) {
      const p = pickProfile(body.profile);
      if (p.nicheId && !(await db.one('profiles', 'user_id=eq.' + uid))) {
        await db.insert('profiles', [{ user_id: uid, data: p }], { upsert: true, onConflict: 'user_id' });
      }
      const reps = (Array.isArray(body.reports) ? body.reports : []).slice(0, 30).filter((r) => r && r.nicheId && r.goalId);
      if (reps.length) {
        await db.insert('reports', reps.map((r) => ({
          id: String(r.id || Date.now().toString(36)).slice(0, 20) + '-' + uid.toString(36),
          user_id: uid,
          params: Object.assign(pickProfile(r), { goalId: String(r.goalId).slice(0, 20), nicheKey: nicheKey(r) }),
          status: 'ready', stage: 8, content: null,
          done: (Array.isArray(r.done) ? r.done : []).slice(0, 50).map(String),
          share_token: crypto.randomBytes(12).toString('hex'),
          created_at: new Date(Number(r.createdAt) || Date.now()).toISOString(),
          ready_at: new Date(Number(r.createdAt) || Date.now()).toISOString()
        })), { ignore: true, onConflict: 'id' });
      }
      const sv = (Array.isArray(body.saved) ? body.saved : []).slice(0, SAVED_MAX).filter((x) => x && x.key && x.title);
      if (sv.length) {
        await db.insert('saved_news', sv.map((x) => ({ user_id: uid, key: String(x.key).slice(0, 40), item: x })), { ignore: true, onConflict: 'user_id,key' });
      }
      const patch = { migrated: true };
      if (body.bonusClaimed) patch.bonus_claimed = true;
      if (body.onboarded) patch.onboarded = true;
      u = (await db.update('users', 'id=eq.' + uid, patch))[0];
    }
    return json(res, 200, { ok: true });
  }

  if (route === 'profile' && m === 'PUT') {
    const data = pickProfile(body.profile);
    await db.insert('profiles', [{ user_id: uid, data, updated_at: new Date().toISOString() }], { upsert: true, onConflict: 'user_id' });
    return json(res, 200, { profile: data });
  }

  /* ----- Отчёты ----- */
  if (route === 'reports' && m === 'POST') {
    const d = body.draft || {};
    const params = pickProfile(d);
    params.goalId = String(d.goalId || '');
    if (!hasAccess(u)) throw fail(402, 'no_access', 'Нужен полный доступ');
    if (!DATA.goal(params.goalId)) throw fail(422, 'bad_goal', 'Выберите цель исследования');
    if (params.nicheId === 'custom' ? Validate.text(params.customNiche, 3) : !DATA.niche(params.nicheId)) throw fail(422, 'bad_niche', 'Выберите нишу');
    if (!contactsOk(params)) throw fail(422, 'bad_contacts', 'Проверьте компанию и контакты');
    const today = await db.select('reports', 'user_id=eq.' + uid + '&created_at=gte.' + v(new Date(Date.now() - DAY).toISOString()) + '&select=id');
    if (today.length >= REPORTS_PER_DAY) throw fail(429, 'too_many', 'Можно запустить до ' + REPORTS_PER_DAY + ' исследований в сутки — попробуйте завтра');
    params.nicheKey = nicheKey(params);

    const id = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    const row = (await db.insert('reports', [{
      id, user_id: uid, params, status: 'pending', share_token: crypto.randomBytes(12).toString('hex')
    }]))[0];
    const prof = Object.assign({}, params); delete prof.goalId; delete prof.nicheKey;
    await db.insert('profiles', [{ user_id: uid, data: prof, updated_at: new Date().toISOString() }], { upsert: true, onConflict: 'user_id' });

    // Реферальная программа: друг запустил первое исследование → пригласившему +1 день
    if (u.referrer_id && !u.referral_credited) {
      await db.update('users', 'id=eq.' + uid, { referral_credited: true });
      const ref = await db.one('users', 'id=eq.' + u.referrer_id);
      if (ref) {
        await addDays(ref.id, 1);
        if (ref.bot_started && !ref.blocked) {
          waitUntil(sendToUser(ref.id, '🎉 <b>+1 день полного доступа</b>\nВаш друг начал пользоваться Нишеведом по вашей ссылке. Спасибо за рекомендацию!', appButton('Открыть Нишевед')));
        }
      }
    }
    waitUntil(generate(id));
    return json(res, 200, { report: toClient(row) });
  }

  if (parts[0] === 'reports' && parts[1]) {
    const id = parts[1];
    const q = 'id=eq.' + v(id) + '&user_id=eq.' + uid;
    const r = await db.one('reports', q);
    if (!r) throw fail(404, 'not_found', 'Отчёт не найден');

    if (parts[2] === 'retry' && m === 'POST') {
      if (r.status === 'ready') return json(res, 200, { report: toClient(r) });
      const row = (await db.update('reports', q, { status: 'pending', stage: 0, error: null, attempts: 0 }))[0];
      waitUntil(generate(id));
      return json(res, 200, { report: toClient(row) });
    }
    if (m === 'GET') {
      if (isStuck(r)) waitUntil(generate(id));
      return json(res, 200, { report: toClient(r) });
    }
    if (m === 'PATCH') {
      const done = (Array.isArray(body.done) ? body.done : []).slice(0, 50).map((x) => String(x).slice(0, 10));
      await db.update('reports', q, { done });
      return json(res, 200, { ok: true });
    }
    if (m === 'DELETE') {
      await db.remove('reports', q);
      return json(res, 200, { ok: true });
    }
  }

  /* ----- Новости ----- */
  if (route === 'news' && m === 'GET') {
    const rows = await db.select('news_cache', 'select=niche_key,items,updated_at&order=updated_at.desc&limit=40');
    // Устаревшие новости своей ниши и общие — обновляем в фоне (к следующему открытию будут свежие)
    if (HAS.ai && hasAccess(u)) {
      const prof = await db.one('profiles', 'user_id=eq.' + uid);
      const want = [[ALL_BUSINESS.key, ALL_BUSINESS.label]];
      if (prof && prof.data && prof.data.nicheId) want.push([nicheKey(prof.data), nicheLabel(prof.data)]);
      want.forEach(([key, label]) => {
        const row = rows.find((x) => x.niche_key === key);
        if (!row || Date.now() - Date.parse(row.updated_at) > DAY) waitUntil(getNicheNews(key, label, DAY).catch((e) => console.error('news bg', e.message)));
      });
    }
    return json(res, 200, { items: newsForFeed(rows) });
  }

  if (route === 'news/refresh' && m === 'POST') {
    if (!HAS.ai) throw fail(503, 'no_ai', 'Обновление новостей появится после подключения AI');
    if (!hasAccess(u)) throw fail(402, 'no_access', 'Обновление новостей — в полном доступе');
    const niche = String(body.niche || '');
    const prof = (await db.one('profiles', 'user_id=eq.' + uid)) || { data: {} };
    let targets;
    if (niche === 'all-business') targets = [[ALL_BUSINESS.key, ALL_BUSINESS.label]];
    else if (niche && DATA.niche(niche) && niche !== 'custom') {
      const p = prof.data.nicheId === niche ? prof.data : { nicheId: niche };
      targets = [[nicheKey(p), nicheLabel(p)]];
    } else {
      targets = [[ALL_BUSINESS.key, ALL_BUSINESS.label]];
      if (prof.data.nicheId) targets.unshift([nicheKey(prof.data), nicheLabel(prof.data)]);
    }
    // Не больше NEWS_REFRESH_PER_DAY ручных обновлений в сутки на пользователя (решение автора №4)
    const refreshes = await db.select('ai_usage', 'user_id=eq.' + uid + '&kind=eq.news_refresh&created_at=gte.' + v(new Date(Date.now() - DAY).toISOString()) + '&select=id');
    if (refreshes.length >= NEWS_REFRESH_PER_DAY) throw fail(429, 'too_many', 'Новости можно обновить ' + NEWS_REFRESH_PER_DAY + ' раз в сутки — попробуйте завтра');
    await db.insert('ai_usage', [{ kind: 'news_refresh', user_id: uid }]);
    // Не чаще раза в час на нишу — иначе берём кэш
    await Promise.all(targets.map(([key, label]) => getNicheNews(key, label, 3600000))).catch((e) => {
      if (e.code === 'budget') throw fail(503, 'budget', 'Сегодня сервис перегружен — новости обновятся завтра');
      throw e;
    });
    const rows = await db.select('news_cache', 'select=niche_key,items,updated_at&order=updated_at.desc&limit=40');
    return json(res, 200, { items: newsForFeed(rows) });
  }

  /* ----- Сохранённые новости ----- */
  if (route === 'saved' && m === 'POST') {
    const item = body.item || {};
    const key = String(body.key || '').slice(0, 40);
    if (!key || !item.title) throw fail(422, 'bad_item', 'Нет новости');
    const clean = {};
    ['id', 'tag', 'title', 'summary', 'forYou', 'source', 'url', 'nicheTitle', 'nicheEmoji'].forEach((f) => { if (item[f] != null) clean[f] = String(item[f]).slice(0, 600); });
    clean.todo = (Array.isArray(item.todo) ? item.todo : []).slice(0, 4).map((x) => String(x).slice(0, 300));
    clean.date = Number(item.date) || Date.now();
    clean.savedAt = Date.now();
    await db.insert('saved_news', [{ user_id: uid, key, item: clean, saved_at: new Date().toISOString() }], { upsert: true, onConflict: 'user_id,key' });
    // Не больше 100: старые удаляем
    const all = await db.select('saved_news', 'user_id=eq.' + uid + '&select=key&order=saved_at.desc&offset=' + SAVED_MAX);
    if (all.length) await db.remove('saved_news', 'user_id=eq.' + uid + '&key=in.(' + all.map((x) => '"' + x.key + '"').join(',') + ')');
    return json(res, 200, { ok: true });
  }
  if (parts[0] === 'saved' && parts[1] && m === 'DELETE') {
    await db.remove('saved_news', 'user_id=eq.' + uid + '&key=eq.' + v(parts[1]));
    return json(res, 200, { ok: true });
  }

  /* ----- Доступ ----- */
  // 1 день за подписку: проверяем, что бот действительно может писать пользователю
  if (route === 'access/bonus' && m === 'POST') {
    if (u.bonus_claimed) throw fail(409, 'bonus_used', 'Бесплатный день уже получен');
    const bonus = CONFIG.PLANS.find((p) => p.bonus);
    const ok = await sendToUser(uid, '🎁 <b>Подарок активирован</b>\nПолный доступ на ' + bonus.days + ' день. Здесь буду присылать готовые отчёты.',
      appButton('Начать исследование'));
    if (!ok) throw fail(409, 'need_write_access', 'Разрешите боту писать вам, чтобы получить подарок');
    await db.update('users', 'id=eq.' + uid, { bonus_claimed: true, bot_started: true, blocked: false });
    u = await addDays(uid, bonus.days);
    return json(res, 200, { user: await userState(u) });
  }

  // Имитация оплаты (решение автора, BACKEND.md). Настоящие Stars — plan.md, раздел 4
  if (route === 'access/pay' && m === 'POST') {
    if (!ENV.DEMO_PAYMENTS) throw fail(501, 'payments_off', 'Оплата скоро появится');
    const plan = CONFIG.PLANS.find((p) => p.id === body.plan && !p.bonus);
    if (!plan) throw fail(422, 'bad_plan', 'Выберите тариф');
    await db.insert('payments', [{ user_id: uid, plan: plan.id, days: plan.days, stars: plan.price, demo: true }]);
    u = await addDays(uid, plan.days);
    return json(res, 200, { user: await userState(u) });
  }

  /* ----- Заявка на «Глубокий аудит» → автору в Telegram ----- */
  if (route === 'audit' && m === 'POST') {
    const task = String(body.task || '').trim().slice(0, 2000);
    if (Validate.text(task, 10)) throw fail(422, 'bad_task', 'Опишите задачу подробнее');
    const recent = await db.select('audit_requests', 'user_id=eq.' + uid + '&created_at=gte.' + v(new Date(Date.now() - DAY).toISOString()) + '&select=id');
    if (recent.length >= AUDITS_PER_DAY) throw fail(429, 'too_many', 'Заявка уже отправлена — автор скоро ответит');
    const prof = ((await db.one('profiles', 'user_id=eq.' + uid)) || { data: {} }).data;
    const data = {
      task, deadline: String(body.deadline || '').slice(0, 40), budget: String(body.budget || '').slice(0, 100),
      username: auth.user.username || '', name: [auth.user.first_name, auth.user.last_name].filter(Boolean).join(' '),
      profile: prof
    };
    const row = (await db.insert('audit_requests', [{ user_id: uid, data }]))[0];
    const chat = await adminChatId();
    let delivered = false;
    if (chat) {
      const p = prof;
      const geo = p.geo === 'Мой город' ? p.city : p.geo;
      const text = '🔬 <b>Заявка на глубокий аудит №' + row.id + '</b>\n\n' +
        '<b>Задача:</b> ' + h(task) + '\n' +
        (data.deadline ? '<b>Сроки:</b> ' + h(data.deadline) + '\n' : '') +
        (data.budget ? '<b>Бюджет:</b> ' + h(data.budget) + '\n' : '') +
        '\n<b>Клиент:</b> ' + h(p.contactName || data.name) + (data.username ? ' (@' + h(data.username) + ')' : '') +
        (p.phone ? '\n<b>Телефон:</b> ' + h(p.phone) : '') +
        (p.company ? '\n<b>Компания:</b> ' + h(p.company) + (p.inn ? ', ИНН ' + h(p.inn) : '') : '') +
        (p.nicheId ? '\n<b>Ниша:</b> ' + h(nicheTitle(p)) : '') +
        ([p.role, p.clients, p.size, geo].filter(Boolean).length ? '\n<b>Бизнес:</b> ' + h([p.role, p.clients, p.size, geo].filter(Boolean).join(' · ')) : '') +
        ((p.sites || []).length ? '\n<b>Сайты:</b> ' + h(p.sites.join(', ')) : '');
      const markup = data.username ? { inline_keyboard: [[{ text: '💬 Написать клиенту', url: 'https://t.me/' + data.username }]] } : undefined;
      delivered = await send(chat, text, markup).then(() => true).catch((e) => { console.error('audit send', e.message); return false; });
      if (delivered) await db.update('audit_requests', 'id=eq.' + row.id, { delivered: true });
    }
    return json(res, 200, { ok: true, delivered });
  }

  /* ----- Карточка компании по ИНН (DaData) ----- */
  if (route === 'company' && m === 'GET') {
    const inn = String(req.query.inn || '');
    if (Validate.inn(inn)) throw fail(422, 'bad_inn', 'Неверный ИНН');
    if (!HAS.dadata) return json(res, 200, { found: null });
    const r = await fetch('https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Token ' + ENV.DADATA_TOKEN },
      body: JSON.stringify({ query: inn, count: 1 })
    });
    if (!r.ok) return json(res, 200, { found: null });
    const s = ((await r.json()).suggestions || [])[0];
    if (!s) return json(res, 200, { found: false });
    const d = s.data || {};
    return json(res, 200, {
      found: true,
      name: (d.name && d.name.short_with_opf) || s.value,
      ogrn: d.ogrn || '',
      address: (d.address && d.address.value) || '',
      active: !d.state || d.state.status === 'ACTIVE'
    });
  }

  throw fail(404, 'not_found', 'Нет такого метода');
}

/* ---------- Публичная страница отчёта (print.html) по секретной ссылке ---------- */
const PUBLIC_FIELDS = ['nicheId', 'sub', 'customNiche', 'goalId', 'role', 'clients', 'size', 'geo', 'city', 'competitors', 'product',
  'createdAt', 'readyAt', 'done', 'status', 'content'];
async function publicReport(res, token) {
  if (!/^[a-f0-9]{24}$/.test(token)) throw fail(404, 'not_found', 'Отчёт не найден');
  const r = await db.one('reports', 'share_token=eq.' + token);
  if (!r || r.status !== 'ready') throw fail(404, 'not_found', 'Отчёт не найден');
  // Ссылку пересылают — только то, что нужно для отчёта, без компании и контактов (решение автора №9)
  const full = toClient(r);
  const report = {};
  PUBLIC_FIELDS.forEach((k) => { if (full[k] !== undefined) report[k] = full[k]; });
  return json(res, 200, { report });
}

/* ---------- Бот: webhook ---------- */
/* ---------- Команды автора (только @ADMIN_USERNAME) — выдача доступа вручную, пока нет оплаты Stars (plan.md, B6) ----------
 *   /grant <telegram_id> <дней> — продлить доступ (запись в payments, demo=false), пользователю — сообщение
 *   /revoke <telegram_id>       — снять доступ
 *   /user <telegram_id>         — срок доступа и число отчётов
 */
const dateMsk = (iso) => new Date(Date.parse(iso) + 3 * 3600000).toISOString().replace(/^(\d+)-(\d+)-(\d+)T(\d+:\d+).*/, '$3.$2.$1 $4') + ' МСК';
async function adminCommand(chatId, args) {
  const [cmd, idStr, daysStr] = args;
  const id = Number(idStr);
  if (!/^\d{3,15}$/.test(idStr || '')) {
    return send(chatId, 'Формат:\n/grant &lt;telegram_id&gt; &lt;дней&gt;\n/revoke &lt;telegram_id&gt;\n/user &lt;telegram_id&gt;\n\nTelegram id пользователь присылает вместе с заявкой на покупку.');
  }
  let u = await db.one('users', 'id=eq.' + id);
  if (cmd === '/grant') {
    const days = Number(daysStr);
    if (!Number.isInteger(days) || days < 1 || days > 366) return send(chatId, 'Укажите число дней от 1 до 366: /grant ' + id + ' 30');
    if (!u) {
      // Пользователь ещё не открывал приложение — создаём запись, доступ будет ждать его
      await db.insert('users', [{ id }], { ignore: true, onConflict: 'id' });
    }
    u = await addDays(id, days);
    const plan = days === 7 ? 'week' : days === 30 ? 'month' : 'manual';
    const pl = CONFIG.PLANS.find((p) => p.id === plan);
    await db.insert('payments', [{ user_id: id, plan, days, stars: pl ? pl.price : 0, demo: false }]);
    const until = dateMsk(u.access_until);
    const delivered = await sendToUser(id, '✅ <b>Полный доступ продлён</b> до ' + until + '.\nСпасибо!', appButton('🔎 Открыть Нишовед'));
    return send(chatId, '✅ Пользователю ' + id + ' доступ до ' + until + (delivered ? '' : '\n(сообщение не доставлено: пользователь не запускал бота)'));
  }
  if (!u) return send(chatId, 'Пользователь ' + id + ' не найден');
  if (cmd === '/revoke') {
    await db.update('users', 'id=eq.' + id, { access_until: new Date().toISOString() });
    return send(chatId, '⛔ Доступ пользователя ' + id + ' снят');
  }
  const reports = await db.select('reports', 'user_id=eq.' + id + '&select=id');
  const active = accessMs(u) > Date.now();
  return send(chatId,
    '👤 <b>' + h(u.first_name || '') + '</b>' + (u.username ? ' @' + h(u.username) : '') + ' · id ' + id + '\n' +
    'Доступ: ' + (active ? 'до ' + dateMsk(u.access_until) : 'нет') + '\n' +
    'Исследований: ' + reports.length + '\nБонус получен: ' + (u.bonus_claimed ? 'да' : 'нет') +
    '\nБот: ' + (u.blocked ? 'заблокирован' : u.bot_started ? 'запущен' : 'не запущен'));
}

async function botWebhook(req, res) {
  if (req.headers['x-telegram-bot-api-secret-token'] !== WEBHOOK_SECRET) return json(res, 401, { ok: false });
  const upd = req.body || {};
  try {
    // Пользователь заблокировал / разблокировал бота
    if (upd.my_chat_member && upd.my_chat_member.chat.type === 'private') {
      const st = upd.my_chat_member.new_chat_member.status;
      const id = upd.my_chat_member.chat.id;
      await db.update('users', 'id=eq.' + id, st === 'kicked' ? { blocked: true } : { blocked: false, bot_started: true });
    }
    const msg = upd.message;
    if (msg && msg.chat.type === 'private' && typeof msg.text === 'string') {
      const from = msg.from || {};
      const [cmd, payload = ''] = msg.text.trim().split(/\s+/, 2);
      // Запоминаем пользователя: теперь бот может ему писать
      const exists = await db.one('users', 'id=eq.' + from.id);
      if (exists) await db.update('users', 'id=eq.' + from.id, { bot_started: true, blocked: false, username: from.username || null });
      else {
        const ref = parseRef(payload);
        await db.insert('users', [{ id: from.id, username: from.username || null, first_name: from.first_name || null,
          bot_started: true, referrer_id: ref && ref !== String(from.id) ? Number(ref) : null }], { ignore: true, onConflict: 'id' });
      }
      const isAdmin = (from.username || '').toLowerCase() === ENV.ADMIN_USERNAME;
      if (isAdmin) await db.insert('settings', [{ key: 'admin_chat_id', value: String(msg.chat.id) }], { upsert: true, onConflict: 'key' });

      if (isAdmin && ['/grant', '/revoke', '/user'].includes(cmd)) {
        await adminCommand(msg.chat.id, msg.text.trim().split(/\s+/));
      } else if (cmd === '/start') {
        const startapp = /^report_[\w-]+$/.test(payload) ? payload : '';
        await send(msg.chat.id,
          'Привет' + (from.first_name ? ', ' + h(from.first_name) : '') + '! 👋\n\n' +
          'Я <b>Нишовед</b> — быстро и оперативно исследую вашу нишу:\n' +
          '📰 свежие новости с разбором «что это значит для вас»\n📊 рынок, SWOT и главные выводы\n✅ план действий на неделю, месяц и квартал\n\n' +
          '🎁 Первый день полного доступа — бесплатно.' +
          (isAdmin ? '\n\n🔧 Вы подключены как автор: заявки на глубокий аудит будут приходить сюда.' : ''),
          appButton(startapp ? '📊 Открыть отчёт' : '🔎 Исследовать', startapp));
      } else if (cmd === '/contact') {
        await send(msg.chat.id, 'Автор и поддержка: @' + h(CONFIG.SUPPORT_USERNAME) + '\nПо глубокому аудиту — заявка в приложении: Пакеты → «Глубокий аудит».',
          { inline_keyboard: [[{ text: '💬 Написать автору', url: CONFIG.SUPPORT_LINK }]] });
      } else {
        await send(msg.chat.id,
          '<b>Как пользоваться</b>\n1. Откройте приложение кнопкой ниже\n2. Выберите нишу, расскажите о бизнесе и цели\n3. Получите отчёт: новости, выводы, рынок, план\n\n' +
          'Команды: /start — начать, /help — помощь, /contact — связаться с автором.',
          appButton('🔎 Исследовать'));
      }
    }
  } catch (e) {
    console.error('bot', e);   // Telegram должен получить 200, иначе будет слать повторно
  }
  return json(res, 200, { ok: true });
}

/* ---------- Еженедельная сводка (Vercel Cron, ежедневно в 06:00 UTC = 09:00 МСК; рассылка по понедельникам) ---------- */
async function cron(req, res) {
  if (!ENV.CRON_SECRET || req.headers.authorization !== 'Bearer ' + ENV.CRON_SECRET) return json(res, 401, { ok: false });
  const force = req.query.force === '1';
  if (new Date().getUTCDay() !== 1 && !force) return json(res, 200, { ok: true, skipped: 'не понедельник' });

  const started = Date.now();
  const nowIso = new Date().toISOString();
  const weekAgo = new Date(Date.now() - 5 * DAY).toISOString();
  const users = await db.select('users', 'digest=is.true&blocked=is.false&access_until=gt.' + v(nowIso) +
    '&or=(last_digest_at.is.null,last_digest_at.lt.' + v(weekAgo) + ')&select=id&limit=500');
  if (!users.length) return json(res, 200, { ok: true, sent: 0 });
  const profiles = await db.select('profiles', 'user_id=in.(' + users.map((x) => x.id).join(',') + ')');
  const byUser = {};
  profiles.forEach((p) => { byUser[p.user_id] = p.data; });

  // Новости по нишам: кэш до 3 дней, иначе обновляем (по 3 ниши параллельно, пока есть время)
  const keys = {};
  users.forEach((x) => { const p = byUser[x.id]; if (p && p.nicheId) keys[nicheKey(p)] = p; });
  const cache = {};
  const list = Object.keys(keys);
  for (let i = 0; i < list.length; i += 3) {
    const chunk = list.slice(i, i + 3);
    const timeLeft = 240000 - (Date.now() - started);
    const rows = await Promise.all(chunk.map((k) => getNicheNews(k, nicheLabel(keys[k]), timeLeft > 120000 ? 3 * DAY : 30 * DAY).catch(() => null)));
    chunk.forEach((k, j) => { cache[k] = rows[j]; });
  }

  let sent = 0;
  for (const x of users) {
    if (Date.now() - started > 280000) break;
    const p = byUser[x.id];
    const row = p && p.nicheId ? cache[nicheKey(p)] : null;
    if (!row || !(row.items || []).length) continue;
    const top = row.items.slice(0, 5);
    const text = '📬 <b>Сводка за неделю: ' + h(nicheEmoji(p) + ' ' + nicheTitle(p)) + '</b>\n\n' +
      top.map((n) => '• <a href="' + h(n.url) + '">' + h(n.title) + '</a>' + (n.forYou ? '\n  💡 ' + h(n.forYou) : '')).join('\n\n') +
      (row.week_tip ? '\n\n🎯 <b>Главное на неделю:</b> ' + h(row.week_tip) : '') +
      '\n\nПолный разбор и план — в приложении.';
    if (await sendToUser(x.id, text, appButton('📊 Открыть Нишевед'))) {
      sent++;
      await db.update('users', 'id=eq.' + x.id, { last_digest_at: nowIso });
    }
    await new Promise((r) => setTimeout(r, 50));   // лимит Telegram ~30 сообщений в секунду
  }
  return json(res, 200, { ok: true, sent });
}

/* ---------- Отчёт о сбое запуска приложения (index.html → __bootFail) ----------
 * Без initData тоже принимаем (сбой мог случиться до загрузки SDK Telegram). Хранится в settings, ключ client_log:<время>:<id>;
 * в базе держим не больше 50 последних, автору — сообщение бота (если он уже нажал /start).
 */
async function clientLog(req, res, auth) {
  const b = req.body || {};
  const uid = auth ? auth.user.id : 0;
  const value = JSON.stringify({
    uid, why: String(b.why || '').slice(0, 300), step: String(b.step || '').slice(0, 40), ms: Number(b.ms) || 0,
    errors: (Array.isArray(b.errors) ? b.errors : []).slice(0, 10).map((x) => String(x).slice(0, 600)),
    ua: String(b.ua || '').slice(0, 300), tgVersion: String(b.tgVersion || ''), platform: String(b.platform || ''),
    sdk: !!b.sdk, hasInitData: !!b.hasInitData, at: new Date().toISOString()
  });
  await db.insert('settings', [{ key: 'client_log:' + new Date().toISOString() + ':' + uid, value }], { upsert: true, onConflict: 'key' });
  const old = await db.select('settings', 'key=like.client_log:*&select=key&order=key.desc&offset=50&limit=100');
  if (old.length) await db.remove('settings', 'key=in.(' + old.map((r) => '"' + r.key + '"').join(',') + ')');
  const chat = await adminChatId().catch(() => null);
  if (chat) {
    const r = JSON.parse(value);
    await send(chat, '🐞 <b>Сбой запуска приложения</b>\nПользователь: ' + (uid || 'неизвестен') + '\nЭтап: ' + h(r.step) + ' · ' + Math.round(r.ms / 1000) + ' с\n' +
      h(r.why) + '\n' + h(r.errors.join('\n').slice(0, 1500)) + '\n' + h(r.platform + ' ' + r.tgVersion)).catch(() => {});
  }
  return json(res, 200, { ok: true });
}

/* ---------- Вход ---------- */
export default async function handler(req, res) {
  const route = String((req.query && req.query.route) || '').replace(/^\/+|\/+$/g, '');
  try {
    if (route === 'health') {
      return json(res, 200, { ok: true, db: await dbReady(), auth: HAS.bot, ai: HAS.ai, dadata: HAS.dadata, demoPayments: ENV.DEMO_PAYMENTS });
    }
    if (!HAS.db || !HAS.bot) return json(res, 503, { error: 'server_not_configured', message: 'Сервер ещё не настроен' });
    if (route === 'bot' && req.method === 'POST') return await botWebhook(req, res);
    if (route === 'cron') return await cron(req, res);
    if (route.startsWith('public/report/')) return await publicReport(res, route.split('/')[2]);

    const authHeader = String(req.headers.authorization || '');
    const auth = verifyInitData(authHeader.startsWith('tma ') ? authHeader.slice(4) : '');
    if (route === 'client-log' && req.method === 'POST') return await clientLog(req, res, auth);
    if (!auth) return json(res, 401, { error: 'unauthorized', message: 'Откройте приложение из Telegram' });
    return await handleAuthed(req, res, route, auth);
  } catch (e) {
    if (!e.expose) console.error(route, e);
    return json(res, e.status || 500, { error: e.code || 'server_error', message: e.expose ? e.message : 'Ошибка сервера, попробуйте ещё раз' });
  }
}
