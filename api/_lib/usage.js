/*
 * usage.js — учёт расходов на Claude и дневной бюджет (plan.md, B2; решение автора №3 — $5 в сутки).
 *
 * Каждый ответ Claude записывается в таблицу ai_usage (модель, токены, поиски, стоимость в $).
 * Перед вызовом Claude проверяем, сколько потрачено за текущие сутки по Москве (функция ai_spent_today в базе).
 * Бюджет исчерпан → Claude не вызывается: отчёт собирается в демо-режиме, автору один раз в сутки пишет бот.
 */
import { ENV } from './env.js';
import { db } from './db.js';
import { send, adminChatId } from './tg.js';

// Цены, $ за миллион токенов (input, output, чтение кэша, запись кэша на 5 мин). Веб-поиск — $10 за 1000.
const PRICES = {
  'claude-opus-5-5':   { in: 4,   out: 20,  cacheRead: 0.20, cacheWrite: 5 },
  'claude-sonnet-5-5': { in: 2,   out: 10,  cacheRead: 0.10, cacheWrite: 2.5 },
  // Haiku 5.5: до 100K токенов запроса — дешёвый тариф, длиннее — в 5 раз дороже
  'claude-haiku-5-5':  { in: 0.10, out: 0.50, cacheRead: 0.01, cacheWrite: 0.125, long: { in: 0.5, out: 2.5, cacheRead: 0.05, cacheWrite: 0.625 } }
};
const SEARCH_USD = 0.01;

export function costOf(model, u) {
  u = u || {};
  const key = Object.keys(PRICES).find((k) => String(model || '').startsWith(k)) || 'claude-opus-5-5';
  let p = PRICES[key];
  const inTok = (u.input_tokens || 0), cr = (u.cache_read_input_tokens || 0), cw = (u.cache_creation_input_tokens || 0);
  if (p.long && inTok + cr + cw > 100000) p = p.long;
  const searches = (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
  return (inTok * p.in + (u.output_tokens || 0) * p.out + cr * p.cacheRead + cw * p.cacheWrite) / 1e6 + searches * SEARCH_USD;
}

// Записать расход одного ответа. Ошибки записи не мешают отчёту
export async function record(kind, res, userId) {
  const u = (res && res.usage) || {};
  const row = {
    kind, model: String((res && res.model) || ''), user_id: userId || null,
    input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0,
    cache_read: u.cache_read_input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0,
    searches: (u.server_tool_use && u.server_tool_use.web_search_requests) || 0,
    cost_usd: Number(costOf(res && res.model, u).toFixed(5))
  };
  await db.insert('ai_usage', [row]).catch((e) => console.error('ai_usage', e.message));
}

// Потрачено за сегодня (МСК), $
export async function spentToday() {
  const r = await fetch(ENV.SUPABASE_URL + '/rest/v1/rpc/ai_spent_today', {
    method: 'POST',
    headers: { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json' },
    body: '{}'
  });
  if (!r.ok) throw new Error('ai_spent_today → ' + r.status);
  return Number(await r.json()) || 0;
}

// Бюджет исчерпан? Если посчитать не удалось — считаем исчерпанным (лучше демо, чем неучтённые траты)
export async function overBudget() {
  if (!(ENV.AI_DAILY_BUDGET_USD > 0)) return false;
  let spent;
  try { spent = await spentToday(); } catch (e) { console.error('budget', e.message); return true; }
  if (spent < ENV.AI_DAILY_BUDGET_USD) return false;
  await alertAdmin(spent).catch(() => {});
  return true;
}

// Автору — один раз в сутки
async function alertAdmin(spent) {
  const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const row = await db.one('settings', 'key=eq.budget_alert').catch(() => null);
  if (row && row.value === today) return;
  await db.insert('settings', [{ key: 'budget_alert', value: today }], { upsert: true, onConflict: 'key' });
  const chat = await adminChatId();
  if (chat) await send(chat, '⚠️ Достигнут дневной лимит расходов на Claude: $' + spent.toFixed(2) + ' из $' + ENV.AI_DAILY_BUDGET_USD +
    '.\nДо полуночи по Москве новые отчёты собираются в демо-режиме. Лимит меняется переменной AI_DAILY_BUDGET_USD в Vercel.');
}

// Ошибка «бюджет исчерпан» — чтобы отличать её от сбоев
export class BudgetError extends Error {
  constructor() { super('Дневной лимит расходов исчерпан'); this.code = 'budget'; }
}
