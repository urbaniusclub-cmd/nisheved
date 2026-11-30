/*
 * store.js — состояние приложения и его сохранение. Два режима с одинаковым интерфейсом:
 *
 * 1) Серверный (API.on — открыто в Telegram и сервер настроен, см. BACKEND.md):
 *    всё хранится в базе, отчёты собирают AI-агенты, доступ продлевает сервер.
 *    При первом запуске данные из CloudStorage переносятся на сервер (POST /api/migrate).
 *    Готовящиеся отчёты опрашиваются каждые 3 с (GET /api/reports/:id).
 *
 * 2) Локальный (браузер, зеркало GitHub Pages, сервер не настроен) — как в v1.
 *    Ключи Telegram CloudStorage / localStorage:
 *      profile   — данные о бизнесе (ниша, роль, гео…), JSON
 *      access    — до какого момента действует полный доступ (мс с 1970), число
 *      reports   — список id отчётов, JSON-массив (новые первыми)
 *      r_<id>    — один отчёт: параметры + отмеченные шаги плана, JSON
 *      bonus     — '1', если бонус за подписку на бота уже получен
 *      onboarded — '1', если экран приветствия уже показан
 *      referrer  — id пригласившего пользователя (из ссылки ref_<id>)
 *      saved     — список ключей сохранённых новостей, JSON-массив (новые первыми)
 *      sv_<key>  — одна сохранённая новость целиком, JSON
 *    Содержимое демо-отчёта не хранится — собирается из параметров в report.js (лимит 4096 символов на значение).
 *
 * draft — анкета текущего исследования (только в памяти).
 */
