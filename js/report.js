/*
 * report.js — собирает содержимое отчёта из параметров анкеты.
 *
 * v1 (демо): берёт материалы из data.js по нише и цели.
 * v2: эту функцию заменит запрос к серверу (fetch('/api/reports/' + id)),
 *     который вернёт тот же формат объекта — экраны менять не придётся.
 *
 * Формат результата:
 * { nicheTitle, emoji, goal, insights[5], risks[], competitors[], news[], plan:{week,month,quarter}, stepsTotal }
 */
window.Report = (function () {

  function nicheTitle(rec) {
    const n = DATA.niche(rec.nicheId);
    const base = rec.nicheId === 'custom' ? (rec.customNiche || 'Своя ниша') : (n ? n.title : 'Ниша');
    return rec.sub ? base + ' · ' + rec.sub : base;
  }

  // Сфера, по которой берём данные: своя ниша → распознанная по ключевым словам (или '')
  function effectiveNiche(rec) {
    if (rec.nicheId !== 'custom') return rec.nicheId;
    return DATA.matchNiche(rec.customNiche);
  }

  function nicheEmoji(rec) {
    const n = DATA.niche(effectiveNiche(rec));
    return n && n.emoji ? n.emoji : '🧩';
  }

  // Подставить название ниши вместо {n} во всех строках объекта
  function fill(obj, name) {
    return JSON.parse(JSON.stringify(obj).replace(/\{n\}/g, name.replace(/["\\]/g, '')));
  }

  // Контент отчёта для «своей ниши»: данные распознанной сферы или универсальный шаблон
  function customContent(rec) {
    const matched = effectiveNiche(rec);
    if (matched) return DATA.NICHE_CONTENT[matched];
    const name = (rec.customNiche || 'ваша ниша').trim();
    const G = DATA.GENERIC_CONTENT;
    const extra = rec.clients === 'B2C' ? G.news_b2c : G.news_b2b;   // «Оба» и B2B → тендеры
    return fill({ news: G.news.concat([extra]), insights: G.insights, risks: G.risks, step: G.step }, name);
  }

  // Подпись «на чём основан отчёт» для своей ниши
  function basedOn(rec) {
    if (rec.nicheId !== 'custom') return '';
    const n = DATA.niche(effectiveNiche(rec));
    return n && n.id !== 'custom' ? 'Данные сферы: ' + n.emoji + ' ' + n.title : 'Универсальный анализ: общие тренды бизнеса';
  }

  function build(rec) {
    const content = rec.nicheId === 'custom' ? customContent(rec) : (DATA.NICHE_CONTENT[rec.nicheId] || DATA.NICHE_CONTENT.custom);
    const goal = DATA.goal(rec.goalId) || DATA.GOALS[5];
    const plans = DATA.GOAL_PLANS[goal.id];

    // Новости: нишевые + общие + новость по типу клиентов (B2B/B2C) — около 10, свежие сверху.
    // Даты считаем от даты создания отчёта.
    const clientsNews = content.news.some((n) => n.id === 'g4') ? []   // универсальный шаблон уже содержит её
      : [fill(rec.clients === 'B2C' ? DATA.GENERIC_CONTENT.news_b2c : DATA.GENERIC_CONTENT.news_b2b, nicheTitle(rec))];
    const news = content.news.concat(DATA.COMMON_NEWS, clientsNews)
      .map((n) => Object.assign({}, n, {
        date: new Date(rec.createdAt - n.daysAgo * 86400000),
        url: DATA.SOURCES[n.source] || ''
      }))
      .sort((a, b) => a.daysAgo - b.daysAgo);

    // 5 выводов: 3 по нише + 2 по цели
    const insights = content.insights.concat(DATA.GOAL_INSIGHTS[goal.id]).slice(0, 5);

    // Риски: нишевые + налоговый (если его ещё нет)
    const risks = content.risks.slice();
    if (!risks.some((r) => /налог/i.test(r))) risks.push('Рост налоговой нагрузки с 2027 года');

    // План: шаг ниши + шаги цели. id шагов нужны для сохранения галочек.
    const tag = (arr, prefix) => arr.map((s, i) => Object.assign({ id: prefix + i }, s));
    const nicheStep = Object.assign({ effect: 'высокий', effort: 'низкие' }, content.step);
    const plan = {
      week: tag([nicheStep].concat(plans.week), 'w'),
      month: tag(plans.month, 'm'),
      quarter: tag(plans.quarter, 'q')
    };

    // Обзор рынка (вкладка «Рынок»): показатели, тренды, возможности
    const market = DATA.NICHE_MARKET[effectiveNiche(rec) || 'custom'] || DATA.NICHE_MARKET.custom;

    // SWOT: сильные/слабые стороны — из анкеты, возможности — из рынка, угрозы — риски
    const geoCity = rec.geo === 'Мой город' && rec.city;
    const swot = {
      s: ['Гибкость и скорость решений',
          rec.product ? 'Понятный продукт: ' + rec.product : 'Знание своих клиентов',
          geoCity ? 'Местное присутствие: ' + rec.city : 'Возможность работать на широкую географию'],
      w: ['Ограниченный бюджет на маркетинг',
          'Зависимость от ключевых сотрудников',
          rec.clients === 'B2C' ? 'Дорогое привлечение новых клиентов' : 'Длинный цикл сделки'],
      o: market.opps,
      t: risks
    };

    const out = {
      nicheTitle: nicheTitle(rec),
      market,
      swot,
      kpis: DATA.GOAL_KPIS[goal.id] || [],
      emoji: nicheEmoji(rec),
      basedOn: basedOn(rec),
      goal,
      insights,
      risks,
      competitors: (rec.competitors || []).slice(0, 3),
      news,
      plan,
      real: false   // true — отчёт собран AI-агентами на сервере (не демо)
    };
    if (rec.content) applyContent(out, rec.content);
    out.stepsTotal = out.plan.week.length + out.plan.month.length + out.plan.quarter.length;
    return out;
  }

  // Отчёт от сервера (AI-агенты): заменяет демо-разделы. Пустой или битый раздел — остаётся демо.
  function applyContent(out, c) {
    const has = (a) => Array.isArray(a) && a.length > 0;
    if (has(c.insights)) out.insights = c.insights;
    if (has(c.risks)) out.risks = c.risks;
    if (c.market && has(c.market.m)) out.market = { m: c.market.m, trends: c.market.trends || [], opps: c.market.opps || [] };
    if (c.swot && has(c.swot.s)) out.swot = c.swot;
    if (has(c.kpis)) out.kpis = c.kpis;
    if (c.plan && has(c.plan.week)) out.plan = { week: c.plan.week, month: c.plan.month || [], quarter: c.plan.quarter || [] };
    // Новости — только настоящие (даже если агент нашёл мало), с датами из ответа сервера
    out.news = (c.news || []).map((n) => Object.assign({}, n, { date: new Date(n.date), todo: n.todo || [] }));
    out.basedOn = '';
    out.real = true;
  }

  // Текст для кнопки «Поделиться»
  function shareText(rec) {
    const r = build(rec);
    const lines = r.insights.slice(0, 3).map((i) => i.icon + ' ' + i.b + ' ' + i.t);
    return r.emoji + ' ' + r.nicheTitle + ' — исследование ' + CONFIG.APP_NAME + '\n\n' + lines.join('\n');
  }

  // Лента «Последние новости» для Главной и вкладки «Новости»: свежие сверху.
  // nicheId — фильтр по нише ('' — все, 'all-business' — общие).
  // С сервером — новости AI-агентов (Store.state.serverNews); ниши, по которым их ещё нет, — демо-примеры.
  function latestNews(nicheId) {
    const real = (Store.state.serverNews || [])
      .filter((x) => !nicheId || x.nicheId === nicheId)
      .map((x) => Object.assign({}, x, { date: new Date(x.date), todo: x.todo || [] }));
    if (real.length && nicheId) return real;
    const covered = new Set(real.map((x) => x.nicheId));
    return real.concat(demoNews(nicheId).filter((x) => !covered.has(x.nicheId || 'all-business')));
  }

  // Демо-новости из data.js
  function demoNews(nicheId) {
    const items = [];
    DATA.NICHES.forEach((n) => {
      if (nicheId && nicheId !== n.id) return;
      (DATA.NICHE_CONTENT[n.id].news || []).forEach((x) => items.push(Object.assign({}, x, { nicheId: n.id, nicheTitle: n.title, nicheEmoji: n.emoji })));
    });
    if (!nicheId || nicheId === 'all-business') {
      DATA.COMMON_NEWS.forEach((x) => items.push(Object.assign({}, x, { nicheId: '', nicheTitle: 'Весь бизнес', nicheEmoji: '🌐' })));
    }
    return items
      .map((x) => Object.assign(x, { date: new Date(Date.now() - x.daysAgo * 86400000), url: DATA.SOURCES[x.source] || '' }))
      .sort((a, b) => a.daysAgo - b.daysAgo);
  }

  return { build, nicheTitle, nicheEmoji, effectiveNiche, basedOn, shareText, latestNews };
})();
