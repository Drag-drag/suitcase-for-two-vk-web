/* Release build: only a real, explicitly requested rewarded video can grant a token. */
(() => {
  'use strict';
  const bridge = window.vkBridge;
  let seq = 0, active = 0;
  const results = new Map();
  const platform = () => window.vkPlatform;
  const available = () => !!platform() && platform().embedded && platform().ready() && !platform().platformHidden;
  window.gameAds = {
    available,
    start(format) {
      if (format !== 'reward' || active || !available()) return 0;
      const id = ++seq;
      active = id;
      platform().adBusy = true;
      let shown = false;
      const finish = result => {
        if (active !== id) return;
        clearTimeout(timer);
        results.set(id,result);
        active = 0;
        platform().adBusy = false;
      };
      const timer = setTimeout(() => finish('error'),60000);
      Promise.resolve().then(() => bridge.send('VKWebAppCheckNativeAds',{ad_format:'reward'})).then(check => {
        if (active !== id) return;
        if (!check || check.result !== true || platform().platformHidden) return finish('unavailable');
        shown = true;
        return bridge.send('VKWebAppShowNativeAds',{ad_format:'reward'}).then(result => {
          finish(shown && result && result.result === true ? 'success' : 'cancel');
        });
      }).catch(() => finish('error'));
      return id;
    },
    poll(id) {
      if (id === active && id > 0) return 'pending';
      if (!results.has(id)) return 'unavailable';
      const result = results.get(id);
      results.delete(id);
      return result;
    }
  };
})();
