/*
 * screens/news.js — вкладка «Новости» (нижняя панель).
 * Фильтр: Все (топ-10) · 🔖 Сохранённые · 🌐 Весь бизнес · сферы (до 5 в каждой).
 * Тап по новости → шторка (Screens.openNews) с кнопкой «🔖 Сохранить».
 * params.filter: '' | 'saved' | 'all-business' | id ниши — можно открыть сразу с фильтром (Router.tab('news', { filter: 'saved' })).
 */
(function () {
  // Демо-лимиты ленты: «Все» — топ-10 самых свежих, отдельная сфера — максимум 5
  const LIMIT_ALL = 10;
  const LIMIT_SPHERE = 5;

  function items(filter) {
    if (filter === 'saved') return Store.listSaved();
    return Report.latestNews(filter || '').slice(0, filter ? LIMIT_SPHERE : LIMIT_ALL);
  }

  function listHtml(filter) {
    const list = items(filter);
    if (filter === 'saved' && !list.length) {
      return '<div class="empty card"><div class="empty-art">🔖</div><div class="empty-title">Пока ничего не сохранено</div>' +
        '<div class="hint">Откройте новость и нажмите «Сохранить»</div></div>';
    }
    const note = filter === 'saved' ? 'Сохранено: ' + list.length
      : (filter ? 'Топ-' + LIMIT_SPHERE + ' новостей сферы' : 'Топ-' + LIMIT_ALL + ' новостей по всем сферам') + ' · полная сводка — в исследовании';
    return list.map((n, i) => Screens.newsCard(n, i)).join('') + '<div class="hint center">' + note + '</div>';
  }

  Router.register('news', {
    tab: true,
    render(params) {
      const s = Store.state;
      const my = s.profile.nicheId ? Report.effectiveNiche(s.profile) : '';   // ниша пользователя — первой
      const niches = DATA.NICHES.slice().sort((a, b) => (b.id === my) - (a.id === my));
      const f = params.filter || '';
      const chip = (val, text) => '<button class="chip tap' + (f === val ? ' selected' : '') + '" data-filter="' + val + '" type="button">' + text + '</button>';
      return '<div class="page">' +
        '<h1 class="title">Новости</h1>' +
        '<div class="chips chips-scroll">' +
          chip('', 'Все') + chip('saved', '🔖 Сохранённые' + (s.savedKeys.length ? ' · ' + s.savedKeys.length : '')) + chip('all-business', '🌐 Весь бизнес') +
          niches.map((n) => chip(n.id, n.emoji + ' ' + n.title)).join('') +
        '</div>' +
        '<div class="home-news">' + listHtml(f) + '</div>' +
      '</div>';
    },

    mount(el, params) {
      UI.hscroll(el);
      const offFab = UI.scrollFab(el);
      const feed = el.querySelector('.home-news');
      const rerender = () => { feed.innerHTML = listHtml(params.filter || ''); feed.classList.remove('fade-in'); void feed.offsetWidth; feed.classList.add('fade-in'); };

      el.addEventListener('click', (e) => {
        const n = e.target.closest('[data-news]');
        if (n) {
          const item = items(params.filter || '')[+n.dataset.news];
          // После «Сохранить / убрать» — обновляем ленту и счётчик сохранённых
          Screens.openNews(Object.assign({}, item, { date: new Date(item.date) }), () => Router.refresh());
          return;
        }
        const f = e.target.closest('[data-filter]');
        if (f) {
          TG.haptic.select();
          params.filter = f.dataset.filter;   // запоминаем в истории
          el.querySelectorAll('[data-filter]').forEach((x) => x.classList.toggle('selected', x === f));
          rerender();
        }
      });
      return offFab;
    }
  });
})();