window.Store = (function () {
  const S = TG.storage;

  const state = {
    server: false,         // серверный режим
    ai: false,             // сервер собирает настоящие отчёты (иначе — демо)
    profile: {},
    accessUntil: 0,        // полный доступ действует до этого момента (мс)
    reportIds: [],
    reports: {},
    draft: emptyDraft(),
    bonusClaimed: false,   // бонус за подписку на бота уже получен
    onboarded: false,      // экран приветствия уже показан
    referrer: '',          // кто пригласил (id из ссылки ref_<id>)
    digest: false,         // еженедельная сводка в бот (только с сервером)
    referrals: { invited: 0, credited: 0 },
    savedKeys: [],         // сохранённые новости (ключи), новые первыми
    saved: {},             // ключ → новость
    serverNews: [],        // новости ниш от агентов (с сервером)
    loaded: false
  };

  function emptyDraft() {
    return {
      nicheId: '', sub: '', customNiche: '', role: '', clients: '', size: '', geo: '', city: '', competitors: [], product: '', goalId: '',
      // Шаг 4 «Компания и контакты»
      inn: '', company: '', ogrn: '', address: '', contactName: '', phone: '', sites: []
    };
  }

  function parse(str, fallback) {
    if (!str) return fallback;
    try { return JSON.parse(str); } catch (e) { return fallback; }
  }

  /* ---------- Загрузка при старте ---------- */
  async function loadLocal() {
    const base = await S.getMany(['profile', 'access', 'reports', 'bonus', 'referrer', 'onboarded', 'saved']);
    const out = {
      profile: parse(base.profile, {}), onboarded: base.onboarded === '1', bonusClaimed: base.bonus === '1',
      referrer: base.referrer || '', accessUntil: parseInt(base.access, 10) || 0,
      reportIds: [], reports: {}, savedKeys: [], saved: {}
    };
    const ids = parse(base.reports, []);
    const recs = await S.getMany(ids.map((id) => 'r_' + id));
    out.reportIds = ids.filter((id) => {
      const r = parse(recs['r_' + id], null);
      if (r) out.reports[id] = r;
      return !!r;
    });
    const keys = parse(base.saved, []);
    const sv = await S.getMany(keys.map((k) => 'sv_' + k));
    out.savedKeys = keys.filter((k) => {
      const n = parse(sv['sv_' + k], null);
      if (n) out.saved[k] = n;
      return !!n;
    });
    return out;
  }

  function applyUser(u) {
    state.accessUntil = u.accessUntil || 0;
    state.bonusClaimed = !!u.bonusClaimed;
    state.onboarded = !!u.onboarded;
    state.digest = !!u.digest;
    state.referrals = u.referrals || state.referrals;
  }

  function applyMe(me) {
    applyUser(me.user);
    state.ai = !!(me.server && me.server.ai);
    state.profile = me.profile || {};
    state.reports = {};
    state.reportIds = me.reports.map((r) => { state.reports[r.id] = r; return r.id; });
    state.savedKeys = []; state.saved = {};
    me.saved.forEach((n) => { state.savedKeys.push(n.key); state.saved[n.key] = n; });
  }

  const step = (s) => { if (window.__boot) window.__boot.step = s; };
  async function load() {
    step('api.health');
    if (await API.init()) {
      state.server = true;
      step('api.me');
      let me = await API.get('/me');
      // Первый запуск с сервером: переносим то, что было в хранилище Telegram
      if (!me.user.migrated) {
        step('migrate');
        const local = await loadLocal();
        await API.post('/migrate', {
          profile: local.profile, onboarded: local.onboarded, bonusClaimed: local.bonusClaimed,
          reports: local.reportIds.map((id) => local.reports[id]),
          saved: local.savedKeys.map((k) => Object.assign({ key: k }, local.saved[k]))
        });
        me = await API.get('/me');
      }
      step('apply');
      applyMe(me);
      API.markSeen();      // дальше при сбое связи — «Нет соединения», а не старые локальные данные (api.js)
      loadNews();          // новости агентов — в фоне, лента обновится сама
      startPolling();
    } else {
      step('local');
      Object.assign(state, await loadLocal());
    }
    state.loaded = true;
  }

  /* ---------- Новости агентов (сервер) ---------- */
  const newsListeners = [];
  // Подписка на обновление ленты; возвращает функцию отписки (вызывать при уходе с экрана)
  function onNews(fn) {
    newsListeners.push(fn);
    return () => { const i = newsListeners.indexOf(fn); if (i >= 0) newsListeners.splice(i, 1); };
  }
  async function loadNews() {
    try {
      const r = await API.get('/news');
      state.serverNews = r.items || [];
      newsListeners.forEach((fn) => fn());
    } catch (e) { /* остаются демо-новости */ }
  }
  // Обновить новости ниши сейчас ('' — моя ниша и общие). Агент ищет до пары минут.
  async function refreshNews(niche) {
    const r = await API.post('/news/refresh', { niche: niche || '' }, { timeout: 280000 });
    state.serverNews = r.items || [];
    newsListeners.forEach((fn) => fn());
  }

  /* ---------- Анкета ---------- */
  // Новое исследование: анкета заполняется из сохранённого профиля
  function startDraft() {
    state.draft = Object.assign(emptyDraft(), JSON.parse(JSON.stringify(state.profile)), { goalId: '' });
    return state.draft;
  }

  /* ---------- Профиль ---------- */
  const PROFILE_FIELDS = ['nicheId', 'sub', 'customNiche', 'role', 'clients', 'size', 'geo', 'city', 'competitors', 'product',
    'inn', 'company', 'ogrn', 'address', 'contactName', 'phone', 'sites'];
  function pickProfile(src) {
    const p = {};
    PROFILE_FIELDS.forEach((k) => { p[k] = src[k]; });
    return p;
  }
  async function saveProfile(src) {
    state.profile = pickProfile(src);
    if (state.server) await API.put('/profile', { profile: state.profile });
    else await S.set('profile', JSON.stringify(state.profile));
  }

  /* ---------- Полный доступ (на срок) ---------- */
  function hasAccess() { return Date.now() < state.accessUntil; }

  // Продлить доступ на days дней (локальный режим)
  async function addDays(days) {
    state.accessUntil = Math.max(Date.now(), state.accessUntil) + days * 86400000;
    await S.set('access', String(state.accessUntil));
  }

  // Покупка тарифа (сейчас имитация оплаты — решение автора, BACKEND.md)
  async function buyPlan(planId) {
    const plan = CONFIG.PLANS.find((p) => p.id === planId);
    if (state.server) applyUser((await API.post('/access/pay', { plan: planId })).user);
    else await addDays(plan.days);
  }

  // Приветствие показано — больше не показываем
  async function setOnboarded() {
    state.onboarded = true;
    if (state.server) API.patch('/me', { onboarded: true }).catch(() => {});
    else await S.set('onboarded', '1');
  }

  // Бонус за подписку на бота — один раз. С сервером бот проверяет, что может вам писать (иначе ошибка need_write_access)
  async function claimBonus() {
    if (state.bonusClaimed) return false;
    if (state.server) {
      applyUser((await API.post('/access/bonus')).user);
      return true;
    }
    state.bonusClaimed = true;
    await S.set('bonus', '1');
    const bonusPlan = CONFIG.PLANS.find((p) => p.bonus);
    await addDays(bonusPlan ? bonusPlan.days : 1);
    return true;
  }

  // Еженедельная сводка в бот (только с сервером)
  async function setDigest(on) {
    applyUser((await API.patch('/me', { digest: !!on })).user);
  }

  // Запомнить пригласившего (только первый раз и не самого себя). С сервером — сервер берёт его из ссылки сам
  async function setReferrer(id) {
    if (state.server) return;
    if (state.referrer || !id || String(id) === String(TG.user().id)) return;
    state.referrer = String(id);
    await S.set('referrer', state.referrer);
  }

  /* ---------- Отчёты ---------- */
  function totalMs() { return DATA.STAGES.length * CONFIG.STAGE_MS; }

  function putReport(rec, first) {
    const had = !!state.reports[rec.id];
    // Галочки, отмеченные пока шёл запрос, не теряем
    if (had && state.reports[rec.id].done) rec.done = state.reports[rec.id].done;
    state.reports[rec.id] = had ? Object.assign(state.reports[rec.id], rec) : rec;
    if (!had) { if (first) state.reportIds.unshift(rec.id); else state.reportIds.push(rec.id); }
    return state.reports[rec.id];
  }

  // Ошибки сервера (нет доступа, контакты, лимит) — исключение с e.code и e.message
  async function createReport(draft) {
    if (state.server) {
      const r = await API.post('/reports', { draft: Object.assign(pickProfile(draft), { goalId: draft.goalId }) });
      state.profile = pickProfile(draft);
      return putReport(r.report, true);
    }
    const now = Date.now();
    const id = now.toString(36);
    const rec = Object.assign(pickProfile(draft), {
      id, goalId: draft.goalId, createdAt: now, readyAt: now + totalMs(), done: []
    });
    state.reports[id] = rec;
    state.reportIds.unshift(id);
    await S.set('r_' + id, JSON.stringify(rec));
    await S.set('reports', JSON.stringify(state.reportIds));
    await saveProfile(draft);   // запоминаем бизнес для следующих исследований
    return rec;
  }

  function getReport(id) { return state.reports[id] || null; }
  function listReports() { return state.reportIds.map((id) => state.reports[id]).filter(Boolean); }
  function isReady(rec) { return rec.status ? rec.status === 'ready' : Date.now() >= rec.readyAt; }
  function isFailed(rec) { return rec.status === 'error'; }

  // Сервер: опрос готовящихся отчётов
  let polling = null;
  function startPolling() {
    if (polling) return;
    polling = setInterval(() => {
      listReports().filter((r) => r.status === 'pending').forEach((r) => {
        API.get('/reports/' + encodeURIComponent(r.id)).then((x) => {
          putReport(x.report);
          if (x.report.status === 'ready') loadNews();   // агенты нашли новости ниши — обновляем ленту
        }).catch(() => {});
      });
    }, 3000);
  }

  // Перезапустить генерацию после ошибки (сервер)
  async function retryReport(id) {
    const r = await API.post('/reports/' + encodeURIComponent(id) + '/retry');
    return putReport(r.report);
  }

  // Галочка плана: меняем сразу, сохраняем в фоне (на сервер — одним запросом через 0,6 с)
  const doneTimers = {};
  async function toggleStep(id, stepId) {
    const r = state.reports[id];
    if (!r) return;
    const i = r.done.indexOf(stepId);
    if (i >= 0) r.done.splice(i, 1); else r.done.push(stepId);
    if (state.server) {
      clearTimeout(doneTimers[id]);
      doneTimers[id] = setTimeout(() => {
        API.patch('/reports/' + encodeURIComponent(id), { done: r.done }).catch(() => UI.toast('Не удалось сохранить отметку — проверьте связь'));
      }, 600);
      return;
    }
    await S.set('r_' + id, JSON.stringify(r));
  }

  // Удалить отчёт (история)
  async function deleteReport(id) {
    if (!state.reports[id]) return;
    if (state.server) await API.del('/reports/' + encodeURIComponent(id));
    delete state.reports[id];
    state.reportIds = state.reportIds.filter((x) => x !== id);
    if (state.server) return;
    await S.remove(['r_' + id]);
    await S.set('reports', JSON.stringify(state.reportIds));
  }

  /* ---------- Сохранённые новости (🔖) ---------- */
  const SAVED_MAX = 100;   // лимит, чтобы не упереться в 1024 ключа CloudStorage
  // Ключ новости: id + заголовок (у универсального шаблона id повторяются для разных ниш)
  function newsKey(n) {
    let h = 0;
    const str = (n.id || '') + '|' + (n.title || '');
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function isSaved(n) { return !!state.saved[newsKey(n)]; }
  function listSaved() { return state.savedKeys.map((k) => state.saved[k]).filter(Boolean); }
  // Переключить «сохранено»; возвращает новое состояние
  async function toggleSaved(n) {
    const k = newsKey(n);
    if (state.saved[k]) {
      if (state.server) await API.del('/saved/' + k);
      delete state.saved[k];
      state.savedKeys = state.savedKeys.filter((x) => x !== k);
      if (state.server) return false;
      await S.remove(['sv_' + k]);
      await S.set('saved', JSON.stringify(state.savedKeys));
      return false;
    }
    const snap = {};
    ['id', 'tag', 'title', 'summary', 'forYou', 'todo', 'source', 'url', 'nicheTitle', 'nicheEmoji'].forEach((f) => { if (n[f] != null) snap[f] = n[f]; });
    snap.date = new Date(n.date).getTime();
    snap.savedAt = Date.now();
    if (state.server) await API.post('/saved', { key: k, item: snap });
    state.saved[k] = snap;
    state.savedKeys.unshift(k);
    if (state.savedKeys.length > SAVED_MAX) {
      const old = state.savedKeys.pop();
      delete state.saved[old];
      if (!state.server) await S.remove(['sv_' + old]);
    }
    if (state.server) return true;
    await S.set('sv_' + k, JSON.stringify(snap));
    await S.set('saved', JSON.stringify(state.savedKeys));
    return true;
  }

  /* ---------- Сброс (кнопка в Профиле) ---------- */
  // С сервером: удаляются профиль, отчёты и сохранённое; срок доступа и бонус остаются
  async function resetAll() {
    if (state.server) applyUser((await API.del('/me')).user);
    await S.remove(['profile', 'access', 'balance', 'reports', 'bonus', 'onboarded', 'saved']
      .concat(state.reportIds.map((id) => 'r_' + id), state.savedKeys.map((k) => 'sv_' + k)));
    state.profile = {}; state.reportIds = []; state.reports = {}; state.draft = emptyDraft();
    state.onboarded = false; state.savedKeys = []; state.saved = {};
    if (!state.server) { state.bonusClaimed = false; state.accessUntil = 0; }
  }

  return {
    state, load, startDraft, saveProfile, hasAccess, addDays, buyPlan, setOnboarded, claimBonus, setDigest, setReferrer,
    createReport, retryReport, deleteReport, isSaved, listSaved, toggleSaved, getReport, listReports, isReady, isFailed,
    toggleStep, resetAll, onNews, refreshNews
  };
})();
