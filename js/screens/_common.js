/*
 * screens/_common.js — то, что нужно нескольким экранам сразу.
 *
 * Режимы экранов анкеты (params.mode):
 *   'flow'    — обычный путь: Ниша → О бизнесе → Цель → Компания → Подтверждение (кнопка «Далее»)
 *   'edit'    — правка с экрана «Подтверждение» (кнопка «Сохранить», возврат назад)
 *   'profile' — правка «Моего бизнеса» из Профиля (сохраняет в профиль)
 */
window.Screens = (function () {

  // Какие данные редактирует экран: анкету исследования или копию профиля
  function ctx(params) {
    return params.mode === 'profile' ? Store.state.editBuf : Store.state.draft;
  }

  // Индикатор шагов анкеты (●●○○). В режимах правки не показываем.
  const TOTAL_STEPS = 4;   // Ниша → О бизнесе → Цель → Компания
  function steps(n, params) {
    if (params.mode && params.mode !== 'flow') return '';
    let html = '<div class="steps" aria-label="Шаг ' + n + ' из ' + TOTAL_STEPS + '">';
    for (let i = 1; i <= TOTAL_STEPS; i++) html += '<span class="' + (i <= n ? 'on' : '') + '"></span>';
    return html + '</div><div class="steps-label">Шаг ' + n + ' из ' + TOTAL_STEPS + '</div>';
  }

  // Цветной тег новости
  const TAG_CLASS = { 'Закон': 'law', 'Рынок': 'market', 'Спрос': 'demand', 'Конкуренты': 'comp', 'Технологии': 'tech' };
  function tagChip(t) { return '<span class="tag tag-' + (TAG_CLASS[t] || 'market') + '">' + t + '</span>'; }

  // Карточка новости в ленте (Главная, Новости). i — индекс в списке для data-news
  function newsCard(n, i) {
    return '<button class="news card tap" data-news="' + i + '" type="button">' +
      '<span class="news-top"><span class="news-niche">' + (n.nicheEmoji || '') + ' ' + UI.esc(n.nicheTitle || '') + '</span>' +
        '<span class="hint">' + (Store.isSaved(n) ? '🔖 ' : '') + UI.dateRel(n.date) + '</span></span>' +
      '<span class="news-title">' + UI.esc(n.title) + '</span>' +
      '<span class="news-meta">' + tagChip(n.tag) + '<span class="news-src">' + UI.esc(n.source) + '</span></span>' +
    '</button>';
  }

  // Шторка с подробностями новости (Отчёт, Главная, Новости). n — объект новости с полем date.
  // onSavedChange — вызывается после «Сохранить / Убрать из сохранённых» (чтобы перерисовать список)
  function openNews(n, onSavedChange) {
    const saveLabel = () => Store.isSaved(n) ? '🔖 Сохранено · убрать' : '🔖 Сохранить';
    UI.sheet(
      '<div class="news-top">' + tagChip(n.tag) + '<span class="hint">' + UI.dateShort(n.date) + '</span></div>' +
      (n.nicheTitle ? '<div class="hint">' + n.nicheEmoji + ' ' + UI.esc(n.nicheTitle) + '</div>' : '') +
      '<h2 class="sheet-title">' + UI.esc(n.title) + '</h2>' +
      '<div class="hint">' + UI.esc(n.source) + '</div>' +
      '<p class="sheet-text">' + UI.esc(n.summary) + '</p>' +
      '<div class="box box-accent"><div class="box-title">💡 Что это значит для бизнеса</div>' + UI.esc(n.forYou) + '</div>' +
      '<div class="box"><div class="box-title">👉 Что сделать</div>' + n.todo.map((t) => '<div class="todo">• ' + UI.esc(t) + '</div>').join('') + '</div>' +
      '<button class="btn btn-primary btn-block tap" data-save type="button">' + saveLabel() + '</button>' +
      (n.url ? '<button class="btn btn-secondary btn-block tap" data-src type="button">' + UI.icon('link', 20) + ' Открыть источник</button>' : '') +
      '<div class="hint center small-gap">Демо-пример новости для показа интерфейса</div>',
      {
        onMount(body) {
          const b = body.querySelector('[data-src]');
          if (b) b.onclick = () => TG.openLink(n.url);
          const sv = body.querySelector('[data-save]');
          sv.onclick = async () => {
            let saved;
            try { saved = await Store.toggleSaved(n); } catch (e) { UI.toast(e.message); return; }
            TG.haptic[saved ? 'success' : 'tap']();
            sv.textContent = saveLabel();
            UI.toast(saved ? 'Сохранено — Новости → «Сохранённые»' : 'Убрано из сохранённых');
            if (onSavedChange) onSavedChange(saved);
          };
        }
      }
    );
  }

  /* ---------- Быстрое исследование без анкеты ----------
   * «Исследовать мою нишу», «Обновить» в отчёте, «Повторить» в истории.
   * src — отчёт-образец (ниша и цель берутся из него), иначе — профиль и цель последнего отчёта.
   * Если чего-то не хватает (ниша, контакты, доступ) — ведём туда, где это исправить.
   */
  function contactsOk(c) {
    const planning = c.role === 'Планирую бизнес';
    return !Validate.fio(c.contactName) && !Validate.phone(c.phone) &&
      (planning && !c.inn && !c.company ? true : !Validate.inn(c.inn) && !Validate.company(c.company, c.inn));
  }
  function lastGoalId() {
    const r = Store.listReports()[0];
    return r ? r.goalId : '';
  }
  async function quickResearch(src) {
    const d = Store.startDraft();
    if (src) ['nicheId', 'sub', 'customNiche', 'goalId'].forEach((k) => { d[k] = src[k]; });
    d.goalId = d.goalId || lastGoalId() || 'understand';
    if (!d.nicheId) { Router.go('niche', { mode: 'flow' }); return; }          // профиль ещё пуст — обычная анкета
    if (!contactsOk(d) || !Store.hasAccess()) { Router.go('confirm'); return; } // там видно, что исправить / купить
    await startResearch(d);
  }

  // Запустить исследование и открыть «Генерацию». Ошибки сервера: нет доступа → Пакеты,
  // контакты не прошли проверку → Компания и контакты, остальное — сообщение. Возвращает true при успехе.
  async function startResearch(draft) {
    let rec;
    try {
      rec = await Store.createReport(draft);
    } catch (e) {
      TG.haptic.error();
      UI.toast(e.message);
      if (e.code === 'no_access') Router.go('payment', { returnTo: 'confirm' });
      else if (e.code === 'bad_contacts') Router.go('company', { mode: 'edit' });
      return false;
    }
    TG.haptic.success();
    // Под экраном генерации в истории оставляем только главную
    Router.go('generating', { id: rec.id }, { base: [{ name: 'home' }] });
    return true;
  }
  // Еженедельная сводка в бот: вкл/выкл (только с сервером). Для включения бот должен иметь право писать
  async function toggleDigest() {
    const on = !Store.state.digest;
    TG.haptic.tap();
    if (on && !(await TG.requestWriteAccess())) { UI.toast('Разрешите боту писать вам — туда придёт сводка'); return false; }
    try {
      await Store.setDigest(on);
    } catch (e) {
      TG.haptic.error();
      UI.toast(e.message);
      return false;
    }
    TG.haptic.success();
    UI.toast(!on ? 'Сводка выключена'
      : Store.hasAccess() ? '📬 Сводка включена — по понедельникам в бот' : '📬 Сводка включена — придёт при активном полном доступе');
    return true;
  }

  // Подпись для кнопки «Исследовать мою нишу»: «🦷 Стоматология · 🎯 Найти клиентов»
  function myNicheLine() {
    const p = Store.state.profile;
    if (!p.nicheId) return '';
    const g = DATA.goal(lastGoalId() || 'understand');
    return Report.nicheEmoji(p) + ' ' + Report.nicheTitle(p) + ' · ' + g.emoji + ' ' + g.title;
  }

  /* ---------- Подсказки «?» ----------
   * <button class="qmark" data-hint="swot">?</button> в любом месте → шторка с объяснением (обработчик в app.js)
   */
  const HINTS = {
    swot: ['SWOT-анализ', 'Четыре стороны вашей ситуации: сильные стороны (что у вас получается), слабые (что мешает), возможности (что даёт рынок) и угрозы (что может навредить). Помогает понять, на чём строить стратегию и что закрыть в первую очередь.'],
    metrics: ['Показатели ниши', 'Быстрая оценка рынка: растёт ли спрос, насколько высокая конкуренция, сложно ли войти и какая обычно маржинальность. Зелёный — благоприятно, жёлтый — нейтрально, красный — сложно.'],
    kpi: ['Что отслеживать', 'Метрики под вашу цель. Записывайте их раз в неделю или месяц — так видно, работают ли шаги из плана.'],
    trends: ['Тренды и возможности', 'Тренды — что меняется в нише прямо сейчас. Возможности — как на этих изменениях заработать или сэкономить.'],
    inn: ['Зачем ИНН', 'По ИНН мы подбираем данные именно для вашей компании и проверяем, что она действует. ИНН — 10 цифр у организации и 12 у ИП. Он есть в выписке ЕГРЮЛ/ЕГРИП и в любом счёте вашей компании.']
  };
  function hintBtn(key) { return '<button class="qmark tap" data-hint="' + key + '" type="button" aria-label="Что это?">?</button>'; }
  function showHint(key) {
    const h = HINTS[key];
    if (!h) return;
    UI.sheet('<h2 class="sheet-title">' + h[0] + '</h2><p class="sheet-text">' + h[1] + '</p>' +
      '<button class="btn btn-secondary btn-block tap" data-close type="button">Понятно</button>',
      { onMount(body) { body.querySelector('[data-close]').onclick = () => UI.closeSheet(); } });
  }

  // Проверка ИНН по контрольным числам: 10 цифр — организация, 12 — ИП/физлицо
  function innValid(inn) {
    const s = String(inn || '');
    if (!/^\d{10}$|^\d{12}$/.test(s)) return false;
    const d = s.split('').map(Number);
    const check = (coef) => coef.reduce((sum, k, i) => sum + k * d[i], 0) % 11 % 10;
    if (s.length === 10) return check([2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[9];
    return check([7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[10] && check([3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[11];
  }

  // Настроить главную кнопку экрана анкеты: «Далее» или «Сохранить»
  function formButton(params, isValid, nextScreen) {
    const editing = params.mode === 'edit' || params.mode === 'profile';
    const cfg = {
      text: editing ? 'Сохранить' : 'Далее',
      disabled: !isValid(),
      onClick: async () => {
        if (!isValid()) return;
        try {
          if (params.mode === 'profile') {
            await Store.saveProfile(Store.state.editBuf);
            UI.toast('Сохранено');
          }
          // Последний шаг анкеты (Компания) — сразу запоминаем пользователя, чтобы обращаться по имени
          if (params.mode === 'edit' || nextScreen === 'confirm') await Store.saveProfile(Store.state.draft);
        } catch (e) { UI.toast(e.message); return; }
        if (editing) Router.back();
        else Router.go(nextScreen, { mode: 'flow' });
      }
    };
    TG.mainButton.show(cfg);
    return () => TG.mainButton.update({ disabled: !isValid() });   // вызвать после каждого изменения
  }

  // Подготовить копию профиля для режима 'profile'
  function startProfileEdit() {
    Store.state.editBuf = Object.assign({ competitors: [], sites: [] }, JSON.parse(JSON.stringify(Store.state.profile)));
  }

  // Короткое описание бизнеса одной строкой
  function aboutLine(p) {
    const geo = p.geo === 'Мой город' && p.city ? p.city : p.geo;
    return [p.role, p.clients, p.size, geo].filter(Boolean).join(' · ');
  }

  // Имя из ФИО для обращения: «Иванов Константин Петрович» → «Константин».
  // 3+ слова — второе (Фамилия Имя Отчество); 1 слово — оно само;
  // 2 слова — имя то, что меньше похоже на фамилию («Иванов Константин» и «Константин Иванов» → Константин).
  function surnameScore(word) {
    if (/(ов|ев|ёв|ова|ева|ёва|ский|цкий|ская|цкая|дзе|швили|ян|енко|ко|ук|юк|их|ых)$/i.test(word)) return 2;   // почти точно фамилия
    if (/(ин|ына|ина|ын)$/i.test(word)) return 1;   // может быть и фамилией (Ильин), и именем (Константин)
    return 0;
  }
  function firstNameFromFio(fio) {
    const w = String(fio || '').trim().split(/\s+/).filter(Boolean);
    if (!w.length) return '';
    if (w.length >= 3) return w[1];
    if (w.length === 2) return surnameScore(w[0]) > surnameScore(w[1]) ? w[1] : surnameScore(w[1]) > surnameScore(w[0]) ? w[0] : w[1];
    return w[0];
  }

  // Как обращаться к пользователю: имя из ФИО в профиле, иначе имя из Telegram
  function displayName() {
    return firstNameFromFio(Store.state.profile.contactName) || TG.user().first_name;
  }

  function fmt(n) { return Number(n).toLocaleString('ru-RU'); }

  // «до 5 декабря» / «до 14:30» (если сегодня) — когда заканчивается полный доступ
  function accessUntilText() {
    const until = new Date(Store.state.accessUntil);
    const sameDay = until.toDateString() === new Date().toDateString();
    return 'до ' + (sameDay ? until.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : UI.dateShort(until));
  }

  function daysText(n) { return n + ' ' + UI.plural(n, 'день', 'дня', 'дней'); }

  return { ctx, steps, tagChip, newsCard, openNews, contactsOk, quickResearch, startResearch, toggleDigest, lastGoalId, myNicheLine, hintBtn, showHint, innValid, formButton, startProfileEdit, aboutLine, fmt, accessUntilText, daysText, firstNameFromFio, displayName };
})();
