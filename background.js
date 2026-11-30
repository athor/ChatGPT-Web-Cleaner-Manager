'use strict';

const jobs = new Map();
const overlayKey = token => 'overlay:' + token;
const popupUrl = browser.runtime.getURL('popup.html');
const key = (tabId, type) => 'analysis:'+tabId+':'+type;
browser.action.onClicked.addListener(async tab => {
  if (!Number.isInteger(tab.id) || !tab.url?.startsWith('https://chatgpt.com/')) return;
  try {
    const tabKey = 'overlay-tab:' + tab.id;
    const token = (await browser.storage.session.get(tabKey))[tabKey] ?? crypto.randomUUID();
    await browser.storage.session.set({[tabKey]:token, [overlayKey(token)]:tab.id});
    await browser.scripting.executeScript({
      target:{tabId:tab.id},
      func: token => { globalThis.chatgptCleanerOverlayToken = token; },
      args:[token]
    });
    await browser.scripting.executeScript({target:{tabId:tab.id}, files:['scripts/overlay.js']});
  } catch (error) {
    console.warn(error);
  }
});
const types = ['chats','files','trash'];

function discard(tabId) {
  jobs.get(tabId)?.partial?.(false);
  jobs.get(tabId)?.controller?.stop();
  jobs.delete(tabId);
  return browser.storage.session.remove(types.map(type => key(tabId,type)));
}

browser.tabs.onRemoved.addListener(async tabId => {
  try {
    const tabKey = 'overlay-tab:' + tabId;
    const token = (await browser.storage.session.get(tabKey))[tabKey];
    if (token) await browser.storage.session.remove([tabKey, overlayKey(token)]);
    await discard(tabId);
  } catch (error) {
    console.warn(error);
  }
});
browser.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') discard(tabId).catch(console.warn);
});

