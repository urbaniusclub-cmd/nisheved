/*
 * screens/profile.js — «Профиль».
 * Аватар и имя из Telegram, «Мой бизнес» и «Компания и контакты» (правка → экраны анкеты в режиме 'profile'),
 * баланс и покупка, поддержка, конфиденциальность, сброс данных.
 */
/* ---------- Реферальная ссылка ----------
 * Ссылка с id пользователя: t.me/<бот>?start=ref_<id> (или t.me/<бот>/<app>?startapp=ref_<id>,
 * если задан CONFIG.APP_SHORT_NAME). Пригласившего запоминает app.js → Store.setReferrer.
 * С сервером: друг открыл бота или приложение по ссылке и запустил первое исследование → пригласившему +1 день
 * (начисляет сервер, бот присылает уведомление). Без сервера награды не начисляются.
 */
function referralLink() {
  const id = TG.user().id || 'demo';
  return CONFIG.APP_SHORT_NAME
    ? 'https://t.me/' + CONFIG.BOT_USERNAME + '/' + CONFIG.APP_SHORT_NAME + '?startapp=ref_' + id
    : 'https://t.me/' + CONFIG.BOT_USERNAME + '?start=ref_' + id;
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
  // Запасной вариант для старых WebView
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } finally { ta.remove(); }
  return Promise.resolve();
}

function openReferral() {
  const link = referralLink();
  const text = 'Попробуй ' + CONFIG.APP_NAME + ' — быстрое и оперативное исследование ниши: свежие новости, инсайты и план действий. 1 день бесплатно за подписку на бота 🎁';
  UI.sheet(
    '<div class="ref-art">🤝</div>' +
    '<h2 class="sheet-title center">Порекомендуйте друзьям</h2>' +
    '<div class="ref-offer">🎁 1 рекомендация = 1 день полного доступа бесплатно</div>' +
    (Store.state.server ? '<div class="hint center">Приглашено: ' + Store.state.referrals.invited + ' · получено дней: ' + Store.state.referrals.credited + '</div>' : '') +
    '<p class="sheet-text center">Поделитесь личной ссылкой с коллегами и знакомыми предпринимателями</p>' +
    '<div class="ref-link">' + UI.esc(link) + '</div>' +
    '<button class="btn btn-primary btn-block tap" data-ref="send" type="button">' + UI.icon('share', 20) + ' Отправить друзьям</button>' +
    '<button class="btn btn-secondary btn-block tap" data-ref="copy" type="button">' + UI.icon('link', 20) + ' Скопировать ссылку</button>',
    {
      onMount(body) {
        body.querySelector('[data-ref=send]').onclick = () => {
          TG.haptic.tap();
          const share = 'https://t.me/share/url?url=' + encodeURIComponent(link) + '&text=' + encodeURIComponent(text);
          if (TG.inTelegram) TG.openTelegramLink(share);
          else if (navigator.share) navigator.share({ text: text, url: link }).catch(() => {});
          else TG.openLink(share);
        };
        body.querySelector('[data-ref=copy]').onclick = () => {
          copyText(link).then(() => { TG.haptic.success(); UI.toast('Ссылка скопирована'); })
            .catch(() => UI.toast('Не удалось скопировать — выделите ссылку вручную'));
        };
      }
    }
  );
}

