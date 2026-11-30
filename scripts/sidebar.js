(() => {
  'use strict';
  function getId(node) {
    const trigger = node.matches('[data-conversation-options-trigger]') ? node :
      node.querySelector('[data-conversation-options-trigger]');
    let id = trigger?.getAttribute('data-conversation-options-trigger') || '';
    if (!id) {
      const link = node.matches('a[href]') ? node : node.querySelector('a[href*="/c/"]');
      const match = (link?.getAttribute('href') || '').match(/(?:^|\/)c\/([A-Za-z0-9_-]{12,128})(?:[?#/]|$)/);
      id = match?.[1] || '';
    }
    if (!id) {
      const testid = node.getAttribute('data-testid') || '';
      const match = testid.match(/^history-item-([A-Za-z0-9_-]{12,128})$/);
      id = match?.[1] || '';
    }
    return /^[A-Za-z0-9_-]{12,128}$/.test(id) ? id : null;
  }
  // Récolte les IDs classiques ET les entrées sans lien de l'interface 2026.
  // Correspondance par titre : exige un titre strictement UNIQUE dans la page
  // de métadonnées ET strictement UNIQUE dans la colonne. Rien de flou.
  function collectSidebar(metaItems=[]) {
    const found = new Map();
    const stats={ direct:0, title:0, ambiguous:0, matchedTexts:0 };
    const leftLimit=Math.min(530,Math.max(365,innerWidth*0.55));
    function inLeft(node) {
      if (!node?.isConnected) return false;
      const r=node.getBoundingClientRect();
      if (!r.width || !r.height || r.left<0 || r.left>=leftLimit) return false;
      if (node.closest('main,[role="main"],article,[data-sidebar-keep-open="true"],'+
         '[href*="/project/"],[href*="/g/"]')) return false;
      const cs=getComputedStyle(node);
      if (cs.display==='none' || cs.visibility!=='visible') return false;
      // Si un parent a aria-hidden, sa présence ne suffit pas.
      if (node.closest('[aria-hidden="true"]')) return false;
      return true;
    }
    const older=[...document.querySelectorAll(
      '[data-sidebar-item="true"],nav a[href*="/c/"],aside a[href*="/c/"],'+
      'nav li[data-testid^="history-item-"],aside li[data-testid^="history-item-"],'+
      '[data-conversation-options-trigger],a[href^="/c/"],'+
      '[data-testid^="history-item-"]')];
    for (const node of older) {
      if (!inLeft(node)) continue;
      const id=getId(node) || getId(node.closest('[data-sidebar-item],li')||node);
      if (!id || found.has(id)) continue;
      const title=(node.getAttribute('aria-label') ||
        node.querySelector('a[href*="/c/"]')?.textContent || node.textContent || '')
        .replace(/\s+/g,' ').trim().slice(0,200);
      found.set(id,{id,title, mode:'id'});
      stats.direct++;
    }
    const counts = new Map();
    for (const item of metaItems) {
      if (!item || typeof item.id!=='string' || typeof item.title!=='string') continue;
      const name=item.title.replace(/\s+/g,' ').trim();
      if (name) counts.set(name,(counts.get(name)||0)+1);
    }
    const targets=new Set([...counts].filter(([name,n])=>n===1 && name.length>=3).map(([n])=>n));
    if (targets.size) {
      // Dans certaines versions ChatGPT, chaque conversation n'est qu'un <div>
      // sans ID, href ni data-*. On repère son texte, sans explorer l'API paginée.
      const matches=new Map();
      const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
      let t;
      while ((t=walker.nextNode())) {
        const name=(t.nodeValue||'').replace(/\s+/g,' ').trim();
        if (!targets.has(name)) continue;
        const node=t.parentElement;
        if (!inLeft(node)) continue;
        if (node.closest('header,footer,[role="dialog"],form')) continue;
        const list=matches.get(name)||[];
        list.push(node);
        matches.set(name,list);
        stats.matchedTexts++;
      }
      for (const item of metaItems) {
        if (!item || typeof item.id!=='string' || typeof item.title!=='string') continue;
        const name=item.title.replace(/\s+/g,' ').trim();
        if (!targets.has(name) || found.has(item.id)) continue;
        const nodes=matches.get(name)||[];
        if (nodes.length!==1) { if(nodes.length>1) stats.ambiguous++; continue; }
        found.set(item.id,{id:item.id,title:name,mode:'titre'});
        stats.title++;
      }
    }
    return {found,stats};
  }
  globalThis.ChatGPTCleanerSidebar = metaItems => {
    const {found, stats} = collectSidebar(metaItems);
    return {rows:[...found], stats, path:location.pathname};
  };
})();
