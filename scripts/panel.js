(() => {
  'use strict';
  const cleaners = Object.create(null);

  function dateFilter(day, mode, last = day) {
    const start = day.getTime();
    if (mode === 'before') return date => date.getTime() < start;
    if (mode !== 'on' && mode !== 'between') throw new Error('Invalid date mode');
    const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getTime();
    return date => date.getTime() >= start && date.getTime() < end;
  }

  function setupCalendar($, locale) {
    const input = $('date');
    const calendar = $('calendar');
    const grid = $('calendar-days');
    const previous = $('previous-month');
    const next = $('next-month');
    const monthLabel = $('calendar-month');
    const toggle = $('calendar-toggle');
    const heading = new Intl.DateTimeFormat(locale, {month:'long', year:'numeric'});
    const dayLabel = new Intl.DateTimeFormat(locale, {dateStyle:'full'});
    const weekday = new Intl.DateTimeFormat(locale, {weekday:'short'});
    const dateKey = date => [date.getFullYear(), date.getMonth()+1, date.getDate()]
      .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
    let month;

    for (let day=5; day<12; day++) {
      const label = document.createElement('span');
      label.textContent = weekday.format(new Date(2026, 0, day));
      $('calendar-weekdays').appendChild(label);
    }

    function render(focusKey) {
      const year = month.getFullYear();
      const number = month.getMonth();
      const offset = (month.getDay()+6)%7;
      const last = new Date(year, number+1, 0).getDate();
      monthLabel.textContent = heading.format(month);
      previous.disabled = year<=100 && number===0;
      next.disabled = dateKey(new Date(year, number+1, 1))>input.dataset.max;
      grid.replaceChildren();
      for (let i=0; i<offset; i++) grid.appendChild(document.createElement('span'));
      for (let day=1; day<=last; day++) {
        const date = new Date(year, number, day);
        const key = dateKey(date);
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.date = key;
        button.textContent = String(day);
        button.disabled = key>input.dataset.max;
        button.setAttribute('aria-label', dayLabel.format(date));
        button.setAttribute('aria-pressed', String(key===input.value));
        grid.appendChild(button);
      }
      if (focusKey) grid.querySelector('[data-date="'+focusKey+'"]:enabled')?.focus({preventScroll:true});
    }

    function setOpen(open) {
      calendar.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (!open) return;
      const key = /^\d{4}-\d{2}-\d{2}$/.test(input.value) && input.value<=input.dataset.max
        ? input.value : input.dataset.max;
      const [year, number] = key.split('-').map(Number);
      month = new Date(year>=100 ? year : Number(input.dataset.max.slice(0,4)), number>=1 && number<=12 ? number-1 : 0, 1);
      render(key);
      if (!grid.contains(calendar.getRootNode().activeElement)) grid.querySelector('button:enabled')?.focus({preventScroll:true});
    }

    toggle.onclick = () => setOpen(calendar.hidden);
    previous.onclick = () => {
      month = new Date(month.getFullYear(), month.getMonth()-1, 1);
      render();
    };
    next.onclick = () => {
      month = new Date(month.getFullYear(), month.getMonth()+1, 1);
      render();
    };
    grid.onclick = event => {
      const key = event.target.dataset.date;
      if (!key || input.disabled || event.target.disabled) return;
      input.value = key;
      setOpen(false);
      toggle.focus({preventScroll:true});
      input.dispatchEvent(new Event('change', {bubbles:true}));
    };
    const dismiss = event => {
      if (event.key !== 'Escape' || calendar.hidden) return;
      event.stopPropagation();
      setOpen(false);
      toggle.focus({preventScroll:true});
    };
    $('date-control').onkeydown = calendar.onkeydown = dismiss;
    return {
      close: () => setOpen(false),
      busy(busy) {
        input.disabled = busy;
        toggle.disabled = busy;
        if (busy) setOpen(false);
      }
    };
  }

  const reports = new Map();

  function createPanel({ id, locale, type, font, workspace }) {
    const t = ChatGPTCleanerStrings.translator(locale);
    const chats = type === 'chats';
    const panel = document.createElement('section');
    panel.id = id;
    panel.lang = locale;
    panel.setAttribute('aria-label', t(type));
    const root = panel.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host { all: initial; display: flex; flex-direction: column; min-height: 0; color: var(--theme-text, #e9f5ef); font: ${font}; }
        :host([hidden]) { display: none; }
        * { box-sizing: border-box; }
        .surface { position: relative; display: flex; flex-direction: column; min-height: 0; padding: 8px 12px; color-scheme: var(--theme-scheme, dark); }
        .surface > :not(#preview, .chat-picker) { flex-shrink: 0; }
        header, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .actions > *, .actions button { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
        .actions button, .confirm button { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        header { justify-content: space-between; }
        .export-control { display: inline-flex; position: relative; }
        .export-control:hover .export-tooltip, .export-control:focus-within .export-tooltip { display: block; }
        #export-control[data-exported] #export-tooltip { display: none; }
        .export-control button:disabled { pointer-events: none; }
        #delete-tooltip { left: 0; right: auto; }
        .export-tooltip { position: absolute; bottom: calc(100% + 6px); right: 0; z-index: 10; pointer-events: none; display: none;
          width: max-content; max-width: min(230px, calc(100vw - 16px));
          padding: 7px 10px; border: 1px solid var(--theme-border, #57766a); border-radius: 8px;
          color: var(--theme-text, #e9f5ef); background: var(--theme-raised, #20382e); box-shadow: 0 4px 12px #0006;
          white-space: normal; overflow-wrap: anywhere; }
        p { margin: 8px 0; color: var(--theme-muted, #bad0c5); }
        #scan-settings > .description { block-size: calc(3lh + 8px); margin: 0 0 10px; overflow: auto; scrollbar-gutter: stable; }
        .surface { --chat-warning-gap: 8px; }
        .chat-warning { margin-top: var(--chat-warning-gap); }
        .theme-icon { display: inline-block; width: 16px; height: 16px; vertical-align: -.15em; color: var(--theme-accent, #8aebc1); overflow: visible; }
        .surface > .actions > .chat-types-space { min-block-size: 1lh; }
        .settings { align-items: end; }
        .settings input, .settings select, .settings button { height: 37px; line-height: 20px; }
        .surface > .actions { min-height: 39px; margin-top: 10px; padding-top: 10px; } .surface > .actions > button, .surface > .actions > .export-control { flex: 1 1 0; } .surface > .actions > .types { flex: 0 0 100%; } #close-results { position: relative; width: var(--cleaner-action-width, 132px); max-width: 100%; flex: 0 1 var(--cleaner-action-width, 132px); height: 37px; display: grid; place-items: center; } .surface > .actions > .export-control > button { width: 100%; }
        .surface > .actions > button, .surface > .actions > .export-control > button {
          height: 37px; line-height: 20px; }
        .surface > .file-actions { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); align-items: stretch; }
        .file-actions > .export-control > button { height: 100%; }
        .file-actions > .types { grid-column: 1 / -1; }
        .file-actions > button, .file-actions > .export-control > button { height: 37px; }
        .results .chat-picker { grid-column: 1 / -1; margin: 0; }
        .settings { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(122px, 100%), 1fr));
          gap: 8px; margin: 0 0 6px; }
        .date-control { display: flex; flex-direction: column; justify-content: space-between; gap: 4px; min-width: 0; }
        .date-control input:disabled { opacity: .48; }
        .date-control[hidden] { display: none; }
        .date-entry { display: flex; gap: 4px; }
        .date-entry input { pointer-events: none; user-select: none; } .date-entry button { flex-shrink: 0; }
        .settings > label:first-child { min-width: min(100%, 165px); } .settings label { line-height: 23.2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .settings label > span { overflow: hidden; text-overflow: ellipsis; }
        .settings { grid-template-columns: repeat(auto-fit, minmax(min(165px, 100%), 1fr)); }
        .calendar { margin-bottom: 10px; padding: 8px; }
        .calendar header { flex-wrap: nowrap; margin-bottom: 6px; }
        .calendar-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; text-align: center; }
        .calendar-grid button { min-width: 0; padding: 5px 0; }
        .calendar-grid button[aria-pressed="true"] { background: var(--theme-accent, #8aebc1); color: var(--theme-on-accent, #10251b); }
        .calendar-weekdays { margin-bottom: 4px; color: var(--theme-muted, #bad0c5); font-size: 14px; overflow-wrap: anywhere; }
        label { display: flex; flex-direction: column; justify-content: space-between; gap: 4px;
          min-width: 0; overflow-wrap: anywhere; }
        .types { display: flex; align-items: center; gap: 10px; margin: 0;
          padding: 0; border: 0; min-width: 0; }
        .types input { padding: 0; }
        .types label { flex-direction: row; align-items: center; gap: 6px; }
        .types input { width: auto; margin: 0; accent-color: var(--theme-accent, #8aebc1); }
        input, select, button { font: inherit; border: 1px solid var(--theme-border, #57766a); border-radius: 8px;
          padding: 7px 9px; color: inherit; background: var(--theme-raised, #243c33); }
        input, select { min-width: 0; width: 100%; }
        button { cursor: pointer; }
        button:disabled { opacity: .48; cursor: default; }
        button:hover:enabled { filter: brightness(1.16); }
        :focus-visible { outline: 2px solid var(--theme-accent, #8aebc1); outline-offset: 2px; }
        #analyze { background: var(--theme-accent, #8aebc1); color: var(--analyze-text, var(--theme-on-accent, #10251b)); border-color: var(--theme-accent, #8aebc1); font-weight: 650; }
        #analyze:disabled { opacity: 1; color: var(--analyze-text, var(--theme-muted, #bad0c5));
          background: var(--analyze-disabled-bg, var(--theme-raised, #243c33)); border-color: var(--theme-border, #57766a); }
        #delete { background: #67342f; border-color: #b5756e; color: #fff2ed; }
        .date-fields, .feedback { box-shadow: inset 0 0 0 .5px var(--theme-border, #57766a), inset 2px 3px 0 #0009, inset -2px -2px 0 #fff4; padding: 10px; border-radius: 8px; background: var(--theme-page, #101f1a); }
        .feedback { margin: 12px 0; }
        .feedback > #status { block-size: 1lh; overflow: auto; margin-bottom: 4px; }
        #status { position: relative; min-width: 0; color: var(--theme-text, #d7e8e0); overflow-wrap: anywhere; }
        .progress { block-size: 24px; display: flex; align-items: center; justify-content: center; padding: 2px 8px; position: relative; direction: ltr; width: 100%; min-height: 20px;
          overflow: hidden; border-radius: 5px; background: var(--theme-raised, #243c33); outline: 1px solid var(--theme-border, #57766a); }
        .progress.idle .progress-fill, .progress.idle .progress-label { visibility: hidden; }
        .progress-fill { position: absolute; inset: 0;
          background: repeating-linear-gradient(to right, transparent 0 calc(5% - 1px), #0005 calc(5% - 1px) 5%),
            linear-gradient(to bottom, var(--theme-progress-edge, #277657),
            var(--theme-progress-center, #9ff4cf) 50%, var(--theme-progress-edge, #277657));
          clip-path: inset(0 calc(100% - var(--fill, 0%)) 0 0); }
        .progress-label { position: relative; display: block; text-align: center; line-height: 20px;
          color: white; font-weight: 700; text-shadow: 0 1px 2px #000, 0 0 3px #000; }
        .confirm { position: fixed; inset: auto; margin: 0; left: var(--confirm-x); top: var(--confirm-y);
          transform: translate(-50%, -50%); width: min(360px, calc(var(--confirm-width) - 24px)); max-width: none; padding: 14px;
          border: 1px solid var(--theme-border, #57766a); border-radius: 12px; color: inherit; background: var(--theme-surface, #14251f); }
        .confirm::backdrop { background: transparent; }
        .surface:has(.confirm[open])::after { content: ""; position: absolute; inset: 0; background: #08120e99; border-radius: 8px; pointer-events: none; }
        .confirm p { color: inherit; }
        .confirm .actions { margin-top: 8px; }
        #confirm-submit { background: #67342f; border-color: #b5756e; color: #fff2ed; }
        .feedback[data-state="error"] #status { color: var(--theme-error, #ffbfb0); }
        .feedback[data-state="stopped"] #status { color: var(--theme-stopped, #e9d4a4); }
        #scan-report { margin-inline-start: auto; padding-inline-end: 6px; }
        #scan-report:has(#summary:empty) { display: none; }
        #scan-report { justify-self: start; }
        #result-count { cursor: help; }
        #analyze-tooltip { left: 0; right: auto; }
        #scan-report .export-tooltip { top: calc(100% + 6px); bottom: auto; right: 0; left: auto; }
        #preview { --result-height: 28px;
          display: grid; grid-template-columns: minmax(0, 1fr);
          margin-top: 5px; min-height: 0;
          max-height: calc(30 * var(--result-height));
          overflow-y: auto; overflow-x: hidden; scrollbar-color: var(--theme-accent, #8aebc1) var(--theme-raised, #243c33); scrollbar-width: thin;
          align-content: start; overflow-wrap: anywhere; font-size: 14px; }
        #summary:empty, #preview:empty { display: none; }
        .row { height: var(--result-height); line-height: 21px; border-bottom: 1px solid var(--theme-border, #ffffff26); overflow-wrap: anywhere; }
        #preview > .row { background: var(--theme-surface, #14251f); }
        #preview > :nth-child(odd of .row) { background: var(--theme-raised, #243c33); }
        .result-day { display: flex; align-items: center; gap: 8px; margin: 4px 6px 0;
          color: var(--theme-muted, #bad0c5); font-weight: 600; }
        .result-day::before, .result-day::after { content: ""; flex: 1; border-top: 1px solid var(--theme-border, #46675a); }
        #preview .row:not(label), .chat-choice > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .chat-picker { margin-top: 6px; display: flex; flex-direction: column; min-height: 0; max-height: 50dvh; }
        @media (min-width: 921px) {
          .chat-picker { position: fixed; inset: 0 calc(var(--cleaner-pane-width) + 8px) auto auto; width: var(--cleaner-pane-width);
            margin: 0 !important; max-height: 100dvh; padding: 10px; border: 1px solid var(--theme-border, #57766a);
            border-radius: 12px; background: var(--theme-surface, #14251f); }
        }
        .chat-picker { display: var(--results-display, none); }
        .chat-picker[hidden], .chat-picker[data-dismissed] { display: none; }
        .result-footer { position: relative; margin-top: 10px; } .result-footer-controls { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-right: var(--results-right-inset, 0px); }
        .result-search { padding-inline-start: 8px; display: flex; flex: 0 1 var(--search-width, 50%); min-width: 0; flex-direction: row; align-items: center; justify-content: flex-start; gap: 8px; }
        .utility-icon { flex: none; width: 16px; height: 16px; color: var(--theme-accent, #8aebc1); }
        #preview > .row[hidden] { display: none; }
        .scan-total-row { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); grid-template-rows: repeat(2, minmax(0, 1fr)); block-size: max(2lh, 37px); overflow: clip; align-items: center; column-gap: 8px; margin-top: 8px; } #scan-total { grid-area: 1 / 1; min-width: 0; max-block-size: 1lh; overflow: auto; overflow-wrap: anywhere; scrollbar-width: thin; } .footer-action { grid-area: 1 / 2 / 3; inline-size: var(--cleaner-action-width, 132px); block-size: 37px; display: flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap; }
        #open-html { border: 1px solid var(--theme-border, #57766a); border-radius: 8px; color: inherit; background: var(--theme-raised, #243c33); text-decoration: none; white-space: nowrap; }
        #open-html:hover { filter: brightness(1.16); }
        #show-html[hidden], #open-html[hidden] { display: none; }
        .scan-total-row:has(#show-html:not([hidden])) #reopen-results:disabled { visibility: hidden; }
        .scan-total-row:has(#show-html:not([hidden])) #open-html { grid-column: 3; justify-self: end; max-inline-size: 100%; }
        .scan-total-row:has(#show-zip:not([hidden]), #reopen-results:enabled) #show-html { grid-column: 1; justify-self: end; max-inline-size: 100%; }
        .scan-total-row:has(#show-html:not([hidden])):has(#show-zip:not([hidden]), #reopen-results:enabled) :is(#scan-total, .download-row) { padding-inline-end: min(132px, 50%); }
        .surface:not(:has(.chat-picker:not([hidden]))) #reopen-results, .surface:has(#show-zip:not([hidden])) #reopen-results { visibility: hidden; }
        .chat-picker > :not(#preview) { flex-shrink: 0; } .chat-picker #preview { margin-top: 0; flex: 0 1 auto; }
        .chat-choice { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start;
          gap: 8px; padding: 0 6px; cursor: pointer; overflow-wrap: anywhere; }
        .chat-choice input { width: auto; margin: 1px 0 0; accent-color: var(--theme-accent, #8aebc1); }
        #preview .chat-choice { align-items: center; }
        #preview .chat-choice input { margin: 0; }
        #preview > .chat-choice:focus-within { background: var(--theme-hover, #345b49); }
        .file-choice, .file-columns { display: grid; grid-template-columns: 16px minmax(0, 1fr) minmax(0, 11em) 5.5em; gap: 8px; }
        .file-columns { block-size: 24px; align-items: center; padding: 1px 6px; font-size: 14px; font-weight: 650; }
        .file-columns:not(.chat-columns) > [role="row"] > :nth-child(4), .file-choice > :nth-child(4) { text-align: end; } .file-columns button { max-inline-size: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; background: transparent; border: 0; padding: 0; }
        .file-choice .file-size { text-align: end; font-variant-numeric: tabular-nums; }
        #preview:has(.file-choice, .chat-result), .file-columns, .chat-picker header:has(#size-summary) { scrollbar-gutter: stable; } .file-columns, .chat-picker header:has(#size-summary) { overflow-y: auto; }
        .chat-result, .chat-columns { grid-template-columns: 16px minmax(0, 12em) minmax(0, 89px) minmax(0, 1fr); }
        .chat-result > span:nth-of-type(-n+2) { font-variant-numeric: tabular-nums; }
        .download-row { grid-area: 2 / 1 / 3 / 4; min-width: 0; display: flex; align-items: center; gap: 6px; } .surface:has(.chat-picker:not([hidden]), #show-zip:not([hidden]), #show-html:not([hidden])) .download-row { grid-column-end: 2; } .download-info { min-width: 0; max-block-size: 1lh; overflow: auto; scrollbar-width: thin; overflow-wrap: anywhere; } .surface:not(:has(.chat-picker:not([hidden]), #show-zip:not([hidden]), #show-html:not([hidden]))) #scan-total { grid-column-end: 4; } #show-zip[hidden], #download-log:empty { display: none; }
        #download-log { max-block-size: 2lh; overflow: auto; margin: 4px 0 0; padding-inline-start: 24px; overflow-wrap: anywhere; }
        
        .file-size, #size-summary { color: var(--theme-muted, #bad0c5); }
        #result-count, #size-summary { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } #size-summary { text-align: end; padding-inline-end: 6px; } .chat-picker header:has(#size-summary) #scan-report { min-width: 0; margin: 0; padding: 0; text-align: center; }
        .chat-picker header:has(#size-summary) { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: center; }
        .chat-picker header:has(#size-summary) > .chat-choice { grid-template-columns: 16px minmax(0, 1fr); align-items: center; }
        #select-all { margin: 0; }
        .chat-picker header { block-size: 39px; flex-wrap: nowrap; flex-shrink: 0; padding: 3px 0; background: var(--theme-raised, #20382e); border-bottom: 1px solid var(--theme-border, #46675a); }
      </style>
      <div class="surface">
        <div id="scan-settings">
        <div class="description"><div><div>${t(chats ? 'chatsInfo' : type === 'trash' ? 'trashDates' : 'filesInfo')}</div>
          ${chats ? '<div class="chat-warning"><svg class="theme-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="m 7.90625 0.105469 c -0.527344 -0.027344 -1.039062 0.28125 -1.4375 0.96875 l -6.25 11.59375 c -0.535156 0.964843 0.046875 2.34375 1.09375 2.34375 h 13.15625 c 0.980469 0 1.902344 -1.160157 1.21875 -2.34375 l -6.3125 -11.53125 c -0.398438 -0.648438 -0.941406 -1.003907 -1.46875 -1.03125 z m 0.0625 3.9375 c 0.542969 -0.019531 1.046875 0.488281 1.03125 1.03125 v 3.9375 c 0.007812 0.527343 -0.472656 1 -1 1 s -1.007812 -0.472657 -1 -1 v -3.9375 c -0.007812 -0.46875 0.355469 -0.914063 0.8125 -1 c 0.050781 -0.015625 0.101562 -0.023438 0.15625 -0.03125 z m 0.03125 6.96875 c 0.550781 0 1 0.449219 1 1 s -0.449219 1 -1 1 s -1 -0.449219 -1 -1 s 0.449219 -1 1 -1 z m 0 0" fill="currentColor" stroke="currentColor" stroke-width=".35" stroke-linejoin="round"/></svg> ' + t('chatsWarning') + '</div>' : ''}
          </div>
        </div>
        <div class="date-fields">
        <div class="settings">

          <label><span>${t('dateMode')}</span><select id="date-mode">
            <option value="before">${t('cutoff')}</option>
            <option value="on">${t('onDate')}</option>
            <option value="between">${t('betweenDates')}</option>
            <option value="all">${t('allTime')}</option>
          </select></label>
          ${['', '-end'].map(suffix => `<div id="date-control${suffix}" class="date-control" ${suffix ? 'hidden' : ''}>
            <label id="date-label${suffix}" for="date${suffix}">${t(suffix ? 'endDate' : 'localDate')}</label>
            <div class="date-entry">
              <input id="date${suffix}" type="text" placeholder="YYYY-MM-DD" maxlength="10" readonly tabindex="-1" inert autocomplete="off" spellcheck="false">
              <button id="calendar-toggle${suffix}" type="button" aria-expanded="false" aria-controls="calendar${suffix}" aria-label="${t('calendar')}" aria-describedby="date-label${suffix}">▦</button>
            </div>
          </div>`).join('')}
        </div>
        ${['', '-end'].map(suffix => `<div id="calendar${suffix}" class="calendar" hidden>
          <header>
            <button id="previous-month${suffix}" type="button" aria-label="${t('previousMonth')}">‹</button>
            <strong id="calendar-month${suffix}" aria-live="polite"></strong>
            <button id="next-month${suffix}" type="button" aria-label="${t('nextMonth')}">›</button>
          </header>
          <div id="calendar-weekdays${suffix}" class="calendar-grid calendar-weekdays" aria-hidden="true"></div>
          <div id="calendar-days${suffix}" class="calendar-grid"></div>
        </div>`).join('')}
        </div>
        </div>
        <div class="actions${chats ? '' : ' file-actions'}">
          ${chats ? `<span class="export-control">
            <button id="analyze" type="button" aria-describedby="analyze-tooltip">${t('analyze')}</button>
            <span id="analyze-tooltip" class="export-tooltip" role="tooltip">${t('chatsAnalyzeHelp')}</span>
          </span>` : `<button id="analyze" type="button">${t('analyze')}</button>`}
          ${type === 'files' ? `<span class="export-control">
            <button id="delete" type="button" aria-describedby="delete-tooltip" disabled>${t('remove')}</button>
            <span id="delete-tooltip" class="export-tooltip" role="tooltip">${t('deleteFilesHelp')}</span>
          </span>` : `<button id="delete" type="button" disabled>${t(type === 'trash' ? 'restoreFiles' : 'remove')}</button>`}
          ${type === 'trash' ? `<button id="delete-forever" type="button" aria-label="${t('deleteForever')}" title="${t('deleteForever')}" disabled>${t('deleteForeverShort')}</button>` : ''}
          ${type === 'files' ? `<span class="export-control">
            <button id="download-files" type="button" aria-label="${t('downloadFiles')}" aria-describedby="zip-tooltip" disabled><svg class="theme-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="m 8 0 c -0.550781 0 -1 0.449219 -1 1 v 8.585938 l -1.292969 -1.292969 c -0.1875 -0.1875 -0.441406 -0.292969 -0.707031 -0.292969 s -0.519531 0.105469 -0.707031 0.292969 c -0.390625 0.390625 -0.390625 1.023437 0 1.414062 l 3 3 c 0.390625 0.390625 1.023437 0.390625 1.414062 0 l 3 -3 c 0.390625 -0.390625 0.390625 -1.023437 0 -1.414062 s -1.023437 -0.390625 -1.414062 0 l -1.292969 1.292969 v -8.585938 c 0 -0.550781 -0.449219 -1 -1 -1 z m -7 14 v 2 h 14 v -2 z m 0 0" fill="currentColor" stroke="currentColor" stroke-width=".35" stroke-linejoin="round"/></svg> ${t('typeFiles')}</button>
            <span id="zip-tooltip" class="export-tooltip" role="tooltip">${t('downloadFilesHelp')}</span>
          </span>` : ''}
          <span class="export-control" id="export-control">
            <button id="export" type="button" aria-label="${t('export')}" aria-describedby="export-tooltip" disabled><svg class="theme-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="m 8 0 c -0.550781 0 -1 0.449219 -1 1 v 8.585938 l -1.292969 -1.292969 c -0.1875 -0.1875 -0.441406 -0.292969 -0.707031 -0.292969 s -0.519531 0.105469 -0.707031 0.292969 c -0.390625 0.390625 -0.390625 1.023437 0 1.414062 l 3 3 c 0.390625 0.390625 1.023437 0.390625 1.414062 0 l 3 -3 c 0.390625 -0.390625 0.390625 -1.023437 0 -1.414062 s -1.023437 -0.390625 -1.414062 0 l -1.292969 1.292969 v -8.585938 c 0 -0.550781 -0.449219 -1 -1 -1 z m -7 14 v 2 h 14 v -2 z m 0 0" fill="currentColor" stroke="currentColor" stroke-width=".35" stroke-linejoin="round"/></svg> ${t('listButton')}</button>
            <span id="export-tooltip" class="export-tooltip" role="tooltip">${t(type === 'files' ? 'filesListHelp' : 'exportHelp')}</span>
          </span>
          <button id="stop" type="button" disabled>${t('stop')}</button>
          ${chats ? '<div class="types chat-types-space" aria-hidden="true"></div>' : `<fieldset class="types" aria-label="${t('itemTypes')}">
          
          <label><input id="include-files" type="checkbox" checked> ${t('typeFiles')}</label>
          <label><input id="include-images" type="checkbox" checked> ${t('typeImages')}</label>
        </fieldset>`}
        </div>
        <dialog id="confirmation" class="confirm" aria-labelledby="confirm-summary">
          <p id="confirm-summary"></p>
          <div class="actions">
            <button id="confirm-submit" type="button">${t(type === 'trash' ? 'restoreFiles' : 'yesDelete')}</button>
            <button id="confirm-cancel" type="button" autofocus>${t('cancel')}</button>
          </div>
        </dialog>
        <div class="feedback">
          <div id="status" role="status" tabindex="-1">${t('ready')}</div>
          <div id="progress" class="progress idle" role="progressbar" aria-labelledby="status">
            <span class="progress-fill"></span><span id="progress-label" class="progress-label" aria-hidden="true"></span>
          </div>
          <div class="scan-total-row"><div id="scan-total"></div><button id="reopen-results" class="footer-action" type="button" disabled aria-controls="chat-picker">${t('eligible', '').replace(/[:：]\s*$/, '').trim()}</button>
          ${type === 'files' ? `<button id="show-zip" class="footer-action" type="button" hidden><svg class="utility-icon" aria-hidden="true" viewBox="0 0 300.000000 300.000000" fill="currentColor"> <g transform="translate(0.000000,300.000000) scale(0.100000,-0.100000)" fill="currentColor" stroke="none"> <path d="M360 2680 c-133 -6 -165 -19 -208 -82 l-27 -42 -3 -1049 -2 -1050 24 -41 c13 -23 39 -52 58 -66 l33 -25 1259 -3 1258 -2 35 21 c19 12 48 40 64 62 l29 40 0 904 c0 984 3 929 -57 984 -65 61 -40 59 -655 59 -310 0 -586 3 -615 6 -50 6 -58 12 -175 121 -195 182 -124 160 -543 164 -198 2 -412 2 -475 -1z m713 -198 c31 -6 72 -41 260 -223 122 -118 237 -226 255 -240 l34 -24 518 -5 c408 -4 522 -8 532 -18 10 -10 13 -152 12 -719 l-2 -707 -22 -18 c-21 -17 -76 -18 -1145 -18 -617 0 -1136 3 -1153 6 -17 3 -34 14 -39 23 -4 9 -9 443 -11 965 -3 883 -2 949 14 967 16 18 36 19 363 18 190 0 363 -3 384 -7z"/> <path d="M1411 1730 c-196 -27 -393 -141 -583 -338 -78 -80 -78 -80 -78 -134 l0 -55 113 -109 c228 -223 404 -306 652 -306 271 0 477 89 674 292 85 87 101 115 101 174 0 47 -2 51 -77 128 -101 104 -252 217 -356 268 -143 69 -308 99 -446 80z m257 -165 c31 -14 77 -45 101 -68 169 -163 121 -443 -94 -544 -53 -25 -72 -28 -155 -28 -81 0 -103 4 -150 26 -69 32 -131 93 -167 161 -24 47 -28 64 -28 143 0 104 19 156 81 224 104 116 271 150 412 86z"/> <path d="M1445 1411 c-170 -78 -113 -323 76 -323 150 0 234 167 138 276 -57 65 -136 83 -214 47z"/> </g> </svg> ${t('showZip')}</button>` : ''}
          ${type !== 'trash' ? `<a id="open-html" class="footer-action" target="_blank" rel="noopener noreferrer" hidden><svg class="utility-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3h-8a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M10 12l-2 2 2 2m4-4 2 2-2 2"/></svg> ${t('openHtml')}</a>` : ''}
          ${type !== 'trash' ? `<button id="show-html" class="footer-action" type="button" hidden><svg class="utility-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 6h7l2 2h9v12H3z"/></svg> ${t('showHtml')}</button>` : ''}
          <div class="download-row">${type === 'files' ? `<div class="download-info"><div id="download-summary"></div><ul id="download-log"></ul></div>` : ''}</div></div>
        </div>
        <div id="chat-picker" class="chat-picker" hidden>
          <header><label class="chat-choice"><input id="select-all" type="checkbox" aria-controls="preview"><span>${t(chats ? 'selectAllChats' : 'selectAllFiles')}</span></label>
        <div id="scan-report" class="export-control">
          <span id="result-count" tabindex="0" aria-describedby="summary"></span>
          <span id="summary" class="export-tooltip" role="tooltip"></span>
        </div>
          ${chats ? '' : '<div id="size-summary"></div>'}
          </header>
          ${chats ? `<div class="file-columns chat-columns" role="table"><div role="row" style="display: contents"><span aria-hidden="true"></span><span role="columnheader" id="date-column" aria-sort="none"><button id="sort-date" type="button">${t('columnDate')} <span id="date-direction" aria-hidden="true">↕</span></button></span><span aria-hidden="true"></span><span role="columnheader" id="name-column" aria-sort="none"><button id="sort-name" type="button">${t('columnName')} <span id="name-direction" aria-hidden="true">↕</span></button></span></div></div>` : `<div class="file-columns" role="table">
            <div role="row" style="display: contents"><span aria-hidden="true"></span><span role="columnheader" id="name-column" aria-sort="none"><button id="sort-name" type="button">${t('columnName')} <span id="name-direction" aria-hidden="true">↕</span></button></span>
            <span role="columnheader" id="date-column" aria-sort="none"><button id="sort-date" type="button">${t('columnDate')} <span id="date-direction" aria-hidden="true">↕</span></button></span><span role="columnheader" id="size-column" aria-sort="none"><button id="sort-size" type="button">${t('columnSize')} <span id="size-direction" aria-hidden="true">↕</span></button></span></div>
          </div>`}
          <div id="preview" role="group" aria-label="${t(chats ? 'eligibleChats' : 'files')}"></div>
          <footer class="result-footer"><div class="result-footer-controls"><label class="result-search"><svg class="utility-icon" viewBox="0 0 300.000000 300.000000" aria-hidden="true" fill="currentColor"><g transform="translate(0.000000,300.000000) scale(0.100000,-0.100000)" fill="currentColor" stroke="none"> <path d="M1101 2879 c-518 -60 -931 -484 -982 -1008 -54 -542 305 -1049 842 -1191 106 -28 321 -38 441 -20 168 24 354 101 490 201 37 28 72 49 77 47 5 -1 128 -127 274 -278 446 -465 491 -509 519 -516 35 -8 92 20 107 52 6 14 11 41 11 60 0 40 49 -15 -503 572 -329 350 -391 412 -411 412 -3 0 -41 -32 -83 -71 -196 -180 -369 -260 -591 -275 -262 -17 -497 72 -695 265 -187 181 -271 383 -270 646 1 154 21 245 83 374 55 114 113 193 208 282 94 89 198 150 335 198 101 35 103 36 267 35 192 0 266 -16 403 -85 381 -191 574 -590 487 -1009 -11 -52 -20 -105 -20 -117 0 -81 100 -132 162 -83 55 43 90 196 91 390 1 254 -71 474 -220 675 -185 249 -466 409 -778 445 -102 11 -139 11 -244 -1z"/> </g></svg><input id="result-search" type="search" aria-label="${t('columnName')}" aria-controls="preview" placeholder="${t('columnName')}"></label><button id="close-results" type="button" aria-label="${t('close')}"><svg class="utility-icon" aria-hidden="true" viewBox="0 0 300.000000 300.000000"><g transform="translate(0.000000,300.000000) scale(0.100000,-0.100000)" fill="currentColor" stroke="none"> <path d="M490 2429 l0 -81 418 -420 c229 -230 418 -422 420 -426 1 -4 -187 -196 -418 -427 l-420 -420 0 -87 0 -88 78 0 77 0 425 425 c234 234 428 424 432 423 4 -2 198 -193 431 -425 l423 -423 82 0 82 0 0 82 0 83 -427 427 -428 428 428 428 427 427 0 78 0 77 -87 0 -88 0 -422 -422 -423 -423 -423 423 -422 422 -83 0 -82 0 0 -81z"/> </g></svg></button></div></footer>
        </div>
      </div>`;
    workspace.mount(type, panel);
    const $ = id => root.getElementById(id);
    const exportControl = $('export-control');
    let exporting = false;
    const resetExportTooltip = () => { delete exportControl.dataset.exported; };
    exportControl.addEventListener('pointerenter', resetExportTooltip);
    exportControl.addEventListener('keydown', event => {
      if (event.key === 'Tab') resetExportTooltip();
    });
    const htmlLink = $('open-html'), showHtml = $('show-html');
    function showReport(report) {
      htmlLink.href = report.url;
      htmlLink.hidden = false;
      showHtml.hidden = false;
    }
    if (htmlLink && reports.has(type)) showReport(reports.get(type));
    if (showHtml) showHtml.onclick = async () => {
      const report = reports.get(type);
      try {
        if (!await workspace.analysis.showHtml(type, report)) throw failure('htmlRevealFailed');
      } catch (error) {
        if (reports.get(type) === report) showFailure(failure('htmlRevealFailed'));
      }
    };
    const picker = $('chat-picker');
    const search = $('result-search');
    const results = $('preview');
    const footer = search.closest('.result-footer');
    function alignResultsFooter() {
      const row = results.querySelector('.row:not([hidden])');
      const date = row?.children[chats ? 1 : 2];
      if (!date || !results.clientWidth) {
        footer.style.removeProperty('--search-width');
        footer.style.removeProperty('--results-right-inset');
        return;
      }
      const bounds = footer.getBoundingClientRect();
      const dateBounds = date.getBoundingClientRect();
      const dateEdge = chats ? row.getBoundingClientRect().right - 16.5 * parseFloat(getComputedStyle(row).fontSize) - 22 : dateBounds.left;
      footer.style.setProperty('--search-width', Math.max(40, dateEdge - bounds.left) + 'px');
      footer.style.setProperty('--results-right-inset', Math.max(0, bounds.right - row.getBoundingClientRect().right) + 'px');
    }
    new ResizeObserver(alignResultsFooter).observe(results);
    function filterResults() {
      const normalize = value => value.normalize('NFC').toLocaleLowerCase(locale);
      const query = normalize(search.value.trim());
      for (const row of results.children) {
        const name = row.children[chats ? 3 : 1]?.textContent ?? '';
        row.hidden = !normalize(name).includes(query);
      }
      alignResultsFooter();
      results.dispatchEvent(new Event('resultfilter'));
    }
    search.addEventListener('input', filterResults);
    new MutationObserver(filterResults).observe(results, {childList: true});
    $('reopen-results').onclick = () => { delete picker.dataset.dismissed; $('reopen-results').disabled = true; };
    $('close-results').onclick = () => {
      picker.dataset.dismissed = ''; $('reopen-results').disabled = false;
      $('status').textContent = t('scanComplete');
      $('status').focus({preventScroll:true});
    };
    const startCalendar = setupCalendar($, locale);
    const endCalendar = setupCalendar(id => $(id+'-end'), locale);
    function setDateBusy(busy) {
      startCalendar.busy(busy || $('date-mode').value === 'all');
      endCalendar.busy(busy);
      workspace.busy(type, busy);
    }
    function setupDates(defaultKey, todayKey, parseDate, invalidate) {
      const input = $('date'), end = $('date-end'), mode = $('date-mode');
      input.value = defaultKey;
      end.value = todayKey;
      input.dataset.max = end.dataset.max = todayKey;
      const yesterday = parseDate(todayKey);
      yesterday.setDate(yesterday.getDate() - 1);
      let rangeStart = [yesterday.getFullYear(), yesterday.getMonth() + 1, yesterday.getDate()]
        .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
      let singleStart = defaultKey;
      let wasBetween = false;
      function changed() {
        const between = mode.value === 'between';
        if (between !== wasBetween) {
          if (wasBetween) rangeStart = input.value;
          else singleStart = input.value;
          input.value = between ? rangeStart : singleStart;
          wasBetween = between;
        }
        $('date-control-end').hidden = !between;
        startCalendar.busy(mode.value === 'all');
        $('date-label').textContent = t(between ? 'startDate' : 'localDate');
        startCalendar.close();
        endCalendar.close();
        invalidate();
      }
      mode.addEventListener('change', changed);
      for (const field of [input,end]) {
        field.addEventListener('input', invalidate);
        field.addEventListener('change', invalidate);
      }
      return {
        values: () => ({mode:mode.value, start:input.value, end:end.value}),
        restore(values) {
          mode.value = values.mode;
          input.value = values.start;
          end.value = values.end;
          const between = mode.value === 'between';
          wasBetween = between;
          if (between) rangeStart = values.start;
          else singleStart = values.start;
          $('date-control-end').hidden = !between;
          startCalendar.busy(mode.value === 'all');
          $('date-label').textContent = t(between ? 'startDate' : 'localDate');
        },
        key: () => [mode.value, input.value, mode.value === 'between' ? end.value : ''].join(':'),
        read() {
          if (mode.value === 'all') return {mode:'all', fileName:'all-time', matches:() => true};
          const first = parseDate(input.value);
          const last = mode.value === 'between' ? parseDate(end.value) : first;
          if (input.value > todayKey || (mode.value === 'between' && end.value > todayKey)) throw failure('invalidDate');
          if (last < first) throw failure('invalidRange');
          const isRange = mode.value === 'between';
          return {
            matches: dateFilter(first, mode.value, last),
            fileName: [mode.value, input.value, ...(isRange ? [end.value] : [])].join('-'),
            mode: mode.value, first, last
          };
        }
      };
    }
    const status = $('status');
    const scanSettings = $('scan-settings');
    const surface = scanSettings.parentElement;
    function resetResults() {
      search.value = '';
      surface.classList.remove('results');
      delete picker.dataset.dismissed; $('reopen-results').disabled = true;
      $('scan-total').textContent = '';
      $('summary').textContent = '';
      $('result-count').textContent = '';
    }
    function showResults(count, selected = count, images = 0) {
      search.value = '';
      delete picker.dataset.dismissed; $('reopen-results').disabled = true;
      const format = new Intl.NumberFormat(locale);
      const summary = chats ? t('totalChats', format.format(count)) :
        t('totalLibrary', format.format(count - images), format.format(images));
      $('scan-total').textContent = t('eligible', summary);
      surface.classList.add('results');
      startCalendar.close();
      endCalendar.close();
      $('result-count').textContent = t('eligible', count) + ' · ' + t('selected', selected);
    }
    const bar = $('progress');
    const progressLabel = $('progress-label');
    const percentage = new Intl.NumberFormat(locale, {style:'percent'});
    let lastValue, lastMax;
    let displayed = 0, target = null, frame = 0;
    function paintProgress(ratio) {
      displayed = ratio ?? 0;
      bar.style.setProperty('--fill', displayed * 100 + '%');
      progressLabel.textContent = ratio === null ? '—' : percentage.format(Math.floor(ratio * 100) / 100);
    }
    function animateProgress(ratio) {
      if (ratio === target) return;
      cancelAnimationFrame(frame);
      target = ratio;
      if (ratio === null || ratio <= displayed || !bar.isConnected ||
          document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        paintProgress(ratio);
        return;
      }
      const from = displayed;
      const start = performance.now();
      const duration = Math.max(220, Math.min(950, (ratio - from) * 1200));
      function tick(now) {
        const elapsed = Math.min(1, (now - start) / duration);
        paintProgress(elapsed === 1 ? ratio : from + (ratio - from) * elapsed);
        if (elapsed < 1 && bar.isConnected) frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
    }
    function update(message, value, max, state = '') {
      if (value === undefined && (state === 'error' || state === 'stopped')) {
        value = lastValue;
        max = lastMax;
      }
      lastValue = value;
      lastMax = max;
      workspace.onProgress?.({message, value, max, state});
      status.textContent = message;
      status.parentElement.dataset.state = state;
      status.parentElement.dataset.complete = String(!state && Number.isFinite(value) && max > 0 && value === max);
      if (value === undefined && !state && $('chat-picker').hidden) surface.classList.remove('results');
      bar.classList.toggle('idle', value === undefined);
      const ratio = Number.isFinite(value) && max > 0 ? Math.min(1, Math.max(0, value / max)) : null;
      animateProgress(ratio);
      if (ratio === null) bar.removeAttribute('aria-valuenow');
      else bar.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    }
    function stopping() {
      $('confirm-cancel').click();
      status.textContent = t('stopping');
    }
    function showFailure(error, stopped, value, max, completed = value) {
      const message = stopped ? t('stopped') : error?.cleanerMessage || t('error');
      const http = /\bHTTP \d{3}\b/.exec(error?.message || '');
      const details = http ? ' (' + http[0] + ')' : '';
      const count = max ? ' ' + t('confirmed', value, max) : '';
      const requests = max && completed !== value ? ' ' + t('deleting', completed, max) : '';
      update(message + details + count + requests, max ? completed : undefined, max, stopped ? 'stopped' : 'error');
    }
    function failure(key) {
      return Object.assign(new Error(t(key)), { cleanerMessage: t(key) });
    }
    function confirmDeletion(key, count, ...dates) {
      const dialog = $('confirmation'), submit = $('confirm-submit');
      const cancel = $('confirm-cancel');
      $('confirm-summary').textContent = t(key, count, ...dates);
      submit.textContent = t(key === 'downloadPartial' ? 'downloadFiles' : key === 'confirmPermanentFiles' ? 'deleteForever' :
        type === 'trash' ? 'restoreFiles' : 'yesDelete');
      function positionConfirmation() {
        const {left, top, width, height} = surface.getBoundingClientRect();
        for (const [name, value] of Object.entries({
          width, x: left + width / 2, y: top + height / 2
        })) dialog.style.setProperty('--confirm-' + name, value + 'px');
      }
      return new Promise(resolve => {
        function finish(confirmed) {
          observer.disconnect();
          window.removeEventListener('resize', positionConfirmation);
          submit.onclick = dialog.oncancel = cancel.onclick = null;
          dialog.close();
          resolve(confirmed);
        }
        submit.onclick = () => finish(true);
        dialog.oncancel = event => {
          event.preventDefault();
          finish(false);
        };
        cancel.onclick = () => finish(false);
        positionConfirmation();
        dialog.showModal();
        const observer = new ResizeObserver(positionConfirmation);
        observer.observe(surface);
        window.addEventListener('resize', positionConfirmation);
        cancel.focus();
      });
    }
    async function downloadResults(items, fileName, formatSize) {
      if (exporting) return;
      const formatter = new Intl.DateTimeFormat(locale, {dateStyle:'long'});
      const days = [];
      for (const {date, name, size} of items) {
        const day = date == null ? '—' : formatter.format(date);
        if (days.at(-1)?.day !== day) days.push({day, entries:[]});
        days.at(-1).entries.push({name, size});
      }
      const entities = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
      const escape = value => value.replace(/[&<>"']/g, char => entities[char]);
      const heading = escape(t(type === 'files' ? 'exportLibrary' : type));
      const groups = [];
      for (const {day, entries} of days) {
        const rows = entries.map(({name, size}, index) => `<tr>${index === 0 ?
          `<th scope="rowgroup" rowspan="${entries.length}">${escape(day)}</th>` : ''}<td>${escape(name)}</td>${formatSize ? `<td class="size">${escape(formatSize(size ?? null))}</td>` : ''}</tr>`).join('\n');
        groups.push(`<tbody>${rows}</tbody>`);
      }
      const theme = getComputedStyle(document.documentElement);
      const palette = ['page','surface','raised','text','muted','accent','border'].map(name => {
        const key = '--theme-' + name;
        const color = theme.getPropertyValue(key).trim();
        return /^#[0-9a-f]{3,8}$/i.test(color) ? key + ':' + color : '';
      }).filter(Boolean).join(';');
      const total = items.some(item => item.size == null) ? null : items.reduce((sum,item) => sum + item.size, 0);
      const title = escape(t(chats ? 'exportTitle' : 'exportFilesTitle'));
      const html = `<!doctype html>
<html lang="${escape(locale)}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ChatGPT Cleaner Manager</title>
<style>
  :root { ${palette} }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--theme-page, #101f1a); color: var(--theme-text, #e9f5ef);
    font: 13px/1.45 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
  main { max-width: 960px; margin: auto; padding: clamp(14px, 4vw, 32px); }
  h1 { margin: 0; display: flex; align-items: center; gap: 12px; }
  p { color: var(--theme-muted, #bad0c5); }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; background: var(--theme-surface, #14251f); }
  th, td { padding: 9px 12px; border-bottom: 1px solid var(--theme-border, #46675a); text-align: start;
    vertical-align: top; overflow-wrap: anywhere; }
  thead { background: var(--theme-raised, #20382e); }
  thead th:first-child { width: 25%; }
  tbody th { color: var(--theme-accent, #9ff4cf); background: var(--theme-raised, #1a3027); }
  tbody tr:nth-child(odd) td { background: var(--theme-raised, #243c33); }
  tbody + tbody { border-top: 2px solid #57766a; }
  .report-meta { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 0 12px; }
  .report-total { margin-inline-start: auto; padding-inline-end: 12px; text-align: end; font-weight: 700; }
  .size { width: 18%; text-align: end; }
  tfoot { font-weight: 700; background: var(--theme-raised, #20382e); }
  tfoot th { text-align: end; }
  @media print {
    body, table, thead, tbody th, tfoot { color: #000; background: #fff; }
    tbody tr:nth-child(odd) td { background: #f1f1f1; }
    p { color: #222; }
  }
</style>
<main>
  <h1><img width="48" height="48" alt="" src="data:image/png;base64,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"> ChatGPT Cleaner Manager</h1>
  <h2>${title}</h2>
  <div class="report-meta"><p>${heading} · ${escape(t('eligible', items.length))}</p>
    ${formatSize ? `<p class="report-total">${escape(t('exportTotal'))} · ${escape(formatSize(total))}</p>` : ''}
  </div>
  <table>
    <thead><tr><th scope="col">${escape(t('exportDate'))}</th><th scope="col">${escape(t('exportName'))}</th>${formatSize ? `<th class="size" scope="col">${escape(t('exportSize'))}</th>` : ''}</tr></thead>
    ${groups.join('\n')}
  </table>
</main>
</html>`;
      const blob = new Blob([html], {type:'text/html;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName + '.html';
      exportControl.dataset.exported = '';
      if (!htmlLink || !workspace.analysis) {
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        return;
      }
      exporting = true;
      try {
        const id = await workspace.analysis.downloadHtml(type, url, link.download);
        if (!Number.isInteger(id)) throw failure('htmlDownloadFailed');
        const previous = reports.get(type);
        const report = {id, url};
        reports.set(type, report);
        showReport(report);
        if (previous) setTimeout(() => URL.revokeObjectURL(previous.url), 60000);
      } catch (error) {
        URL.revokeObjectURL(url);
        showFailure(failure('htmlDownloadFailed'));
      } finally {
        exporting = false;
      }
    }
    return { $, update, showFailure, stopping, failure, confirmDeletion, setDateBusy, setupDates,
      showResults, resetResults, downloadResults, t };
  }

  function createWorkspace(locale, initial, tabConnection, onBusy) {
    const t = ChatGPTCleanerStrings.translator(locale);
    const host = document.createElement('section');
    host.id = 'cgpt-cleaner-workspace';
    host.lang = locale;
    const root = host.attachShadow({mode:'open'});
    const types = ['files','trash','chats'];
    root.innerHTML = `
      <style>
        :host { all: initial; display: flex; flex-direction: column; min-height: 0; color: var(--theme-text, #e9f5ef); font: inherit; }
        .workspace { display: grid; grid-template-columns: minmax(0, 1fr); } [role="tabpanel"] { grid-area: 2 / 1; display: flex; flex-direction: column; min-height: 0; min-width: 0; }
        nav { flex-shrink: 0; }
        nav { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: stretch; gap: 6px; }
        [role="tabpanel"] { background: var(--theme-surface, #14251f); border: 1px solid var(--theme-border, #46675a); border-top-color: transparent; border-radius: 0 0 12px 12px; box-shadow: inset 2px 0 0 #fff5, inset -2px -3px 0 #0008, 0 3px 0 #0005; }
        button { font: inherit; font-size: 14px; min-height: 38px; min-width: 0; padding: 5px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border: 1px solid var(--theme-border, #52605b); border-radius: 8px 8px 0 0;
          color: var(--theme-muted, #d0d8d4); background: var(--theme-raised, #2a3430); cursor: pointer; overflow-wrap: anywhere; }
        .utility-icon { width: 16px; height: 16px; margin-inline-end: 5px; vertical-align: -.15em; color: var(--theme-accent, #8aebc1); }
        button[aria-selected="false"] { position: relative; border-bottom: 0; background: var(--tab-band); --tab-band: var(--theme-raised, #2a3430); } button[aria-selected="false"]:hover:enabled { --tab-band: var(--theme-hover, #35413c); }
        button[aria-selected="true"] { position: relative; z-index: 1;
          border-color: var(--theme-border, #46675a); border-bottom-color: var(--tab-band); --tab-band: color-mix(in srgb, var(--theme-accent, #8aebc1) 32%, var(--theme-surface, #14251f)); background: var(--tab-band); color: var(--theme-text, #e9f5ef); }
        button[aria-selected="true"]::after { content: ""; position: absolute;
          inset: auto 0 -2px; height: 2px; pointer-events: none; background: var(--tab-band); }
        button:disabled { opacity: .5; cursor: default; }
        button:focus-visible { outline: 2px solid var(--theme-accent, #8aebc1); outline-offset: 2px; }
        [role="tabpanel"][hidden] { display: flex; visibility: hidden; opacity: 0; pointer-events: none; }
      </style>
      <div class="workspace">
        <nav role="tablist" aria-label="ChatGPT Cleaner Manager">${types.map(type =>
          `<button id="tab-${type}" type="button" role="tab" aria-controls="pane-${type}">${type === 'trash' ? '<svg class="utility-icon" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="m 5.984375 0.00390625 l -1 0.99609375 l -3 0.003906 s -1 0 -1 1 l 0.015625 0.996094 h 15 l -0.015625 -0.996094 c 0 -1 -1 -1 -1 -1 l -3 -0.003906 l -1 -0.99609375 z m -3.984375 3.99609375 v 9 c 0 3 3 3 3 3 h 7 c 3 0 3 -3 3 -3 v -9 h -2 v 9 c 0 1 -1 1 -1 1 h -7 s -1 0 -1 -1 v -9 z m 4 1 v 7 h 1 v -7 z m 2 0 v 7 h 1 v -7 z m 2 0 v 7 h 1 v -7 z m 0 0" fill="currentColor"/></svg>' : type === 'files' ? '<svg class="utility-icon" aria-hidden="true" viewBox="0 0 300.000000 300.000000" fill="currentColor"> <g transform="translate(0.000000,300.000000) scale(0.100000,-0.100000)" fill="currentColor" stroke="none"> <path d="M829 2698 c-105 -99 -251 -244 -324 -321 l-135 -139 0 -992 0 -991 23 -40 c12 -21 40 -52 62 -67 l40 -27 1003 -1 c1092 0 1028 -3 1083 57 63 67 59 -29 59 1323 0 1114 -2 1234 -16 1263 -23 45 -53 76 -96 98 -36 18 -69 19 -773 19 l-736 0 -190 -182z m1593 -36 c17 -14 18 -82 18 -1162 l0 -1147 -21 -19 c-20 -18 -50 -19 -919 -19 -869 0 -899 1 -919 19 l-21 19 0 850 c0 777 1 852 17 869 15 16 36 18 227 19 245 0 302 7 328 39 16 20 18 46 19 254 2 296 0 289 64 297 28 4 306 4 620 1 492 -4 572 -7 587 -20z"/> <path d="M977 1682 c-21 -23 -24 -151 -5 -170 17 -17 1039 -17 1056 0 7 7 12 42 12 88 0 46 -5 81 -12 88 -9 9 -139 12 -523 12 -483 0 -513 -1 -528 -18z"/> <path d="M972 1288 c-7 -7 -12 -41 -12 -83 0 -114 -47 -105 543 -105 446 0 507 2 521 16 20 19 23 153 4 172 -17 17 -1039 17 -1056 0z"/> <path d="M977 892 c-21 -23 -24 -151 -5 -170 17 -17 1039 -17 1056 0 19 19 16 153 -4 172 -14 14 -75 16 -523 16 -479 0 -509 -1 -524 -18z"/> </g> </svg><svg class="utility-icon" aria-hidden="true" viewBox="0 0 300.000000 300.000000" fill="currentColor"> <g transform="translate(0.000000,300.000000) scale(0.100000,-0.100000)" fill="currentColor" stroke="none"> <path d="M460 2849 c-42 -26 -55 -41 -80 -94 -19 -39 -20 -77 -20 -1263 0 -1339 -3 -1261 58 -1325 57 -60 -8 -57 1087 -57 1094 0 1042 -3 1097 56 61 65 58 3 58 1323 0 811 -4 1218 -11 1244 -12 43 -59 101 -100 123 -24 12 -176 14 -1041 14 l-1013 0 -35 -21z m2070 -129 c20 -20 20 -33 20 -928 l-1 -907 -107 113 c-59 62 -177 186 -262 276 -85 90 -160 165 -165 165 -6 1 -88 -77 -183 -172 l-174 -174 121 -186 c67 -102 121 -189 121 -194 0 -4 -7 -16 -15 -27 -13 -17 -20 -9 -91 100 -43 66 -127 196 -188 289 -61 94 -172 263 -246 377 -74 114 -137 207 -140 207 -3 0 -156 -183 -340 -405 -184 -223 -352 -424 -372 -447 l-37 -42 -1 966 c0 958 0 965 20 987 l21 22 999 0 c987 0 1000 0 1020 -20z"/> <path d="M2003 2330 c-18 -10 -45 -38 -60 -61 -36 -54 -44 -157 -19 -224 33 -84 129 -139 202 -115 161 53 189 300 45 397 -44 30 -122 31 -168 3z"/> </g> </svg>' : '<svg class="utility-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L12 14l-4 1 1-4Z"/></svg>'}${t(type)}</button>`).join('')}</nav>
        ${types.map(type => `<div id="pane-${type}" role="tabpanel" aria-labelledby="tab-${type}"></div>`).join('')}
        
      </div>`;
    const tab = type => root.getElementById('tab-'+type);
    const pane = type => root.getElementById('pane-'+type);
    let active = initial;
    let locked = null;
    function select(type) {
      if (locked && locked !== type) return;
      active = type;
      for (const name of types) {
        tab(name).setAttribute('aria-selected', String(name===active));
        tab(name).tabIndex = name===active ? 0 : -1;
        pane(name).hidden = pane(name).inert = name !== active;
      }
    }
    for (const type of types) {
      tab(type).onclick = () => select(type);
      tab(type).onkeydown = event => {
        if (locked || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
        event.preventDefault();
        const offset = event.key==='ArrowLeft' ? -1 : 1;
        const target = event.key==='Home' ? types[0] : event.key==='End' ? types.at(-1) :
          types[(types.indexOf(active) + offset + types.length) % types.length];
        select(target);
        tab(target).focus();
      };
    }
    select(initial);
    return {
      host, select, tab: tabConnection, get activeType() { return active; },
      mount(type, panel) { pane(type).appendChild(panel); },
      busy(type, busy) {
        if (busy) locked = type;
        else if (locked===type) locked = null;
        for (const name of types) tab(name).disabled = Boolean(locked && name!==locked);
        onBusy(Boolean(locked));
      }
    };
  }

  globalThis.ChatGPTCleanerPanel = Object.freeze({
    createPanel, cleaners, dateFilter,
    resultDateFormatter(locale) {
      const formatter = new Intl.DateTimeFormat(locale, {day:"2-digit", month:"long", year:"numeric"});
      const month = new Intl.DateTimeFormat(locale, {month:"long"});
      return date => {
        const parts = Object.fromEntries(formatter.formatToParts(date).map(({type, value}) => [type, value]));
        return [parts.day, /^\d+$/.test(parts.month) ? month.format(date) : parts.month, parts.year].join(" ");
      };
    },
    open(container, locale, tab, onBusy, analysis = null, onProgress = null) {
      const workspace = createWorkspace(locale, 'files', tab, onBusy);
      workspace.analysis = analysis;
      workspace.onProgress = onProgress;
      const controllers = {
        chats: cleaners.chats(locale, workspace),
        files: cleaners.files(locale, workspace),
        trash: cleaners.trash(locale, workspace)
      };
      container.replaceChildren(workspace.host);
      return {controllers, select:workspace.select, workspace};
    }
  });
})();

