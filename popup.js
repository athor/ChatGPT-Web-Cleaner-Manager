(() => {
  'use strict';
  const token = location.hash.slice(1);
  const $ = id => document.getElementById(id);
  const {languages, translator} = ChatGPTCleanerStrings;
  const languageMenu = $('languages');
  const options = $('language-options');
  const status = $('status');
  let connection;
  let tabId;
  let refreshTimer;
  let view;
  let currentJob;
  let partialDialog;
  let rendered = {};
  let initialRefresh;
  let refreshSequence = 0;
  let locale = 'en';
  let t = translator(locale);
  let message = '';
  let errorDetail = '';
  let running = false;
  let save = Promise.resolve();

  function notify(key, detail = '') {
    message = key;
    errorDetail = detail;
    status.textContent = key ? [t(key), detail].filter(Boolean).join(' ') : '';
  }

  function setFlag(element, code) {
    element.style.backgroundImage = 'url("flags/' + code + '.svg")';
  }

  function applyLocale(value) {
    const selected = languages.find(([code]) => code === value) || languages[0];
    [locale] = selected;
    t = translator(locale);
    document.documentElement.lang = locale;
    $("close-cleaner").setAttribute("aria-label", t("close"));
    $('language-name').textContent = selected[1];
    setFlag($('flag'), locale);
    for (const element of document.querySelectorAll('[data-i18n]')) {
      element.textContent = t(element.dataset.i18n);
    }
    for (const button of options.children) {
      button.setAttribute('aria-pressed', String(button.lang === locale));
    }
    for (const button of swatches) button.setAttribute('aria-label', t(button.dataset.label));
    notify(message, errorDetail);
  }

  function render() {
    rendered = {};
    const activeType = view?.workspace.activeType;
    initialRefresh = !activeType;
    currentJob = null;
    view = ChatGPTCleanerPanel.open($('cleaner'), locale, connection, busy => {
      running = busy;
      for (const button of options.children) button.disabled = busy;
    }, Number.isInteger(tabId) ? {
      start: startAnalysis,
      download: (values, ids) => startAnalysis('files', values, ids),
      showZip: id => send('showZip', 'files', id),
      downloadHtml: (type, url, filename) => send('downloadHtml', type, {url, filename}),
      showHtml: (type, report) => send('showHtml', type, report),
      hideDeletedChats: ids => send('hideDeletedChats', 'chats', ids),
      stop: type => send('stop', type).catch(console.warn),
      clear: async type => {
        await send('clear', type);
        delete rendered[type];
      }
    } : null);
    if (activeType) view.select(activeType);
    resultsObserver.disconnect();
    const workspace = view.workspace.host.shadowRoot;
    resultsObserver.observe(workspace, {attributes:true, subtree:true, attributeFilter:['hidden']});
    for (const pane of workspace.querySelectorAll('[role="tabpanel"]')) {
      const picker = pane.firstElementChild.shadowRoot.getElementById('chat-picker');
      resultsObserver.observe(picker, {attributes:true, attributeFilter:['hidden','data-dismissed']});
    }
    reportLayout();
    if (Number.isInteger(tabId)) refresh();
  }

  function send(action, type, values, ids) {
    return browser.runtime.sendMessage({action, tabId, type, values, locale, ids, token});
  }

  function showProgress(controller, progress) {
    if (!progress) return;
    const key = ['scanDone', 'noResults', 'stopped', 'error'].find(key =>
      languages.some(([code]) => translator(code)(key) === progress.message));
    controller.update(key ? t(key) : progress.message, progress.value, progress.max, progress.state);
  }

  async function refresh() {
    clearTimeout(refreshTimer);
    const targetView = view;
    const sequence = ++refreshSequence;
    try {
      const status = await send('status');
      if (view !== targetView || sequence !== refreshSequence) return;
      if (!status) throw new Error('No response from the cleaner background process.');
      const job = status.running;
      if (initialRefresh && !job) {
        const recent = Object.values(status.results).filter(Boolean).sort((a,b) => b.completed-a.completed)[0];
        if (recent) view.select(recent.type);
      }
      initialRefresh = false;
      for (const type of ['files','trash','chats']) {
        const result = status.results[type];
        if (!result || rendered[type] === result.id || job?.type === type) continue;
        view.controllers[type].restore(result.values, result.snapshot);
        showProgress(view.controllers[type], result.progress);
        if (result.download) view.controllers[type].showDownloadLog(result.failures, {...result.progress,retrieved:result.retrieved,zipId:result.zipId});
        rendered[type] = result.id;
      }
      if (job) {
        const controller = view.controllers[job.type];
        if (currentJob?.id !== job.id) {
          view.select(job.type);
          controller.restore(job.values);
          controller.busy(true);
        }
        currentJob = job;
        showProgress(controller, job.progress);
        if (job.download) {
          controller.showDownloadLog(job.failures, {...job.progress,retrieved:job.retrieved});
          if (job.partial && partialDialog !== job.id) {
            partialDialog = job.id;
            controller.confirmDeletion('downloadPartial', job.failures.length, t('seeDownloadLog'), job.progress.max)
              .then(accept => send('partial', job.type, accept)).catch(console.warn);
          }
        }
        refreshTimer = setTimeout(refresh, 350);
      } else if (currentJob) {
        view.controllers[currentJob.type].busy(false);
        currentJob = null;
      }
    } catch (error) {
      if (view !== targetView || sequence !== refreshSequence) return;
      if (currentJob) {
        view.controllers[currentJob.type].busy(false);
        currentJob = null;
      }
      console.warn(error);
      notify('openError', error?.message || String(error));
    }
  }

  function startAnalysis(type, values, ids) {
    const controller = view.controllers[type];
    controller.restore(values);
    controller.busy(true);
    currentJob = {type};
    controller.update(ids ? t('downloadProcessed', 0, ids.length) : t('analyzing'), 0, ids?.length ?? 100);
    send(ids ? 'download' : 'start', type, values, ids).then(refresh, error => {
      controller.busy(false);
      currentJob = null;
      console.warn(error);
      notify('openError', error?.message || String(error));
    });
    refreshTimer = setTimeout(refresh, 350);
  }

  async function initialize() {
    notify('checking');
    try {
      const sourceTabId = await browser.runtime.sendMessage({action:'sourceTab', token});
      if (!Number.isInteger(sourceTabId)) throw new Error('ChatGPT tab unavailable.');
      tabId = sourceTabId;
      connection = {
        sidebar: () => send('readSidebar'),
        async fetch(path, {method = 'GET', headers = {}, signal} = {}) {
          signal?.throwIfAborted();
          const reply = await send('chatgptRequest', undefined, {path, method, headers});
          signal?.throwIfAborted();
          const {status, retryAfter, body} = reply;
          return new Response([204, 205, 304].includes(status) ? null : body, {
            status, headers: retryAfter === null ? {} : {'Retry-After':retryAfter}
          });
        }
      };
      notify('');
    } catch (error) {
      connection = {sidebar: unavailable, fetch: unavailable};
      console.warn(error);
      notify('openError', error?.message || String(error));
    }
  }

  function unavailable() {
    throw new Error(t('openSite'));
  }

  for (const [code, name] of languages) {
    const button = document.createElement('button');
    button.type = 'button';
    button.lang = code;
    const flag = document.createElement('span');
    flag.className = 'flag';
    flag.setAttribute('aria-hidden', 'true');
    setFlag(flag, code);
    button.append(flag, name);
    button.addEventListener('click', () => {
      if (running) return;
      applyLocale(code);
      languageMenu.open = false;
      languageMenu.querySelector('summary').focus();
      render();
      save = save.then(() => browser.storage.local.set({language: code})).catch(console.warn);
    });
    options.append(button);
  }
  const theme = $('theme');
  document.addEventListener('click', event => {
    const path = event.composedPath();
    if (!path.includes(theme)) theme.open = false;
    if (!path.includes(languageMenu)) languageMenu.open = false;
  });
  theme.addEventListener('toggle', () => {
    if (theme.open) languageMenu.open = false;
  });
  languageMenu.addEventListener('toggle', () => {
    if (languageMenu.open) theme.open = false;
  });
  const swatches = [...theme.querySelectorAll('button[data-color]')];
  function applyTheme(value) {
    const color = swatches.some(button => button.dataset.color === value) ? value : 'green';
    document.documentElement.dataset.theme = color;
    $('active-swatch').dataset.color = color;
    for (const button of swatches) {
      button.setAttribute('aria-pressed', String(button.dataset.color === color));
    }
  }
  for (const button of swatches) {
    button.onclick = () => {
      applyTheme(button.dataset.color);
      theme.open = false;
      theme.querySelector('summary').focus();
      browser.storage.local.set({theme:button.dataset.color}).catch(console.warn);
    };
  }
  $('close-cleaner').onclick = () => parent.postMessage({cleanerClose:true}, 'https://chatgpt.com');
  const main = document.querySelector('main');
  function reportLayout() {
    const results = view?.workspace.host.shadowRoot.querySelector('[role="tabpanel"]:not([hidden]) > *')?.shadowRoot?.querySelector('#chat-picker:not([hidden]):not([data-dismissed])');
    const wide = Boolean(results);
    document.documentElement.classList.toggle('with-results', wide);
    if (!wide) document.documentElement.classList.remove("results-layout-ready");
    const height = Math.ceil(Math.max(main.getBoundingClientRect().bottom, results?.getBoundingClientRect().bottom ?? 0));
    parent.postMessage({cleanerLayout:true, wide, height}, 'https://chatgpt.com');
  }
  window.addEventListener("message", event => {
    if (event.source !== parent || event.origin !== "https://chatgpt.com" || event.data?.cleanerLayoutReady !== true) return;
    if (!document.documentElement.classList.contains("with-results") || document.documentElement.classList.contains("results-layout-ready")) return;
    document.documentElement.classList.add("results-layout-ready");
    reportLayout();
  });
  const layoutObserver = new ResizeObserver(reportLayout);
  layoutObserver.observe(main);
  const resultsObserver = new MutationObserver(reportLayout);
  applyLocale('en');
  for (const button of options.children) button.disabled = true;
  Promise.all([
    browser.storage.local.get(['language','theme']).then(({language,theme}) => { applyLocale(language); applyTheme(theme); }).catch(console.warn),
    initialize()
  ]).then(render);
})();
