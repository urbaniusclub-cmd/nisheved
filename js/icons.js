/*
 * icons.js — нативные иконки вместо эмодзи.
 *
 * Как работает: следит за DOM (MutationObserver) и заменяет известные эмодзи в тексте
 * на SVG-иконки <span class="ico" style="--c:цвет">. Тексты и данные (data.js, экраны) не меняются —
 * эмодзи остаются в коде как «имена» иконок.
 *   - внутри «иконочных» контейнеров (.row-emoji, .tile-emoji, .goal-emoji …) иконка рисуется
 *     как цветной квадрат с белым значком — как в настройках Telegram (см. styles.css, раздел «Иконки»);
 *   - в обычном тексте — цветной значок размером с букву.
 *
 * Добавить иконку: значок в GLYPHS (SVG 24×24, линии) и строку в MAP: 'эмодзи': ['значок', 'цвет'].
 * Неизвестный эмодзи остаётся как есть.
 */
window.Icons = (function () {
  // Палитра в духе iOS / Telegram
  const C = {
    blue: '#2AABEE', green: '#34C759', orange: '#FF9500', red: '#FF3B30', purple: '#AF52DE',
    pink: '#FF2D55', teal: '#32ADE6', indigo: '#5856D6', yellow: '#FFB800', gray: '#8E8E93', brown: '#A2845E'
  };

  // Значки: внутренность <svg viewBox="0 0 24 24">, линии stroke=currentColor
  const GLYPHS = {
    tooth: '<path d="M7 3c-2 0-3.5 1.7-3.5 4 0 3 1.5 5 2 8 .4 2.5 1 5 2.3 5 1.5 0 1.4-4 2.2-5.5.5-1 1.5-1 2 0 .8 1.5.7 5.5 2.2 5.5 1.3 0 1.9-2.5 2.3-5 .5-3 2-5 2-8 0-2.3-1.5-4-3.5-4-1.8 0-3 1-5 1S8.8 3 7 3z"/>',
    truck: '<path d="M2 6h11v10H2z"/><path d="M13 9h4l4 4v3h-8"/><circle cx="6" cy="17.5" r="2"/><circle cx="17" cy="17.5" r="2"/>',
    food: '<path d="M7 3v18M5 3v5a2 2 0 004 0V3"/><path d="M17 21V3c-2 1-3 3.5-3 7h3"/>',
    crane: '<path d="M6 21V3l14 4H6"/><path d="M3 21h7M15 7v4"/><rect x="13" y="11" width="4" height="3"/>',
    cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12h11.5l2-8H6.2"/>',
    laptop: '<rect x="4" y="4" width="16" height="11" rx="2"/><path d="M2 19h20"/>',
    factory: '<path d="M3 21V10l5 3v-3l5 3v-3l5 3V4h3v17z"/><path d="M7 17h2M12 17h2"/>',
    book: '<path d="M3 5h6a3 3 0 013 3v12a2 2 0 00-2-2H3zM21 5h-6a3 3 0 00-3 3v12a2 2 0 012-2h7z"/>',
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    sparkles: '<path d="M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z"/><path d="M19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    puzzle: '<path d="M10 4a2 2 0 014 0v2h4v4h-2a2 2 0 000 4h2v4h-4v-2a2 2 0 00-4 0v2H6v-4h2a2 2 0 000-4H6V6h4z"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
    rocket: '<path d="M9.5 14.5c1-5 4.5-9.5 11-11.5-2 6.5-6.5 10-11.5 11z"/><path d="M9.5 14.5l-4-1 2.5-3.5 3.5.5M10 15l1 4 3.5-2.5-.5-3.5M5 19c0-2 1-3 2.5-3"/>',
    money: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9a2.5 2 0 00-2.5-1.5c-1.5 0-2.5.8-2.5 2s1 1.6 2.5 2 2.5.8 2.5 2-1 2-2.5 2a2.5 2 0 01-2.5-1.5M12 6v1.5M12 16.5V18"/>',
    shield: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
    chartUp: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-6"/><path d="M16 8h4v4"/>',
    chartDown: '<path d="M3 3v18h18"/><path d="M7 8l4 4 3-3 6 6"/><path d="M16 15h4v-4"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    scale: '<path d="M12 4v17M7 21h10M5 7h14M12 4V3"/><path d="M5 7l-3 6a3 3 0 006 0zM19 7l-3 6a3 3 0 006 0z"/>',
    building: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/>',
    bars: '<path d="M5 20V11M10 20V5M15 20v-6M20 20V9"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0012 3z"/>',
    news: '<rect x="3" y="4" width="15" height="16" rx="2"/><path d="M18 8h3v10a2 2 0 01-4 0M7 8h7M7 12h7M7 16h4"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13"/><path d="M12 8c-1.5-3-5-4-5-1.5S10 8 12 8zM12 8c1.5-3 5-4 5-1.5S14 8 12 8z"/>',
    folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    user: '<circle cx="12" cy="8.5" r="4"/><path d="M4.5 20c1.3-3.6 4.2-5.5 7.5-5.5s6.2 1.9 7.5 5.5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c.8-3.5 3.6-5.5 7-5.5s6.2 2 7 5.5"/><path d="M16 4.5a3.5 3.5 0 010 7M18 14.8c2 .7 3.4 2.6 4 5.2"/>',
    doc: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    flag: '<path d="M5 21V4M5 4h12l-2.5 4.5L17 13H5"/>',
    warning: '<path d="M12 3.5L2.5 20h19z"/><path d="M12 10v4.5M12 17.5v.1"/>',
    pin: '<path d="M12 21s-7-6.5-7-12a7 7 0 0114 0c0 5.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    box: '<path d="M3 7.5l9-4.5 9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5l9 4.5 9-4.5M12 12v9"/>',
    tag: '<path d="M3 12V3h9l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    cup: '<path d="M4 8h13v5a6 6 0 01-6 6h-1a6 6 0 01-6-6z"/><path d="M17 9h1.5a2.5 2.5 0 010 5H17M8 2.5v2.5M12 2.5v2.5"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
    lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3M12 14v3"/>',
    clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>',
    calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
    bag: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8a3 3 0 016 0"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-9 9"/>',
    bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4.5V8M9 13h.01M15 13h.01M9.5 16.5h5"/><circle cx="12" cy="3.5" r="1"/>',
    bank: '<path d="M3 9l9-5 9 5M5 9v9M9.5 9v9M14.5 9v9M19 9v9M3 20h18"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    shuffle: '<path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/>',
    map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
    repeat: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 014-4h12M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 01-4 4H4"/>',
    zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    door: '<path d="M5 21V4a1 1 0 011-1h12a1 1 0 011 1v17M3 21h18"/><path d="M14.5 12.5v.1"/>',
    flask: '<path d="M9 3h6M10 3v6L5 19a1.5 1.5 0 001.3 2h11.4a1.5 1.5 0 001.3-2l-5-10V3"/><path d="M7.5 14h9"/>',
    microscope: '<path d="M6 18h8M3 22h18M14 22a7 7 0 000-14h-1"/><path d="M9 14h2M9 12a2 2 0 01-2-2V6h6v4a2 2 0 01-2 2z"/><path d="M12 6V3h-2v3"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0z"/><path d="M17 5h3a3 3 0 01-3 4M7 5H4a3 3 0 003 4"/>',
    minus: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/>',
    infinity: '<path d="M6.5 8.5a3.5 3.5 0 100 7c2.5 0 4-3.5 5.5-3.5s3 3.5 5.5 3.5a3.5 3.5 0 100-7c-2.5 0-4 3.5-5.5 3.5S9 8.5 6.5 8.5z"/>',
    timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M10 2h4"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14a4 4 0 007 0M9 9.5v.1M15 9.5v.1"/>',
    question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 015 .5c0 1.5-2.5 2-2.5 3.5M12 17v.1"/>',
    wifi: '<path d="M2 9a15 15 0 0120 0M5 12.5a10 10 0 0114 0M8.5 16a5 5 0 017 0M12 19.5v.1"/>',
    bookmark: '<path d="M6 3h12v18l-6-4.5L6 21z"/>',
    handshake: '<path d="M2 11l4-4 4 1.5L13 7l4 1 5 3"/><path d="M6 13l3.5 3.5a1.5 1.5 0 002 0l1-1 1 1a1.5 1.5 0 002 0L18 14"/><path d="M2 11l4 2M22 11l-4 3"/>'
  };

  // Эмодзи → [значок, цвет]
  const MAP = {
    // Ниши
    '🦷': ['tooth', C.teal], '🚚': ['truck', C.orange], '🍽': ['food', C.red], '🏗': ['crane', C.yellow],
    '🛒': ['cart', C.purple], '💻': ['laptop', C.indigo], '🏭': ['factory', C.gray], '📚': ['book', C.brown],
    '🏠': ['home', C.green], '✨': ['sparkles', C.pink], '➕': ['plus', C.blue], '🧩': ['puzzle', C.indigo],
    // Цели
    '🎯': ['target', C.red], '🚀': ['rocket', C.blue], '💰': ['money', C.green], '🛡': ['shield', C.indigo],
    '📉': ['chartDown', C.orange], '🧭': ['compass', C.teal],
    // Этапы и разделы
    '🔎': ['search', C.blue], '🔍': ['search', C.blue], '⚖': ['scale', C.purple], '🏢': ['building', C.gray],
    '📈': ['chartUp', C.green], '📊': ['bars', C.blue], '✔': ['check', C.green], '✅': ['check', C.green],
    '🧠': ['bulb', C.yellow], '💡': ['bulb', C.yellow], '📰': ['news', C.blue], '🎁': ['gift', C.pink],
    '🗂': ['folder', C.blue], '⭐': ['star', C.yellow], '👤': ['user', C.blue], '👥': ['users', C.teal],
    '📄': ['doc', C.blue], '📜': ['doc', C.brown], '📅': ['calendar', C.red], '🗓': ['calendar', C.orange],
    '🏁': ['flag', C.green], '⚠': ['warning', C.orange], '👉': ['arrow', C.blue], '🔬': ['microscope', C.purple],
    '♾': ['infinity', C.indigo], '⏱': ['timer', C.gray], '⏳': ['timer', C.orange], '🌐': ['globe', C.teal],
    '💪': ['trophy', C.green], '🩹': ['minus', C.orange], '🤝': ['handshake', C.green], '👋': ['smile', C.yellow],
    '🤷': ['question', C.gray], '📡': ['wifi', C.gray], '🎉': ['sparkles', C.pink], '📱': ['phone', C.green],
    '💸': ['money', C.green], '🔖': ['bookmark', C.orange], '❓': ['question', C.blue], '🔄': ['repeat', C.blue],
    // Иконки выводов и рынка (data.js)
    '📍': ['pin', C.red], '💳': ['card', C.indigo], '🖥': ['monitor', C.blue], '📦': ['box', C.brown],
    '🏷': ['tag', C.orange], '☕': ['cup', C.brown], '📲': ['phone', C.blue], '🏡': ['home', C.green],
    '🔒': ['lock', C.indigo], '🔐': ['lock', C.indigo], '📋': ['clipboard', C.teal], '🧮': ['calc', C.gray],
    '🛍': ['bag', C.pink], '🖼': ['image', C.purple], '🤖': ['bot', C.indigo], '🏦': ['bank', C.green],
    '🇷🇺': ['flag', C.red], '🦾': ['gear', C.gray], '🔀': ['shuffle', C.purple], '🗝': ['key', C.yellow],
    '🗺': ['map', C.green], '🔁': ['repeat', C.teal], '⚡': ['zap', C.yellow], '🚪': ['door', C.brown],
    '🧪': ['flask', C.purple]
  };

  // Регулярка по всем ключам (длинные — первыми), с необязательным селектором варианта U+FE0F
  const keys = Object.keys(MAP).sort((a, b) => b.length - a.length);
  const RE = new RegExp('(' + keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')️?', 'g');

  function svg(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (GLYPHS[name] || '') + '</svg>';
  }

  // HTML иконки по эмодзи (или сам эмодзи, если иконки нет)
  function html(emoji) {
    const m = MAP[emoji.replace(/️/g, '')];
    if (!m) return emoji;
    return '<span class="ico" style="--c:' + m[1] + '" role="img" aria-label="' + m[0] + '">' + svg(m[0]) + '</span>';
  }

  // Заменить эмодзи во всех текстовых узлах внутри root
  const SKIP = 'svg,script,style,textarea,input,title,.no-ico';
  function swap(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      // Текст внутри <script>, <svg>, полей ввода не трогаем
      if (root.parentElement && !root.parentElement.closest(SKIP)) swapText(root);
      return;
    }
    if (root.nodeType !== 1 || root.closest && root.closest(SKIP)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue || !RE.test(n.nodeValue)) { RE.lastIndex = 0; return NodeFilter.FILTER_REJECT; }
        RE.lastIndex = 0;
        return n.parentElement && n.parentElement.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(swapText);
  }
  function swapText(t) {
    const text = t.nodeValue;
    RE.lastIndex = 0;
    if (!t.parentNode || !RE.test(text)) { RE.lastIndex = 0; return; }
    RE.lastIndex = 0;
    const tmp = document.createElement('span');
    tmp.innerHTML = text.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch])).replace(RE, (m) => html(m));
    const frag = document.createDocumentFragment();
    while (tmp.firstChild) frag.appendChild(tmp.firstChild);
    t.parentNode.replaceChild(frag, t);
  }

  // Следим за всем документом: экраны, шторки, toast, кнопки
  swap(document.body);
  new MutationObserver((list) => {
    list.forEach((m) => {
      if (m.type === 'characterData') swap(m.target);
      else m.addedNodes.forEach((n) => swap(n));
    });
  }).observe(document.body, { childList: true, subtree: true, characterData: true });

  return { html, svg, swap, MAP, GLYPHS };
})();
