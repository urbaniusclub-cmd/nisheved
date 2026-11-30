/*
 * screens/payment.js — «Пакеты».
 *   «Полный доступ» на срок (CONFIG.PLANS) — все функции и исследования без ограничений внутри срока:
 *     1 день  — бесплатно за подписку на бота (системный запрос «Разрешить боту писать вам»), один раз
 *     на неделю / на месяц — оплата в Telegram Stars
 *   «Глубокий аудит» (CONFIG.AUDIT) — индивидуальная разработка:
 *     с сервером — форма заявки (задача, сроки, бюджет), заявка приходит автору сообщением от бота;
 *     без сервера — чат с автором с готовым текстом.
 *   Внизу — что входит в полный доступ.
 *
 * Оплата:
 *   с сервером и DEMO_PAYMENTS=0 (решение автора) — Stars ещё не подключены: бейдж «Скоро в Stars»,
 *     кнопка «Купить через автора» → чат @MaximSB с тарифом и Telegram id; автор выдаёт доступ командой бота /grant;
 *   без сервера (демо в браузере) или с DEMO_PAYMENTS — имитация: подтверждение → доступ продлевается.
 * Настоящие Stars: сервер создаёт счёт (createInvoiceLink, XTR) → Telegram.WebApp.openInvoice → доступ после successful_payment (plan.md, раздел 4).
 */
