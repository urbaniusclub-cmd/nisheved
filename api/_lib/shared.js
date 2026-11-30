/*
 * shared.js — справочники и правила проверки из приложения, общие с сервером.
 * js/config.js, js/data.js, js/validate.js написаны для браузера (window.CONFIG / DATA / Validate),
 * поэтому сначала подставляем window (shim.js), потом подключаем файлы как есть.
 * Так ниши, цели, тарифы и проверка полей на сервере и в приложении всегда совпадают.
 */
import './shim.js';
import '../../js/config.js';
import '../../js/data.js';
import '../../js/validate.js';

export const CONFIG = globalThis.CONFIG;
export const DATA = globalThis.DATA;
export const Validate = globalThis.Validate;

// Поля профиля (как Store.PROFILE_FIELDS в js/store.js)
export const PROFILE_FIELDS = ['nicheId', 'sub', 'customNiche', 'role', 'clients', 'size', 'geo', 'city', 'competitors', 'product',
  'inn', 'company', 'ogrn', 'address', 'contactName', 'phone', 'sites'];

// Очистка профиля от лишнего: только известные поля, строки ≤ 300 символов, списки ≤ 5
export function pickProfile(src) {
  const p = {};
  src = src || {};
  PROFILE_FIELDS.forEach((k) => {
    const v = src[k];
    if (Array.isArray(v)) p[k] = v.slice(0, 5).map((x) => String(x || '').slice(0, 300)).filter(Boolean);
    else if (v != null) p[k] = String(v).slice(0, 300);
  });
  return p;
}

// Те же правила, что Screens.contactsOk в js/screens/_common.js
export function contactsOk(c) {
  const planning = c.role === 'Планирую бизнес';
  return !Validate.fio(c.contactName) && !Validate.phone(c.phone) &&
    (planning && !c.inn && !c.company ? true : !Validate.inn(c.inn) && !Validate.company(c.company, c.inn));
}

// Название ниши для людей и для агентов: «Стоматология · Имплантация» / своя ниша
export function nicheTitle(p) {
  const n = DATA.niche(p.nicheId);
  const base = p.nicheId === 'custom' ? (p.customNiche || 'Своя ниша') : (n ? n.title : 'Ниша');
  return p.sub ? base + ' · ' + p.sub : base;
}
export function nicheEmoji(p) {
  const id = p.nicheId === 'custom' ? DATA.matchNiche(p.customNiche || '') : p.nicheId;
  const n = DATA.niche(id);
  return n && n.emoji && id !== 'custom' ? n.emoji : '🧩';
}

// Ключ кэша новостей: одна ниша — одни новости для всех клиентов
export function nicheKey(p) {
  if (p.nicheId === 'custom') return 'c:' + String(p.customNiche || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 60);
  return p.nicheId + (p.sub ? ':' + p.sub : '');
}
