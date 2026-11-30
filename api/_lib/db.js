/*
 * db.js — запросы к Supabase через REST (PostgREST), без сторонних библиотек.
 * Ключ service_role обходит RLS, поэтому используется только на сервере.
 *
 *   db.select('reports', 'user_id=eq.1&order=created_at.desc')
 *   db.one('users', 'id=eq.1')
 *   db.insert('users', [{...}], { upsert: true, onConflict: 'id' })
 *   db.update('users', 'id=eq.1', { digest: true })
 *   db.remove('reports', 'id=eq.abc')
 */
import { ENV } from './env.js';

async function req(method, path, body, prefer) {
  const headers = {
    apikey: ENV.SUPABASE_SERVICE_KEY,
    Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY,
    'Content-Type': 'application/json'
  };
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(ENV.SUPABASE_URL + '/rest/v1/' + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  if (!r.ok) throw new Error('DB ' + method + ' ' + path.split('?')[0] + ' → ' + r.status + ': ' + text.slice(0, 300));
  return text ? JSON.parse(text) : null;
}

// Значение для фильтра: eq.<значение> с экранированием
export const v = (x) => encodeURIComponent(String(x));

export const db = {
  select: (table, q) => req('GET', table + '?' + (q || '')),
  async one(table, q) {
    const rows = await req('GET', table + '?' + (q || '') + '&limit=1');
    return rows && rows[0] ? rows[0] : null;
  },
  insert(table, rows, opt) {
    opt = opt || {};
    return req('POST', table + (opt.onConflict ? '?on_conflict=' + opt.onConflict : ''), rows,
      'return=representation' + (opt.upsert ? ',resolution=merge-duplicates' : opt.ignore ? ',resolution=ignore-duplicates' : ''));
  },
  update: (table, q, patch) => req('PATCH', table + '?' + q, patch, 'return=representation'),
  remove: (table, q) => req('DELETE', table + '?' + q, undefined, 'return=minimal')
};
