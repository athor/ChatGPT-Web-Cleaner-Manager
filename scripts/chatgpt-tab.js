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
    scrollSidebar() {
      return run(() => {
        if (location.origin !== 'https://chatgpt.com') throw new Error('ChatGPT tab is unavailable.');
        const links = document.querySelectorAll('a[href^="/c/"], [data-conversation-options-trigger]');
        for (const link of Array.from(links).reverse()) {
          if (!link.getClientRects().length || link.closest('main, article, [role="main"], [aria-hidden="true"]')) continue;
          for (let pane = link.parentElement; pane && pane !== document.body; pane = pane.parentElement) {
            if (pane.clientHeight === 0 || !['auto', 'scroll'].includes(getComputedStyle(pane).overflowY)) continue;
            const remaining = pane.scrollHeight - pane.clientHeight - pane.scrollTop;
            if (remaining <= 1) return {height:pane.scrollHeight, moved:false};
            pane.scrollBy({top:Math.max(1, Math.floor(pane.clientHeight * 0.85)), behavior:'instant'});
            return {height:pane.scrollHeight, moved:true};
          }
        }
        return null;
      });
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

