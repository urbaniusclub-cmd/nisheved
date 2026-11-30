/*
 * screens/tasks.js — «Мои задачи» (Профиль → Мои задачи).
 * Все шаги планов из всех готовых отчётов в одном месте, сгруппированы по отчётам.
 * Фильтр «Открытые / Все». Галочка сохраняется в отчёт (Store.toggleStep) — то же, что вкладка «План».
 * Отдельного хранения нет: задачи собираются из отчётов.
 */
(function () {
  const WHEN = { w: 'На этой неделе', m: 'В этом месяце', q: 'В квартале' };

  function collect() {
    return Store.listReports().filter((r) => Store.isReady(r)).map((rec) => {
      const r = Report.build(rec);
      const steps = r.plan.week.concat(r.plan.month, r.plan.quarter);
      return { rec, r, steps };
    });
  }

  function html(params) {
    const showAll = params.view === 'all';
    const data = collect();
    if (!data.length) {
      return '<div class="empty card"><div class="empty-art">✅</div><div class="empty-title">Задачи появятся после первого исследования</div>' +
        '<div class="hint">Шаги плана из всех отчётов собираются здесь</div></div>';
    }
    let open = 0, total = 0;
    const blocks = data.map(({ rec, r, steps }) => {
      total += steps.length;
      const visible = steps.filter((s) => { const done = rec.done.includes(s.id); if (!done) open++; return showAll || !done; });
      if (!visible.length) return '';
      return '<div class="section-title">' + r.emoji + ' ' + UI.esc(r.nicheTitle) + '</div><div class="card plan-group">' +
        visible.map((s) => {
          const done = rec.done.includes(s.id);
          return '<div class="step' + (done ? ' done' : '') + '">' +
            '<button class="check tap" data-check="' + rec.id + '|' + s.id + '" type="button" aria-label="Отметить">' + UI.icon('check', 18) + '</button>' +
            '<button class="step-body" data-open="' + rec.id + '" type="button">' +
              '<span class="step-title">' + UI.esc(s.t) + '</span>' +
              '<span class="step-badges"><span class="mini">' + WHEN[s.id.charAt(0)] + '</span><span class="mini">Эффект: ' + s.effect + '</span></span>' +
            '</button></div>';
        }).join('') + '</div>';
    }).join('');
    const head = '<div class="card plan-progress"><div class="pp-top"><b>Открыто ' + open + ' из ' + total + '</b>' +
      '<span class="hint">' + Math.round(((total - open) / total) * 100) + '% выполнено</span></div>' +
      '<div class="bar"><i style="width:' + Math.round(((total - open) / total) * 100) + '%"></i></div></div>';
    return head + (blocks || '<div class="empty card"><div class="empty-art">🎉</div><div class="empty-title">Все задачи выполнены!</div></div>');
  }

  Router.register('tasks', {
    render(params) {
      const v = params.view || 'open';
      return '<div class="page">' +
        '<h1 class="title">Мои задачи</h1>' +
        '<div class="segmented seg2">' +
          '<button class="seg tap' + (v === 'open' ? ' on' : '') + '" data-view="open" type="button">Открытые</button>' +
          '<button class="seg tap' + (v === 'all' ? ' on' : '') + '" data-view="all" type="button">Все</button>' +
        '</div>' +
        '<div class="tasks-list">' + html(params) + '</div>' +
      '</div>';
    },

    mount(el, params) {
      const offFab = UI.scrollFab(el);
      const box = el.querySelector('.tasks-list');
      el.addEventListener('click', (e) => {
        const v = e.target.closest('[data-view]');
        if (v) {
          TG.haptic.select();
          params.view = v.dataset.view;
          el.querySelectorAll('[data-view]').forEach((x) => x.classList.toggle('on', x === v));
          box.innerHTML = html(params);
          return;
        }
        const c = e.target.closest('[data-check]');
        if (c) {
          const [rid, sid] = c.dataset.check.split('|');
          Store.toggleStep(rid, sid);
          const done = Store.getReport(rid).done.includes(sid);
          TG.haptic[done ? 'success' : 'tap']();
          c.closest('.step').classList.toggle('done', done);
          setTimeout(() => { box.innerHTML = html(params); }, done && params.view !== 'all' ? 350 : 0);   // выполненная уходит из «Открытых»
          return;
        }
        const o = e.target.closest('[data-open]');
        if (o) { TG.haptic.tap(); Router.go('report', { id: o.dataset.open, tab: 'plan' }); }
      });
      return offFab;
    }
  });
})();