(function () {
  // Что входит в полный доступ
  const BENEFITS = [
    { icon: '♾', title: 'До ' + CONFIG.REPORTS_PER_DAY + ' исследований в день', text: 'Любые ниши и цели на весь срок доступа' },
    { icon: '📰', title: '10 свежих новостей ниши', text: 'Законы, рынок, конкуренты, технологии — с разбором «что это значит для вас»' },
    { icon: '📊', title: 'Обзор рынка и SWOT', text: 'Спрос, конкуренция, порог входа, тренды и возможности' },
    { icon: '💡', title: 'Инсайты и риски', text: 'Главные выводы под вашу цель' },
    { icon: '✅', title: 'План действий и метрики', text: 'Шаги на неделю, месяц и квартал и что отслеживать' },
    { icon: '📄', title: 'Отчёт для скачивания', text: 'Полная версия — сохранить в PDF или распечатать' }
  ];

  const paidPlans = () => CONFIG.PLANS.filter((p) => !p.bonus);
  // Оплата через автора: сервер есть, а демо-оплата выключена (Stars подключим позже — plan.md, раздел 4)
  const viaAuthor = () => !!(Store.state.server && !API.info.demoPayments);

  /* ---------- Заявка на «Глубокий аудит» (с сервером) ----------
   * Задача (обязательно, Validate.text от 10 букв), сроки (чипы), бюджет (необязательно).
   * Контакты и профиль компании сервер берёт из анкеты. Заявка → автору в Telegram (POST /api/audit).
   */
  const DEADLINES = ['Срочно', '2 недели', 'Месяц', 'Не важно'];
  function openAuditForm() {
    const p = Store.state.profile;
    const contact = [p.contactName, p.phone, p.company].filter(Boolean).join(' · ');
    UI.sheet(
      '<h2 class="sheet-title">🔬 ' + CONFIG.AUDIT.title + '</h2>' +
      '<p class="sheet-text">' + CONFIG.AUDIT.text + '</p>' +
      '<div class="block audit-task-block"><div class="label">Задача <span class="req">*</span></div>' +
        '<textarea class="input textarea audit-task" rows="4" maxlength="2000" placeholder="Например: хотим открыть вторую клинику — нужна оценка района, конкурентов и финмодель"></textarea>' +
        '<div class="field-err audit-err"></div></div>' +
      '<div class="block"><div class="label">Сроки <span class="hint">· необязательно</span></div>' +
        '<div class="chips audit-deadline">' + DEADLINES.map((d) => '<button class="chip tap" data-dl="' + d + '" type="button">' + d + '</button>').join('') + '</div></div>' +
      '<div class="block"><div class="label">Бюджет <span class="hint">· необязательно</span></div>' +
        '<input class="input audit-budget" maxlength="100" placeholder="Например: до 50 000 ₽"></div>' +
      '<div class="hint">' + (contact ? 'Контакты для связи: ' + UI.esc(contact) : 'Автор ответит вам в Telegram') + '</div>' +
      '<button class="btn btn-primary btn-block tap audit-send" type="button">Отправить заявку</button>',
      {
        onMount(body) {
          let deadline = '';
          const task = body.querySelector('.audit-task');
          const err = body.querySelector('.audit-err');
          const sendBtn = body.querySelector('.audit-send');
          body.querySelector('.audit-deadline').onclick = (e) => {
            const c = e.target.closest('[data-dl]');
            if (!c) return;
            TG.haptic.select();
            deadline = deadline === c.dataset.dl ? '' : c.dataset.dl;
            body.querySelectorAll('[data-dl]').forEach((x) => x.classList.toggle('selected', x.dataset.dl === deadline));
          };
          const blk = body.querySelector('.audit-task-block');
          task.oninput = () => { err.textContent = ''; blk.classList.remove('has-err'); };
          sendBtn.onclick = async () => {
            const msg = Validate.text(task.value, 10);
            if (msg) { err.textContent = msg; blk.classList.add('has-err'); TG.haptic.error(); return; }
            sendBtn.disabled = true;
            try {
              await API.post('/audit', { task: task.value.trim(), deadline, budget: body.querySelector('.audit-budget').value.trim() });
              TG.haptic.success();
              UI.closeSheet();
              UI.toast('✅ Заявка отправлена — автор свяжется с вами');
            } catch (e) {
              TG.haptic.error();
              UI.toast(e.message);
              sendBtn.disabled = false;
            }
          };
        }
      }
    );
  }

  Router.register('payment', {
    render() {
      const s = Store.state;
      const sel = (paidPlans().find((p) => p.best) || paidPlans()[0]).id;
      const bonusPlan = CONFIG.PLANS.find((p) => p.bonus);

      // Карточка бесплатного дня
      const bonusCard = bonusPlan
        ? '<div class="plan plan-bonus card' + (s.bonusClaimed ? ' plan-used' : '') + '">' +
            '<div class="plan-top"><span class="plan-days">🎁</span>' +
              '<span class="plan-main"><span class="plan-title">' + bonusPlan.title + '</span>' +
              '<span class="hint">' + (s.bonusClaimed ? 'Уже получен' : bonusPlan.note) + '</span></span>' +
              '<span class="plan-price">' + (s.bonusClaimed ? '✅' : '0 ⭐') + '</span></div>' +
            (s.bonusClaimed ? '' : '<button class="btn btn-primary btn-block tap" data-act="subscribe" type="button">Подписаться на @' + UI.esc(CONFIG.BOT_USERNAME) + ' и получить</button>') +
          '</div>'
        : '';

      return '<div class="page">' +
        '<h1 class="title">Пакеты</h1>' +
        (Store.hasAccess() ? '<div class="promo-done">✅ Полный доступ действует ' + Screens.accessUntilText() + '</div>' : '') +

        // «Полный доступ»
        '<div class="tier card">' +
          '<div class="tier-head"><span class="tier-name">Полный доступ</span><span class="tier-badge">Все функции</span></div>' +
          '<div class="hint">Все функции приложения на выбранный срок: до ' + CONFIG.REPORTS_PER_DAY + ' исследований в день, новости, рынок, SWOT, план действий и скачивание отчётов.</div>' +
        '</div>' +
        bonusCard +
        '<div class="plans">' +
        paidPlans().map((p) =>
          '<button class="plan card tap' + (p.id === sel ? ' selected' : '') + '" data-plan="' + p.id + '" type="button">' +
            (p.best ? '<span class="pack-ribbon">Выгодно ' + (p.save || '') + '</span>' : '') +
            '<span class="plan-top"><span class="plan-days">' + p.days + '<small>' + UI.plural(p.days, 'день', 'дня', 'дней') + '</small></span>' +
            '<span class="plan-main"><span class="plan-title">' + p.title + '</span><span class="hint">' + p.note + '</span></span>' +
            '<span class="plan-price">⭐ ' + Screens.fmt(p.price) + (viaAuthor() ? '<small class="plan-soon">Скоро в Stars</small>' : '') + '</span></span>' +
          '</button>'
        ).join('') +
        '</div>' +

        // «Глубокий аудит»
        '<div class="audit card">' +
          '<div class="tier-head"><span class="tier-name">🔬 ' + CONFIG.AUDIT.title + '</span><span class="tier-badge tier-badge-dark">Индивидуально</span></div>' +
          '<div class="audit-text">' + CONFIG.AUDIT.text + '</div>' +
          '<div class="hint">⏱ ' + CONFIG.AUDIT.terms + '</div>' +
          '<button class="btn btn-secondary btn-block tap" data-act="audit" type="button">' + (Store.state.server ? 'Оставить заявку' : 'Обсудить с автором') + '</button>' +
        '</div>' +

        '<div class="section-title">Что входит в полный доступ</div>' +
        '<div class="list card">' +
        BENEFITS.map((b) =>
          '<div class="row"><span class="row-emoji">' + b.icon + '</span>' +
          '<span class="row-main"><span class="row-title wrap">' + b.title + '</span><span class="row-sub wrap">' + b.text + '</span></span></div>'
        ).join('') +
        '</div>' +
        (viaAuthor()
          ? '<div class="demo-note">Оплата в Telegram Stars скоро появится. Сейчас доступ можно купить через автора — он включит его вручную.</div>'
          : '<div class="demo-note">Демо-оплата: звёзды не списываются, доступ включается сразу</div>') +
      '</div>';
    },

    mount(el, params) {
      let plan = paidPlans().find((p) => p.best) || paidPlans()[0];
      let paying = false;
      const btnText = () => viaAuthor()
        ? 'Купить через автора · ' + (plan.short || plan.title)
        : 'Оплатить ⭐ ' + Screens.fmt(plan.price) + ' · ' + (plan.short || plan.title);

      TG.mainButton.show({
        text: btnText(),
        onClick: async () => {
          if (paying) return;
          if (viaAuthor()) {
            TG.haptic.tap();
            const text = 'Здравствуйте! Хочу купить «' + plan.title + '» (⭐ ' + Screens.fmt(plan.price) + '). Мой Telegram id: ' + TG.user().id;
            TG.openTelegramLink(CONFIG.SUPPORT_LINK + '?text=' + encodeURIComponent(text));
            return;
          }
          paying = true;
          const ok = await TG.confirm('Демо-оплата: полный доступ на ' + Screens.daysText(plan.days) + ' за ⭐ ' + Screens.fmt(plan.price) + '?');
          if (ok) {
            try {
              await Store.buyPlan(plan.id);
              TG.haptic.success();
              UI.toast('✅ Полный доступ активен ' + Screens.accessUntilText());
              Router.back();   // вернёт на «Подтверждение» (returnTo) или в Профиль/Главную
            } catch (e) { TG.haptic.error(); UI.toast(e.message); }
          }
          paying = false;
        }
      });

      el.addEventListener('click', async (e) => {
        if (e.target.closest('[data-act=subscribe]')) {
          TG.haptic.tap();
          const allowed = await TG.requestWriteAccess();
          if (!allowed) { UI.toast('Без подписки бесплатный день недоступен'); return; }
          try {
            if (await Store.claimBonus()) {
              TG.haptic.success();
              UI.toast('🎁 Полный доступ на 1 день активен');
            }
          } catch (err) { TG.haptic.error(); UI.toast(err.message); return; }
          if (params.returnTo === 'confirm') Router.back();   // сразу можно запускать исследование
          else Router.refresh();
          return;
        }
        if (e.target.closest('[data-act=audit]')) {
          TG.haptic.tap();
          if (Store.state.server) { openAuditForm(); return; }
          const p = Store.state.profile;
          const niche = p.nicheId ? Report.nicheTitle(p) : '';
          const text = 'Здравствуйте! Хочу обсудить глубокий аудит' + (niche ? ' ниши «' + niche + '»' : '') + '.';
          TG.openTelegramLink(CONFIG.SUPPORT_LINK + '?text=' + encodeURIComponent(text));
          return;
        }
        const b = e.target.closest('[data-plan]');
        if (!b) return;
        TG.haptic.select();
        plan = CONFIG.PLANS.find((p) => p.id === b.dataset.plan);
        el.querySelectorAll('[data-plan]').forEach((x) => x.classList.toggle('selected', x === b));
        TG.mainButton.update({ text: btnText() });
      });
    }
  });
})();
