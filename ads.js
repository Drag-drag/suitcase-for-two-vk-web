(() => {
  const demo = new URLSearchParams(location.search).get('ads') === 'demo';
  let ready = false, seq = 0, active = 0;
  const results = new Map();
  const bridge = window.vkBridge;
  const embedded = !!bridge && bridge.isEmbedded();
  if (embedded && !demo) bridge.send('VKWebAppInit').then(() => ready = true).catch(() => {});
  window.gameAds = {
    start(format) {
      if (active) return 0;
      const id = ++seq;
      active = id;
      const finish = result => {
        if (active !== id) return;
        clearTimeout(timer);
        results.set(id, result);
        active = 0;
      };
      const timer = setTimeout(() => finish('error'), 60000);
      if (demo) {
        const panel = document.createElement('div');
        panel.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#291831;color:#ffe4b2;display:grid;place-content:center;gap:14px;text-align:center';
        panel.innerHTML = '<strong>Тест рекламы</strong><button>Завершить показ</button><button>Отказаться</button>';
        document.body.append(panel);
        panel.children[1].onclick = () => { panel.remove(); finish('success'); };
        panel.children[2].onclick = () => { panel.remove(); finish('cancel'); };
        return id;
      }
      if (!ready) { finish('unavailable'); return id; }
      bridge.send('VKWebAppCheckNativeAds', {ad_format: format}).then(check => {
        if (!check.result) return finish('unavailable');
        return bridge.send('VKWebAppShowNativeAds', {ad_format: format}).then(result => {
          finish(result.result === true ? 'success' : 'cancel');
        });
      }).catch(() => finish('error'));
      return id;
    },
    poll(id) {
      if (!results.has(id)) return 'pending';
      const result = results.get(id);
      results.delete(id);
      return result;
    },
    available() { return demo || ready; }
  };
})();
