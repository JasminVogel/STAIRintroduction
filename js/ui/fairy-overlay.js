(function () {
  const C = (window.JungleConfig && window.JungleConfig.ui && window.JungleConfig.ui.fairyOverlay)
    ? window.JungleConfig.ui.fairyOverlay
    : { enabled: true };
  const THEME = (window.JungleConfig && window.JungleConfig.theme) ? window.JungleConfig.theme : {};
  const FK = window.FairyKit;

  const OVERLAY_AUDIO_ID = 'overlay-2d-fairy';

  const validFacts = Array.isArray(C.facts)
    ? C.facts
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter((item) => item.length > 0)
    : [];

  let nextFactIndex = (validFacts.length > 0 && C.randomStart)
    ? Math.floor(Math.random() * validFacts.length)
    : 0;

  // State machine: 'idle' | 'approaching' | 'holding' | 'button-visible' | 'resetting'
  let state = 'idle';
  let hasFactTriggeredThisCycle = false;

  let rootEl = null;
  let tintEl = null;
  let factBoxEl = null;
  let factTextEl = null;
  let groupEl = null;
  let buttonEl = null;

  let factFadeTimerId = null;
  let buttonDelayTimerId = null;
  let resetTimerId = null;
  let postResetUnlockAt = 0;

  function registerOverlayFairyAudio() {
    if (!buttonEl || !window.FairyAudio || typeof window.FairyAudio.registerFairyForAudio !== 'function') {
      return;
    }
    window.FairyAudio.registerFairyForAudio(OVERLAY_AUDIO_ID, buttonEl, {
      type:     '2d',
      category: 'overlay',
      visible:  true
    });
  }

  function unregisterOverlayFairyAudio() {
    if (window.FairyAudio && typeof window.FairyAudio.unregisterFairyForAudio === 'function') {
      window.FairyAudio.unregisterFairyForAudio(OVERLAY_AUDIO_ID);
    }
  }

  function createHandDrawnArrowSvg() {
    const sw = Math.max(2, Number(C.arrowStrokeWidth) || 5.5);
    const haloSw = sw + 4.5;
    const strokeCol = C.arrowColor || '#0e1311';
    const outlineCol = C.arrowOutlineColor || 'rgba(255, 250, 228, 0.88)';

    const shaftPath = 'M 36 8 C 48 26, 48 48, 38 68';
    const headPath  = 'M 24 55 L 38 70 L 52 56';

    return `
      <svg class="fo-arrow-svg" viewBox="0 0 80 80" width="100%" height="100%" aria-hidden="true">
        <path d="${shaftPath}" fill="none" stroke="${outlineCol}" stroke-width="${haloSw}" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="${headPath}"  fill="none" stroke="${outlineCol}" stroke-width="${haloSw}" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="${shaftPath}" fill="none" stroke="${strokeCol}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="${headPath}"  fill="none" stroke="${strokeCol}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
  }

  function injectStyles() {
    const old = document.getElementById('fairy-overlay-styles');
    if (old) old.remove();

    const rgb = FK.parseRgbTriplet(C.tintColorRgb, '255, 248, 214');
    const tintBg = C.tintUseRadialGlow
      ? `radial-gradient(circle at 50% 48%, rgba(${rgb}, 1.0) 0%, rgba(${rgb}, 0.88) 54%, rgba(${rgb}, 0.64) 100%)`
      : `rgb(${rgb})`;

    // Sync 2D fairy button outer glow with fairyVisuals.haloColor from app-config.js
    const btnGlowBase = FK.getHaloGlowRgba(0.85);
    const btnGlowMin  = FK.getHaloGlowRgba(0.78);
    const btnGlowMax  = FK.getHaloGlowRgba(1.0);

    const sharedFont = THEME.sharedFontFamily || "'Shantell Sans', cursive, sans-serif";
    const btnSize    = Math.max(64, Number(C.fairyButtonSizePx) || 145);
    const fadeInMs   = Math.max(80, Math.round((Number(C.fairyButtonFadeInSec) || 0.35) * 1000));
    const fadeOutMs  = Math.max(80, Math.round((Number(C.resetFadeOutSec) || 0.5) * 1000));
    const posX       = C.fairyButtonPosX || '50%';
    const posY       = C.fairyButtonPosY || '80%';

    const factFadeMs  = Math.max(80, Math.round((Number(C.factFadeInSec) || 0.55) * 1000));
    const factBgAlpha = Math.max(0, Math.min(1, Number(C.factBgOpacity) || 0));
    const factBgRgb   = FK.parseRgbTriplet(C.factBgColor, '255, 252, 236');
    const factBgRule  = factBgAlpha > 0
      ? `background: rgba(${factBgRgb}, ${factBgAlpha}); padding: ${C.factPaddingY}px ${C.factPaddingX}px; border-radius: ${C.factBorderRadiusPx}px;`
      : 'background: transparent; padding: 0;';
    const factStrokeW = Math.max(0, Number(C.factStrokeWidthPx) || 0);
    const factMaxWCap = Math.max(200, Number(C.factMaxWidthPx) || 440);

    const pmOffX     = Number(C.pressMeOffsetX) || 0;
    const pmOffY     = Number(C.pressMeOffsetY) || -126;
    const pmRot      = Number(C.pressMeRotationDeg) || 0;
    const pmFontSize = Math.max(12, Number(C.pressMeFontSizePx) || 26);
    const pmStrokeW  = Math.max(0, Number(C.pressMeStrokeWidthPx) || 0);
    const pmTransformRule = C.pressMeUppercase ? 'uppercase' : 'none';

    const arOffX     = Number(C.arrowOffsetX) || 0;
    const arOffY     = Number(C.arrowOffsetY) || -78;
    const arRot      = Number(C.arrowRotationDeg) || 0;
    const arSize     = Math.max(20, Number(C.arrowSizePx) || 56);
    const arScale    = Math.max(0.2, Number(C.arrowScale) || 1.0);

    const pulseDur   = Math.max(0.4, Number(C.pressMePulseSpeedSec) || 1.75);
    const bouncePx   = Number(C.pressMeBouncePx) || 6;

    const style = document.createElement('style');
    style.id = 'fairy-overlay-styles';
    style.textContent = `
      #fairy-overlay-root {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        height: 100dvh;
        z-index: ${C.zIndex || 980};
        pointer-events: none;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
        overflow: hidden;
      }

      #fairy-overlay-root.is-blocking {
        pointer-events: auto;
      }

      #fairy-overlay-tint {
        position: absolute;
        inset: 0;
        z-index: 1;
        background: ${tintBg};
        opacity: 0;
        pointer-events: none !important;
        will-change: opacity;
      }

      #fairy-fact-box,
      #fairy-fact-box * {
        pointer-events: none !important;
        touch-action: none !important;
        user-select: none !important;
        -webkit-user-select: none !important;
        -webkit-touch-callout: none !important;
      }

      #fairy-fact-box {
        position: absolute;
        left: ${C.factPosX || '50%'};
        top: calc(${C.factPosY || '22%'} + env(safe-area-inset-top, 0px));
        z-index: 2;
        width: min(${C.factMaxWidth || '84vw'}, ${factMaxWCap}px);
        box-sizing: border-box;
        ${factBgRule}
        opacity: 0;
        visibility: hidden;
        transform: translate(-50%, -50%) translate3d(0, 8px, 0);
        will-change: opacity, transform;
        transition:
          opacity ${factFadeMs}ms ease,
          transform ${factFadeMs}ms cubic-bezier(0.22, 1, 0.36, 1),
          visibility 0s linear ${factFadeMs}ms;
      }

      #fairy-fact-box.is-visible {
        opacity: 1;
        visibility: visible;
        transform: translate(-50%, -50%) translate3d(0, 0, 0);
        transition:
          opacity ${factFadeMs}ms ease,
          transform ${factFadeMs}ms cubic-bezier(0.22, 1, 0.36, 1),
          visibility 0s linear 0s;
      }

      #fairy-fact-box.is-resetting {
        opacity: 0;
        visibility: hidden;
        transform: translate(-50%, -50%) translate3d(0, -6px, 0);
        transition:
          opacity ${fadeOutMs}ms ease,
          transform ${fadeOutMs}ms ease,
          visibility 0s linear ${fadeOutMs}ms;
      }

      .fo-fact-text {
        margin: 0;
        padding: 0;
        font-family: ${sharedFont};
        font-size: ${Math.max(12, Number(C.factFontSizePx) || 20)}px;
        font-weight: ${C.factFontWeight || 700};
        line-height: ${C.factLineHeight || 1.34};
        text-align: ${C.factTextAlign || 'center'};
        letter-spacing: 0.02em;
        color: ${C.factColor || '#0e1311'};
        -webkit-text-stroke: ${factStrokeW}px ${C.factStrokeColor || 'rgba(255, 250, 228, 0.90)'};
        paint-order: stroke fill;
        text-shadow: ${C.factTextShadow || '0 0 12px rgba(255, 246, 202, 0.85)'};
      }

      #fairy-overlay-group {
        position: absolute;
        left: ${posX};
        top: ${posY};
        z-index: 3;
        width: 0;
        height: 0;
        transform: translate(-50%, -50%) scale(0.76);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        will-change: opacity, transform;
        transition:
          opacity ${fadeInMs}ms ease,
          transform ${fadeInMs}ms cubic-bezier(0.22, 1, 0.36, 1),
          visibility 0s linear ${fadeInMs}ms;
      }

      #fairy-overlay-group.is-visible {
        opacity: 1;
        visibility: visible;
        transform: translate(-50%, -50%) scale(1);
        transition:
          opacity ${fadeInMs}ms ease,
          transform ${fadeInMs}ms cubic-bezier(0.22, 1, 0.36, 1),
          visibility 0s linear 0s;
      }

      #fairy-overlay-group.is-resetting {
        opacity: 0;
        visibility: hidden;
        pointer-events: none !important;
        transform: translate(-50%, -50%) scale(1.12);
        transition:
          opacity ${fadeOutMs}ms ease,
          transform ${fadeOutMs}ms ease,
          visibility 0s linear ${fadeOutMs}ms;
      }

      #fairy-overlay-btn {
        position: absolute;
        left: 0;
        top: 0;
        width: min(44vw, ${btnSize}px);
        height: min(44vw, ${btnSize}px);
        padding: 0;
        margin: 0;
        border: none;
        background: transparent;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        pointer-events: none;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
        transform: translate(-50%, -50%);
        transition: transform 0.16s ease;
      }

      #fairy-overlay-btn * {
        pointer-events: none !important;
      }

      #fairy-overlay-group.is-visible #fairy-overlay-btn {
        pointer-events: auto;
      }

      #fairy-overlay-group.is-visible #fairy-overlay-btn:active {
        transform: translate(-50%, -50%) scale(0.90);
      }

      .fo-btn-visual {
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        filter: drop-shadow(0 0 16px ${btnGlowBase});
      }

      #fairy-overlay-group.is-visible #fairy-overlay-btn.pulse-enabled .fo-btn-visual {
        animation: foFairyBreath 2.2s ease-in-out infinite;
      }

      @keyframes foFairyBreath {
        0%, 100% {
          transform: scale(1) translateY(0px);
          filter: drop-shadow(0 0 14px ${btnGlowMin});
        }
        50% {
          transform: scale(1.07) translateY(-5px);
          filter: drop-shadow(0 0 26px ${btnGlowMax});
        }
      }

      .fo-fairy-img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
      }

      .fo-fallback-svg {
        display: block;
      }

      #fairy-press-me-label {
        position: absolute;
        left: ${pmOffX}px;
        top: ${pmOffY}px;
        transform: translate(-50%, -50%) rotate(${pmRot}deg);
        white-space: nowrap;
        pointer-events: none;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
      }

      #fairy-overlay-group.is-visible #fairy-press-me-label.is-clickable {
        pointer-events: auto;
        cursor: pointer;
      }

      .fo-press-me-inner {
        display: inline-block;
        font-family: ${sharedFont};
        font-size: ${pmFontSize}px;
        font-weight: 700;
        line-height: 1.05;
        letter-spacing: ${C.pressMeLetterSpacing || '0.04em'};
        text-transform: ${pmTransformRule};
        color: ${C.pressMeColor || '#0e1311'};
        -webkit-text-stroke: ${pmStrokeW}px ${C.pressMeStrokeColor || 'rgba(255, 250, 228, 0.92)'};
        paint-order: stroke fill;
        text-shadow:
          0 0 10px ${C.pressMeGlowColor || 'rgba(255, 246, 202, 0.72)'},
          0 2px 6px rgba(255, 248, 214, 0.55);
        will-change: transform;
      }

      #fairy-press-me-arrow {
        position: absolute;
        left: ${arOffX}px;
        top: ${arOffY}px;
        width: ${arSize}px;
        height: ${arSize}px;
        transform: translate(-50%, -50%) rotate(${arRot}deg) scale(${arScale});
        pointer-events: none;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
      }

      #fairy-overlay-group.is-visible #fairy-press-me-arrow.is-clickable {
        pointer-events: auto;
        cursor: pointer;
      }

      .fo-arrow-inner {
        width: 100%;
        height: 100%;
        display: block;
        filter: drop-shadow(0 0 8px ${C.pressMeGlowColor || 'rgba(255, 246, 202, 0.72)'});
        will-change: transform;
      }

      .fo-arrow-svg {
        display: block;
        overflow: visible;
      }

      #fairy-overlay-group.is-visible.prompt-animate .fo-press-me-inner {
        animation: foPromptBounce ${pulseDur}s ease-in-out infinite;
      }

      #fairy-overlay-group.is-visible.prompt-animate .fo-arrow-inner {
        animation: foArrowBounce ${pulseDur}s ease-in-out infinite;
      }

      @keyframes foPromptBounce {
        0%, 100% { transform: translateY(0px) scale(1); }
        50%      { transform: translateY(${bouncePx * 0.65}px) scale(1.03); }
      }

      @keyframes foArrowBounce {
        0%, 100% { transform: translateY(0px); }
        50%      { transform: translateY(${bouncePx}px); }
      }

      @media (orientation: landscape) {
        #fairy-fact-box {
          width: min(68vw, ${factMaxWCap}px);
        }
      }
    `;
    document.head.appendChild(style);
  }

  function isBlockingSceneTaps() {
    if (!C.enabled) return false;
    if (performance.now() < postResetUnlockAt) return true;
    if (!C.blockSceneTapsWhileActive) return false;
    return state === 'holding' || state === 'button-visible' || state === 'resetting';
  }

  // Register capture-phase blocker synchronously BEFORE glow-berry-manager mounts
  // so background vine/berry raycasting stays blocked while active, leaving stats & 2D fairy clickable.
  function handleWindowCaptureBlocker(event) {
    if (!isBlockingSceneTaps()) return;

    const target = event.target;
    if (target && typeof target.closest === 'function') {
      if (target.closest('.rs-base, #jungle-loading-screen')) return;
      if (target.closest('#fairy-overlay-btn, .fo-press-clickable')) return;
    }

    event.stopImmediatePropagation();
  }

  window.addEventListener('touchstart', handleWindowCaptureBlocker, { passive: true, capture: true });
  window.addEventListener('touchend', handleWindowCaptureBlocker, { capture: true });
  window.addEventListener('click', handleWindowCaptureBlocker, { capture: true });

  function updateBlockingClass() {
    if (!rootEl) return;
    const shouldBlock = Boolean(C.blockSceneTapsWhileActive)
      && (state === 'holding' || state === 'button-visible' || state === 'resetting');
    rootEl.classList.toggle('is-blocking', shouldBlock);
  }

  function setTintOpacity(targetOpacity, transitionSec) {
    if (!tintEl) return;
    const clamped = Math.max(0, Math.min(1, Number(targetOpacity) || 0));
    if (transitionSec > 0) {
      tintEl.style.transition = `opacity ${transitionSec}s ease`;
    } else {
      tintEl.style.transition = 'none';
    }
    tintEl.style.opacity = String(clamped);
  }

  function consumeNextFact() {
    if (validFacts.length === 0) return null;
    const idx = nextFactIndex;
    nextFactIndex = (nextFactIndex + 1) % validFacts.length;
    return { index: idx, text: validFacts[idx] };
  }

  function showFactForCurrentCycle() {
    if (!C.factEnabled || validFacts.length === 0 || !factBoxEl || !factTextEl) return;
    if (hasFactTriggeredThisCycle) return;

    hasFactTriggeredThisCycle = true;
    clearTimeout(factFadeTimerId);

    const factObj = consumeNextFact();
    if (!factObj) return;

    const delayMs = Math.max(0, Math.round((Number(C.factFadeInDelaySec) || 0) * 1000));

    const revealNow = () => {
      if (state === 'idle' || state === 'resetting') return;
      factTextEl.textContent = factObj.text;
      factBoxEl.classList.remove('is-resetting');
      void factBoxEl.offsetWidth;
      factBoxEl.classList.add('is-visible');

      if (C.debugLogs) {
        console.log(`💬 Showing fact ${factObj.index + 1}/${validFacts.length}: "${factObj.text}"`);
      }
    };

    if (delayMs <= 0) {
      revealNow();
    } else {
      factFadeTimerId = setTimeout(() => {
        factFadeTimerId = null;
        revealNow();
      }, delayMs);
    }
  }

  function updateApproach(distMeters, hitDistMeters) {
    if (!C.enabled || !tintEl) return;
    if (state === 'holding' || state === 'button-visible' || state === 'resetting') return;

    const startDist = Math.max(0.1, Number(C.tintStartDistance) || 1.2);
    const hitDist = Math.max(0.02, Number(hitDistMeters) || 0.35);
    const effectiveStart = Math.max(startDist, hitDist + 0.05);
    const maxOp = Math.max(0, Math.min(1, Number(C.tintMaxOpacity) || 0.55));
    const power = Math.max(0.25, Number(C.tintCurvePower) || 1.35);

    if (distMeters >= effectiveStart) {
      if (state === 'approaching') {
        state = 'idle';
        setTintOpacity(0, 0.25);
        if (hasFactTriggeredThisCycle) {
          clearTimeout(factFadeTimerId);
          hasFactTriggeredThisCycle = false;
          if (factBoxEl) factBoxEl.classList.remove('is-visible', 'is-resetting');
        }
      }
      return;
    }

    state = 'approaching';
    const rawT = Math.max(0, Math.min(1, (effectiveStart - distMeters) / (effectiveStart - hitDist)));
    const curvedT = Math.pow(rawT, power);
    setTintOpacity(curvedT * maxOp, 0);

    if (C.factShowAt === 'during-approach' && !hasFactTriggeredThisCycle) {
      const thresh = Math.max(0.05, Math.min(0.95, Number(C.factApproachThreshold) || 0.35));
      if (curvedT >= thresh) {
        showFactForCurrentCycle();
      }
    }
  }

  function clearApproachIfIdle() {
    if (state === 'approaching') {
      state = 'idle';
      setTintOpacity(0, 0.35);
      clearTimeout(factFadeTimerId);
      hasFactTriggeredThisCycle = false;
      if (factBoxEl) {
        factBoxEl.classList.remove('is-visible', 'is-resetting');
      }
    }
  }

  function onCameraHit() {
    if (!C.enabled) return;
    if (state === 'holding' || state === 'button-visible' || state === 'resetting') return;

    clearTimeout(buttonDelayTimerId);
    clearTimeout(resetTimerId);

    state = 'holding';
    updateBlockingClass();

    const maxOp = Math.max(0, Math.min(1, Number(C.tintMaxOpacity) || 0.55));
    setTintOpacity(maxOp, 0.18);

    showFactForCurrentCycle();

    const delayMs = Math.max(0, Math.round((Number(C.fairyButtonDelaySec) || 3.0) * 1000));

    buttonDelayTimerId = setTimeout(() => {
      buttonDelayTimerId = null;
      if (state !== 'holding') return;

      state = 'button-visible';
      updateBlockingClass();

      if (groupEl) {
        groupEl.classList.remove('is-resetting');
        void groupEl.offsetWidth;
        groupEl.classList.add('is-visible');
      }

      registerOverlayFairyAudio();
    }, delayMs);
  }

  function handleFairyButtonClicked() {
    if (state !== 'button-visible') return;

    unregisterOverlayFairyAudio();
    clearTimeout(factFadeTimerId);
    clearTimeout(buttonDelayTimerId);
    clearTimeout(resetTimerId);

    state = 'resetting';
    postResetUnlockAt = performance.now() + Math.max(80, Number(C.postResetTapGraceMs) || 320);

    const fadeOutSec = Math.max(0.1, Number(C.resetFadeOutSec) || 0.5);
    const fadeOutMs = Math.round(fadeOutSec * 1000);

    if (groupEl) {
      groupEl.classList.remove('is-visible');
      groupEl.classList.add('is-resetting');
    }

    if (factBoxEl) {
      factBoxEl.classList.remove('is-visible');
      factBoxEl.classList.add('is-resetting');
    }

    setTintOpacity(0, fadeOutSec);

    // Notify screen-overlay.js ONLY when the user clicks the 2D fairy button
    window.dispatchEvent(new CustomEvent('fairy-overlay-collected', {
      detail: {
        resetFadeOutSec: fadeOutSec,
        timestamp:       performance.now()
      }
    }));

    resetTimerId = setTimeout(() => {
      resetTimerId = null;
      state = 'idle';
      hasFactTriggeredThisCycle = false;
      updateBlockingClass();
      if (groupEl) groupEl.classList.remove('is-resetting');
      if (factBoxEl) factBoxEl.classList.remove('is-resetting');
    }, fadeOutMs + 40);
  }

  function isLockedForNewFairies() {
    if (!C.enabled || !C.lockNewFairiesWhileOverlayActive) return false;
    return state === 'holding' || state === 'button-visible' || state === 'resetting';
  }

  function mountOverlayDom() {
    if (!C.enabled) return;
    const old = document.getElementById('fairy-overlay-root');
    if (old) old.remove();

    FK.ensureHandwrittenFontLoaded();
    injectStyles();

    rootEl = document.createElement('div');
    rootEl.id = 'fairy-overlay-root';

    tintEl = document.createElement('div');
    tintEl.id = 'fairy-overlay-tint';
    rootEl.appendChild(tintEl);

    if (C.factEnabled && validFacts.length > 0) {
      factBoxEl = document.createElement('div');
      factBoxEl.id = 'fairy-fact-box';
      factBoxEl.setAttribute('aria-live', 'polite');

      factTextEl = document.createElement('p');
      factTextEl.className = 'fo-fact-text';

      factBoxEl.appendChild(factTextEl);
      rootEl.appendChild(factBoxEl);
    }

    groupEl = document.createElement('div');
    groupEl.id = 'fairy-overlay-group';
    if (C.pressMeAnimate) {
      groupEl.classList.add('prompt-animate');
    }

    if (C.pressMeEnabled) {
      const labelEl = document.createElement('div');
      labelEl.id = 'fairy-press-me-label';
      const labelInner = document.createElement('span');
      labelInner.className = 'fo-press-me-inner';
      labelInner.textContent = C.pressMeText || 'Collect me';
      labelEl.appendChild(labelInner);

      const arrowEl = document.createElement('div');
      arrowEl.id = 'fairy-press-me-arrow';
      const arrowInner = document.createElement('span');
      arrowInner.className = 'fo-arrow-inner';
      arrowInner.innerHTML = createHandDrawnArrowSvg();
      arrowEl.appendChild(arrowInner);

      if (C.pressMeClickable) {
        labelEl.classList.add('is-clickable', 'fo-press-clickable');
        arrowEl.classList.add('is-clickable', 'fo-press-clickable');
        FK.bindIsolatedTap(labelEl, handleFairyButtonClicked);
        FK.bindIsolatedTap(arrowEl, handleFairyButtonClicked);
      }

      groupEl.appendChild(labelEl);
      groupEl.appendChild(arrowEl);
    }

    buttonEl = document.createElement('button');
    buttonEl.id = 'fairy-overlay-btn';
    buttonEl.type = 'button';
    buttonEl.setAttribute('aria-label', C.pressMeText || 'Collect me');
    if (C.fairyButtonPulseEnabled) {
      buttonEl.classList.add('pulse-enabled');
    }

    const visualWrap = document.createElement('span');
    visualWrap.className = 'fo-btn-visual';

    const src = String(THEME.fairyImageSrc || './assets/fairy.png').trim();
    const isPlaceholderSrc = !src || src.includes('[PATH/FILENAME');

    if (isPlaceholderSrc) {
      visualWrap.innerHTML = FK.createFallbackFairySvg('foFairyBtn', 'fo-fallback-svg');
    } else {
      const img = document.createElement('img');
      img.className = 'fo-fairy-img';
      img.src = src;
      img.alt = '';
      img.decoding = 'async';

      img.addEventListener('error', () => {
        if (C.debugLogs) {
          console.warn(`⚠️ 2D fairy image not found at "${src}" — showing glowing SVG fallback.`);
        }
        visualWrap.innerHTML = FK.createFallbackFairySvg('foFairyBtn', 'fo-fallback-svg');
      }, { once: true });

      visualWrap.appendChild(img);
    }

    buttonEl.appendChild(visualWrap);
    FK.bindIsolatedTap(buttonEl, handleFairyButtonClicked);

    groupEl.appendChild(buttonEl);
    rootEl.appendChild(groupEl);
    document.body.appendChild(rootEl);

    window.addEventListener('beforeunload', unregisterOverlayFairyAudio);
  }

  window.FairyOverlay = {
    config:                C,
    getState:              () => state,
    isLockedForNewFairies: isLockedForNewFairies,
    updateApproach:        updateApproach,
    clearApproachIfIdle:   clearApproachIfIdle,
    onCameraHit:           onCameraHit,
    reset: () => {
      if (state === 'button-visible') {
        handleFairyButtonClicked();
      } else {
        unregisterOverlayFairyAudio();
        clearTimeout(factFadeTimerId);
        clearTimeout(buttonDelayTimerId);
        clearTimeout(resetTimerId);
        state = 'idle';
        hasFactTriggeredThisCycle = false;
        updateBlockingClass();
        setTintOpacity(0, 0.3);
        if (groupEl) groupEl.classList.remove('is-visible', 'is-resetting');
        if (factBoxEl) factBoxEl.classList.remove('is-visible', 'is-resetting');
      }
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', mountOverlayDom, { once: true });
  } else {
    mountOverlayDom();
  }
})();