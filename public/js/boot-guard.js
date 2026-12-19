// Yamix AI — Boot Guard (mixed-cache self-healing loader)
//
// Loaded as a classic blocking script BEFORE the app modules.
// If a legacy Service Worker is still controlling this page (its yamix-ui-* cache
// doesn't match this build), we must not boot the app against stale JS/CSS.
// Instead: register/update the SW, wait for the fresh SW to take over, wipe
// leftover legacy caches, reload once, and only then start the app.
// In a clean state the guard costs one promise and immediately imports the app.

(function () {
  var EXPECTED = 'yamix-ui-v1.0.26'; // must equal SW CACHE_NAME and app.js __YAMIX_UI__
  var RELOAD_FLAG = 'yamix_boot_reload_v2';

  function readFlag() {
    try {
      return sessionStorage.getItem(RELOAD_FLAG);
    } catch (e) {
      return null;
    }
  }

  function writeFlag(value) {
    try {
      sessionStorage.setItem(RELOAD_FLAG, value || EXPECTED);
    } catch (e) {
      /* ignore */
    }
  }

  function clearFlag() {
    try {
      sessionStorage.removeItem(RELOAD_FLAG);
    } catch (e) {
      /* ignore */
    }
  }

  function startApp() {
    clearFlag();
    import('/js/app.js').catch(function () {
      // Last resort: if the module graph failed to load, try one clean reload.
      if (readFlag() !== EXPECTED) {
        writeFlag(EXPECTED);
        location.reload();
      }
    });
  }

  async function staleKeys() {
    try {
      var keys = await caches.keys();
      return keys.filter(function (k) {
        return k.indexOf('yamix-ui-') === 0 && k !== EXPECTED;
      });
    } catch (e) {
      return [];
    }
  }

  async function wipeStale() {
    var stale = await staleKeys();
    if (!stale.length) return true;
    try {
      await Promise.all(
        stale.map(function (k) {
          return caches.delete(k);
        })
      );
    } catch (e) {
      /* ignore */
    }
    return (await staleKeys()).length === 0;
  }

  async function healMixedState() {
    var reg = null;
    try {
      reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      await reg.update().catch(function () {});
    } catch (e) {
      /* fall through to direct cache wipe */
    }

    // A fresh SW is installing/waiting → give it time to activate and clean up.
    var pending = Boolean(reg && (reg.installing || reg.waiting));
    if (pending) {
      await new Promise(function (resolve) {
        var done = false;
        var finish = function () {
          if (!done) {
            done = true;
            resolve();
          }
        };
        navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
        navigator.serviceWorker.addEventListener(
          'message',
          function (e) {
            if (e.data && e.data.type === 'yamix:sw-activated') finish();
          },
          { once: true }
        );
        setTimeout(finish, 6000);
      });
    }

    // Whatever happened, remove leftover legacy caches from the page side.
    await wipeStale();
    return true;
  }

  (async function () {
    var controlled =
      'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller) && typeof caches !== 'undefined';

    if (controlled) {
      var stale = await staleKeys();
      if (stale.length) {
        await healMixedState();
        if (readFlag() !== EXPECTED) {
          // One clean reload: now the fresh SW + fresh cache serve a coherent set.
          writeFlag(EXPECTED);
          location.reload();
          return; // do not boot the app against stale assets
        }
      }
    }
    startApp();
  })();
})();
