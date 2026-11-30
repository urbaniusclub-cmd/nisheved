/*
 * api.js — связь с сервером (папка api/, см. BACKEND.md).
 *
 * API.init() при запуске спрашивает /api/health. Серверный режим (API.on) включается,
 * только если приложение открыто в Telegram и сервер настроен (база + бот).
 * Иначе всё работает как раньше: хранилище Telegram и демо-отчёты.
 *
 * Каждый запрос подписан initData Telegram: «Authorization: tma <initData>».
 * Ошибка сервера → исключение с e.code (no_access, bad_contacts, need_write_access…) и e.message для пользователя.
 */
window.API = (function () {
  let on = false;
  let info = {};

  async function call(method, path, body, opt) {
    const timeout = (opt && opt.timeout) || 30000;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const r = await fetch(CONFIG.API_URL + path, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: 'tma ' + TG.initData() },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const e = new Error(j.message || 'Сервер недоступен, попробуйте ещё раз');
        e.status = r.status; e.code = j.error || 'http_' + r.status;
        throw e;
      }
      return j;
    } catch (e) {
      if (e.name === 'AbortError') { const x = new Error('Нет ответа от сервера, попробуйте ещё раз'); x.code = 'timeout'; throw x; }
      if (!e.code) e.code = 'network';
      if (e.code === 'network') e.message = 'Нет соединения с сервером';
      throw e;
    } finally {
      clearTimeout(t);
    }
  }

  /*
   * Сервера нет (зеркало GitHub Pages: 404) или он не настроен — локальный режим.
   * Но если приложение уже работало с сервером (флаг server_seen в хранилище Telegram), то при сбое связи
   * или недоступной базе НЕ уходим в локальный режим со старыми данными, а бросаем ошибку → экран «Нет соединения».
   * Перед ошибкой — до 3 попыток.
   */
  async function init() {
    if (!TG.inTelegram || !CONFIG.API_URL) return false;
    // Флаг из хранилища Telegram; если CloudStorage не ответил за 3 с — считаем, что флага нет
    const seen = (await Promise.race([TG.storage.getMany(['server_seen']), new Promise((r) => setTimeout(() => r({}), 3000))])).server_seen === '1';
    let lastErr = null;
    for (let i = 0; i < 3; i++) {
      try {
        info = await call('GET', '/health', undefined, { timeout: i ? 8000 : 6000 });
        on = !!(info.db && info.auth);
        if (on || !seen) return on;
        lastErr = new Error('База недоступна');   // сервер ответил, но база не готова — пробуем ещё
      } catch (e) {
        if (e.status === 404 && !seen) { on = false; return false; }   // сервера здесь нет
        lastErr = e;
        if (!seen && i === 2) { on = false; return false; }
      }
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
    on = false;
    if (seen) throw lastErr;
    return false;
  }
  // Запомнить, что приложение работает с сервером (вызывает Store.load после удачной загрузки)
  const markSeen = () => TG.storage.set('server_seen', '1');

  return {
    init,
    markSeen,
    get on() { return on; },
    get info() { return info; },
    get: (p, o) => call('GET', p, undefined, o),
    post: (p, b, o) => call('POST', p, b || {}, o),
    patch: (p, b) => call('PATCH', p, b || {}),
    put: (p, b) => call('PUT', p, b || {}),
    del: (p) => call('DELETE', p)
  };
})();
