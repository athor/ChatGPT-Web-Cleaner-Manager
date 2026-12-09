/**
 * V4 RAPIDE : nettoyage des conversations identifiees par ID dans la colonne gauche.
 * Date par defaut : 7 jours plus tot, a 00:00 (heure locale).
 * Une conversation est eligible si sa DERNIERE ACTIVITE est avant cette date.
 * Analyse uniquement les chats deja presents dans le DOM de gauche ;
 * pagination des METADONNEES pour verifier les dates (100/page, max 12 pages).
 * Aucune suppression pendant l'analyse. Les chats sans ID direct, date fiable,
 * ou metadata verifyable sont conserves ; chats courants, epingles, archives,
 * en projet et par GPT de projet egalement.
 * Confirmation manuelle, toutes les conversations eligibles par defaut (modifiable),
 * 0,5 seconde entre chaque suppression par defaut (modifiable : 0.5, 1, 2, 4 s),
 * arret sur erreur/HTTP 429.
 * API interne non officielle et susceptible de changer ; aucun envoi externe.
 */
void (ChatGPTCleanerPanel.cleaners.chats = (locale, workspace) => {
  'use strict';
  const PANEL_ID = 'cgpt-nettoyage-chats-visibles-v4';
  const LIST_LIMIT = 100;                   // Taille de page acceptee par le backend
  const MAX_META_PAGES = 12;                // Plafond lecture : 1200 metadonnees
  const READ_DELAY_MS = 3000;              // Pauses entre lectures
  const REQUEST_TIMEOUT_MS = 30000;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const dateKey = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'),
    String(d.getDate()).padStart(2,'0')].join('-');
  const todayKey = dateKey(new Date());
  const dateFormat = ChatGPTCleanerPanel.resultDateFormatter(locale);
  const timeFormat = new Intl.DateTimeFormat(locale, {hour:'2-digit', minute:'2-digit'});
  const formatTime = date => timeFormat.formatToParts(date).map(part =>
    part.type === 'literal' && part.value === ':' && locale === 'en' ? 'h' : part.value
  ).join('');
  function cutoffFrom(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key > todayKey) throw failure('invalidDate');
    const [y,m,d] = key.split('-').map(Number);
    const value = new Date(y,m-1,d,0,0,0,0);
    if (value.getFullYear() !== y || value.getMonth()+1 !== m || value.getDate() !== d)
      throw failure('invalidDate');
    return value;
  }
  function asDate(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      const d = new Date(raw < 1e11 ? raw*1000 : raw);
      return Number.isFinite(d.getTime()) && d.getFullYear() >= 2020 &&
        d.getTime() <= Date.now()+86400000 ? d : null;
    }
    if (typeof raw !== 'string') return null;
    if (/^(?:\d{10}(?:\.\d+)?|\d{13})$/.test(raw)) return asDate(Number(raw));
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/i.test(raw))
      return null;
    const d = new Date(raw);
    return Number.isFinite(d.getTime()) && d.getFullYear() >= 2020 &&
      d.getTime() <= Date.now()+86400000 ? d : null;
  }
  async function collectSidebar(metaItems = []) {
    const result = await workspace.tab.sidebar(metaItems);
    currentPath = result.path;
    return {found:new Map(result.rows), stats:result.stats};
  }
  async function fetchLocal(path, init={}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await workspace.tab.fetch(path, { credentials:'include', cache:'no-store', ...init, signal:ctrl.signal });
    } finally { clearTimeout(timer); }
  }
  async function session() {
    const res = await fetchLocal('/api/auth/session');
    if (!res.ok) throw Error('Session inaccessible (HTTP '+res.status+').');
    const obj = await res.json();
    const token = obj?.accessToken;
    let account = obj?.user?.id || obj?.account?.id || null;
    if (!account && typeof token === 'string') {
      try {
        const payload = token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
        account = JSON.parse(atob(payload)).sub || null;
      } catch (_) { /* Aucun compte vérifiable : arrêt. */ }
    }
    if (typeof token !== 'string' || token.length < 20 ||
        typeof account !== 'string' || !account) throw Error('Identité de session non vérifiable.');
    return { token, account };
  }
  // Lecture d'une page precise. 429, 401 et 5xx = arret sans nouvelle tentative.
  async function requestMeta(sess, offset) {
    const path='/backend-api/conversations?offset='+offset+'&limit='+LIST_LIMIT+
      '&order=updated&is_archived=false';
    const res = await fetchLocal(path, {headers:{Authorization:'Bearer '+sess.token}});
    if (!res.ok) {
      const ra=res.headers.get('Retry-After');
      throw Error('Lecture métadonnées HTTP '+res.status+
        (ra?' (Retry-After : '+ra+')':'')+'. Aucun effacement lancé.');
    }
    const data=await res.json();
    if (!Array.isArray(data?.items) || data.items.length>LIST_LIMIT)
      throw Error('Format imprévu de la liste de conversations. Arrêt sécurisé.');
    return {items:data.items,total:Number.isSafeInteger(data.total) && data.total>=0 ? data.total : null};
  }
  async function readPages(sess, targetIds, cutoff) {
    const result=[], offsets=new Map(), already=new Set(), duplicates=new Set();
    let offset=0, pages=0, total=null, reason='maximum '+MAX_META_PAGES+' pages atteint';
    let previousDate = Infinity, ordered = true, covered = false;
    while (pages<MAX_META_PAGES) {
      if (stop) throw Error('Analyse interrompue : aucune suppression.');
      if (pages>0) await wait(READ_DELAY_MS);
      if (stop) throw Error('Analyse interrompue : aucune suppression.');
      const page=await requestMeta(sess,offset);
      pages++;
      if (page.total!==null) total=page.total;
      for (const item of page.items) {
        if (cutoff) {
          const date = asDate(item?.update_time);
          if (!date || +date > previousDate || typeof item?.id !== 'string') ordered = false;
          if (date) previousDate = +date;
        }
        if (!item || typeof item.id!=='string') continue;
        if (already.has(item.id)) {duplicates.add(item.id);continue;}
        already.add(item.id);
        result.push(item);
        offsets.set(item.id, offset);
      }
      let matched=0;
      if (targetIds) for (const id of targetIds) if (already.has(id)) matched++;
      if (!stop) update(t('analyzing') + ' ' + t('page', pages),
        targetIds?.size ? Math.min(99, Math.floor(100 * matched / targetIds.size)) : Math.round(100 * pages / MAX_META_PAGES), 100);
      offset+=page.items.length;
      if (targetIds?.size && matched===targetIds.size) {reason='tous les IDs visibles retrouvés';break;}
      if (page.items.length<LIST_LIMIT || (total!==null && offset>=total)) {
        covered = true;
        reason='fin de liste renvoyée par ChatGPT';break;
      }
      if (cutoff && ordered && previousDate < cutoff) {
        covered = true;
        reason='date de début dépassée';break;
      }
    }
    return {items:result,offsets,duplicates,pages,reason,total,covered};
  }
  async function readSelectedPages(sess, selected, snapshotOffsets) {
    // Pour verifier juste avant de supprimer, recharger seulement les pages
    // ou les candidats avaient ete trouves lors de l'analyse.
    const offsets=[...new Set(selected.map(x=>snapshotOffsets.get(x.id)))].sort((a,b)=>a-b);
    if (offsets.some(x=>!Number.isSafeInteger(x)))
      throw Error('Position de métadonnées indisponible : aucune suppression.');
    const found=new Map();
    for (let i=0;i<offsets.length;i++) {
      if (stop) throw Error('Arrêt demandé avant toute suppression.');
      if(i>0) await wait(READ_DELAY_MS);
      if (stop) throw Error('Arrêt demandé avant toute suppression.');
      update(t('checkingSelection') + ' ' + t('page', i), 0, selected.length);
      const p=await requestMeta(sess,offsets[i]);
      if (!stop) update(t('checkingSelection') + ' ' + t('page', i + 1), 0, selected.length);
      for (const item of p.items) if (item && typeof item.id==='string') {
        if (found.has(item.id)) throw Error('Pagination instable : ID dupliqué, arrêt.');
        found.set(item.id,item);
      }
    }
    return found;
  }
  let currentPath = '';
  const currentChatId=() =>
    (currentPath.match(/(?:^|\/)c\/([A-Za-z0-9_-]{12,128})(?:\/|$)/)||[])[1]||null;
  const special=item => Boolean(item && (
    item.pinned_time!=null || item.is_starred===true ||
    item.is_archived===true || item.is_visible===false ||
    item.project_id || item.project_uuid || item.current_project_id ||
    item.project?.id || item.project_info?.id || item.current_project?.id ||
    (typeof item.gizmo_id==='string' && item.gizmo_id.startsWith('g-p-'))
  ));

  const {$, t, update, showFailure, stopping, failure, confirmDeletion, setDateBusy, setupDates, showResults, resetResults, downloadResults} =
    ChatGPTCleanerPanel.createPanel({id:PANEL_ID, locale, type:'chats', font:'16px/1.45 system-ui,sans-serif', workspace});
  const btnScan=$('analyze'),
        btnDel=$('delete'), btnStop=$('stop'), btnCsv=$('export'),
        summary=$('summary'), preview=$('preview');
  const dateMode=$('date-mode');
  const picker=$('chat-picker'), selectAll=$('select-all');
  const checkedIds=new Set(), checkboxes=new Map();
  const dates=setupDates(todayKey, todayKey, cutoffFrom, reset);
  let filterForScan=null;
  let running=false, stop=false, eligible=[], selectionKey=null, accountId=null,
      capturedIds=new Set(), unmatched=0, missingDates=0, skippedSpecial=0,
      skippedTitle=0, skippedDuplicates=0, scannedPages=0, scanReason='',
      metaOffsets=new Map(), matchStats={direct:0,title:0,ambiguous:0,matchedTexts:0},pageSnapshot=[];

  function clearPicker() {
    checkedIds.clear();
    checkboxes.clear();
    preview.replaceChildren();
    picker.hidden=true;
    selectAll.checked=false;
    selectAll.indeterminate=false;
  }
  function busy(on) {
    running=on; btnScan.disabled=on; btnStop.disabled=!on;
    setDateBusy(on); dateMode.disabled=on;
    selectAll.disabled=on;
    for (const checkbox of checkboxes.values()) checkbox.disabled=on;
    btnDel.disabled=on || !checkedIds.size || !selectionKey;
    btnCsv.disabled=on || !eligible.length || !selectionKey;
  }
  function reset() {
    if (running) return;
    eligible=[]; selectionKey=null; filterForScan=null; accountId=null; capturedIds=new Set();
    unmatched=0; missingDates=0; skippedSpecial=0; skippedTitle=0;
    skippedDuplicates=0; scannedPages=0; scanReason=''; metaOffsets=new Map();pageSnapshot=[];
    matchStats={direct:0,title:0,ambiguous:0,matchedTexts:0};
    summary.textContent=''; clearPicker(); busy(false);
    update(t('ready'));
  }
  const hiddenSelection = new WeakSet();
  preview.addEventListener('resultfilter', () => {
    for (const [id, checkbox] of checkboxes) {
      if (checkbox.parentElement.hidden) {
        if (checkbox.checked) hiddenSelection.add(checkbox);
        checkbox.checked = false;
        checkedIds.delete(id);
      } else if (hiddenSelection.delete(checkbox)) {
        checkbox.checked = true;
        checkedIds.add(id);
      }
    }
    renderSummary();
  });
  selectAll.onchange=() => {
    if (running || !selectionKey) return;
    checkedIds.clear();
    for (const [id, checkbox] of checkboxes) {
      checkbox.checked = selectAll.checked && !checkbox.parentElement.hidden;
      if (checkbox.checked) checkedIds.add(id);
    }
    renderSummary();
  };
  btnStop.onclick=() => {
    stop=true; btnStop.disabled=true; stopping();
    workspace.analysis?.stop('chats');
  };
  function renderSummary() {
    const count=checkedIds.size;
    $('result-count').textContent=t('eligible', eligible.length)+' · '+t('selected', count);
    const visibleCount = [...checkboxes.values()].filter(checkbox => !checkbox.parentElement.hidden).length;
    selectAll.checked=count>0 && count===visibleCount;
    selectAll.indeterminate=count>0 && count<visibleCount;
    btnDel.disabled=running || !count || !selectionKey;
    summary.textContent = [
      t('scanned', capturedIds.size), t('identified', matchStats.direct, skippedTitle),
      t('eligible', eligible.length), t('page', scannedPages),
      t('unmatched', unmatched), t('undated', missingDates), t('protected', skippedSpecial),
      t('duplicates', skippedDuplicates), t('selected', count)
    ].join(' · ');
  }
  const names = new Intl.Collator(locale, {numeric: true, sensitivity: 'base'});
  const sortKeys = ['date', 'name'];
  let sortKey;
  let direction;
  function updateSort(key, order) {
    sortKey = key;
    direction = order;
    for (const column of sortKeys) {
      $(column + '-column').setAttribute('aria-sort', column !== key ? 'none' : order === 1 ? 'ascending' : 'descending');
      $(column + '-direction').textContent = column !== key ? '↕' : order === 1 ? '↑' : '↓';
    }
  }
  function orderedResults() {
    if (!sortKey) return eligible;
    return [...eligible].sort((a, b) => direction * (sortKey === 'date'
      ? a.updated - b.updated
      : names.compare(a.title || t('untitled'), b.title || t('untitled'))));
  }
  for (const key of sortKeys) $('sort-' + key).onclick = () => {
    updateSort(key, sortKey === key ? -direction : key === 'name' ? 1 : -1);
    const ordered = orderedResults();
    const rows = document.createDocumentFragment();
    for (const chat of ordered) rows.append(checkboxes.get(chat.id).parentElement);
    preview.replaceChildren(rows);
    preview.scrollTop = 0;
  };
  function render() {
    updateSort(null, 0);
    const rows=document.createDocumentFragment();
    for (const chat of eligible) {
      const row=document.createElement('label');
      row.className='row chat-choice chat-result';
      const checkbox=document.createElement('input');
      checkbox.type='checkbox';
      checkbox.checked=true;
      checkbox.onchange=() => {
        if (running || !selectionKey) return;
        if (checkbox.checked) checkedIds.add(chat.id);
        else checkedIds.delete(chat.id);
        renderSummary();
      };
      checkedIds.add(chat.id);
      checkboxes.set(chat.id, checkbox);
      const text=document.createElement('span');
      const date = document.createElement('span'), time = document.createElement('span');
      date.className = 'chat-date';
      date.textContent = dateFormat(chat.updated);
      text.textContent = chat.title || t('untitled');
      row.append(checkbox, date, time, text);
      rows.appendChild(row);
    }
    preview.replaceChildren(rows);
    picker.hidden=!eligible.length;
    if (eligible.length) showResults(eligible.length, checkedIds.size);
    renderSummary();
  }
  async function scan() {
    if(running)return;
    reset(); busy(true); stop=false;
    update(t('analyzing'), 0, 100);
    try {
      const key=dates.key(), filter=dates.read();
      const bounded = filter.mode === 'on' || filter.mode === 'between';
      let auth, paged, remaining;
      if (bounded && workspace.tab.scrollSidebar) {
        auth = await session();
        paged = await readPages(auth, null, filter.first);
        if (paged.covered) {
          remaining = new Set(paged.items.filter(item => {
            const date = asDate(item.update_time);
            return date && filter.matches(date) && !special(item) && !paged.duplicates.has(item.id);
          }).map(item => item.id));
        }
      }
      // La barre latérale ne fournit pas elle-même les dates.
      if (workspace.tab.scrollSidebar) {
        let previousHeight, pendingCount = null, stable = 0, waits = 0;
        while (!stop) {
          if (remaining) {
            const {found} = await collectSidebar();
            for (const id of found.keys()) remaining.delete(id);
            remaining.delete(currentChatId());
            if (!remaining.size || stop) break;
          }
          const state = await workspace.tab.scrollSidebar(pendingCount);
          if (!state || stop) break;
          if (state.waiting) {
            // ChatGPT can leave “Show more” visible at the end of the history.
            if (++waits >= 20) break;
            await wait(500);
            continue;
          }
          waits = 0;
          if (state.clickedAtCount !== undefined) {
            pendingCount = state.clickedAtCount;
            stable = 0;
            await wait(250);
            continue;
          }
          if (pendingCount !== null) {
            pendingCount = null;
            continue;
          }
          stable = !state.moved && state.height === previousHeight ? stable + 1 : 0;
          if (stable >= 4) break;
          previousHeight = state.height;
          await wait(state.moved ? 250 : 1000);
        }
        if (stop) throw failure('stopped');
      }
      const initial=await collectSidebar();
      const directIds=new Set(initial.found.keys());
      if (!directIds.size)
        throw failure('noSidebar');
      auth ??= await session();
      accountId=auth.account;
      paged ??= await readPages(auth,directIds);
      if (stop) throw failure('stopped');
      scannedPages=paged.pages;scanReason=paged.reason;
      metaOffsets=paged.offsets;
      pageSnapshot=paged.items;
      const result=await collectSidebar(pageSnapshot);
      if (stop) throw failure('stopped');
      const sidebar=new Map([...result.found].filter(([id,v])=>directIds.has(id) && v.mode==='id'));
      matchStats={...result.stats,title:0};
      capturedIds=new Set(sidebar.keys());
      if (!sidebar.size) throw failure('noSidebar');
      const pageMap=new Map(pageSnapshot.filter(x=>x && typeof x.id==='string').map(x=>[x.id,x]));
      const active=currentChatId();
      for (const id of directIds) {
        const dom=sidebar.get(id);
        if (!dom) continue;
        const item=pageMap.get(id);
        if (!item) {unmatched++;continue;}
        if (paged.duplicates.has(id)) {skippedDuplicates++;continue;}
        if (id===active || special(item)) {skippedSpecial++;continue;}
        // Aucune estimation a partir de create_time, uniquement update_time.
        const updated=asDate(item.update_time);
        if (!updated) {missingDates++;continue;}
        if (filter.matches(updated)) {
          eligible.push({id,updated,title:String(item.title||dom.title).slice(0,200),mode:'id'});
        }
      }
      skippedTitle=result.stats.title;
      selectionKey=key;
      filterForScan=filter;
      render();
      update(t(eligible.length ? 'scanDone' : 'noResults'), 1, 1);
    } catch(e) {
      eligible=[];selectionKey=null;filterForScan=null;
      summary.textContent='';clearPicker();
      showFailure(e, stop);
    } finally {busy(false);}
  }
  function restore(values, snapshot) {
    busy(false);
    reset();
    dates.restore(values);
    if (!snapshot) return;
    ({eligible, accountId, capturedIds, metaOffsets, matchStats, scannedPages, unmatched,
      missingDates, skippedSpecial, skippedTitle, skippedDuplicates}=snapshot);
    capturedIds=new Set(capturedIds);
    metaOffsets=new Map(metaOffsets);
    eligible=eligible.map(chat=>({...chat, updated:new Date(chat.updated)}));
    selectionKey=dates.key();
    filterForScan=dates.read();
    render();
    busy(false);
  }
  btnScan.onclick=() => {
    if (!workspace.analysis) return scan();
    if (!running) return workspace.analysis.start('chats', dates.values());
  };
  btnCsv.onclick=() => {
    if(running || !selectionKey || dates.key()!==selectionKey)return;
    downloadResults(orderedResults().map(chat=>({date:chat.updated, name:chat.title || t('untitled')})),
      'chats-visibles-'+filterForScan.fileName);
  };
  btnDel.onclick=async () => {
    if (running || !selectionKey || !eligible.length) return;
    if (dates.key() !== selectionKey) {reset();return;}
    const chosen=eligible.filter(chat=>checkedIds.has(chat.id));
    if (!chosen.length) return;
    if (chosen.some(x=>x.mode!=='id')) {
      update(t('changed'), undefined, undefined, 'error');return;
    }
    const {matches:matchesDate}=filterForScan;
    stop=false; busy(true);
    if (!await confirmDeletion('confirmChats', chosen.length) || stop) {
      busy(false);
      update(t('cancelled'));
      return;
    }
    update(t('checkingSelection'), 0, chosen.length);
    let deleted=0;
    const deletedIds = [];
    let stage='1/7';
    try {
      await workspace.analysis?.clear('chats');
      if (stop) throw failure('stopped');
      stage='2/7';
      const auth=await session();
      if (auth.account!==accountId) throw Error('Compte ChatGPT changé : arrêt.');
      stage='3/7';
      const freshMap=await readSelectedPages(auth,chosen,metaOffsets);
      // Revalidation complete avant toute requete d'effacement : si une date,
      // un titre ou une page a change, ne lancer AUCUNE suppression.
      stage='4/7';
      const freshSidebar=(await collectSidebar()).found;
      for (const c of chosen) {
        const item=freshMap.get(c.id), row=freshSidebar.get(c.id);
        const d=asDate(item?.update_time);
        if (!item || !row || row.mode!=='id' || !d || !matchesDate(d) ||
            String(item.title||row.title).slice(0,200)!==c.title || special(item) ||
            c.id===currentChatId())
          throw failure('changed');
      }
      if (!stop) update(t('confirmed', 0, chosen.length), 0, chosen.length);
      for (let i=0;i<chosen.length;i++) {
        if(stop) break;
        if(i>0) await wait(500);
        if(stop)break;
        const chat=chosen[i];
        stage='5/7';
        const visible=(await collectSidebar()).found;
        if (stop) break;
        if (!capturedIds.has(chat.id) || !matchesDate(chat.updated) ||
            chat.id===currentChatId() || !visible.has(chat.id))
          throw Error('Chat déplacé, ouvert ou non visible : arrêt.');
        stage='6/7';
        const response=await fetchLocal('/backend-api/conversation/id/'+encodeURIComponent(chat.id),{
          method:'DELETE',headers:{Authorization:'Bearer '+auth.token}
        });
        if (!response.ok) {
          const ra=response.headers.get('Retry-After');
          throw Error(`HTTP ${response.status}${ra?' ; Retry-After : '+ra:''}. Arrêt sans nouvelle tentative.`);
        }
        stage='7/7';
        const body=await response.text();
        if (body.trim()) {
          let obj;
          try {obj=JSON.parse(body);} catch(_) {throw Error('Réponse non JSON, résultat incertain : arrêt.');}
          if (!obj || obj.success===false || obj.deleted===false || obj.error)
            throw Error('Suppression non confirmée par le serveur : arrêt.');
        }
        deletedIds.push(chat.id);
        deleted++;
        if (!stop) update(t('confirmed', deleted, chosen.length), deleted, chosen.length);
      }
      if (stop) showFailure(failure('stopped'), true, deleted, chosen.length);
      else update(t('confirmed', deleted, chosen.length), deleted, chosen.length);
    } catch(e) {
      if (stop) {
        showFailure(e, true, deleted, chosen.length);
      } else {
        const detail = String(e?.message || e).replace(/\s+/g, ' ').slice(0, 240);
        update('[' + stage + '] ' + detail + ' · ' + t('confirmed', deleted, chosen.length),
          deleted, chosen.length, 'error');
      }
    } finally {
      if (deletedIds.length && workspace.analysis) {
        try {
          await workspace.analysis.hideDeletedChats(deletedIds);
        } catch (error) {
          console.warn('Chat Cleaner: sidebar update failed', error);
        }
      }
      eligible=[];selectionKey=null;filterForScan=null;accountId=null;capturedIds=new Set();
      clearPicker();busy(false);
      resetResults();
    }
  };
  busy(false);
  return {scan, restore, busy, update, stop:()=>btnStop.onclick(), snapshot:()=>selectionKey ? {
    eligible:eligible.map(chat=>({...chat, updated:chat.updated.toISOString()})),
    accountId, capturedIds:[...capturedIds], metaOffsets:[...metaOffsets], matchStats, scannedPages, unmatched, missingDates,
    skippedSpecial, skippedTitle, skippedDuplicates
  } : null};

});
