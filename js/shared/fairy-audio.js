(function () {
  const ROOT_CFG = window.JungleConfig || {};
  const C = Object.assign({
    fairySoundEnabled:         true,
    fairySoundUrl:             './assets/FairySound.wav',
    fairySoundVolume:          0.05,
    fairySoundFadeInSec:       0.00,
    fairySoundFadeOutSec:      0.35,
    fairySoundRequireOnScreen: true,
    fairySoundPlayInIntro:     true,
    fairySoundPlayInOverlay:   true,
    debugLogs:                 false
  }, ROOT_CFG.fairyAudio || {});

  const POLL_INTERVAL_MS = 100;
  const NDC_MARGIN       = 1.08; // Small edge margin so glowing halo/wings don't flicker at screen border

  function clamp01(val, fallback) {
    const n = (typeof val === 'number' && Number.isFinite(val)) ? val : fallback;
    return Math.max(0, Math.min(1, n));
  }

  function safeDurationSec(val, fallback) {
    const n = (typeof val === 'number' && Number.isFinite(val)) ? val : fallback;
    return Math.max(0.02, n);
  }

  function resolveUrlRelativeToIndex(rawUrl) {
    const str = String(rawUrl || '').trim();
    if (!str) return '';
    try {
      return new URL(str, window.location.href).href;
    } catch (e) {
      return str;
    }
  }

  function logDebug() {
    if (!C.debugLogs) return;
    console.log.apply(console, ['🔊 [FairyAudio]'].concat(Array.prototype.slice.call(arguments)));
  }

  // Registry: id -> { id, type, category, target, manualVisible, onScreen }
  const entries = new Map();
  let pollTimerId = null;
  let visibleCount = 0;
  let lastLoggedVisibleCount = -1;

  // Audio engine state (Web Audio primary, single HTML5 <audio> fallback)
  const resolvedUrl = resolveUrlRelativeToIndex(C.fairySoundUrl);
  const AudioCtxCtor = window.AudioContext || window.webkitAudioContext || null;

  let audioCtx = null;
  let gainNode = null;
  let activeSource = null;
  let decodedBuffer = null;
  let isDecoding = false;
  let useHtmlFallback = !AudioCtxCtor;
  let fallbackAudioEl = null;
  let fallbackFadeRafId = null;

  let isUnlocked = false;
  let isBackgrounded = Boolean(document.hidden);
  let isLoopPlaying = false;
  let isFadingOut = false;
  let stopTimeoutId = null;
  let fadeGeneration = 0;

  // Cached scene/camera & scratch Three.js vectors (created lazily once THREE exists)
  let cachedSceneEl = null;
  let tmpWorldPos = null;
  let tmpCamSpace = null;
  let tmpNdc = null;

  function ensureThreeScratch() {
    if (tmpWorldPos || typeof THREE === 'undefined') return;
    tmpWorldPos = new THREE.Vector3();
    tmpCamSpace = new THREE.Vector3();
    tmpNdc      = new THREE.Vector3();
  }

  function getLiveCamera() {
    if (!cachedSceneEl || !cachedSceneEl.isConnected) {
      cachedSceneEl = document.querySelector('a-scene');
    }
    const cam = cachedSceneEl && cachedSceneEl.camera ? cachedSceneEl.camera : null;
    if (!cam || !cam.projectionMatrix || Math.abs(cam.projectionMatrix.elements[0]) < 0.0001) {
      return null;
    }
    return cam;
  }

  // =========================================================================
  // 1. 3D & 2D ON-SCREEN VISIBILITY DETECTION
  // =========================================================================
  function isCategoryAllowed(category) {
    if (category === 'intro' && C.fairySoundPlayInIntro === false) return false;
    if (category === 'overlay' && C.fairySoundPlayInOverlay === false) return false;
    return true;
  }

  function is3DObjectInSceneAndVisible(obj) {
    if (!obj) return false;
    let curr = obj;
    let reachedRoot = false;
    while (curr) {
      if (curr.visible === false) return false;
      if (curr.isScene) reachedRoot = true;
      curr = curr.parent;
    }
    return reachedRoot;
  }

  function is3DObjectOnScreen(obj, cam) {
    if (!is3DObjectInSceneAndVisible(obj)) return false;
    if (!C.fairySoundRequireOnScreen) return true;
    if (!cam) return false;

    ensureThreeScratch();
    if (!tmpWorldPos) return false;

    if (typeof obj.updateWorldMatrix === 'function') {
      obj.updateWorldMatrix(true, false);
    }
    obj.getWorldPosition(tmpWorldPos);

    // Must be strictly in front of the camera lens (negative Z in camera space)
    tmpCamSpace.copy(tmpWorldPos).applyMatrix4(cam.matrixWorldInverse);
    if (tmpCamSpace.z >= -0.02) return false;

    // Project to NDC (-1..1) with a slight margin for halo/wings at screen edges
    tmpNdc.copy(tmpWorldPos).project(cam);
    return (
      tmpNdc.z >= -1.0 &&
      tmpNdc.z <= 1.0 &&
      Math.abs(tmpNdc.x) <= NDC_MARGIN &&
      Math.abs(tmpNdc.y) <= NDC_MARGIN
    );
  }

  function is2DElementOnScreen(el, manualVisible) {
    if (!manualVisible || !el || !el.isConnected) return false;
    if (!C.fairySoundRequireOnScreen) return true;

    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden') return false;
    if (parseFloat(style.opacity) <= 0.01) return false;

    const rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;

    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    return rect.right > 0 && rect.left < vw && rect.bottom > 0 && rect.top < vh;
  }

  function evaluateVisibility() {
    if (!C.fairySoundEnabled || !resolvedUrl) {
      visibleCount = 0;
      return;
    }

    let cam = null;
    let camChecked = false;
    let nextVisible = 0;

    entries.forEach((entry) => {
      if (!entry.manualVisible || !isCategoryAllowed(entry.category)) {
        entry.onScreen = false;
        return;
      }

      if (entry.type === '3d') {
        if (!camChecked) {
          camChecked = true;
          cam = getLiveCamera();
          if (cam) {
            if (typeof cam.updateWorldMatrix === 'function') {
              cam.updateWorldMatrix(true, false);
            }
            if (cam.matrixWorldInverse && cam.matrixWorld) {
              cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
            }
          }
        }
        entry.onScreen = is3DObjectOnScreen(entry.target, cam);
      } else if (entry.type === '2d') {
        entry.onScreen = is2DElementOnScreen(entry.target, entry.manualVisible);
      } else {
        entry.onScreen = Boolean(entry.manualVisible);
      }

      if (entry.onScreen) nextVisible++;
    });

    visibleCount = nextVisible;

    if (visibleCount !== lastLoggedVisibleCount) {
      lastLoggedVisibleCount = visibleCount;
      logDebug(`Visible fairies: ${visibleCount} (registered: ${entries.size}, unlocked: ${isUnlocked})`);
    }

    syncPlaybackState();
  }

  function ensurePollingRunning() {
    if (entries.size > 0 && !pollTimerId) {
      pollTimerId = setInterval(evaluateVisibility, POLL_INTERVAL_MS);
    } else if (entries.size === 0 && pollTimerId) {
      clearInterval(pollTimerId);
      pollTimerId = null;
    }
  }

  // =========================================================================
  // 2. WEB AUDIO ENGINE (GAPLESS LOOP + SMOOTH FADES) & HTML5 FALLBACK
  // =========================================================================
  function ensureWebAudioContext() {
    if (useHtmlFallback || !AudioCtxCtor) return null;
    if (!audioCtx) {
      try {
        audioCtx = new AudioCtxCtor();
        gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(0.0001, audioCtx.currentTime);
        gainNode.connect(audioCtx.destination);
      } catch (err) {
        useHtmlFallback = true;
        logDebug('Web Audio init failed — switching to HTML5 <audio> fallback.');
        return null;
      }
    }
    return audioCtx;
  }

  function decodeBufferCompat(ctx, arrayBuf) {
    return new Promise((resolve, reject) => {
      try {
        const maybePromise = ctx.decodeAudioData(
          arrayBuf,
          (decoded) => resolve(decoded),
          (err) => reject(err || new Error('decodeAudioData failed'))
        );
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  function preloadAndDecodeAudio() {
    if (!C.fairySoundEnabled || !resolvedUrl || useHtmlFallback) return;
    if (decodedBuffer || isDecoding) return;

    const ctx = ensureWebAudioContext();
    if (!ctx) return;

    isDecoding = true;
    fetch(resolvedUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((arrayBuf) => decodeBufferCompat(ctx, arrayBuf))
      .then((buffer) => {
        decodedBuffer = buffer;
        isDecoding = false;
        logDebug(`Audio decoded & cached (${buffer.duration.toFixed(2)}s): ${resolvedUrl}`);
        syncPlaybackState();
      })
      .catch((err) => {
        isDecoding = false;
        useHtmlFallback = true;
        logDebug('Web Audio fetch/decode unavailable — falling back to HTML5 <audio>:', err);
        syncPlaybackState();
      });
  }

  function ensureFallbackAudioEl() {
    if (!fallbackAudioEl && resolvedUrl) {
      const el = document.createElement('audio');
      el.src = resolvedUrl;
      el.loop = true;
      el.preload = 'auto';
      el.volume = 0;
      el.setAttribute('playsinline', '');
      fallbackAudioEl = el;
    }
    return fallbackAudioEl;
  }

  function cancelPendingStop() {
    if (stopTimeoutId) {
      clearTimeout(stopTimeoutId);
      stopTimeoutId = null;
    }
    fadeGeneration++;
  }

  function startOrFadeInLoop() {
    const targetVol = clamp01(C.fairySoundVolume, 0.35);
    const fadeInSec = safeDurationSec(C.fairySoundFadeInSec, 0.2);

    if (targetVol <= 0.0001) return;

    // Web Audio API path (gapless .wav looping)
    if (!useHtmlFallback) {
      const ctx = ensureWebAudioContext();
      if (!ctx || !gainNode) return;

      if (!decodedBuffer) {
        preloadAndDecodeAudio();
        return;
      }

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      // Already playing cleanly? Leave untouched — never restart or stack!
      if (isLoopPlaying && activeSource && !isFadingOut) {
        return;
      }

      cancelPendingStop();
      const now = ctx.currentTime;

      if (isLoopPlaying && activeSource && isFadingOut) {
        // Reverse fade-out smoothly back up without restarting the clip
        isFadingOut = false;
        const curGain = Math.max(0.0001, gainNode.gain.value);
        gainNode.gain.cancelScheduledValues(now);
        gainNode.gain.setValueAtTime(curGain, now);
        gainNode.gain.linearRampToValueAtTime(targetVol, now + fadeInSec);
        logDebug('Resumed fade-in on already running loop (no restart).');
        return;
      }

      try {
        const src = ctx.createBufferSource();
        src.buffer = decodedBuffer;
        src.loop = true;
        src.connect(gainNode);

        gainNode.gain.cancelScheduledValues(now);
        gainNode.gain.setValueAtTime(0.0001, now);
        gainNode.gain.linearRampToValueAtTime(targetVol, now + fadeInSec);

        src.start(0);
        activeSource = src;
        isLoopPlaying = true;
        isFadingOut = false;
        logDebug(`Started single looping Web Audio track (vol: ${targetVol}, fadeIn: ${fadeInSec}s).`);
      } catch (err) {
        logDebug('Web Audio start error:', err);
      }
      return;
    }

    // HTML5 <audio loop> fallback
    const audioEl = ensureFallbackAudioEl();
    if (!audioEl) return;

    if (isLoopPlaying && !isFadingOut && !audioEl.paused) {
      return;
    }

    cancelPendingStop();
    isFadingOut = false;

    const startPlay = () => {
      isLoopPlaying = true;
      fadeFallbackVolume(targetVol, fadeInSec * 1000, null);
    };

    if (audioEl.paused) {
      const p = audioEl.play();
      if (p && typeof p.then === 'function') {
        p.then(startPlay).catch(() => {
          isLoopPlaying = false;
        });
      } else {
        startPlay();
      }
    } else {
      startPlay();
    }
  }

  function fadeOutAndStopLoop(immediate) {
    if (!isLoopPlaying && !activeSource && (!fallbackAudioEl || fallbackAudioEl.paused)) {
      return;
    }

    const fadeOutSec = immediate ? 0.03 : safeDurationSec(C.fairySoundFadeOutSec, 0.35);

    // Web Audio API fade-out & stop
    if (!useHtmlFallback && audioCtx && gainNode) {
      if (isFadingOut && !immediate) return;

      cancelPendingStop();
      isFadingOut = true;
      const myGen = fadeGeneration;
      const now = audioCtx.currentTime;
      const curGain = Math.max(0.0001, gainNode.gain.value);

      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(curGain, now);
      gainNode.gain.linearRampToValueAtTime(0.0001, now + fadeOutSec);

      const stopDelayMs = Math.round(fadeOutSec * 1000) + 40;
      stopTimeoutId = setTimeout(() => {
        stopTimeoutId = null;
        if (myGen !== fadeGeneration) return;
        stopWebAudioSourceNow();
        logDebug('Faded out & stopped fairy loop (0 fairies on screen).');
      }, stopDelayMs);
      return;
    }

    // HTML5 <audio> fallback fade-out & pause
    if (fallbackAudioEl) {
      if (isFadingOut && !immediate) return;
      cancelPendingStop();
      isFadingOut = true;
      const myGen = fadeGeneration;

      if (immediate) {
        if (fallbackFadeRafId) {
          cancelAnimationFrame(fallbackFadeRafId);
          fallbackFadeRafId = null;
        }
        fallbackAudioEl.volume = 0;
        fallbackAudioEl.pause();
        isLoopPlaying = false;
        isFadingOut = false;
        return;
      }

      fadeFallbackVolume(0, fadeOutSec * 1000, () => {
        if (myGen !== fadeGeneration) return;
        fallbackAudioEl.pause();
        isLoopPlaying = false;
        isFadingOut = false;
        logDebug('Faded out & paused fallback fairy loop.');
      });
    }
  }

  function stopWebAudioSourceNow() {
    if (activeSource) {
      try {
        activeSource.stop(0);
      } catch (e) { /* already stopped */ }
      try {
        activeSource.disconnect();
      } catch (e) { /* already disconnected */ }
      activeSource = null;
    }
    isLoopPlaying = false;
    isFadingOut = false;
  }

  function fadeFallbackVolume(targetVol, durationMs, onDone) {
    if (!fallbackAudioEl) return;
    if (fallbackFadeRafId) {
      cancelAnimationFrame(fallbackFadeRafId);
      fallbackFadeRafId = null;
    }

    const startVol = fallbackAudioEl.volume;
    const startMs  = performance.now();
    const dur      = Math.max(20, durationMs);

    function step(now) {
      if (!fallbackAudioEl) return;
      const t = Math.min(1, (now - startMs) / dur);
      fallbackAudioEl.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * t));
      if (t < 1) {
        fallbackFadeRafId = requestAnimationFrame(step);
      } else {
        fallbackFadeRafId = null;
        if (typeof onDone === 'function') onDone();
      }
    }

    fallbackFadeRafId = requestAnimationFrame(step);
  }

  function syncPlaybackState() {
    if (!C.fairySoundEnabled || !resolvedUrl) return;

    const shouldPlay = isUnlocked && !isBackgrounded && visibleCount > 0;
    if (shouldPlay) {
      startOrFadeInLoop();
    } else if (isLoopPlaying || activeSource) {
      fadeOutAndStopLoop(isBackgrounded);
    }
  }

  // =========================================================================
  // 3. FIRST-GESTURE MOBILE UNLOCK & TAB / APP BACKGROUNDING
  // =========================================================================
  function handleFirstUserGesture() {
    if (isUnlocked) return;

    if (!useHtmlFallback) {
      const ctx = ensureWebAudioContext();
      if (ctx) {
        preloadAndDecodeAudio();
        const markUnlocked = () => {
          if (isUnlocked) return;
          isUnlocked = true;
          removeUnlockListeners();
          logDebug('Web Audio unlocked on user gesture.');
          evaluateVisibility();
        };

        if (ctx.state === 'running') {
          markUnlocked();
        } else {
          ctx.resume().then(markUnlocked).catch(() => {
            // Keep listeners armed if browser still requires another tap
          });
        }
        return;
      }
    }

    // Fallback unlock for HTML5 <audio>
    const el = ensureFallbackAudioEl();
    if (!el) return;
    const prevVol = el.volume;
    el.volume = 0;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.then(() => {
        if (visibleCount === 0 || isBackgrounded) {
          el.pause();
        }
        el.volume = prevVol;
        isUnlocked = true;
        removeUnlockListeners();
        logDebug('HTML5 <audio> unlocked on user gesture.');
        evaluateVisibility();
      }).catch(() => {
        el.volume = prevVol;
      });
    } else {
      isUnlocked = true;
      removeUnlockListeners();
      evaluateVisibility();
    }
  }

  function removeUnlockListeners() {
    window.removeEventListener('pointerdown', handleFirstUserGesture, { capture: true });
    window.removeEventListener('touchstart', handleFirstUserGesture, { capture: true });
    window.removeEventListener('click', handleFirstUserGesture, { capture: true });
  }

  function handleVisibilityChange() {
    isBackgrounded = Boolean(document.hidden);
    if (isBackgrounded) {
      logDebug('Page hidden — muting/pausing fairy loop.');
      fadeOutAndStopLoop(true);
      if (audioCtx && audioCtx.state === 'running') {
        audioCtx.suspend().catch(() => {});
      }
    } else {
      logDebug('Page visible — re-checking on-screen fairies.');
      if (audioCtx && isUnlocked && audioCtx.state === 'suspended') {
        audioCtx.resume().then(() => evaluateVisibility()).catch(() => {});
      } else {
        evaluateVisibility();
      }
    }
  }

  function handlePageHide() {
    isBackgrounded = true;
    fadeOutAndStopLoop(true);
    if (audioCtx && audioCtx.state === 'running') {
      audioCtx.suspend().catch(() => {});
    }
  }

  if (C.fairySoundEnabled && resolvedUrl) {
    window.addEventListener('pointerdown', handleFirstUserGesture, { passive: true, capture: true });
    window.addEventListener('touchstart', handleFirstUserGesture, { passive: true, capture: true });
    window.addEventListener('click', handleFirstUserGesture, { passive: true, capture: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
  }

  // =========================================================================
  // 4. PUBLIC API (window.FairyAudio)
  // =========================================================================
  function inferTargetType(target, explicitType) {
    if (explicitType) return explicitType;
    if (target && target.isObject3D) return '3d';
    if (target && typeof target.getBoundingClientRect === 'function') return '2d';
    return 'manual';
  }

  function registerFairyForAudio(id, target, opts) {
    if (!C.fairySoundEnabled || id === undefined || id === null) return;
    const key = String(id);
    const o = opts || {};

    entries.set(key, {
      id:            key,
      type:          inferTargetType(target, o.type),
      category:      o.category || 'world',
      target:        target || null,
      manualVisible: o.visible !== false,
      onScreen:      false
    });

    ensurePollingRunning();
    evaluateVisibility();
  }

  function setFairyAudioVisible(id, visible) {
    if (!C.fairySoundEnabled || id === undefined || id === null) return;
    const entry = entries.get(String(id));
    if (!entry) return;

    const next = Boolean(visible);
    if (entry.manualVisible === next) return;
    entry.manualVisible = next;
    evaluateVisibility();
  }

  function unregisterFairyForAudio(id) {
    if (id === undefined || id === null) return;
    if (!entries.delete(String(id))) return;

    ensurePollingRunning();
    evaluateVisibility();
  }

  function stopAllFairyAudio() {
    entries.clear();
    ensurePollingRunning();
    visibleCount = 0;
    lastLoggedVisibleCount = 0;
    fadeOutAndStopLoop(false);
    logDebug('Stopped and cleared all fairy audio registrations.');
  }

  window.FairyAudio = {
    config:                  C,
    registerFairyForAudio:   registerFairyForAudio,
    unregisterFairyForAudio: unregisterFairyForAudio,
    setFairyAudioVisible:    setFairyAudioVisible,
    stopAllFairyAudio:       stopAllFairyAudio,
    unlock:                  handleFirstUserGesture,
    getVisibleCount:         () => visibleCount,
    getRegisteredCount:      () => entries.size,
    isPlaying:               () => isLoopPlaying && !isFadingOut
  };
})();