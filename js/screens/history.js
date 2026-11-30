/*
 * screens/history.js — вкладка «Исследования» (нижняя панель).
 *   «Исследовать мою нишу» — без анкеты, по сохранённому профилю (Screens.quickResearch)
 *   Поиск по нише, фильтр по цели, группы «Сегодня / На этой неделе / Ранее»
 *   У каждого отчёта: тап → отчёт, 🔁 «Повторить» (та же ниша и цель, свежие данные),
 *   свайп влево или долгое нажатие → «Удалить»
 * MainButton «Новое исследование» → полная анкета.
 */
(function () {
  const DAY = 86400000;

  function groupOf(ts) {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    if (ts >= start.getTime()) return 'Сегодня';
    if (ts >= start.getTime() - 6 * DAY) return 'На этой неделе';
    return 'Ранее';
  }

  function filtered(params) {
    const q = (params.q || '').trim().toLowerCase();
    return Store.listReports().filter((r) =>
      (!params.goal || r.goalId === params.goal) &&
      (!q || Report.nicheTitle(r).toLowerCase().includes(q))
    );
  }

  function rowHtml(r) {
    const ready = Store.isReady(r);
    const goal = DATA.goal(r.goalId);
    const total = ready ? Report.build(r).stepsTotal : 0;
    return '<div class="swipe" data-swipe="' + r.id + '">' +
      '<button class="swipe-del" data-del="' + r.id + '" type="button">' + UI.icon('trash', 20) + '<span>Удалить</span></button>' +
      '<div class="swipe-row row tap" data-open="' + r.id + '" role="button" tabindex="0">' +
        '<span class="row-emoji">' + Report.nicheEmoji(r) + '</span>' +
        '<span class="row-main"><span class="row-title">' + UI.esc(Report.nicheTitle(r)) + '</span>' +
          '<span class="row-sub">' + (goal ? goal.emoji + ' ' + goal.title + ' · ' : '') + UI.dateRel(r.createdAt) + '</span>' +
          (ready ? '<span class="row-sub">✅ План: ' + r.done.length + ' из ' + total + '</span>' : '<span class="row-sub">⏳ Готовится…</span>') +
        '</span>' +
        (ready
          ? '<button class="repeat-btn tap" data-repeat="' + r.id + '" type="button" aria-label="Повторить">' + Icons.svg('repeat') + '<span>Повторить</span></button>'
          : '<span class="status"><i class="spinner"></i></span>') +
      '</div>' +
    '</div>';
  }

  function listHtml(params) {
    const all = Store.listReports();
    if (!all.length) {
      return '<div class="empty card"><div class="empty-art">🗂</div><div class="empty-title">Здесь появятся ваши отчёты</div>' +
        '<div class="hint">1 день полного доступа — бесплатно за подписку на бота</div></div>';
    }
    const list = filtered(params);
    if (!list.length) return '<div class="empty card"><div class="empty-art">🔎</div><div class="empty-title">Ничего не нашлось</div><div class="hint">Измените поиск или фильтр</div></div>';
    const groups = {};
    list.forEach((r) => { (groups[groupOf(r.createdAt)] = groups[groupOf(r.createdAt)] || []).push(r); });
    return ['Сегодня', 'На этой неделе', 'Ранее'].filter((g) => groups[g]).map((g) =>
      '<div class="section-title">' + g + '</div><div class="list card">' + groups[g].map(rowHtml).join('') + '</div>'
    ).join('') + '<div class="hint center">Свайп влево по отчёту — удалить</div>';
  }

  Router.register('history', {
    tab: true,
    render(params) {
      const reports = Store.listReports();
      const goals = DATA.GOALS.filter((g) => reports.some((r) => r.goalId === g.id));
      const myLine = Screens.myNicheLine();
      return '<div class="page">' +
        '<h1 class="title">Исследования</h1>' +
        (myLine
          ? '<button class="quick card tap" data-act="quick" type="button"><span class="row-emoji">🔎</span>' +
            '<span class="row-main"><span class="row-title">Исследовать мою нишу</span><span class="row-sub">' + UI.esc(myLine) + '</span></span>' +
            '<span class="row-icon">' + UI.icon('chevron', 20) + '</span></button>'
          : '') +
        (reports.length > 1
          ? '<label class="search">' + UI.icon('search', 20) +
              '<input type="search" class="hist-q" placeholder="Поиск по нише" enterkeyhint="search" autocomplete="off" value="' + UI.esc(params.q || '') + '"></label>' +
            (goals.length > 1
              ? '<div class="chips chips-scroll">' +
                  '<button class="chip tap' + (!params.goal ? ' selected' : '') + '" data-goal="" type="button">Все цели</button>' +
                  goals.map((g) => '<button class="chip tap' + (params.goal === g.id ? ' selected' : '') + '" data-goal="' + g.id + '" type="button">' + g.emoji + ' ' + g.title + '</button>').join('') +
                '</div>'
              : '')
          : '') +
        '<div class="hist-list">' + listHtml(params) + '</div>' +
      '</div>';
    },

    mount(el, params) {
      TG.mainButton.show({ text: 'Новое исследование', onClick: () => { Store.startDraft(); Router.go('niche', { mode: 'flow' }); } });
      UI.hscroll(el);
      const offFab = UI.scrollFab(el);
      const box = el.querySelector('.hist-list');
      const rerender = () => { box.innerHTML = listHtml(params); };

      async function del(id) {
        const r = Store.getReport(id);
        if (!r || !(await TG.confirm('Удалить исследование «' + Report.nicheTitle(r) + '»?'))) { closeAll(); return; }
        try { await Store.deleteReport(id); } catch (e) { UI.toast(e.message); closeAll(); return; }
        TG.haptic.success();
        UI.toast('Исследование удалено');
        Router.refresh();
      }

      /* ---------- Свайп влево и долгое нажатие ---------- */
      const OPEN = -96;
      function closeAll(except) {
        el.querySelectorAll('.swipe-row').forEach((row) => { if (row !== except) row.style.transform = ''; });
        el.querySelectorAll('.swipe.open').forEach((s) => { if (!except || s !== except.parentElement) s.classList.remove('open'); });
      }
      let startX = 0, startY = 0, dx = 0, row = null, swiping = false, pressTimer = null, longPressed = false;
      box.addEventListener('touchstart', (e) => {
        row = e.target.closest('.swipe-row');
        if (!row) return;
        startX = e.touches[0].clientX; startY = e.touches[0].clientY; dx = 0; swiping = false; longPressed = false;
        row.style.transition = 'none';
        clearTimeout(pressTimer);
        pressTimer = setTimeout(() => { longPressed = true; TG.haptic.tap(); del(row.dataset.open); }, 600);   // долгое нажатие
      }, { passive: true });
      box.addEventListener('touchmove', (e) => {
        if (!row) return;
        const mx = e.touches[0].clientX - startX, my = e.touches[0].clientY - startY;
        if (Math.abs(mx) > 8 || Math.abs(my) > 8) clearTimeout(pressTimer);
        if (!swiping && Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my)) swiping = true;
        if (!swiping) return;
        const base = row.parentElement.classList.contains('open') ? OPEN : 0;
        dx = Math.min(0, Math.max(OPEN - 20, base + mx));
        row.style.transform = 'translateX(' + dx + 'px)';
      }, { passive: true });
      box.addEventListener('touchend', () => {
        clearTimeout(pressTimer);
        if (!row) return;
        row.style.transition = '';
        if (swiping) {
          const open = dx < OPEN / 2;
          row.style.transform = open ? 'translateX(' + OPEN + 'px)' : '';
          row.parentElement.classList.toggle('open', open);
          if (open) { TG.haptic.select(); closeAll(row); }
        }
        row = null;
      });

      el.addEventListener('click', (e) => {
        if (longPressed) { longPressed = false; return; }
        const d = e.target.closest('[data-del]');
        if (d) { TG.haptic.tap(); del(d.dataset.del); return; }
        const rp = e.target.closest('[data-repeat]');
        if (rp) { TG.haptic.tap(); Screens.quickResearch(Store.getReport(rp.dataset.repeat)); return; }
        const o = e.target.closest('[data-open]');
        if (o) {
          if (o.parentElement.classList.contains('open')) { closeAll(); return; }   // открыт свайп — просто закрыть
          if (swiping) return;
          TG.haptic.tap();
          const r = Store.getReport(o.dataset.open);
          Router.go(Store.isReady(r) ? 'report' : 'generating', { id: r.id });
          return;
        }
        const g = e.target.closest('[data-goal]');
        if (g) {
          TG.haptic.select();
          params.goal = g.dataset.goal;
          el.querySelectorAll('[data-goal]').forEach((x) => x.classList.toggle('selected', x === g));
          rerender();
          return;
        }
        if (e.target.closest('[data-act=quick]')) { TG.haptic.tap(); Screens.quickResearch(); }
      });

      const q = el.querySelector('.hist-q');
      if (q) q.addEventListener('input', () => { params.q = q.value; rerender(); });

      // Готовящиеся отчёты — обновить, когда будут готовы
      const pending = Store.listReports().filter((r) => !Store.isReady(r));
      const timer = pending.length ? setInterval(() => { if (pending.some((r) => Store.isReady(r))) Router.refresh(); }, 1000) : null;
      return () => { clearInterval(timer); offFab(); clearTimeout(pressTimer); };
    }
  });
})();
