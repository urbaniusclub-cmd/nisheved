/*
 * tabbar.js — нижняя панель навигации: Главная · Новости · Исследования · Профиль.
 * Видна только на корневых экранах вкладок (экраны с { tab: true }, см. router.js).
 * На анкете, генерации, отчёте и прочих вложенных экранах скрыта.
 * Повторный тап по активной вкладке прокручивает экран наверх.
 */
window.Tabbar = (function () {
  const TABS = [
    { name: 'home',    icon: 'home',   label: 'Главная' },
    { name: 'news',    icon: 'news',   label: 'Новости' },
    { name: 'history', icon: 'folder', label: 'Исследования' },
    { name: 'profile', icon: 'user',   label: 'Профиль' }
  ];
  let el = null;

  function ensure() {
    if (el) return el;
    el = document.createElement('nav');
    el.className = 'tabbar no-ico';
    el.setAttribute('aria-label', 'Разделы');
    el.innerHTML = TABS.map((t) =>
      '<button class="tab tap" data-tab-name="' + t.name + '" type="button">' +
        '<span class="tab-ic">' + Icons.svg(t.icon) + '</span><span class="tab-label">' + t.label + '</span>' +
      '</button>'
    ).join('');
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tab-name]');
      if (!b) return;
      TG.haptic.select();
      Router.tab(b.dataset.tabName);
    });
    document.body.appendChild(el);
    return el;
  }

  // Показать/скрыть и подсветить активную вкладку
  function sync(screenName, visible) {
    const bar = ensure();
    bar.classList.toggle('show', visible);
    document.body.classList.toggle('has-tabbar', visible);
    bar.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tabName === screenName));
  }

  return { sync, TABS };
})();
