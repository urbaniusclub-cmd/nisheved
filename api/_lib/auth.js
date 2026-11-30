/*
 * auth.js — проверка Telegram initData (подпись HMAC-SHA256 токеном бота).
 * Документация: core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 * Возвращает { user, startParam } или null, если подпись неверна или данные устарели.
 */
import crypto from 'node:crypto';
import { ENV } from './env.js';

const MAX_AGE_SEC = 7 * 86400;   // сессия Mini App может жить долго — неделя

export function verifyInitData(initData) {
  if (!initData || !ENV.BOT_TOKEN) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const check = [...p.entries()].map(([k, val]) => k + '=' + val).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(ENV.BOT_TOKEN).digest();
  const calc = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  const authDate = parseInt(p.get('auth_date'), 10);
  if (!authDate || Date.now() / 1000 - authDate > MAX_AGE_SEC) return null;
  let user;
  try { user = JSON.parse(p.get('user') || 'null'); } catch (e) { return null; }
  if (!user || !user.id) return null;
  return { user, startParam: p.get('start_param') || '' };
}
