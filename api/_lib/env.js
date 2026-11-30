/*
 * env.js — настройки сервера из переменных окружения Vercel (Settings → Environment Variables).
 * Секреты (токен бота, ключи Supabase, Claude, DaData) — только здесь, никогда в коде.
 * Список и где взять — BACKEND.md, раздел 6.
 */
import crypto from 'node:crypto';

const e = process.env;

export const ENV = {
  BOT_TOKEN: e.BOT_TOKEN || '',
  BOT_USERNAME: e.BOT_USERNAME || 'nishavedd_bot',
  WEBAPP_URL: (e.WEBAPP_URL || 'https://nisheved.vercel.app').replace(/\/+$/, ''),
  SUPABASE_URL: (e.SUPABASE_URL || '').replace(/\/+$/, ''),
  SUPABASE_SERVICE_KEY: e.SUPABASE_SERVICE_KEY || '',
  ANTHROPIC_API_KEY: e.ANTHROPIC_API_KEY || '',
  ANTHROPIC_MODEL: e.ANTHROPIC_MODEL || 'claude-opus-5-5',
  DADATA_TOKEN: e.DADATA_TOKEN || '',
  CRON_SECRET: e.CRON_SECRET || '',
  ADMIN_CHAT_ID: e.ADMIN_CHAT_ID || '',
  ADMIN_USERNAME: (e.ADMIN_USERNAME || 'MaximSB').replace(/^@/, '').toLowerCase(),
  DEMO_PAYMENTS: e.DEMO_PAYMENTS !== '0',
  // Дневной бюджет на Claude в $ (сутки по Москве); 0 — без лимита
  AI_DAILY_BUDGET_USD: e.AI_DAILY_BUDGET_USD === undefined || e.AI_DAILY_BUDGET_USD === '' ? 5 : Number(e.AI_DAILY_BUDGET_USD)
};

export const HAS = {
  db: !!(ENV.SUPABASE_URL && ENV.SUPABASE_SERVICE_KEY),
  bot: !!ENV.BOT_TOKEN,
  ai: !!ENV.ANTHROPIC_API_KEY,
  dadata: !!ENV.DADATA_TOKEN
};

// Секрет webhook бота: выводится из токена, отдельная переменная не нужна
export const WEBHOOK_SECRET = ENV.BOT_TOKEN
  ? crypto.createHash('sha256').update(ENV.BOT_TOKEN).digest('hex').slice(0, 32)
  : '';
