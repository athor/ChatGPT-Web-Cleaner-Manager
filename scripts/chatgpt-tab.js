'use strict';

function createChatGPTTab(tabId) {
  async function run(func, ...args) {
    const [frame] = await browser.scripting.executeScript({
      target: {tabId}, world: 'MAIN', func, args, injectImmediately: true
    });
    if (!frame || Object.hasOwn(frame, 'error')) {
      throw new Error(frame?.error?.message || String(frame?.error || 'ChatGPT tab is unavailable.'));
    }
    return frame.result;
  }
  return {
    run,
    scrollSidebar(previousCount = null) {
      return run(previousCount => {
        if (location.origin !== 'https://chatgpt.com') throw new Error('ChatGPT tab is unavailable.');
        const outsideHistory = 'main, article, [role="main"], [aria-hidden="true"], [inert], [role="menu"], [role="dialog"], [data-sidebar-keep-open="true"], [href*="/project/"], [href*="/g/"]';
        const visible = node => node.getClientRects().length && !node.closest(outsideHistory) &&
          getComputedStyle(node).visibility === 'visible';
        const links = [...document.querySelectorAll(
          'a[href^="/c/"], [data-conversation-options-trigger], [data-testid^="history-item-"]'
        )].filter(visible);
        const count = links.length;
        if (previousCount !== null) return {waiting:count <= previousCount};

        const last = links.at(-1);
        const sidebar = last?.closest('nav, aside, [role="navigation"], #stage-slideover-sidebar, #history');
        let showMore;
        if (sidebar) {
          const label = /^(afficher plus|voir plus|show more|load more|mostrar m[aá]s|mehr anzeigen|mostra altro|meer weergeven|pokaż więcej|показать ещё|더 보기|もっと見る|显示更多)$/iu;
          const controls = 'button[type="button"][data-color="secondary"][data-variant="ghost"][data-size="xl"], a[href*="/project/"], a[href*="/g/"]';
          for (const node of sidebar.querySelectorAll(controls)) {
            if (!(last.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
            if (node.matches('a') && node.getClientRects().length) break;
            if (!visible(node) || !label.test(node.textContent.trim().replace(/\s+/g, ' '))) continue;
            showMore = node;
            break;
          }
        }
        if (showMore) {
          if (showMore.disabled || showMore.matches('[aria-disabled="true"], [aria-busy="true"]')) {
            return {waiting:true};
          }
          showMore.click();
          return {clickedAtCount:count};
        }
        for (const link of links.reverse()) {
          for (let pane = link.parentElement; pane && pane !== document.body; pane = pane.parentElement) {
            if (pane.clientHeight === 0 || !['auto', 'scroll'].includes(getComputedStyle(pane).overflowY)) continue;
            const remaining = pane.scrollHeight - pane.clientHeight - pane.scrollTop;
            if (remaining <= 1) return {height:pane.scrollHeight, moved:false};
            pane.scrollBy({top:Math.max(1, Math.floor(pane.clientHeight * 0.85)), behavior:'instant'});
            return {height:pane.scrollHeight, moved:true};
          }
        }
        return null;
      }, previousCount);
    },
    sidebar(items) {
      return run(items => {
        if (location.origin !== 'https://chatgpt.com') throw new Error('ChatGPT tab is unavailable.');
        return globalThis.ChatGPTCleanerSidebar(items);
      }, items);
    },
    async fetch(path, init = {}) {
      const {signal, method = 'GET', headers = {}, body = null} = init;
      if (signal?.aborted) throw signal.reason;
      const reply = await run(async (path, method, headers, body) => {
        if (location.origin !== 'https://chatgpt.com' || !path.startsWith('/') || path.startsWith('//')) {
          throw new Error('ChatGPT tab is unavailable.');
        }
        const response = await fetch(path, {
          method, headers, body, credentials:'include', cache:'no-store', signal:AbortSignal.timeout(30000)
        });
        return {status:response.status, retryAfter:response.headers.get('Retry-After'), body:await response.text()};
      }, path, method, headers, body);
      if (signal?.aborted) throw signal.reason;
      const headersOut = reply.retryAfter === null ? {} : {'Retry-After':reply.retryAfter};
      return new Response([204,205,304].includes(reply.status) ? null : reply.body,
        {status:reply.status, headers:headersOut});
    }
  };
}

