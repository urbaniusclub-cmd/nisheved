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

  async function init() {
    if (!TG.inTelegram || !CONFIG.API_URL) return false;
    try {
      info = await call('GET', '/health', undefined, { timeout: 6000 });
      on = !!(info.db && info.auth);
    } catch (e) {
      on = false;   // сервера нет (например, зеркало GitHub Pages) — локальный режим
    }
    return on;
  }

  return {
    init,
    get on() { return on; },
    get info() { return info; },
    get: (p, o) => call('GET', p, undefined, o),
    post: (p, b, o) => call('POST', p, b || {}, o),
    patch: (p, b) => call('PATCH', p, b || {}),
    put: (p, b) => call('PUT', p, b || {}),
    del: (p) => call('DELETE', p)
  };
})();
