(() => {
  'use strict';
  const id = 'chatgpt-cleaner-overlay';
  const existing = document.getElementById(id);
  const url = browser.runtime.getURL('popup.html') + '?rev=1.20.10';
  if (existing?.src.startsWith(url + '#')) {
    existing.hidden = !existing.hidden;
    existing.style.setProperty('display', existing.hidden ? 'none' : 'block', 'important');
    return;
  }

  const frame = document.createElement('iframe');
  existing?.remove();
  const {protocol, host} = new URL(url);
  const origin = protocol + '//' + host;
  frame.id = id;
  frame.setAttribute('aria-label', 'ChatGPT Cleaner Manager');
  frame.src = url + '#' + globalThis.chatgptCleanerOverlayToken;
  frame.style.cssText = 'all:initial!important;display:block!important;position:fixed!important;top:8px!important;right:8px!important;z-index:2147483647!important;border:0!important;width:min(780px, calc(100vw - 16px))!important;height:min(330px, calc(100dvh - 16px))!important;color-scheme:normal!important';
  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== frame.contentWindow) return;
    const layout = event.data;
    if (layout?.cleanerClose === true) {
      frame.hidden = true;
      frame.style.setProperty('display', 'none', 'important');
      return;
    }
    if (layout?.cleanerLayout !== true || !Number.isFinite(layout.height)) return;
    frame.style.setProperty('width', layout.wide === true
      ? 'min(1568px, calc(100vw - 16px))' : 'min(780px, calc(100vw - 16px))', 'important');
    if (layout.wide === true) frame.contentWindow.postMessage({cleanerLayoutReady:true}, origin);
    frame.style.setProperty('height', layout.wide === true ? 'calc(100dvh - 16px)' : 'min(' + Math.max(1, layout.height) + 'px, calc(100dvh - 16px))', 'important');
  });
  document.documentElement.append(frame);
})();
