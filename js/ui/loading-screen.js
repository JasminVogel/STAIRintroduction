(function () {
  const UI_CFG = (window.JungleConfig && window.JungleConfig.ui) ? window.JungleConfig.ui : {};
  const INTRO  = UI_CFG.introSequence || {};
  const USE_INTRO_HANDOFF = Boolean(INTRO.introEnabled);

  const L = UI_CFG.loadingScreen || {
    enabled:               true,
    bgOuterColor:          '#0a6654',
    bgMiddleColor:         '#0c7e63',
    bgInnerColor:          '#14a378',
    middleFrameInsetX:     '9.5%',
    middleFrameInsetY:     '6.2%',
    innerFrameInsetX:      '17.5%',
    innerFrameInsetY:      '15.2%',
    centerBrand: {
      enabled:       true,
      imageSrc:      '',
      text:          'STAIR',
      color:         '#e8f1f0',
      showStairIcon: true,
      offsetX:       0,
      offsetY:       -1.5,
      scale:         1.0
    },
    pictures: {
      topRight: {
        enabled:     true,
        src:         './assets/Stan.png',
        width:       '37%',
        height:      'auto',
        maxWidth:    '220px',
        top:         '0.5%',
        right:       '5%',
        bottom:      'auto',
        left:        'auto',
        offsetX:     0,
        offsetY:     0,
        scale:       1.0,
        rotationDeg: 0
      },
      bottomLeft: {
        enabled:     true,
        src:         './assets/Stella.png',
        width:       '41%',
        height:      'auto',
        maxWidth:    '245px',
        top:         'auto',
        right:       'auto',
        bottom:      '1.5%',
        left:        '9%',
        offsetX:     0,
        offsetY:     0,
        scale:       1.0,
        rotationDeg: 0
      }
    },
    slideDurationMs:       1100,
    slideEasing:           'cubic-bezier(0.76, 0, 0.24, 1)',
    openDelayMs:           350,
    minVisibleMs:          650,
    fallbackOpenTimeoutMs: 10000,
    removeDomAfterOpen:    true
  };

  if (!L.enabled) return;

  const EXIT_DIRECTION   = String(INTRO.greenDoorExitDirection || L.greenDoorExitDirection || 'up').toLowerCase();
  const CENTER_BRAND     = L.centerBrand || {};
  const LOADING_PICTURES = L.pictures || {};

  const pageStartTime = performance.now();
  let overlayEl = null;
  let hasTriggeredOpen = false;
  let isReadyFired = false;
  let readyReason = null;
  let readyCallbacks = [];
  let fallbackTimerId = null;
  let resizeHandler = null;
  let pushableTargets = [];

  // -------------------------------------------------------------------------
  // 1. INJECT STYLES IMMEDIATELY IN <head> (Prevents White Flash on Frame 1)
  // -------------------------------------------------------------------------
  function injectStyles() {
    const existing = document.getElementById('jungle-loading-styles');
    if (existing) existing.remove();

    const style = document.createElement('style');
    style.id = 'jungle-loading-styles';
    style.textContent = `
      html.jungle-loading-boot,
      html.jungle-loading-boot body {
        background: ${L.bgOuterColor} !important;
        overflow: hidden !important;
      }

      #jungle-loading-screen {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        height: 100dvh;
        z-index: 9500;
        overflow: hidden;
        pointer-events: auto;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
      }

      #jungle-loading-screen.is-opening-up,
      #jungle-loading-screen.is-opening-up *,
      #jungle-loading-screen.is-opening-sides,
      #jungle-loading-screen.is-opening-sides * {
        pointer-events: none !important;
        touch-action: none !important;
      }

      /* Seamless flush green split doors (1px overlap eliminates sub-pixel seam) */
      .ls-door {
        position: absolute;
        top: 0;
        bottom: 0;
        height: 100%;
        overflow: hidden;
        border: none;
        outline: none;
        box-shadow: none;
        will-change: transform;
        transform: translate3d(0, 0, 0);
        transition: transform var(--ls-slide-dur, ${L.slideDurationMs}ms) ${L.slideEasing};
      }

      .ls-door-left {
        left: 0;
        width: calc(50% + 1px);
        z-index: 2;
      }

      .ls-door-right {
        right: 0;
        width: 50%;
        z-index: 1;
      }

      /* DEFAULT EXIT ('up'): Both green split doors slide cleanly UP off top edge */
      #jungle-loading-screen.is-opening-up .ls-door-left,
      #jungle-loading-screen.is-opening-up .ls-door-right {
        transform: translate3d(0, -106%, 0);
      }

      /* OPTIONAL FALLBACK ('sides'): Only active if greenDoorExitDirection === 'sides' */
      #jungle-loading-screen.is-opening-sides .ls-door-left {
        width: 50%;
        transform: translate3d(-101%, 0, 0);
      }

      #jungle-loading-screen.is-opening-sides .ls-door-right {
        transform: translate3d(101%, 0, 0);
      }

      .ls-stage {
        position: absolute;
        top: 0;
        width: var(--ls-vw, 100vw);
        height: 100%;
        background: ${L.bgOuterColor};
        overflow: hidden;
        pointer-events: none;
      }

      .ls-door-left .ls-stage {
        left: 0;
      }

      .ls-door-right .ls-stage {
        right: 0;
      }

      .ls-frame-middle {
        position: absolute;
        top: ${L.middleFrameInsetY};
        bottom: ${L.middleFrameInsetY};
        left: ${L.middleFrameInsetX};
        right: ${L.middleFrameInsetX};
        background: ${L.bgMiddleColor};
      }

      .ls-frame-inner {
        position: absolute;
        top: ${L.innerFrameInsetY};
        bottom: ${L.innerFrameInsetY};
        left: ${L.innerFrameInsetX};
        right: ${L.innerFrameInsetX};
        background: ${L.bgInnerColor};
      }

      /* Single clean foreground layer (used when introEnabled === true so fairy pushes
         STAIR, Stan & Stella without duplicating them across the two background doors) */
      .ls-foreground-layer {
        position: absolute;
        inset: 0;
        z-index: 5;
        overflow: hidden;
        pointer-events: none;
        will-change: transform;
        transform: translate3d(0, 0, 0);
        transition: transform var(--ls-slide-dur, ${L.slideDurationMs}ms) ${L.slideEasing};
      }

      #jungle-loading-screen.is-opening-up .ls-foreground-layer {
        transform: translate3d(0, -106%, 0);
      }

      .ls-brand-wrap {
        position: absolute;
        left: 50%;
        top: 50%;
        z-index: 3;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: clamp(12px, 4.2vw, 28px);
        white-space: nowrap;
        pointer-events: none;
        will-change: transform, opacity;
      }

      .ls-brand-stair-icon {
        display: block;
        width: clamp(66px, 23vw, 138px);
        height: auto;
        flex-shrink: 0;
      }

      .ls-brand-text {
        font-family: 'Arial Black', 'Montserrat', 'Helvetica Neue', system-ui, -apple-system, sans-serif;
        font-weight: 900;
        font-size: clamp(44px, 16vw, 96px);
        line-height: 0.92;
        letter-spacing: 0.02em;
        color: ${CENTER_BRAND.color || '#e8f1f0'};
        margin: 0;
        padding: 0;
      }

      .ls-brand-image {
        display: block;
        width: clamp(220px, 82vw, 440px);
        height: auto;
        object-fit: contain;
      }

      .ls-picture {
        position: absolute;
        z-index: 4;
        display: block;
        object-fit: contain;
        pointer-events: none;
        -webkit-user-drag: none;
        will-change: transform, opacity;
      }

      @media (orientation: landscape) {
        .ls-brand-stair-icon {
          width: clamp(54px, 12vh, 110px);
        }
        .ls-brand-text {
          font-size: clamp(36px, 12vh, 84px);
        }
        .ls-picture-topRight {
          max-width: 24vh !important;
        }
        .ls-picture-bottomLeft {
          max-width: 26vh !important;
        }
      }
    `;

    (document.head || document.documentElement).appendChild(style);
    document.documentElement.classList.add('jungle-loading-boot');
  }

  // -------------------------------------------------------------------------
  // 2. BUILD GREEN DOOR BACKDROP & FOREGROUND ELEMENTS
  // -------------------------------------------------------------------------
  function createStairSvg(fillColor) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 84');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('ls-brand-stair-icon');

    const bars = [
      { x: 26, y: 0,  w: 48, h: 12 },
      { x: 18, y: 20, w: 64, h: 14 },
      { x: 10, y: 42, w: 80, h: 16 },
      { x: 0,  y: 66, w: 100, h: 18 }
    ];

    bars.forEach((b) => {
      const rect = document.createElementNS(svgNS, 'rect');
      rect.setAttribute('x', String(b.x));
      rect.setAttribute('y', String(b.y));
      rect.setAttribute('width', String(b.w));
      rect.setAttribute('height', String(b.h));
      rect.setAttribute('fill', fillColor);
      svg.appendChild(rect);
    });

    return svg;
  }

  function createPictureElement(cfg, key) {
    if (!cfg || !cfg.enabled || !cfg.src) return null;

    const img = document.createElement('img');
    img.className = `ls-picture ls-picture-${key}`;
    img.src = cfg.src;
    img.alt = '';
    img.decoding = 'async';

    img.style.width  = cfg.width  || '38%';
    img.style.height = cfg.height || 'auto';
    if (cfg.maxWidth) img.style.maxWidth = cfg.maxWidth;

    if (cfg.top    && cfg.top    !== 'auto') img.style.top    = cfg.top;
    if (cfg.bottom && cfg.bottom !== 'auto') img.style.bottom = cfg.bottom;
    if (cfg.left   && cfg.left   !== 'auto') img.style.left   = cfg.left;
    if (cfg.right  && cfg.right  !== 'auto') img.style.right  = cfg.right;

    const ox  = typeof cfg.offsetX     === 'number' ? cfg.offsetX     : 0;
    const oy  = typeof cfg.offsetY     === 'number' ? cfg.offsetY     : 0;
    const sc  = typeof cfg.scale       === 'number' ? cfg.scale       : 1.0;
    const rot = typeof cfg.rotationDeg === 'number' ? cfg.rotationDeg : 0;

    img.style.transform = `translate(${ox}vw, ${oy}vh) scale(${sc}) rotate(${rot}deg)`;

    img.addEventListener('error', () => {
      console.warn(`⚠️ Loading screen image not found: "${cfg.src}" (${key})`);
      img.style.display = 'none';
    });

    return img;
  }

  function appendForegroundItems(parentEl, recordPushables) {
    if (CENTER_BRAND.enabled) {
      const brandWrap = document.createElement('div');
      brandWrap.className = 'ls-brand-wrap';

      const bx = typeof CENTER_BRAND.offsetX === 'number' ? CENTER_BRAND.offsetX : 0;
      const by = typeof CENTER_BRAND.offsetY === 'number' ? CENTER_BRAND.offsetY : 0;
      const bs = typeof CENTER_BRAND.scale   === 'number' ? CENTER_BRAND.scale   : 1.0;
      brandWrap.style.transform = `translate(calc(-50% + ${bx}vw), calc(-50% + ${by}vh)) scale(${bs})`;

      if (CENTER_BRAND.imageSrc) {
        const logoImg = document.createElement('img');
        logoImg.className = 'ls-brand-image';
        logoImg.src = CENTER_BRAND.imageSrc;
        logoImg.alt = CENTER_BRAND.text || '';
        brandWrap.appendChild(logoImg);
      } else {
        if (CENTER_BRAND.showStairIcon) {
          brandWrap.appendChild(createStairSvg(CENTER_BRAND.color || '#e8f1f0'));
        }
        if (CENTER_BRAND.text) {
          const textEl = document.createElement('span');
          textEl.className = 'ls-brand-text';
          textEl.textContent = CENTER_BRAND.text;
          brandWrap.appendChild(textEl);
        }
      }

      parentEl.appendChild(brandWrap);
      if (recordPushables) {
        pushableTargets.push({ key: 'centerBrand', el: brandWrap, pushDir: 1 });
      }
    }

    const topRightImg = createPictureElement(LOADING_PICTURES.topRight, 'topRight');
    if (topRightImg) {
      parentEl.appendChild(topRightImg);
      if (recordPushables) {
        pushableTargets.push({ key: 'topRight', el: topRightImg, pushDir: 1 });
      }
    }

    const bottomLeftImg = createPictureElement(LOADING_PICTURES.bottomLeft, 'bottomLeft');
    if (bottomLeftImg) {
      parentEl.appendChild(bottomLeftImg);
      if (recordPushables) {
        pushableTargets.push({ key: 'bottomLeft', el: bottomLeftImg, pushDir: -1 });
      }
    }
  }

  function buildDoorStage(includeForeground) {
    const stage = document.createElement('div');
    stage.className = 'ls-stage';

    const midFrame = document.createElement('div');
    midFrame.className = 'ls-frame-middle';
    stage.appendChild(midFrame);

    const innerFrame = document.createElement('div');
    innerFrame.className = 'ls-frame-inner';
    stage.appendChild(innerFrame);

    if (includeForeground) {
      appendForegroundItems(stage, false);
    }

    return stage;
  }

  // -------------------------------------------------------------------------
  // 3. EXIT CONTROLLERS (Upward Green Doors Default, Clean DOM Disposal)
  // -------------------------------------------------------------------------
  function cleanupListeners() {
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
  }

  function removeOverlayImmediately() {
    clearTimeout(fallbackTimerId);
    cleanupListeners();
    hasTriggeredOpen = true;
    document.documentElement.classList.remove('jungle-loading-boot');
    if (overlayEl && overlayEl.parentNode) {
      overlayEl.parentNode.removeChild(overlayEl);
    }
    overlayEl = null;
  }

  function openDoors(reason, overrideDurationMs) {
    if (hasTriggeredOpen || !overlayEl) return;
    hasTriggeredOpen = true;
    clearTimeout(fallbackTimerId);

    const durMs = Math.max(
      250,
      Math.round(
        (typeof overrideDurationMs === 'number' && overrideDurationMs > 0)
          ? overrideDurationMs
          : (L.slideDurationMs || 1100)
      )
    );
    const openClass = (EXIT_DIRECTION === 'sides') ? 'is-opening-sides' : 'is-opening-up';

    document.documentElement.classList.remove('jungle-loading-boot');
    overlayEl.style.setProperty('--ls-slide-dur', `${durMs}ms`);
    console.log(`🚪 Opening green doors (${EXIT_DIRECTION === 'sides' ? 'sides' : 'upward'}, trigger: ${reason})`);

    const rightDoor = overlayEl.querySelector('.ls-door-right');
    let cleanedUp = false;

    const finishOpen = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      cleanupListeners();
      if (!overlayEl) return;

      overlayEl.style.pointerEvents = 'none';
      if (L.removeDomAfterOpen && overlayEl.parentNode) {
        overlayEl.parentNode.removeChild(overlayEl);
        overlayEl = null;
      } else {
        overlayEl.style.display = 'none';
      }
    };

    if (rightDoor) {
      rightDoor.addEventListener('transitionend', (e) => {
        if (e.propertyName === 'transform') finishOpen();
      }, { once: true });
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (overlayEl) {
          overlayEl.classList.add(openClass);
        }
      });
    });

    setTimeout(finishOpen, durMs + 160);
  }

  function flyUpAndRemove(durationMs) {
    openDoors('intro-complete', durationMs);
  }

  function notifyArReady(reason) {
    if (isReadyFired) return;
    isReadyFired = true;
    readyReason = reason;
    clearTimeout(fallbackTimerId);

    if (USE_INTRO_HANDOFF) {
      const cbs = readyCallbacks.slice();
      readyCallbacks = [];
      cbs.forEach((fn) => fn(reason));
      return;
    }

    const elapsed = performance.now() - pageStartTime;
    const waitMs = Math.max(L.openDelayMs || 350, (L.minVisibleMs || 650) - elapsed);
    setTimeout(() => openDoors(reason), waitMs);
  }

  // -------------------------------------------------------------------------
  // 4. MOUNT SEAMLESS GREEN SPLIT DOORS & HOOK INTO 8TH WALL READY EVENTS
  // -------------------------------------------------------------------------
  function mountLoadingScreen() {
    if (document.getElementById('jungle-loading-screen')) return;

    const container = document.createElement('div');
    container.id = 'jungle-loading-screen';
    pushableTargets = [];

    const syncViewportWidth = () => {
      const w = container.clientWidth || window.innerWidth;
      if (w > 0) {
        container.style.setProperty('--ls-vw', `${w}px`);
      }
    };

    // Always build the two flush seamless green doors (zero seam, ready to slide straight UP)
    const cloneForegroundInDoors = !USE_INTRO_HANDOFF;

    const leftDoor = document.createElement('div');
    leftDoor.className = 'ls-door ls-door-left';
    leftDoor.appendChild(buildDoorStage(cloneForegroundInDoors));

    const rightDoor = document.createElement('div');
    rightDoor.className = 'ls-door ls-door-right';
    rightDoor.appendChild(buildDoorStage(cloneForegroundInDoors));

    container.appendChild(leftDoor);
    container.appendChild(rightDoor);

    // During 2D intro, keep STAIR, Stan & Stella on one clean non-duplicated layer
    // so the 2D fairy can push each element with struggle & contact
    if (USE_INTRO_HANDOFF) {
      const fgLayer = document.createElement('div');
      fgLayer.className = 'ls-foreground-layer';
      appendForegroundItems(fgLayer, true);
      container.appendChild(fgLayer);
    }

    document.body.appendChild(container);
    overlayEl = container;

    syncViewportWidth();
    resizeHandler = syncViewportWidth;
    window.addEventListener('resize', resizeHandler, { passive: true });

    requestAnimationFrame(() => {
      document.documentElement.classList.remove('jungle-loading-boot');
    });

    const sceneEl = document.querySelector('a-scene');

    if (sceneEl) {
      sceneEl.addEventListener('realityready', () => {
        notifyArReady('realityready');
      }, { once: true });

      sceneEl.addEventListener('xrerror', removeOverlayImmediately, { once: true });
      sceneEl.addEventListener('cameraerror', removeOverlayImmediately, { once: true });
    }

    const startFallbackTimer = () => {
      clearTimeout(fallbackTimerId);
      fallbackTimerId = setTimeout(() => {
        notifyArReady('fallback-timeout');
      }, L.fallbackOpenTimeoutMs || 10000);
    };

    if (window.XR8) {
      startFallbackTimer();
    } else {
      window.addEventListener('xrloaded', startFallbackTimer, { once: true });
      fallbackTimerId = setTimeout(() => {
        notifyArReady('offline-fallback');
      }, (L.fallbackOpenTimeoutMs || 10000) + 3000);
    }

    window.openLoadingDoors = () => openDoors('manual');
  }

  // Expose coordination API consumed by js/ui/intro-sequence.js
  window.JungleLoadingScreen = {
    isUsingIntroHandoff: () => USE_INTRO_HANDOFF,
    getContainer:        () => overlayEl,
    getPushableTargets:  () => pushableTargets.slice(),
    flyUpAndRemove:      flyUpAndRemove,
    removeImmediately:   removeOverlayImmediately,
    waitForReady:        (cb) => {
      if (typeof cb !== 'function') return;
      if (isReadyFired) {
        cb(readyReason || 'already-ready');
      } else {
        readyCallbacks.push(cb);
      }
    }
  };

  injectStyles();

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', mountLoadingScreen, { once: true });
  } else {
    mountLoadingScreen();
  }
})();