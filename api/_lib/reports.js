/*
 * reports.js — генерация отчёта в фоне и формат отчёта для приложения.
 * Статусы: pending → ready | error. stage 0..8 — этапы для экрана «Генерация» (DATA.STAGES).
 * Без ключа Claude отчёт сразу готов с content = null — приложение покажет демо-содержимое.
 */
import { HAS } from './env.js';
import { db, v } from './db.js';
import { buildContent } from './research.js';
import { sendToUser, appButton, h } from './tg.js';
import { nicheTitle } from './shared.js';

const STUCK_MS = 6 * 60000;   // дольше — считаем, что функция оборвалась, перезапускаем
const MAX_ATTEMPTS = 3;

// Отчёт в формате приложения (как запись r_<id> в js/store.js + статус и содержимое)
export function toClient(r) {
  return Object.assign({}, r.params, {
    id: r.id,
    goalId: r.params.goalId,
    createdAt: Date.parse(r.created_at),
    readyAt: r.ready_at ? Date.parse(r.ready_at) : null,
    done: r.done || [],
    status: r.status,
    stage: r.stage,
    error: r.status === 'error' ? (r.error || 'Не удалось собрать отчёт') : '',
    content: r.content || null,
    shareToken: r.share_token
  });
}

export function isStuck(r) {
  return r.status === 'pending' && r.attempts < MAX_ATTEMPTS &&
    Date.now() - Date.parse(r.started_at || r.created_at) > STUCK_MS;
}

export async function generate(id) {
  const rep = await db.one('reports', 'id=eq.' + v(id));
  if (!rep || rep.status === 'ready') return;
  await db.update('reports', 'id=eq.' + v(id), {
    status: 'pending', stage: 0, error: null, attempts: (rep.attempts || 0) + 1, started_at: new Date().toISOString()
  });
  const setStage = (stage) => db.update('reports', 'id=eq.' + v(id), { stage }).catch(() => {});
  try {
    // Нет ключа Claude или исчерпан дневной бюджет — демо-отчёт (content: null, приложение покажет плашку «Демо»)
    let content = null, limited = false;
    if (HAS.ai) {
      try { content = await buildContent(rep.params, setStage); }
      catch (e) { if (e.code !== 'budget') throw e; limited = true; }
    }
    await db.update('reports', 'id=eq.' + v(id), { status: 'ready', stage: 8, content, ready_at: new Date().toISOString() });
    // «Отчёт готов» — сообщением бота (если пользователь разрешил писать)
    const u = await db.one('users', 'id=eq.' + rep.user_id + '&select=bot_started,blocked');
    if (u && u.bot_started && !u.blocked) {
      await sendToUser(rep.user_id, '✅ <b>Исследование готово</b>\n' + h(nicheTitle(rep.params)) +
        (limited ? '\n\nСегодня сервис перегружен, поэтому это демо-версия. Завтра нажмите «Обновить» в отчёте — соберём полный.' : ''),
        appButton('📊 Открыть отчёт', 'report_' + id));
    }
  } catch (e) {
    console.error('generate', id, e);
    await db.update('reports', 'id=eq.' + v(id), { status: 'error', error: 'Не удалось собрать отчёт. Попробуйте ещё раз.' }).catch(() => {});
  }
}
