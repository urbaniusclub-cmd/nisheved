/*
 * tg.js — Bot API: сообщения пользователям и автору.
 */
import { ENV } from './env.js';
import { db } from './db.js';

export async function bot(method, payload) {
  const r = await fetch('https://api.telegram.org/bot' + ENV.BOT_TOKEN + '/' + method, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const j = await r.json().catch(() => ({ ok: false }));
  if (!j.ok) {
    const err = new Error('TG ' + method + ': ' + (j.description || r.status));
    err.tgCode = j.error_code || r.status;
    throw err;
  }
  return j.result;
}

// Экранирование для parse_mode HTML
export const h = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Кнопка, открывающая Mini App (startapp — параметр запуска, например report_<id>)
export function appButton(text, startapp) {
  const url = ENV.WEBAPP_URL + '/' + (startapp ? '?startapp=' + encodeURIComponent(startapp) : '');
  return { inline_keyboard: [[{ text, web_app: { url } }]] };
}

export function send(chatId, text, markup) {
  return bot('sendMessage', {
    chat_id: chatId, text, parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: markup
  });
}

// Отправить пользователю; если он заблокировал бота — отметить в базе. Возвращает true/false.
export async function sendToUser(userId, text, markup) {
  try {
    await send(userId, text, markup);
    return true;
  } catch (e) {
    if (e.tgCode === 403) await db.update('users', 'id=eq.' + userId, { blocked: true }).catch(() => {});
    console.warn('sendToUser', userId, e.message);
    return false;
  }
}

// Куда слать заявки автору: ADMIN_CHAT_ID или чат, из которого автор нажал /start
export async function adminChatId() {
  if (ENV.ADMIN_CHAT_ID) return ENV.ADMIN_CHAT_ID;
  const row = await db.one('settings', 'key=eq.admin_chat_id').catch(() => null);
  return row ? row.value : '';
}
