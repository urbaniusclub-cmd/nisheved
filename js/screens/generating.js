/*
 * screens/generating.js — «Генерация».
 * Анимация + 8 этапов работы агентов с галочками (DATA.STAGES).
 * Экран можно закрыть и вернуться — прогресс не сбросится.
 *   Демо: прогресс считается по времени от создания отчёта (этап — CONFIG.STAGE_MS).
 *   Сервер: этап приходит с сервера (rec.stage 0..8, опрос в Store каждые 3 с); между этапами
 *   полоска плавно ползёт по времени. Ошибка → «Попробовать снова».
 */
(function () {
  const EXPECTED_MS = 120000;   // примерно столько собирается настоящий отчёт

  function errorHtml(rec) {
    return '<div class="empty card gen-error"><div class="empty-art">⚠️</div>' +
      '<div class="empty-title">' + UI.esc(rec.error || 'Не удалось собрать отчёт') + '</div>' +
      '<button class="btn btn-primary tap" data-act="retry" type="button">🔄 Попробовать снова</button></div>';
  }

  Router.register('generating', {
    render(params) {
      const rec = Store.getReport(params.id);
      if (!rec) return '<div class="page"><div class="empty card"><div class="empty-art">🤷</div><div class="empty-title">Отчёт не найден</div></div></div>';
      return '<div class="page gen">' +
        '<div class="gen-art" aria-hidden="true"><div class="gen-ring"></div><div class="gen-ring r2"></div><div class="gen-core">' + Report.nicheEmoji(rec) + '</div></div>' +
        '<h1 class="title center">Готовлю исследование</h1>' +
        '<div class="hint center">' + UI.esc(Report.nicheTitle(rec)) + '</div>' +
        '<div class="bar"><i style="width:0%"></i></div>' +
        '<div class="gen-err-box"></div>' +
        '<div class="stages card">' +
          DATA.STAGES.map((s, i) =>
            '<div class="stage" data-i="' + i + '"><span class="stage-ic"><span class="stage-emoji">' + s.emoji + '</span><span class="stage-check">' + UI.icon('check', 18) + '</span></span><span>' + s.text + '</span></div>'
          ).join('') +
        '</div>' +
        '<div class="hint center">Можно свернуть — отчёт сохранится' + (Store.state.server ? ', а бот пришлёт сообщение, когда он будет готов' : ' на главной') + '</div>' +
        '<button class="btn btn-secondary btn-block tap" data-act="hide" type="button">На главную — отчёт сохранится</button>' +
      '</div>';
    },

    mount(el, params) {
      let rec = Store.getReport(params.id);
      if (!rec) return null;
      const bar = el.querySelector('.bar i');
      const stages = el.querySelectorAll('.stage');
      const errBox = el.querySelector('.gen-err-box');
      const N = stages.length;
      let lastStage = -1;
      let shownError = false;

      el.addEventListener('click', async (e) => {
        if (e.target.closest('[data-act=hide]')) { TG.haptic.tap(); Router.back(); return; }
        const retry = e.target.closest('[data-act=retry]');
        if (retry) {
          TG.haptic.tap();
          retry.disabled = true;
          try {
            rec = await Store.retryReport(rec.id);
            shownError = false;
            errBox.innerHTML = '';
          } catch (err) {
            UI.toast(err.message);
            retry.disabled = false;
          }
        }
      });

      // Текущий этап (0..N) и процент полоски
      function progress() {
        if (!Store.state.server || !rec.status) {
          const elapsed = Date.now() - rec.createdAt;
          return { cur: Math.min(N, Math.floor(elapsed / CONFIG.STAGE_MS)), pct: Math.min(100, (elapsed / (rec.readyAt - rec.createdAt)) * 100) };
        }
        if (Store.isReady(rec)) return { cur: N, pct: 100 };
        // Сервер сообщает этап; внутри этапа — оценка по времени, но не дальше следующего
        const elapsed = Date.now() - rec.createdAt;
        const byTime = Math.floor((elapsed / EXPECTED_MS) * N);
        const cap = (rec.stage || 0) < 6 ? 5 : N - 1;   // пока агенты ищут новости — не дальше «Проверяю источники»
        const cur = Math.max(rec.stage || 0, Math.min(byTime, cap));
        return { cur, pct: Math.min(95, Math.max((cur / N) * 100, (elapsed / EXPECTED_MS) * 90)) };
      }

      function tick() {
        rec = Store.getReport(params.id) || rec;
        if (Store.isFailed(rec)) {
          if (!shownError) { shownError = true; errBox.innerHTML = errorHtml(rec); TG.haptic.error(); }
          return;
        }
        const p = progress();
        bar.style.width = p.pct + '%';
        stages.forEach((s, i) => {
          s.classList.toggle('done', i < p.cur);
          s.classList.toggle('active', i === p.cur);
        });
        if (p.cur !== lastStage && lastStage !== -1 && p.cur < N) TG.haptic.select();
        lastStage = p.cur;
        if (Store.isReady(rec)) {
          clearInterval(timer);
          TG.haptic.success();
          setTimeout(() => {
            // Переходим, только если пользователь всё ещё на этом экране
            const cur = Router.current();
            if (cur && cur.name === 'generating' && cur.params.id === rec.id) Router.replace('report', { id: rec.id });
          }, 450);
        }
      }
      const timer = setInterval(tick, 200);
      tick();
      return () => clearInterval(timer);
    }
  });
})();