Router.register('profile', {
  tab: true,
  render() {
    const u = TG.user();
    const p = Store.state.profile;
    const hasProfile = !!p.nicheId;
    const n = DATA.niche(p.nicheId);

    const row = (label, value, edit) =>
      '<button class="row tap" data-edit="' + edit + '" type="button">' +
        '<span class="row-main"><span class="row-sub">' + label + '</span><span class="row-title">' + UI.esc(value || 'Не указано') + '</span></span>' +
        '<span class="row-icon">' + UI.icon('chevron', 20) + '</span></button>';

    const business = hasProfile
      ? '<div class="list card">' +
          row('Ниша', (n ? n.emoji + ' ' : '🧩 ') + Report.nicheTitle(p), 'niche') +
          row('Вы', p.role, 'about') +
          row('Клиенты', p.clients, 'about') +
          row('Размер', p.size, 'about') +
          row('География', p.geo === 'Мой город' ? p.city : p.geo, 'about') +
          row('Конкуренты', (p.competitors || []).join(', '), 'about') +
        '</div>' +
        '<div class="section-title">Компания и контакты</div>' +
        '<div class="list card">' +
          row('Компания', p.company, 'company') +
          row('ИНН', p.inn, 'company') +
          row('ФИО и телефон', [p.contactName, p.phone].filter(Boolean).join(' · '), 'company') +
          row('Сайты', (p.sites || []).map((u) => u.replace(/^https?:\/\/(www\.)?/i, '')).join(', '), 'company') +
        '</div>'
      : '<div class="empty card"><div class="empty-art">🏢</div><div class="empty-title">Заполнится после первого исследования</div>' +
        '<button class="btn btn-secondary tap" data-act="fill" type="button">Заполнить сейчас</button></div>';

    const link = (act, ic, text, cls) =>
      '<button class="row tap ' + (cls || '') + '" data-act="' + act + '" type="button"><span class="row-ic">' + UI.icon(ic) + '</span>' +
      '<span class="row-main"><span class="row-title">' + text + '</span></span><span class="row-icon">' + UI.icon('chevron', 20) + '</span></button>';

    // Открытые задачи по всем готовым отчётам (для счётчика)
    const openTasks = Store.listReports().filter((r) => Store.isReady(r))
      .reduce((n, r) => n + Report.build(r).stepsTotal - r.done.length, 0);

    return '<div class="page">' +
      '<div class="profile-top">' + UI.avatar(Object.assign({}, u, { first_name: Screens.displayName() }), 84) +
        '<div class="profile-name">' + UI.esc(p.contactName || [u.first_name, u.last_name].filter(Boolean).join(' ')) + '</div>' +
        (u.username ? '<div class="hint">@' + UI.esc(u.username) + '</div>' : '') +
      '</div>' +
      '<div class="card balance">' +
        '<div><div class="hint">Полный доступ</div><div class="balance-n">' +
          (Store.hasAccess() ? '✅ Активен ' + Screens.accessUntilText() : 'Не активен') + '</div></div>' +
        '<button class="btn btn-primary btn-small tap" data-act="buy" type="button">' + (Store.hasAccess() ? 'Продлить' : 'Выбрать') + '</button>' +
      '</div>' +
      // Задачи, сохранённое, помощь
      '<div class="list card">' +
        '<button class="row tap" data-act="tasks" type="button"><span class="row-emoji">✅</span>' +
          '<span class="row-main"><span class="row-title">Мои задачи</span><span class="row-sub">Шаги планов из всех отчётов</span></span>' +
          (openTasks ? '<span class="count-badge">' + openTasks + '</span>' : '') +
          '<span class="row-icon">' + UI.icon('chevron', 20) + '</span></button>' +
        '<button class="row tap" data-act="saved" type="button"><span class="row-emoji">🔖</span>' +
          '<span class="row-main"><span class="row-title">Сохранённые новости</span></span>' +
          (Store.state.savedKeys.length ? '<span class="count-badge">' + Store.state.savedKeys.length + '</span>' : '') +
          '<span class="row-icon">' + UI.icon('chevron', 20) + '</span></button>' +
        '<button class="row tap" data-act="help" type="button"><span class="row-emoji">❓</span>' +
          '<span class="row-main"><span class="row-title">Помощь</span><span class="row-sub">Ответы на частые вопросы</span></span>' +
          '<span class="row-icon">' + UI.icon('chevron', 20) + '</span></button>' +
      '</div>' +
      '<div class="section-title">Мой бизнес</div>' + business +
      // Еженедельная сводка в бот (только с сервером)
      (Store.state.server
        ? '<div class="list card"><button class="row tap" data-act="digest" type="button"><span class="row-emoji">📬</span>' +
            '<span class="row-main"><span class="row-title">Еженедельная сводка</span><span class="row-sub">Главное по нише — в бот по понедельникам</span></span>' +
            '<span class="switch' + (Store.state.digest ? ' on' : '') + '" aria-hidden="true"><i></i></span></button></div>'
        : '') +
      '<div class="list card">' +
        link('support', 'support', 'Поддержка') +
        '<button class="row tap" data-act="refer" type="button"><span class="row-ic">' + UI.icon('share') + '</span>' +
          '<span class="row-main"><span class="row-title">Порекомендовать друзьям</span>' +
          '<span class="row-sub">1 рекомендация = 1 день полного доступа бесплатно' +
          (Store.state.server && Store.state.referrals.invited ? ' · приглашено: ' + Store.state.referrals.invited : '') + '</span></span>' +
          '<span class="row-icon">' + UI.icon('chevron', 20) + '</span></button>' +
        link('privacy', 'shield', 'Конфиденциальность') +
        link('reset', 'trash', 'Очистить данные', 'danger') +
      '</div>' +
      '<div class="hint center">' + CONFIG.APP_NAME + ' · версия 2.0' + (Store.state.ai ? '' : ' (демо-отчёты)') + '</div>' +
    '</div>';
  },

  mount(el) {
    el.addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-edit]');
      if (ed) { TG.haptic.tap(); Screens.startProfileEdit(); Router.go(ed.dataset.edit, { mode: 'profile' }); return; }
      const a = e.target.closest('[data-act]');
      if (!a) return;
      TG.haptic.tap();
      switch (a.dataset.act) {
        case 'fill': Screens.startProfileEdit(); Router.go('niche', { mode: 'profile' }); break;
        case 'buy': Router.go('payment'); break;
        case 'tasks': Router.go('tasks'); break;
        case 'help': Router.go('help'); break;
        case 'saved': Router.tab('news', { filter: 'saved' }); break;
        case 'support': TG.openTelegramLink(CONFIG.SUPPORT_LINK); break;
        case 'refer': openReferral(); break;
        case 'digest': Screens.toggleDigest().then(() => Router.refresh()); break;
        case 'privacy':
          TG.alert(Store.state.server
            ? 'Мы храним только то, что вы указали в анкете, ваши отчёты и сохранённые новости — на защищённом сервере приложения. Доступ к ним есть только у вас и у автора сервиса. Данные не передаются третьим лицам; для подготовки отчёта профиль бизнеса без телефона передаётся AI-модели.'
            : 'Мы храним только то, что вы указали в анкете, и ваши отчёты — в защищённом хранилище Telegram. Данные не передаются третьим лицам.');
          break;
        case 'reset':
          if (await TG.confirm('Удалить профиль, отчёты и сохранённые новости? Это нельзя отменить.')) {
            try { await Store.resetAll(); } catch (e) { UI.toast(e.message); break; }
            UI.toast('Данные очищены');
            Router.go('welcome', {}, { base: [] });   // как при первом запуске
          }
          break;
      }
    });
  }
});
