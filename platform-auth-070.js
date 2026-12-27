/* VK lifecycle and per-user cloud saves. No application secret belongs here. */
(() => {
  'use strict';
  const bridge = window.vkBridge;
  const query = new URLSearchParams(location.search);
  const embedded = !!bridge && !!bridge.isEmbedded();
  const user = query.get('vk_user_id') || '';
  const app = query.get('vk_app_id') || '';
  const scope = embedded && /^\d+$/.test(user) && app === '54980970' ? 'vk_' + user : '';
  let finishAuth;
  const authReady = new Promise(resolve => { finishAuth = resolve; });
  let sdkReady = false, clientHidden = false, save = '', manifest = null;
  let pending = null, saving = false, debounce = null, revision = 0;
  const KEY = 'twotickets_save_v1';
  const MAX_PARTS = 18, PART_BYTES = 2800;
  const encoder = new TextEncoder();
  const state = window.vkPlatform = {
    embedded, scope, cloudReady: !embedded, cloudError: '',
    platformHidden: !!document.hidden, adBusy: false, cloudRevision: 0,
    authState: embedded ? 'pending' : 'standalone', authReady,
    readSave: () => save,
    ready: () => sdkReady,
    writeSave(text) {
      if (!embedded || !scope || !sdkReady || !state.cloudReady || state.cloudError) return false;
      try {
        const data = JSON.parse(text);
        if (!data || data.v !== 1 || encoder.encode(text).length > MAX_PARTS * PART_BYTES || split(text).length > MAX_PARTS) throw Error();
      } catch (_) { state.cloudError = 'Не удалось сохранить прогресс в VK.'; return false; }
      pending = text;
      clearTimeout(debounce);
      debounce = setTimeout(flush, 650);
      return true;
    }
  };
  function hidden() { state.platformHidden = clientHidden || !!document.hidden; }
  document.addEventListener('visibilitychange', hidden);
  function timeout(promise, ms = 6000) {
    return new Promise((resolve,reject) => {
      const t = setTimeout(() => reject(Error('timeout')),ms);
      Promise.resolve(promise).then(v => { clearTimeout(t); resolve(v); },e => { clearTimeout(t); reject(e); });
    });
  }
  async function send(method, data) { return timeout(bridge.send(method, data)); }
  function validManifest(value) {
    if (!value) return null;
    const m = JSON.parse(value);
    if (m.v !== 1 || ![0,1].includes(m.bank) || !Number.isInteger(m.n) || m.n < 1 || m.n > MAX_PARTS || typeof m.rev !== 'string' || m.rev.length > 80) throw Error();
    return m;
  }
  async function getManifest() {
    const data = await send('VKWebAppStorageGet',{keys:[KEY]});
    const rows = data.keys;
    if (!Array.isArray(rows) || !rows.some(r => r.key === KEY && typeof r.value === 'string')) throw Error();
    return validManifest(rows.find(r => r.key === KEY).value);
  }
  function partKey(m,i) { return KEY + '_' + m.bank + '_' + i; }
  async function readCloud(m) {
    if (!m) return '';
    const keys = Array.from({length:m.n},(_,i) => partKey(m,i));
    const data = await send('VKWebAppStorageGet',{keys});
    if (!Array.isArray(data.keys)) throw Error();
    const parts = keys.map(key => {
      const found = data.keys.find(r => r.key === key);
      if (!found || typeof found.value !== 'string' || !found.value) throw Error();
      return found.value;
    });
    const text = parts.join('');
    if (encoder.encode(text).length > MAX_PARTS * PART_BYTES) throw Error();
    const parsed = JSON.parse(text);
    if (parsed.v !== 1) throw Error();
    // A competing writer cannot leave us with a partially committed snapshot.
    const checked = await getManifest();
    if (!checked || checked.rev !== m.rev) throw Error();
    return text;
  }
  function split(text) {
    const result = []; let part = '', size = 0;
    for (const char of text) {
      const bytes = encoder.encode(char).length;
      if (size + bytes > PART_BYTES) { result.push(part); part = ''; size = 0; }
      part += char; size += bytes;
    }
    if (part) result.push(part);
    return result;
  }
  async function flush() {
    if (saving || pending === null || state.cloudError) return;
    saving = true;
    try {
      while (pending !== null) {
        const text = pending; pending = null;
        const remote = await getManifest();
        if ((remote && remote.rev) !== (manifest && manifest.rev)) {
          state.cloudError = 'Прогресс изменён на другом устройстве. Перезапусти игру.';
          break;
        }
        const parts = split(text);
        const next = {v:1,bank:manifest ? 1-manifest.bank : 0,n:parts.length,
          rev:Date.now().toString(36)+'_'+(++revision)+'_'+Math.random().toString(36).slice(2,10)};
        for (let i=0;i<parts.length;i++) {
          const result = await send('VKWebAppStorageSet',{key:partKey(next,i),value:parts[i]});
          if (!result || result.result !== true) throw Error();
        }
        const check = await getManifest();
        if ((check && check.rev) !== (manifest && manifest.rev)) throw Error();
        const result = await send('VKWebAppStorageSet',{key:KEY,value:JSON.stringify(next)});
        if (!result || result.result !== true) throw Error();
        manifest = next; save = text; state.cloudRevision++;
      }
    } catch (_) {
      state.cloudError = 'Сохранили на устройстве. Облако VK недоступно.';
    } finally { saving = false; }
  }
  window.addEventListener('pagehide',() => { clearTimeout(debounce); flush(); });
  if (!embedded) { finishAuth(true); return; }
  bridge.subscribe(event => {
    const type = event && event.detail && event.detail.type;
    if (type === 'VKWebAppViewHide') { clientHidden = true; hidden(); clearTimeout(debounce); flush(); }
    if (type === 'VKWebAppViewRestore') { clientHidden = false; hidden(); }
  });
  (async () => {
    try {
      const init = await send('VKWebAppInit');
      if (!init || init.result !== true) throw Error();
      sdkReady = true;
      if (!scope) throw Error();
      // Auth is enabled only with a deployed verifier. Missing configuration is explicit.
      const endpoint = document.querySelector('meta[name="vk-auth-endpoint"]')?.content || '';
      if (endpoint) {
        const response = await timeout(fetch(endpoint,{method:'POST',referrerPolicy:'no-referrer',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({launch:location.search.slice(1)})}),8000);
        const result = await response.json();
        if (!response.ok || result.user_id !== user || result.verified !== true) throw Error();
        state.authState = 'verified';
      } else {
        state.authState = 'not-configured';
      }
      finishAuth(state.authState === 'verified');
      manifest = await getManifest();
      save = await readCloud(manifest);
    } catch (_) {
      state.cloudError = 'Не удалось подключиться к VK. Прогресс хранится на устройстве.';
      if (state.authState !== 'verified') state.authState = 'unavailable';
    } finally { finishAuth(state.authState === 'verified'); state.cloudReady = true; }
  })();
})();
