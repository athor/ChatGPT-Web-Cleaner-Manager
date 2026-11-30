// Analyze library files and require confirmation before moving them to Recently deleted.
function createLibraryCleaner(locale, workspace, type) {
  'use strict';
  const trash = type === 'trash';
  const ROOT_ID = 'cgpt-nettoyage-date-2026';
  const BATCH_SIZE = 100; // 91 fichiers éligibles = 91 requêtes simultanées, en un seul lot.
  const BATCH_PAUSE_MS = 0;
  const MAX_PAGES = 5000;
  const imageExtensions = /\.(?:avif|bmp|dib|dng|gif|heic|heif|ico|jfif|jpe?g|jxl|png|psd|raw|svgz?|tiff?|webp)$/i;
  const fileExtensions = /\.(?:7z|csv|docm?|docx|epub|gz|html?|json|log|md|mov|mp[34]|od[fpst]|ogg|pdf|pptm?|pptx|rar|rtf|tar|tsv|txt|wav|xlsx?|xlsm|xml|zip)$/i;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let stopped = false, running = false, scanComplete = false, loadedFiles = [], eligible = [], accountId = null;
  let filterForScan = null, filterKey = null;
  let typesForScan = 0;
  function localDateKey(date) {
    return [String(date.getFullYear()).padStart(4,'0'),
      String(date.getMonth()+1).padStart(2,'0'),
      String(date.getDate()).padStart(2,'0')].join('-');
  }
  const todayKey = localDateKey(new Date());
  function dateFromKey(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw failure('invalidDate');
    const [year, month, day] = key.split('-').map(Number);
    const result = new Date(year, month-1, day, 0, 0, 0, 0);
    if (result.getFullYear() !== year || result.getMonth()+1 !== month || result.getDate() !== day) {
      throw failure('invalidDate');
    }
    return result;
  }
  const prettyDate = date => date.toLocaleDateString(locale, {
    day:'numeric', month:'long', year:'numeric'
  });
  const {$, t, update, showFailure, stopping, failure, confirmDeletion, setDateBusy, setupDates, showResults, resetResults, downloadResults} =
    ChatGPTCleanerPanel.createPanel({id:trash ? 'cgpt-file-trash' : ROOT_ID, locale, type, font:'16px/1.45 system-ui, sans-serif', workspace});
  const dateMode = $('date-mode');
  const includeFiles = $('include-files'), includeImages = $('include-images');
  const selectedTypes = () => Number(includeFiles.checked) + 2 * Number(includeImages.checked);
  const scanBtn = $('analyze'), delBtn = $('delete'), expBtn = $('export'), stopBtn = $('stop');
  const zipBtn = trash ? null : $('download-files');
  const showZip = trash ? null : $('show-zip');
  let zipId;
  function setZip(id) {
    if (!showZip) return;
    zipId = id;
    showZip.hidden = !Number.isInteger(id);
  }
  if (showZip) showZip.onclick = async () => {
    if (!Number.isInteger(zipId) || showZip.disabled) return;
    const id = zipId;
    showZip.disabled = true;
    try {
      const shown = workspace.analysis
        ? await workspace.analysis.showZip(id)
        : await browser.downloads.show(id);
      if (shown !== true && zipId === id) {
        const key = ['zipUnavailable', 'zipInProgress', 'zipMissing'].includes(shown) ? shown : 'zipRevealFailed';
        showFailure(failure(key));
      }
    } catch (error) {
      console.warn(error);
      if (zipId === id) showFailure(failure('zipRevealFailed'));
    } finally {
      showZip.disabled = false;
    }
  };
  function clearDownloadLog() {
    if (!zipBtn) return;
    setZip(null);
    $('download-summary').textContent = '';
    $('download-log').replaceChildren();
  }
  const foreverBtn = trash ? $('delete-forever') : null;
  const summary = $('summary'), preview = $('preview');
  const picker = $('chat-picker'), selectAll = $('select-all');
  const checkboxes = new Map();
  const checked = new Set();
  function fileSize(raw) {
    const size = raw.size_bytes ?? raw.file_size_bytes ?? raw.file_size ?? raw.size;
    return Number.isSafeInteger(size) && size >= 0 ? size : null;
  }
  function formatSize(bytes) {
    if (bytes === null) return '—';
    const unit = bytes >= 1e9 ? 'gigabyte' : bytes >= 1e6 ? 'megabyte' : bytes >= 1e3 ? 'kilobyte' : 'byte';
    const divisor = {gigabyte:1e9, megabyte:1e6, kilobyte:1e3, byte:1}[unit];
    return new Intl.NumberFormat(locale,{style:'unit',unit,maximumFractionDigits:1}).format(bytes/divisor);
  }
  function updateSelection() {
    const visibleCount = [...checkboxes.values()].filter(checkbox => !checkbox.parentElement.hidden).length;
    selectAll.checked = checked.size > 0 && checked.size === visibleCount;
    selectAll.indeterminate = checked.size > 0 && checked.size < visibleCount;
    delBtn.disabled = running || !scanComplete || !checked.size;
    if (foreverBtn) foreverBtn.disabled = delBtn.disabled;
    if (zipBtn) zipBtn.disabled = delBtn.disabled;
    const selection = eligible.filter(file => checked.has(file.id));
    const total = selection.some(file => file.size == null) ? null : selection.reduce((sum,file)=>sum+file.size,0);
    $('size-summary').textContent = t('sizeSummary', formatSize(total));
    $('result-count').textContent = t('eligible', eligible.length) + ' · ' + t('selected', checked.size);
  }
  function clearSelection() {
    checked.clear();
    checkboxes.clear();
    picker.hidden = true;
    preview.replaceChildren();
    selectAll.checked = selectAll.indeterminate = false;
  }
  const hiddenSelection = new WeakSet();
  preview.addEventListener('resultfilter', () => {
    for (const [id, checkbox] of checkboxes) {
      if (checkbox.parentElement.hidden) {
        if (checkbox.checked) hiddenSelection.add(checkbox);
        checkbox.checked = false;
        checked.delete(id);
      } else if (hiddenSelection.delete(checkbox)) {
        checkbox.checked = true;
        checked.add(id);
      }
    }
    updateSelection();
  });
  selectAll.onchange = () => {
    if (running || !scanComplete) return;
    checked.clear();
    for (const [id, checkbox] of checkboxes) {
      checkbox.checked = selectAll.checked && !checkbox.parentElement.hidden;
      if (checkbox.checked) checked.add(id);
    }
    updateSelection();
  };
  const setBusy = busy => {
    running = busy;
    setDateBusy(busy);
    dateMode.disabled = busy;
    includeFiles.disabled = busy;
    includeImages.disabled = busy;
    scanBtn.disabled = busy || selectedTypes() === 0;
    selectAll.disabled = busy;
    for (const checkbox of checkboxes.values()) checkbox.disabled = busy;
    delBtn.disabled = busy || !scanComplete || checked.size === 0;
    if (foreverBtn) foreverBtn.disabled = delBtn.disabled;
    if (zipBtn) zipBtn.disabled = delBtn.disabled;
    expBtn.disabled = busy || !scanComplete || eligible.length === 0;
    stopBtn.disabled = !busy;
  };
  stopBtn.onclick = () => {
    stopped = true; stopBtn.disabled = true; stopping();
    workspace.analysis?.stop(type);
  };
  // Filter changes invalidate the preview and the deletion queue.
  const invalidateSelection = () => {
    if (running) return;
    clearDownloadLog();
    scanComplete = false;
    loadedFiles = []; eligible = []; accountId = null;
    filterForScan = null; filterKey = null;
    typesForScan = 0;
    summary.textContent = ''; clearSelection();
    setBusy(false);
    if (!selectedTypes()) {
      update(t('chooseType'));
      return;
    }
    try {
      dates.read();
      update(t('ready'));
    } catch (err) { showFailure(err, false); }
  };
  const dates = setupDates(todayKey, todayKey, dateFromKey, invalidateSelection);
  includeFiles.addEventListener('change', invalidateSelection);
  includeImages.addEventListener('change', invalidateSelection);
  function parseDate(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      const ms = raw < 1e11 ? raw * 1000 : raw;
      const d = new Date(ms); return Number.isFinite(d.getTime()) ? d : null;
    }
    if (typeof raw !== 'string') return null;
    const s = raw.trim();
    if (/^\d{10,13}$/.test(s)) return parseDate(Number(s));
    // N'accepter que les horodatages ISO avec fuseau explicite.
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/i.test(s)) return null;
    const d = new Date(s); return Number.isFinite(d.getTime()) ? d : null;
  }
  function classifyFile(raw, name) {
    const mimes = [raw.mime_type, raw.content_type, raw.file_type]
      .filter(value => typeof value === 'string')
      .map(value => value.split(';', 1)[0].trim().toLowerCase())
      .filter(value => /^[a-z][\w.+-]*\/[\w.+-]+$/.test(value) &&
        value !== 'application/octet-stream' && value !== 'binary/octet-stream');
    const imageMime = mimes.some(value => value.startsWith('image/'));
    const otherMime = mimes.some(value => !value.startsWith('image/'));
    if (imageMime && otherMime) return 0;
    if (imageMime) return 2;
    if (imageExtensions.test(name)) return otherMime ? 0 : 2;
    return otherMime || fileExtensions.test(name) ? 1 : 0;
  }
  const matchesTypes = (file, types) => types === 3 || Boolean(file.type & types);

  function normaliseFile(raw, observed) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Élément de bibliothèque invalide.');
    const id = observed ? raw.id : raw.library_file_id;
    const fileId = raw.file_id;
    const name = observed ? raw.name : raw.file_name;
    const parent = raw.parent_directory_id || null;
    const stamp = observed ? (raw.record_creation_time ?? raw.file_upload_time) : raw.created_at;
    if (![id, fileId, name].every(v => typeof v === 'string' && v.trim().length > 0)
        || id.length > 512 || fileId.length > 512 || name.length > 1024
        || (parent !== null && (typeof parent !== 'string' || parent.length > 512))) {
      throw new Error('Fichier sans identifiant/nom fiable. Analyse interrompue.');
    }
    return { id, fileId, name, parent, stamp, size:fileSize(raw), date: parseDate(stamp), type: classifyFile(raw, name) };
  }
  async function getSession() {
    const res = await workspace.tab.fetch('/api/auth/session', { credentials:'include',cache:'no-store' });
    if (!res.ok) throw new Error('Session ChatGPT inaccessible (HTTP '+res.status+').');
    const data = await res.json();
    const token = data?.accessToken;
    let id = data?.user?.id || data?.account?.id || null;
    if (!id && typeof token === 'string') {
      try {
        const payload = token.split('.')[1];
        const base64 = payload.replace(/-/g,'+').replace(/_/g,'/');
        id = JSON.parse(atob(base64)).sub || null;
      } catch (_) { /* Aucun identifiant vérifiable : arrêt plutôt que supposition. */ }
    }
    if (typeof token !== 'string' || !token || typeof id !== 'string' || !id)
      throw new Error('Impossible de vérifier le compte ChatGPT.');
    return { token, id };
  }
  async function requestJson(path, session, init={}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const response = await workspace.tab.fetch(path, { credentials:'include', cache:'no-store', ...init,
        headers: { Authorization:'Bearer '+session.token, ...init.headers }, signal:ctrl.signal });
      if (!response.ok) throw new Error('HTTP '+response.status+' : arrêt de sécurité (aucune reprise automatique).');
      return await response.json();
    } finally { clearTimeout(timer); }
  }
  async function listAll(session) {
    const files = [], uniqueIds = new Set(), seenCursors = new Set();
    let pageToken = null;
    for(let page=0; page<MAX_PAGES; page++) {
      if (stopped) throw new Error('Analyse arrêtée.');
      const path = '/backend-api/files/library/nodes' + (pageToken ?
        '?'+pageToken.key+'='+encodeURIComponent(pageToken.value) : '');
      const data = trash ? await requestJson('/backend-api/files/library', session, {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({categories:[], cursor:pageToken?.value ?? null, external_account_keys:{},
          include_hidden_files:false, include_saved_entities:true, include_sites:false,
          limit:50, source:null, trashed_only:true})
      }) : await requestJson(path, session);
      let newFiles, next;
      if (trash) {
        const items = data?.items ?? data?.files ?? data?.nodes;
        if (!Array.isArray(items)) throw new Error('Unexpected trash listing.');
        newFiles = items.filter(item => item?.kind !== 'directory').map(item => {
          const id = item?.library_file_id ?? item?.id;
          const name = item?.file_name ?? item?.name;
          if (!/^libfile_[a-z0-9_]+$/i.test(id ?? '') || typeof name !== 'string' || !name.trim()) {
            throw new Error('Invalid trash file.');
          }
          const date = parseDate(item.deleted_at ?? item.trashed_at ?? item.record_deletion_time ??
            item.deletion_time ?? item.deleted_time);
          return {id, name, date, size:fileSize(item), fileId:item.file_id, parent:item.parent_directory_id ?? null,
            type:classifyFile(item, name)};
        });
        const cursor = data.next_cursor ?? data.cursor ?? null;
        if (data.has_more === true && !cursor) throw new Error('Missing trash cursor.');
        next = data.has_more === false || cursor === null ? null : {key:'cursor',value:cursor};
      } else if (Array.isArray(data?.items)) {
        newFiles = [];
        for (const item of data.items) {
          if (item?.kind === 'directory') continue;
          if (item?.kind !== 'file') throw new Error('Type d’élément inconnu.');
          newFiles.push(normaliseFile(item, true));
        }
        if (!Object.prototype.hasOwnProperty.call(data,'cursor')) throw new Error('Pagination inconnue.');
        next = data.cursor === null ? null : { key:'cursor',value:data.cursor };
      } else if (Array.isArray(data?.nodes)) {
        newFiles = data.nodes.map(item => normaliseFile(item, false));
        if (data.has_more === false) next = null;
        else if (data.has_more === true && typeof data.next_cursor === 'string') next = {key:'cursor',value:data.next_cursor};
        else if (data.has_more === true && Number.isSafeInteger(data.next_offset)) next = {key:'offset',value:data.next_offset};
        else throw new Error('Pagination ancienne inconnue.');
      } else throw new Error('Format de réponse incompatible.');
      for (const file of newFiles) if (!uniqueIds.has(file.id)) { uniqueIds.add(file.id);files.push(file); }
      // Cursor pagination has no known total. Keep room for the final account check.
      const estimate = next ? Math.floor(85 * (page + 1) / (page + 4)) : 90;
      if (!stopped) update(t('analyzing') + ' ' + t('page', page + 1) + ' · ' + t('scanned', files.length), estimate, 100);
      if (!next) return files;
      if (!['string','number'].includes(typeof next.value) || !String(next.value).length || String(next.value).length > 16384) throw new Error('Curseur de pagination invalide.');
      const key = next.key + ':' + next.value;
      if (seenCursors.has(key)) throw new Error('Pagination en boucle.');
      seenCursors.add(key); pageToken = next;
    }
    throw new Error('Trop de pages à analyser : arrêt de sécurité.');
  }
  const rowDate = ChatGPTCleanerPanel.resultDateFormatter(locale);
  const sortKeys = ['name', 'date', 'size'];
  const names = new Intl.Collator(locale, {numeric: true, sensitivity: 'base'});
  let sortKey;
  let direction;
  function updateSort(key, order) {
    sortKey = key;
    direction = order;
    for (const column of sortKeys) {
      const active = column === key;
      $(column + '-column').setAttribute('aria-sort', active ? (order === 1 ? 'ascending' : 'descending') : 'none');
      $(column + '-direction').textContent = active ? (order === 1 ? '↑' : '↓') : '↕';
    }
  }
  function compareValues(a, b, order) {
    if (a == null) return b == null ? 0 : 1;
    if (b == null) return -1;
    return order * (a - b);
  }
  function localDay(date) {
    return date && (date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate());
  }
  function orderedResults() {
    if (!sortKey) return eligible;
    return [...eligible].sort((a, b) => sortKey === 'date'
      ? compareValues(localDay(a.date), localDay(b.date), direction) || compareValues(a.size, b.size, -1)
      : sortKey === 'name' ? direction * names.compare(a.name, b.name) : compareValues(a.size, b.size, direction));
  }
  for (const key of sortKeys) $('sort-' + key).onclick = () => {
    updateSort(key, sortKey === key ? -direction : (key === 'name' ? 1 : -1));
    const ordered = orderedResults();
    const rows = document.createDocumentFragment();
    for (const file of ordered) rows.append(checkboxes.get(file.id).parentElement);
    preview.replaceChildren(rows);
    preview.scrollTop = 0;
  };
  function renderResults(matchesDate) {
    updateSort(null, 0);
    const ambiguous = filterForScan.mode === 'all' ? 0 : loadedFiles.filter(f => !f.date).length;
    const outside = loadedFiles.filter(f => f.date && !matchesDate(f.date)).length;
    const excluded = loadedFiles.length - eligible.length - ambiguous - outside;
    summary.textContent = [
      t('scanned', loadedFiles.length), t('eligible', eligible.length),
      t('outsideDate', outside), t('undated', ambiguous), t('filteredTypes', excluded)
    ].join(' · ');
    clearSelection();
    const rows = document.createDocumentFragment();
    for (const file of eligible) {
      const row = document.createElement('label');
      row.className = 'row chat-choice file-choice';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = true;
      checkbox.disabled = running;
      checkbox.onchange = () => {
        if (running || !scanComplete) return;
        if (checkbox.checked) checked.add(file.id);
        else checked.delete(file.id);
        updateSelection();
      };
      checkboxes.set(file.id, checkbox);
      checked.add(file.id);
      const text = document.createElement('span');
      text.textContent = file.name;
      const size = document.createElement('span');
      size.className = 'file-size';
      size.textContent = formatSize(file.size ?? null);
      const date = document.createElement('span');
      date.textContent = file.date ? rowDate(file.date) : '—';
      row.append(checkbox, text, date, size);
      rows.appendChild(row);
    }
    preview.replaceChildren(rows);
    picker.hidden = !eligible.length;
    updateSelection();
    if (eligible.length) showResults(eligible.length, eligible.length, eligible.filter(file => file.type === 2).length);
  }
  async function scan() {
    if (running) return;
    const types = selectedTypes();
    if (!types) return;
    stopped = false; scanComplete = false; loadedFiles=[]; eligible=[]; accountId=null;
    filterForScan=null; filterKey=null;
    clearDownloadLog();
    summary.textContent=''; clearSelection();setBusy(true);
    update(t('analyzing'), 0, 100);
    try {
      const chosenKey = dates.key();
      const filter = dates.read();
      const session = await getSession(); accountId = session.id;
      loadedFiles = await listAll(session);
      const fresh = await getSession();
      if (stopped) throw failure('stopped');
      if (fresh.id !== accountId) throw new Error('Le compte connecté a changé.');
      eligible = loadedFiles.filter(f => (filter.mode === 'all' || (f.date && filter.matches(f.date))) && matchesTypes(f, types));
      typesForScan = types;
      filterForScan = filter;
      filterKey = chosenKey;
      eligible.sort((a,b) => a.date - b.date || a.name.localeCompare(b.name));
      scanComplete = true; renderResults(filter.matches);
      update(t(eligible.length ? 'scanDone' : 'noResults'), 1, 1);
    } catch(err) { showFailure(err, stopped); loadedFiles=[];eligible=[];scanComplete=false;filterForScan=null;filterKey=null;clearSelection(); }
    finally { setBusy(false); }
  }
  function restore(values, snapshot) {
    setBusy(false);
    invalidateSelection();
    dates.restore(values);
    includeFiles.checked = Boolean(values.types & 1);
    includeImages.checked = Boolean(values.types & 2);
    setBusy(false);
    if (!snapshot) return;
    ({eligible, loadedFiles, accountId}=snapshot);
    eligible=eligible.map(file=>({...file,date:file.date ? new Date(file.date) : null}));
    loadedFiles=loadedFiles.map(file=>({...file,date:file.date ? new Date(file.date) : null}));
    typesForScan=values.types;
    filterKey=dates.key();
    filterForScan=dates.read();
    scanComplete=true;
    renderResults(filterForScan.matches);
    setBusy(false);
  }
  scanBtn.onclick = () => {
    if (!workspace.analysis) return scan();
    if (!running && selectedTypes()) return workspace.analysis.start(type, {...dates.values(), types:selectedTypes()});
  };
  expBtn.onclick = () => {
    if (!scanComplete || running || dates.key() !== filterKey || selectedTypes() !== typesForScan) return;
    downloadResults(orderedResults(), 'chatgpt-'+type+'-'+filterForScan.fileName, formatSize);
  };
  async function download() {
    if (running || !scanComplete || dates.key() !== filterKey || selectedTypes() !== typesForScan) return;
    const queue = eligible.filter(file => checked.has(file.id));
    if (!queue.length) return;
    if (workspace.analysis) return workspace.analysis.download({...dates.values(), types:typesForScan}, queue.map(file => file.id));
    stopped = false;
    setBusy(true);
    clearSelection();
    resetResults();
    clearDownloadLog();
    update(t('downloadProcessed', 0, queue.length), 0, queue.length);
    try {
      await workspace.analysis?.clear(type);
      if (stopped) throw failure('stopped');
      const session = await getSession();
      if (session.id !== accountId) throw failure('changed');
      const entries = [], failed = [];
      let bytes = 0;
      const limit = 256 * 1024 * 1024;
      for (const file of queue) {
        if (stopped) break;
        let stage = 'files/download';
        try {
          const data = await requestJson('/backend-api/files/download/'+encodeURIComponent(file.fileId), session);
          const url = typeof data === 'string' ? data : data?.download_url ?? data?.content_url ?? data?.url;
          const target = libraryDownloadTarget(url);
          stage = 'GET ' + target.hostname;
          let buffer;
          if (target.origin === 'https://chatgpt.com') {
            stage += ' (tab)';
            const result = await workspace.tab.run(async (href, remaining, token) => {
              const url = new URL(href);
              if (location.origin !== 'https://chatgpt.com' || url.origin !== location.origin) throw new Error('Unrecognized file URL');
              const response = await fetch(url, {credentials:'include', headers:{Authorization:'Bearer '+token},
                signal:AbortSignal.timeout(60000)});
              if (!response.ok || !response.body) throw new Error('HTTP '+response.status);
              const destination = new URL(response.url);
              if (destination.protocol !== 'https:' || (destination.origin !== location.origin &&
                  !/(^|\.)(oaiusercontent\.com|blob\.core\.windows\.net)$/.test(destination.hostname))) {
                await response.body.cancel();
                throw new Error('Unrecognized file URL');
              }
              if (/^(text\/html|application\/json)\b/i.test(response.headers.get('Content-Type') || '') &&
                  !/^attachment\b/i.test(response.headers.get('Content-Disposition') || '')) {
                await response.body.cancel();
                throw new Error('Unexpected download response');
              }
              const reader = response.body.getReader();
              const chunks = [];
              let size = 0;
              while (true) {
                const {done,value} = await reader.read();
                if (done) break;
                size += value.length;
                if (size > remaining) {
                  await reader.cancel();
                  throw new Error('ZIP size limit');
                }
                for (let offset=0; offset<value.length; offset+=8192) {
                  chunks.push(String.fromCharCode(...value.subarray(offset, offset+8192)));
                }
              }
              return btoa(chunks.join(''));
            }, target.href, limit-bytes, session.token);
            buffer = Uint8Array.from(atob(result), byte => byte.charCodeAt(0));
          } else {
            const response = await fetch(target, {credentials:'omit',
              redirect:'error',
              referrerPolicy:'no-referrer', signal:AbortSignal.timeout(60000)});
            if (!response.ok || !response.body) throw new Error('HTTP '+response.status);
            const reader = response.body.getReader();
            const chunks = [];
            let size = 0;
            while (true) {
              const {done,value} = await reader.read();
              if (done) break;
              size += value.length;
              if (size > limit-bytes) {
                await reader.cancel();
                throw new Error('ZIP size limit');
              }
              chunks.push(value);
            }
            buffer = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
          }
          bytes += buffer.length;
          entries.push({name:file.name, buffer});
        } catch (error) {
          const reason = /^(?:HTTP \d{3}|ZIP size limit|Unrecognized file URL|Unexpected download response)\b/.exec(error.message)?.[0] || error.name;
          const entry = document.createElement('li');
          entry.textContent = file.name + ' (' + stage + ' · ' + reason + ')';
          $('download-log').appendChild(entry);
          failed.push(file.name);
          workspace.onDownloadFailure?.(entry.textContent);
        }
        $('download-summary').textContent = t('downloadSummary', entries.length, queue.length, failed.length);
        workspace.onRetrieved?.(entries.length);
        const processed = entries.length + failed.length;
        if (!stopped) update(t('downloadProcessed', processed, queue.length), processed, queue.length);
      }
      if (stopped) { update(t('stopped'), entries.length, queue.length, 'stopped'); return; }
      if (failed.length && (!entries.length ||
          !(workspace.confirmPartial ? await workspace.confirmPartial() : await confirmDeletion('downloadPartial', failed.length, t('seeDownloadLog'), queue.length)))) {
        update(t('downloadPartial', failed.length, t('seeDownloadLog'), queue.length), queue.length, queue.length, 'error');
        return;
      }
      if (stopped) { update(t('stopped'), entries.length, queue.length, 'stopped'); return; }
      const url = URL.createObjectURL(buildLibraryZip(entries));
      try {
        const id = await browser.downloads.download({url, filename:'chatgpt-files.zip', conflictAction:'uniquify'});
        setZip(id);
        workspace.onZip?.(id);
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      update(t('downloadProgress', entries.length, queue.length), queue.length, queue.length);
    } catch (error) { showFailure(error, stopped); }
    finally {
      scanComplete = false;
      eligible = []; loadedFiles = []; accountId = null;
      filterForScan = null; filterKey = null;
      setBusy(false);
    }
  }
  if (zipBtn) zipBtn.onclick = download;
  async function applySelection(permanent = false) {
    if (!scanComplete || running || !checked.size || !accountId || !filterForScan) return;
    if (dates.key() !== filterKey || selectedTypes() !== typesForScan) {
      invalidateSelection();
      update(t('changed'));
      return;
    }
    const queue = eligible.filter(file => checked.has(file.id));
    const total = queue.length;
    const {matches:matchesDate} = filterForScan;
    stopped=false; setBusy(true);
    const confirmation = permanent ? 'confirmPermanentFiles' : trash ? 'confirmRestore' : 'confirmSelectedFiles';
    if (!await confirmDeletion(confirmation, total) || stopped) {
      setBusy(false);
      update(t('cancelled'));
      return;
    }
    clearSelection();
    resetResults();
    update(t(permanent ? 'deleting' : 'checkingSelection', 0, total), 0, total);
    let deleted=0, completed=0;
    try {
      await workspace.analysis?.clear(type);
      if (stopped) throw failure('stopped');
      // Un seul jeton pour l'opération, relié au compte analysé.
      const session = await getSession();
      if (session.id !== accountId) throw new Error('Compte différent de celui de l’analyse.');
      if (permanent) {
        if (stopped) throw failure('stopped');
        for (const file of queue) {
          if ((filterForScan.mode !== 'all' && (!file.date || !matchesDate(file.date))) || !matchesTypes(file, typesForScan) ||
              typeof file.id !== 'string' || !/^libfile_[a-z0-9_]+$/i.test(file.id) ||
              typeof file.name !== 'string' || !file.name.trim() ||
              typeof file.fileId !== 'string' || !/^file[_-][\w-]+$/.test(file.fileId) ||
              (file.parent !== null && (typeof file.parent !== 'string' ||
                !/^libdir_[\w-]+$/.test(file.parent)))) throw failure('changed');
        }
        for (const file of queue) {
          if (stopped) break;
          const query = new URLSearchParams({file_id:file.fileId, file_name:file.name, soft_delete:'false'});
          if (file.parent) query.set('parent_directory_id', file.parent);
          const response = await workspace.tab.fetch('/backend-api/files/library/files/'+encodeURIComponent(file.id)+'?'+query, {
            method:'DELETE', headers:{Authorization:'Bearer '+session.token}
          });
          if (!response.ok) throw new Error('HTTP '+response.status);
          const body = await response.text();
          if (body && JSON.parse(body)?.success !== true) throw failure('error');
          completed++;
          deleted++;
          update(t('confirmed', deleted, total), deleted, total);
        }
        if (stopped) showFailure(failure('stopped'), true, deleted, total, completed);
        return;
      }
      if (trash) {
        if (queue.some(file => (filterForScan.mode !== 'all' && (!file.date || !matchesDate(file.date))) ||
          !matchesTypes(file, typesForScan))) throw failure('changed');
        for (const file of queue) {
          if (stopped) break;
          const response = await workspace.tab.fetch('/backend-api/files/library/files/'+encodeURIComponent(file.id)+'/restore', {
            method:'POST', headers:{Authorization:'Bearer '+session.token}
          });
          if (!response.ok) throw new Error('HTTP '+response.status);
          deleted++;
          update(t('restored', deleted, total), deleted, total);
        }
        update((stopped ? t('stopped')+' ' : '')+t('restored', deleted, total), deleted, total);
        return;
      }
      if (!stopped) update(t('deleting', 0, total), 0, total);
      // Aucune route de suppression atomique multiple n'a été vérifiée :
      // chaque fichier fait l'objet de sa propre requête, jusqu'à 100 en parallèle.
      for (let offset=0; offset<queue.length && !stopped; offset+=BATCH_SIZE) {
        const batch = queue.slice(offset, offset+BATCH_SIZE);
        const results = await Promise.allSettled(batch.map(async file => {
          try {
            if ((filterForScan.mode !== 'all' && (!file.date || !matchesDate(file.date)))) {
              throw new Error('Date invalide : arrêt de sécurité.');
            }
            const query = new URLSearchParams({
              file_id:file.fileId, file_name:file.name, soft_delete:'true'
            });
            if (file.parent) query.set('parent_directory_id',file.parent);
            const url = '/backend-api/files/library/files/'+encodeURIComponent(file.id)+'?'+query;
            const json = await requestJson(url,session,{method:'DELETE'});
            if (!json || json.success !== true) {
              throw new Error('Réponse de suppression non confirmée.');
            }
            return file.id;
          } finally {
            completed++;
            if (!stopped) update(t('deleting', completed, total), completed, total);
          }
        }));
        let firstError=null;
        for (const result of results) {
          if (result.status === 'fulfilled') deleted++;
          else if (!firstError) firstError=result.reason;
        }
        if (firstError) {
          throw new Error((firstError?.message || String(firstError))+
            ' — lot partiellement traité, aucun nouveau lot lancé.');
        }
        if (offset+BATCH_SIZE<queue.length && !stopped) await wait(BATCH_PAUSE_MS);
      }
      if (stopped) showFailure(failure('stopped'), true, deleted, total, completed);
      else update(t('confirmed', deleted, total), deleted, total);
    } catch(err) {
      if (trash && !permanent) {
        const http = /\bHTTP \d{3}\b/.exec(err?.message || '');
        update((err?.cleanerMessage || t('error')) + (http ? ' ('+http[0]+')' : '') +
          ' ' + t('restored', deleted, total), deleted, total, 'error');
      } else showFailure(err, stopped, deleted, total, completed);
    }
    finally {
      // Empêche toute seconde suppression d'une liste devenue obsolète.
      scanComplete=false; eligible=[];loadedFiles=[];accountId=null;filterForScan=null;filterKey=null;clearSelection();setBusy(false);
      resetResults();
    }
  }
  delBtn.onclick = () => applySelection();
  if (foreverBtn) foreverBtn.onclick = () => applySelection(true);
  setBusy(false);
  return {scan, restore, download, confirmDeletion, selectFiles(ids) {
    const selected = new Set(ids);
    checked.clear();
    for (const [id, checkbox] of checkboxes) {
      checkbox.checked = selected.has(id);
      if (checkbox.checked) checked.add(id);
    }
    updateSelection();
  }, showDownloadLog(failures, progress) {
    setZip(progress?.zipId);
    if (!zipBtn) return;
    $('download-summary').textContent = t('downloadSummary', progress?.retrieved ?? 0, progress?.max ?? 0, failures.length);
    const list = $('download-log');
    list.replaceChildren(...failures.map(name => {
      const item = document.createElement('li');
      item.textContent = name;
      return item;
    }));
  },  busy:setBusy, update, stop:()=>stopBtn.onclick(),
    snapshot:()=>scanComplete ? {
      eligible:eligible.map(file=>({...file,date:file.date?.toISOString() ?? null})),
      loadedFiles:loadedFiles.map(file=>({date:file.date?.toISOString() || null})), accountId
    } : null};
}
ChatGPTCleanerPanel.cleaners.files = (locale, workspace) => createLibraryCleaner(locale, workspace, 'files');
void (ChatGPTCleanerPanel.cleaners.trash = (locale, workspace) => createLibraryCleaner(locale, workspace, 'trash'));