async function analyze(tabId, job, locale) {
  try {
    const storageKey = key(tabId,job.type);
    const previous = job.ids ? (await browser.storage.session.get(storageKey))[storageKey] : null;
    if (job.ids && !previous?.snapshot) throw new Error('Missing analysis');
    await browser.storage.session.remove(storageKey);
    if (jobs.get(tabId) !== job) return;
    if (job.stopped) {
      job.progress = {message:ChatGPTCleanerStrings.translator(locale)('stopped'), state:'stopped'};
      return;
    }
    const container = document.createElement('div');
    const view = ChatGPTCleanerPanel.open(container, locale, createChatGPTTab(tabId), () => {},
      null, progress => { job.progress = progress; });
    const controller = view.controllers[job.type];
    job.controller = controller;
    controller.restore(job.values, previous?.snapshot);
    if (job.ids) {
      view.workspace.onDownloadFailure = item => job.failures.push(item);
      view.workspace.onZip = id => { job.zipId = id; };
      view.workspace.onRetrieved = count => { job.retrieved = count; };
      view.workspace.confirmPartial = () => new Promise(resolve => { job.partial = resolve; });
      controller.selectFiles(job.ids);
      await controller.download();
    } else await controller.scan();
    job.snapshot = controller.snapshot();
  } catch (error) {
    job.progress = {message:ChatGPTCleanerStrings.translator(locale)('error'), state:'error'};
    console.warn(error);
  } finally {
    if (jobs.get(tabId) === job) {
      const result = {id:job.id, type:job.type, values:job.values, progress:job.progress,
        snapshot:job.snapshot ?? null, failures:job.failures, retrieved:job.retrieved, zipId:job.zipId ?? null, download:Boolean(job.ids), completed:Date.now()};
      try {
        await browser.storage.session.set({[key(tabId,job.type)]:result});
      } finally {
        if (jobs.get(tabId) === job) jobs.delete(tabId);
      }
    }
  }
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (!sender.url || sender.url.split(/[?#]/)[0] !== popupUrl || !message?.token) return undefined;
  return handleOverlayMessage(message);
});

async function handleOverlayMessage(message) {
  const tokenKey = overlayKey(message.token);
  const tabId = (await browser.storage.session.get(tokenKey))[tokenKey];
  if (!Number.isInteger(tabId)) throw new Error('Cleaner session expired. Reopen it from the toolbar.');
  if (message.action === 'sourceTab') {
    return browser.scripting.executeScript({
      target:{tabId}, world:'MAIN', files:['scripts/sidebar.js'], injectImmediately:true
    }).then(([frame]) => {
      if (!frame || Object.hasOwn(frame, 'error')) throw new Error(frame?.error?.message || 'Sidebar unavailable.');
      return tabId;
    });
  }
  if (message.tabId !== tabId) return undefined;
  const {type, action} = message;
  if (action === 'hideDeletedChats') {
    const ids = message.values;
    if (!Array.isArray(ids) || !ids.length || ids.some(id =>
      typeof id !== 'string' || !/^[A-Za-z0-9_-]{12,128}$/.test(id))) return false;
    const selectors = ids.flatMap(id => {
      const identity = `[data-conversation-options-trigger="${id}"]`;
      const link = `a[href="/c/${id}"]`;
      const row = `[data-testid="history-item-${id}"]`;
      const item = `:is(${row}, ${link})`;
      const listRow = `:is(li, [role="listitem"], [data-sidebar-item="true"])`;
      return [
        `${listRow}:has(${identity}, ${item}):not(:has(a[href*="/c/"]:not(${link})))`,
        `:is(nav, aside) div:has(> ${item}:only-child)`,
        `:is(nav, aside) ${item}`
      ];
    });
    await browser.scripting.insertCSS({target:{tabId}, css:selectors.join(',') + '{display:none!important}'});
    return true;
  }
  if (action === 'readSidebar') return createChatGPTTab(tabId).sidebar([]);
  if (action === 'chatgptRequest') {
    const {path, method, headers} = message.values ?? {};
    const permitted = typeof path === 'string' && (
      (method === 'GET' && (path === '/api/auth/session' || /^\/backend-api\/conversations\?offset=\d+&limit=100&order=updated&is_archived=false$/.test(path))) ||
      (method === 'DELETE' && /^\/backend-api\/(?:conversation\/id\/[\w-]+|files\/library\/files\/[\w%-]+\?[^#]*)$/.test(path)) ||
      (method === 'POST' && /^\/backend-api\/files\/library\/files\/[\w%-]+\/restore$/.test(path))
    );
    if (!permitted) throw new Error('Unexpected ChatGPT request.');
    const response = await createChatGPTTab(tabId).fetch(path, {method, headers});
    return {status:response.status, retryAfter:response.headers.get('Retry-After'), body:await response.text()};
  }
  const job = jobs.get(tabId);
  if (action === 'status') {
    return browser.storage.session.get(types.map(type => key(tabId,type))).then(results => {
      const current = jobs.get(tabId);
      return {
        running: current ? {id:current.id, type:current.type, values:current.values, progress:current.progress, download:Boolean(current.ids), failures:current.failures, retrieved:current.retrieved, partial:Boolean(current.partial)} : null,
        results: Object.fromEntries(types.map(type => [type, results[key(tabId,type)]]))
      };
    });
  }
  if (!types.includes(type)) return undefined;
  if (type !== 'trash' && (action === 'downloadHtml' || action === 'showHtml')) {
    const {url, filename, id} = message.values ?? {};
    if (typeof url !== 'string' || !url.startsWith('blob:' + popupUrl.slice(0, -'popup.html'.length))) {
      return false;
    }
    if (action === 'downloadHtml') {
      if (typeof filename !== 'string' || !/^(?:chatgpt-files|chats-visibles)-[\w-]+\.html$/.test(filename)) return false;
      return browser.downloads.download({url, filename, conflictAction:'uniquify'});
    }
    if (!Number.isInteger(id)) return false;
    const [item] = await browser.downloads.search({id, url, state:'complete', exists:true});
    return item ? browser.downloads.show(id) : false;
  }
  if (action === 'showZip' && type === 'files') {
    const storageKey = key(tabId, type);
    const {zipId} = (await browser.storage.session.get(storageKey))[storageKey] ?? {};
    if (!Number.isInteger(zipId) || message.values !== zipId) return 'zipUnavailable';
    const [download] = await browser.downloads.search({id:zipId});
    if (!download || download.state === 'interrupted') return 'zipUnavailable';
    if (download.state !== 'complete') return 'zipInProgress';
    if (!download.exists) return 'zipMissing';
    return browser.downloads.show(zipId);
  }
  if (action === 'start' || (action === 'download' && type === 'files' && Array.isArray(message.ids))) {
    if (job) return Promise.resolve(false);
    const next = {id:crypto.randomUUID(), type, values:message.values, ids:action === 'download' ? message.ids : null, failures:[], retrieved:0};
    jobs.set(tabId, next);
    return analyze(tabId, next, message.locale).then(() => true);
  }
  if (action === 'partial' && job?.partial) {
    const resolve = job.partial;
    job.partial = null;
    resolve(message.values === true);
  }
  if (action === 'stop' && job?.type === type) {
    job.partial?.(false);
    job.stopped = true;
    job.controller?.stop();
  }
  if (action === 'clear') return browser.storage.session.remove(key(tabId,type)).then(() => true);
  return Promise.resolve(true);
}
