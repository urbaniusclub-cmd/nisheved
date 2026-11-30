/*
 * screens/home.js — вкладка «Главная» (нижняя панель).
 * Приветствие, герой-карточка с кнопками: доступ (→ payment) и «Мои исследования» (→ вкладка «Исследования»),
 * «Исследовать мою нишу» — исследование без анкеты по сохранённому профилю (Screens.quickResearch),
 * превью «Последние новости» (3 штуки) и «Все новости» → вкладка «Новости».
 * MainButton «Получить исследование» → Ниша (полная анкета).
 */
(function () {
  const PREVIEW = 3;   // сколько новостей показывать на Главной

  Router.register('home', {
    tab: true,
    render() {
      const u = TG.user();
      const s = Store.state;
      const reports = Store.listReports();
      const pending = reports.filter((r) => !Store.isReady(r)).length;

      // Кнопка доступа: активный полный доступ → подарок → купить
      let balanceText;
      const access = Store.hasAccess();
      if (access) balanceText = '✅ Доступ ' + Screens.accessUntilText();
      else if (!s.bonusClaimed) balanceText = '🎁 1 день бесплатно';   // подарок за подписку на бота
      else balanceText = '⭐ Получить доступ';
      const heroActions = '<div class="hero-actions">' +
        '<button class="hero-btn tap' + (!access ? ' hero-btn-warn' : '') + '" data-act="buy" type="button">' + balanceText + '</button>' +
        '<button class="hero-btn tap" data-act="history" type="button">🗂 Мои исследования' +
          (reports.length ? ' <span class="hero-count">' + reports.length + '</span>' : '') +
          (pending ? ' <i class="spinner spinner-white"></i>' : '') +
        '</button>' +
      '</div>';

      // «Исследовать мою нишу» — если профиль уже заполнен
      const myLine = Screens.myNicheLine();
      const quick = myLine
        ? '<button class="quick card tap" data-act="quick" type="button">' +
            '<span class="row-emoji">🔎</span>' +
            '<span class="row-main"><span class="row-title">Исследовать мою нишу</span><span class="row-sub">' + UI.esc(myLine) + '</span></span>' +
            '<span class="row-icon">' + UI.icon('chevron', 20) + '</span>' +
          '</button>'
        : '';

      const news = Report.latestNews('').slice(0, PREVIEW);

      return '<div class="page">' +
        '<header class="home-top">' + UI.avatar(Object.assign({}, u, { first_name: Screens.displayName() }), 44) +
          '<div class="home-hello"><div class="hint">Привет,</div><div class="home-name">' + UI.esc(Screens.displayName()) + '</div></div>' +
        '</header>' +
        (TG.inTelegram ? '' : '<div class="demo-note">Открыто в браузере — демо-режим</div>') +
        '<div class="hero">' +
          '<svg class="hero-art" viewBox="0 0 120 96" aria-hidden="true">' +
            '<rect x="8" y="58" width="16" height="30" rx="4" fill="#fff" opacity=".55"/>' +
            '<rect x="30" y="44" width="16" height="44" rx="4" fill="#fff" opacity=".7"/>' +
            '<rect x="52" y="30" width="16" height="58" rx="4" fill="#fff" opacity=".85"/>' +
            '<circle cx="86" cy="36" r="22" fill="none" stroke="#fff" stroke-width="7"/>' +
            '<path d="M102 52l12 12" stroke="#fff" stroke-width="9" stroke-linecap="round"/>' +
            '<path d="M76 38l7 6 12-14" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>' +
          '</svg>' +
          '<div class="hero-title">Быстрое исследование вашей ниши</div>' +
          '<div class="hero-sub">📰 Новости · 📊 Выводы · ✅ План</div>' +
          heroActions +
        '</div>' +
        quick +

        // Превью новостей
        '<div class="section-head"><span class="section-title">Последние новости</span>' +
          '<button class="link-btn tap" data-act="all-news" type="button">Все новости →</button></div>' +
        '<div class="home-news">' + news.map((n, i) => Screens.newsCard(n, i)).join('') + '</div>' +
        '<button class="btn btn-secondary btn-block tap" data-act="all-news" type="button">📰 Все новости</button>' +
      '</div>';
    },

    mount(el) {
      TG.mainButton.show({
        text: 'Получить исследование',
        onClick: () => { Store.startDraft(); Router.go('niche', { mode: 'flow' }); }
      });
      const offFab = UI.scrollFab(el);

      el.addEventListener('click', (e) => {
        const n = e.target.closest('[data-news]');
        if (n) { Screens.openNews(Report.latestNews('').slice(0, PREVIEW)[+n.dataset.news], () => Router.refresh()); return; }
        const act = e.target.closest('[data-act]');
        if (!act) return;
        TG.haptic.tap();
        switch (act.dataset.act) {
          case 'buy': Router.go('payment'); break;
          case 'history': Router.tab('history'); break;
          case 'all-news': Router.tab('news'); break;
          case 'quick': Screens.quickResearch(); break;
        }
      });

      // Пока есть готовящиеся отчёты — обновляем счётчик, когда они будут готовы
      const pending = Store.listReports().filter((r) => !Store.isReady(r));
      const timer = pending.length
        ? setInterval(() => { if (pending.some((r) => Store.isReady(r))) Router.refresh(); }, 1000)
        : null;
      // Пришли новости AI-агентов (с сервером) — обновляем ленту
      const offNews = Store.onNews(() => { const cur = Router.current(); if (cur && cur.name === 'home') Router.refresh(); });
      return () => { clearInterval(timer); offFab(); offNews(); };
    }
  });
})();
