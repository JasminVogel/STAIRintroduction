(function () {
  const ROOT_CFG = window.JungleConfig || {};
  const C = (ROOT_CFG.ui && ROOT_CFG.ui.introSequence)
    ? ROOT_CFG.ui.introSequence
    : { introEnabled: false };

  if (!C.introEnabled) return;

  const THEME  = ROOT_CFG.theme || {};
  const V      = ROOT_CFG.fairyVisuals || {};
  const BF_CFG = ROOT_CFG.berryFairy || {};
  const FO_CFG = (ROOT_CFG.ui && ROOT_CFG.ui.fairyOverlay) ? ROOT_CFG.ui.fairyOverlay : {};

  const INTRO_AUDIO_ID = 'intro-2d-fairy';

  // States: 'waiting-ready' | 'holding' | 'pushing' | 'vine-growing' |
  //         'awaiting-press' | 'waiting-spawn' | 'fairy-emerging' |
  //         'fairy-hovering' | 'fairy-fly-around' | 'exiting' | 'done'
  let introState = 'waiting-ready';
  let hasStartedSequence = false;
  let hasCleanedUp = false;
  let spherePressCount = 0;
  let introAudioRegistered = false;

  let introRootEl = null;
  let greenCurtainEl = null;
  let vineWrapEl = null;
  let sphereBtnEl = null;
  let promptGroupEl = null;
  let fairy2dWrapEl = null;
  let wingLeftEl = null;
  let wingRightEl = null;
  let fxLayerEl = null;

  const activeTimers = new Set();
  let main2dRafId = null;

  const fairy2d = {
    x:               0,
    y:               0,
    scaleX:          1,
    scaleY:          1,
    rotDeg:          0,
    opacity:         1,
    wingPhase:       0,
    flapSpeed:       Number(C.introWingFlapSpeedIdle) || 24.0,
    targetFlapSpeed: Number(C.introWingFlapSpeedIdle) || 24.0
  };

  function setIntroFairyAudioVisible(visible) {
    if (!window.FairyAudio) return;
    if (visible) {
      if (!introAudioRegistered && fairy2dWrapEl && typeof window.FairyAudio.registerFairyForAudio === 'function') {
        window.FairyAudio.registerFairyForAudio(INTRO_AUDIO_ID, fairy2dWrapEl, {
          type:     '2d',
          category: 'intro',
          visible:  true
        });
        introAudioRegistered = true;
      } else if (typeof window.FairyAudio.setFairyAudioVisible === 'function') {
        window.FairyAudio.setFairyAudioVisible(INTRO_AUDIO_ID, true);
      }
    } else if (introAudioRegistered && typeof window.FairyAudio.setFairyAudioVisible === 'function') {
      window.FairyAudio.setFairyAudioVisible(INTRO_AUDIO_ID, false);
    }
  }

  function unregisterIntroFairyAudio() {
    if (!introAudioRegistered) return;
    introAudioRegistered = false;
    if (window.FairyAudio && typeof window.FairyAudio.unregisterFairyForAudio === 'function') {
      window.FairyAudio.unregisterFairyForAudio(INTRO_AUDIO_ID);
    }
  }

  function trackTimeout(fn, ms) {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      fn();
    }, ms);
    activeTimers.add(id);
    return id;
  }

  function clearTrackedTimers() {
    activeTimers.forEach((id) => clearTimeout(id));
    activeTimers.clear();
  }

  function stopMain2dLoop() {
    if (main2dRafId) {
      cancelAnimationFrame(main2dRafId);
      main2dRafId = null;
    }
  }

  function logDebug() {
    if (C.debugLogs) {
      console.log.apply(console, ['🎬 [Intro]'].concat(Array.prototype.slice.call(arguments)));
    }
  }

  function easeOutCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    return 1.0 - Math.pow(1.0 - x, 3);
  }

  function easeInOutQuad(t) {
    const x = Math.max(0, Math.min(1, t));
    return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  }

  function easeInQuad(t) {
    const x = Math.max(0, Math.min(1, t));
    return x * x;
  }

  // Capture-phase tap shield while the 2D intro is active (registered BEFORE glow-berry.js).
  // Allows A-Frame stats (.rs-base) and the clickable 2D intro sphere button only.
  function handleCaptureTapShield(event) {
    if (introState === 'done' || hasCleanedUp) return;

    const target = event.target;
    if (target && typeof target.closest === 'function') {
      if (target.closest('.rs-base')) return;
      if (introState === 'awaiting-press' && target.closest('#intro-sphere-btn')) return;
    }

    event.stopImmediatePropagation();
  }

  window.addEventListener('touchstart', handleCaptureTapShield, { passive: true, capture: true });
  window.addEventListener('touchend', handleCaptureTapShield, { capture: true });
  window.addEventListener('click', handleCaptureTapShield, { capture: true });

  function removeCaptureTapShield() {
    window.removeEventListener('touchstart', handleCaptureTapShield, { capture: true });
    window.removeEventListener('touchend', handleCaptureTapShield, { capture: true });
    window.removeEventListener('click', handleCaptureTapShield, { capture: true });
  }

  // =========================================================================
  // 1. ARTICULATED 2D BULB FAIRY SVG, POINTING ARROW, VINE & CLEAN BERRY
  // =========================================================================
  function createArticulated2DFairySvg() {
    const coreColor = V.sphereColor || '#fffbe0';
    const glowCore  = V.sphereEmissiveColor || '#db66ff';
    const haloColor = V.haloColor || glowCore;
    const wingColor = V.wingColor || '#f2fff8';

    return `
      <svg class="intro-fairy-svg" viewBox="-16 -16 172 172" width="100%" height="100%" overflow="visible" aria-hidden="true">
        <defs>
          <radialGradient id="introFairyHaloGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.98"/>
            <stop offset="30%" stop-color="${glowCore}" stop-opacity="0.82"/>
            <stop offset="66%" stop-color="${haloColor}" stop-opacity="0.40"/>
            <stop offset="100%" stop-color="${haloColor}" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="introFairyWingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="${wingColor}" stop-opacity="0.52"/>
          </linearGradient>
        </defs>

        <circle cx="70" cy="70" r="58" fill="url(#introFairyHaloGrad)"/>

        <g id="intro-fairy-wing-left">
          <path d="M62 68 C46 40, 14 28, 10 52 C8 68, 34 74, 58 72 Z"
                fill="url(#introFairyWingGrad)" stroke="#ffffff" stroke-opacity="0.78" stroke-width="1.5"/>
          <path d="M62 74 C44 82, 22 100, 32 110 C43 117, 56 96, 62 78 Z"
                fill="url(#introFairyWingGrad)" stroke="#ffffff" stroke-opacity="0.60" stroke-width="1.2"/>
        </g>

        <g id="intro-fairy-wing-right">
          <path d="M78 68 C94 40, 126 28, 130 52 C132 68, 106 74, 82 72 Z"
                fill="url(#introFairyWingGrad)" stroke="#ffffff" stroke-opacity="0.78" stroke-width="1.5"/>
          <path d="M78 74 C96 82, 118 100, 108 110 C97 117, 84 96, 78 78 Z"
                fill="url(#introFairyWingGrad)" stroke="#ffffff" stroke-opacity="0.60" stroke-width="1.2"/>
        </g>

        <circle cx="70" cy="70" r="19" fill="${coreColor}" stroke="${glowCore}" stroke-width="2.6"/>
        <circle cx="64" cy="64" r="5.5" fill="#ffffff" opacity="0.90"/>
      </svg>
    `;
  }

  function step2DWings(dt) {
    const blend = 1.0 - Math.exp(-10.0 * dt);
    fairy2d.flapSpeed += (fairy2d.targetFlapSpeed - fairy2d.flapSpeed) * blend;
    fairy2d.wingPhase += dt * fairy2d.flapSpeed;

    const maxDeg  = Math.max(8, Number(C.introWingFlapAngleDeg) || 28.0);
    const sinP    = Math.sin(fairy2d.wingPhase);
    const cosP    = Math.cos(fairy2d.wingPhase);
    const flapDeg = sinP * maxDeg;
    const squashX = 0.56 + 0.44 * (0.5 + 0.5 * cosP);

    if (wingLeftEl) {
      wingLeftEl.setAttribute(
        'transform',
        `translate(62 70) rotate(${(-flapDeg).toFixed(1)}) scale(${squashX.toFixed(3)} 1) translate(-62 -70)`
      );
    }
    if (wingRightEl) {
      wingRightEl.setAttribute(
        'transform',
        `translate(78 70) rotate(${flapDeg.toFixed(1)}) scale(${squashX.toFixed(3)} 1) translate(-78 -70)`
      );
    }
  }

  function apply2DFairyTransform() {
    if (!fairy2dWrapEl) return;
    fairy2dWrapEl.style.transform =
      `translate3d(${fairy2d.x.toFixed(1)}px, ${fairy2d.y.toFixed(1)}px, 0) ` +
      `rotate(${fairy2d.rotDeg.toFixed(1)}deg) ` +
      `scale(${fairy2d.scaleX.toFixed(3)}, ${fairy2d.scaleY.toFixed(3)})`;
    fairy2dWrapEl.style.opacity = String(Math.max(0, Math.min(1, fairy2d.opacity)));
  }

  function createPointingArrowSvg() {
    const sw         = Math.max(2, Number(FO_CFG.arrowStrokeWidth) || 5.5);
    const haloSw     = sw + 4.5;
    const strokeCol  = FO_CFG.arrowColor || '#0e1311';
    const outlineCol = FO_CFG.arrowOutlineColor || 'rgba(255, 250, 228, 0.88)';

    const shaftPath = 'M 36 8 C 48 26, 48 48, 38 68';
    const headPath  = 'M 24 55 L 38 70 L 52 56';

    return `
      <svg class="intro-arrow-svg" viewBox="0 0 80 80" width="100%" height="100%" overflow="visible" aria-hidden="true">
        <path d="${shaftPath}" fill="none" stroke="${outlineCol}" stroke-width="${haloSw}" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="${headPath}"  fill="none" stroke="${outlineCol}" stroke-width="${haloSw}" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="${shaftPath}" fill="none" stroke="${strokeCol}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="${headPath}"  fill="none" stroke="${strokeCol}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
  }

  function createProceduralVineSvg() {
    return `
      <svg class="intro-vine-svg" viewBox="0 0 180 320" preserveAspectRatio="xMidYMin meet" overflow="visible" aria-hidden="true">
        <defs>
          <linearGradient id="introVineStemGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#0b3614"/>
            <stop offset="50%" stop-color="#226c24"/>
            <stop offset="100%" stop-color="#0d3b15"/>
          </linearGradient>
          <linearGradient id="introVineLeafA" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#0c4412"/>
            <stop offset="55%" stop-color="#1e7c22"/>
            <stop offset="100%" stop-color="#52c938"/>
          </linearGradient>
          <linearGradient id="introVineLeafB" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#08340e"/>
            <stop offset="55%" stop-color="#17661c"/>
            <stop offset="100%" stop-color="#3eb22e"/>
          </linearGradient>
        </defs>

        <path class="intro-vine-stem" d="M 90 -8 C 72 52, 114 114, 84 182 C 66 226, 102 268, 90 314"
              fill="none" stroke="url(#introVineStemGrad)" stroke-width="10" stroke-linecap="round"/>
        <path class="intro-vine-stem-hi" d="M 90 -8 C 72 52, 114 114, 84 182 C 66 226, 102 268, 90 314"
              fill="none" stroke="#6aa646" stroke-width="2.6" stroke-linecap="round" stroke-opacity="0.72"/>

        <path class="intro-vine-curl" d="M 86 92 C 56 96, 40 120, 54 134 C 64 142, 74 130, 66 122"
              fill="none" stroke="#478732" stroke-width="2.4" stroke-linecap="round"/>
        <path class="intro-vine-curl" d="M 88 214 C 120 218, 134 242, 120 256 C 110 264, 100 252, 108 244"
              fill="none" stroke="#478732" stroke-width="2.4" stroke-linecap="round"/>

        <g class="intro-vine-leaf" data-t="0.14" style="transform-origin: 83px 40px;">
          <path d="M 83 40 C 58 22, 30 28, 22 48 C 40 58, 66 54, 83 40 Z" fill="url(#introVineLeafA)"/>
          <path d="M 80 41 L 34 46" stroke="#a6e07c" stroke-opacity="0.4" stroke-width="1.3"/>
        </g>
        <g class="intro-vine-leaf" data-t="0.26" style="transform-origin: 94px 80px;">
          <path d="M 94 80 C 120 62, 148 70, 156 90 C 138 100, 112 94, 94 80 Z" fill="url(#introVineLeafB)"/>
          <path d="M 97 81 L 144 87" stroke="#a6e07c" stroke-opacity="0.4" stroke-width="1.3"/>
        </g>
        <g class="intro-vine-leaf" data-t="0.40" style="transform-origin: 94px 128px;">
          <path d="M 94 128 C 66 112, 38 122, 28 144 C 48 154, 76 146, 94 128 Z" fill="url(#introVineLeafB)"/>
          <path d="M 91 129 L 40 140" stroke="#a6e07c" stroke-opacity="0.4" stroke-width="1.3"/>
        </g>
        <g class="intro-vine-leaf" data-t="0.54" style="transform-origin: 84px 176px;">
          <path d="M 84 176 C 114 162, 142 172, 152 192 C 132 204, 104 194, 84 176 Z" fill="url(#introVineLeafA)"/>
          <path d="M 87 177 L 140 188" stroke="#a6e07c" stroke-opacity="0.4" stroke-width="1.3"/>
        </g>
        <g class="intro-vine-leaf" data-t="0.68" style="transform-origin: 84px 222px;">
          <path d="M 84 222 C 56 210, 32 222, 24 242 C 44 252, 68 242, 84 222 Z" fill="url(#introVineLeafA)"/>
          <path d="M 81 223 L 36 238" stroke="#a6e07c" stroke-opacity="0.4" stroke-width="1.3"/>
        </g>
        <g class="intro-vine-leaf" data-t="0.82" style="transform-origin: 94px 266px;">
          <path d="M 94 266 C 118 256, 140 268, 146 286 C 128 294, 108 284, 94 266 Z" fill="url(#introVineLeafB)"/>
          <path d="M 97 267 L 136 282" stroke="#a6e07c" stroke-opacity="0.4" stroke-width="1.3"/>
        </g>
      </svg>
    `;
  }

  function createClickableBerrySphereSvg() {
    const projectYellow = THEME.projectYellow || '#ffe87c';
    const fairyGlowHex  = V.haloColor || V.sphereEmissiveColor || '#fb7cff';
    return `
      <svg class="intro-sphere-svg" viewBox="-80 -40 320 280" overflow="visible" aria-hidden="true">
        <defs>
          <radialGradient id="introBerryGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="${projectYellow}" stop-opacity="0.72"/>
            <stop offset="50%" stop-color="#ffaa22" stop-opacity="0.24"/>
            <stop offset="100%" stop-color="#ffaa22" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="introFairyPeekGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
            <stop offset="45%" stop-color="${fairyGlowHex}" stop-opacity="0.74"/>
            <stop offset="100%" stop-color="${fairyGlowHex}" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="introMatteArilGrad" cx="42%" cy="36%" r="60%">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="72%" stop-color="#f2f0e6"/>
            <stop offset="100%" stop-color="#dad4c2"/>
          </radialGradient>
          <linearGradient id="introPetalGold" x1="20%" y1="0%" x2="80%" y2="100%">
            <stop offset="0%" stop-color="#fff09a"/>
            <stop offset="32%" stop-color="#d8b03a"/>
            <stop offset="78%" stop-color="#b98e20"/>
            <stop offset="100%" stop-color="#8b6512"/>
          </linearGradient>
          <linearGradient id="introPetalGoldCenter" x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stop-color="#fff4b0"/>
            <stop offset="38%" stop-color="#e3bc44"/>
            <stop offset="85%" stop-color="#c39724"/>
            <stop offset="100%" stop-color="#946c15"/>
          </linearGradient>
        </defs>

        <circle class="intro-berry-aura" cx="80" cy="68" r="82" fill="url(#introBerryGlow)"/>

        <path d="M 74 10 C 74 4, 86 4, 86 10 L 85 33 L 75 33 Z" fill="#5a3b22" stroke="#3c2614" stroke-width="1.5"/>

        <g class="intro-berry-core-group">
          <circle class="intro-berry-core" cx="80" cy="76" r="19" fill="url(#introMatteArilGrad)" stroke="#dfd8c4" stroke-width="1.2"/>
        </g>

        <circle class="intro-berry-peek" cx="80" cy="76" r="24" fill="url(#introFairyPeekGrad)"/>

        <g class="intro-petal intro-petal-left">
          <path d="M 80 30 C 42 32, 22 66, 32 104 C 40 130, 64 134, 78 122 C 70 92, 70 58, 80 30 Z"
                fill="url(#introPetalGold)" stroke="#ffe87c" stroke-width="2" stroke-opacity="0.72"/>
        </g>

        <g class="intro-petal intro-petal-right">
          <path d="M 80 30 C 118 32, 138 66, 128 104 C 120 130, 96 134, 82 122 C 90 92, 90 58, 80 30 Z"
                fill="url(#introPetalGold)" stroke="#ffe87c" stroke-width="2" stroke-opacity="0.72"/>
        </g>

        <g class="intro-petal intro-petal-center">
          <path d="M 80 30 C 56 44, 52 92, 64 126 C 72 138, 88 138, 96 126 C 108 92, 104 44, 80 30 Z"
                fill="url(#introPetalGoldCenter)" stroke="#fff2a6" stroke-width="2" stroke-opacity="0.82"/>
        </g>
      </svg>
    `;
  }

  // =========================================================================
  // 2. STYLES
  // =========================================================================
  function injectIntroStyles() {
    const old = document.getElementById('jungle-intro-styles');
    if (old) old.remove();

    const FK            = window.FairyKit;
    const sharedFont    = THEME.sharedFontFamily || "'Shantell Sans', cursive, sans-serif";
    const fairyGlowMin  = FK.getHaloGlowRgba(0.75);
    const fairyGlowMax  = FK.getHaloGlowRgba(1.0);
    const projectYellow = THEME.projectYellow || '#ffe87c';
    const flyUpMs       = Math.max(250, Math.round((Number(C.introGreenFlyUpDurationSec) || 0.9) * 1000));
    const vineGrowMs    = Math.max(250, Math.round((Number(C.introVineGrowDurationSec) || 1.0) * 1000));

    const pmFontSize = Math.max(14, Number(FO_CFG.pressMeFontSizePx) || 26);
    const pmStrokeW  = Math.max(0, Number(FO_CFG.pressMeStrokeWidthPx) || 3.5);
    const pmColor    = FO_CFG.pressMeColor || '#0e1311';
    const pmStroke   = FO_CFG.pressMeStrokeColor || 'rgba(255, 250, 228, 0.92)';
    const pmGlow     = FO_CFG.pressMeGlowColor || 'rgba(255, 246, 202, 0.72)';
    const pmRot      = Number(FO_CFG.pressMeRotationDeg) || -5;
    const arSize     = Math.max(24, Number(FO_CFG.arrowSizePx) || 56);
    const pulseDur   = Math.max(0.5, Number(FO_CFG.pressMePulseSpeedSec) || 1.75);
    const bouncePx   = Number(FO_CFG.pressMeBouncePx) || 6;

    const style = document.createElement('style');
    style.id = 'jungle-intro-styles';
    style.textContent = `
      #jungle-intro-overlay {
        --intro-sphere-size: clamp(106px, 31vw, 146px);
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        height: 100dvh;
        z-index: 9510;
        overflow: hidden;
        pointer-events: none;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
      }

      #intro-green-curtain {
        position: absolute;
        inset: 0;
        overflow: visible;
        pointer-events: none;
        will-change: transform;
        transform: translate3d(0, 0, 0);
        transition: transform ${flyUpMs}ms cubic-bezier(0.76, 0, 0.24, 1);
      }

      #intro-green-curtain.is-flying-up {
        transform: translate3d(0, -124%, 0);
      }

      #intro-vine-wrap {
        position: absolute;
        top: -2px;
        left: 50%;
        height: clamp(190px, 36vh, 320px);
        aspect-ratio: 180 / 320;
        width: auto;
        transform: translateX(-50%);
        overflow: visible;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s ease;
      }

      #intro-vine-wrap.is-active {
        opacity: 1;
      }

      .intro-vine-svg {
        width: 100%;
        height: 100%;
        display: block;
        overflow: visible;
        filter: drop-shadow(0 6px 12px rgba(0, 0, 0, 0.35));
      }

      .intro-vine-img-clip {
        width: 100%;
        height: 100%;
        overflow: hidden;
        clip-path: inset(0 0 100% 0);
        transition: clip-path ${vineGrowMs}ms cubic-bezier(0.22, 1, 0.36, 1);
      }

      #intro-vine-wrap.is-grown .intro-vine-img-clip {
        clip-path: inset(0 0 0% 0);
      }

      .intro-vine-img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        object-position: top center;
        display: block;
      }

      .intro-vine-stem,
      .intro-vine-stem-hi,
      .intro-vine-curl {
        stroke-dasharray: 420;
        stroke-dashoffset: 420;
      }

      .intro-vine-leaf {
        transform: scale(0);
        transition: transform 0.38s cubic-bezier(0.22, 1.38, 0.36, 1);
      }

      .intro-vine-leaf.is-popped {
        transform: scale(1);
      }

      #intro-sphere-anchor {
        position: absolute;
        left: 50%;
        top: 96%;
        width: 0;
        height: 0;
        overflow: visible;
        pointer-events: none;
      }

      #intro-sphere-btn {
        position: absolute;
        left: 0;
        top: calc(var(--intro-sphere-size) * 0.43);
        width: var(--intro-sphere-size);
        height: var(--intro-sphere-size);
        padding: 0;
        margin: 0;
        border: none;
        background: transparent;
        border-radius: 50%;
        overflow: visible !important;
        cursor: pointer;
        pointer-events: none;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
        transform: translate(-50%, -50%) scale(0.01);
        opacity: 0;
        will-change: transform, opacity;
        transition:
          transform 0.48s cubic-bezier(0.22, 1.32, 0.36, 1),
          opacity 0.35s ease;
      }

      #intro-sphere-btn * {
        pointer-events: none !important;
      }

      #intro-sphere-btn.is-visible {
        opacity: 1;
        transform: translate(-50%, -50%) scale(1);
      }

      #intro-sphere-btn.is-clickable {
        pointer-events: auto;
      }

      #intro-sphere-btn.is-clickable:active {
        transform: translate(-50%, -50%) scale(0.92);
      }

      .intro-sphere-visual {
        position: relative;
        width: 100%;
        height: 100%;
        display: block;
        overflow: visible;
      }

      .intro-sphere-svg {
        position: absolute;
        left: 50%;
        top: 50%;
        width: 200%;
        height: 175%;
        transform: translate(-50%, -42.86%);
        display: block;
        overflow: visible;
        filter: drop-shadow(0 0 12px rgba(255, 232, 124, 0.62));
      }

      #intro-sphere-btn.is-visible:not(.is-opened) .intro-sphere-svg {
        animation: introSphereGlowPulse 2.2s ease-in-out infinite;
      }

      @keyframes introSphereGlowPulse {
        0%, 100% { filter: drop-shadow(0 0 11px rgba(255, 232, 124, 0.56)); }
        50%      { filter: drop-shadow(0 0 22px rgba(255, 232, 124, 0.94)); }
      }

      #intro-sphere-btn.is-shaking .intro-sphere-visual {
        animation: introSphereShake 0.44s cubic-bezier(0.36, 0.07, 0.19, 0.97);
      }

      @keyframes introSphereShake {
        0%   { transform: scale(1) rotate(0deg); }
        18%  { transform: scale(1.12) rotate(-10deg); }
        38%  { transform: scale(1.09) rotate(10deg); }
        58%  { transform: scale(1.06) rotate(-7deg); }
        78%  { transform: scale(1.03) rotate(5deg); }
        100% { transform: scale(1) rotate(0deg); }
      }

      .intro-berry-aura {
        transform-origin: 80px 68px;
        transition: opacity 0.4s ease, transform 0.4s ease;
      }

      .intro-berry-core-group {
        transform-origin: 80px 76px;
        opacity: 0;
        transition: transform 0.44s cubic-bezier(0.22, 1.24, 0.36, 1), opacity 0.3s ease;
      }

      .intro-petal {
        transform-origin: 80px 30px;
        transition: transform 0.46s cubic-bezier(0.22, 1.28, 0.36, 1), opacity 0.32s ease;
      }

      .intro-berry-peek {
        opacity: 0;
        transition: opacity 0.32s ease;
      }

      #intro-sphere-btn.is-primed .intro-petal-left       { transform: rotate(24deg); }
      #intro-sphere-btn.is-primed .intro-petal-right      { transform: rotate(-24deg); }
      #intro-sphere-btn.is-primed .intro-petal-center     { transform: scaleY(0.88) translateY(-4px); }
      #intro-sphere-btn.is-primed .intro-berry-core-group { opacity: 0.95; transform: translateY(-6px) scale(0.92); }
      #intro-sphere-btn.is-primed .intro-berry-peek       { opacity: 0.72; }

      #intro-sphere-btn.is-opened .intro-petal-left       { transform: rotate(54deg) translate(-4px, -4px); }
      #intro-sphere-btn.is-opened .intro-petal-right      { transform: rotate(-54deg) translate(4px, -4px); }
      #intro-sphere-btn.is-opened .intro-petal-center     { transform: scaleY(0.15) translateY(-10px); opacity: 0; }
      #intro-sphere-btn.is-opened .intro-berry-core-group { opacity: 1; transform: translateY(-20px) scale(0.84); }
      #intro-sphere-btn.is-opened .intro-berry-peek       { opacity: 0; }
      #intro-sphere-btn.is-opened .intro-berry-aura       { opacity: 0.52; transform: translateY(-10px) scale(0.86); }

      #intro-prompt-group {
        position: absolute;
        left: 0;
        top: calc(var(--intro-sphere-size) * 0.43);
        width: 0;
        height: 0;
        overflow: visible;
        pointer-events: none;
        opacity: 0;
        visibility: hidden;
        transform: scale(0.82);
        transition:
          opacity 0.3s ease,
          transform 0.34s cubic-bezier(0.22, 1.28, 0.36, 1),
          visibility 0s linear 0.3s;
      }

      #intro-prompt-group.is-visible {
        opacity: 1;
        visibility: visible;
        transform: scale(1);
        transition:
          opacity 0.3s ease,
          transform 0.34s cubic-bezier(0.22, 1.28, 0.36, 1),
          visibility 0s linear 0s;
      }

      #intro-press-arrow {
        position: absolute;
        left: 0;
        top: calc(var(--intro-sphere-size) * 0.68);
        width: ${arSize}px;
        height: ${arSize}px;
        transform: translate(-50%, -50%) rotate(180deg);
        pointer-events: none;
      }

      .intro-arrow-inner {
        width: 100%;
        height: 100%;
        display: block;
        filter: drop-shadow(0 0 8px ${pmGlow});
        will-change: transform;
      }

      #intro-prompt-group.is-visible .intro-arrow-inner {
        animation: introArrowBounce ${pulseDur}s ease-in-out infinite;
      }

      #intro-press-label {
        position: absolute;
        left: 0;
        top: calc(var(--intro-sphere-size) * 0.68 + 48px);
        transform: translate(-50%, -50%) rotate(${pmRot}deg);
        white-space: nowrap;
        pointer-events: none;
      }

      .intro-press-inner {
        display: inline-block;
        font-family: ${sharedFont};
        font-size: ${pmFontSize}px;
        font-weight: 700;
        line-height: 1.05;
        letter-spacing: ${FO_CFG.pressMeLetterSpacing || '0.04em'};
        color: ${pmColor};
        -webkit-text-stroke: ${pmStrokeW}px ${pmStroke};
        paint-order: stroke fill;
        text-shadow:
          0 0 10px ${pmGlow},
          0 2px 6px rgba(255, 248, 214, 0.55);
        will-change: transform;
      }

      #intro-prompt-group.is-visible .intro-press-inner {
        animation: introPromptBounce ${pulseDur}s ease-in-out infinite;
      }

      @keyframes introArrowBounce {
        0%, 100% { transform: translateY(0px); }
        50%      { transform: translateY(${bouncePx}px); }
      }

      @keyframes introPromptBounce {
        0%, 100% { transform: translateY(0px) scale(1); }
        50%      { transform: translateY(${-bouncePx * 0.65}px) scale(1.03); }
      }

      #intro-fairy-2d {
        position: absolute;
        left: 0;
        top: 0;
        width: clamp(82px, 23vw, 112px);
        height: clamp(82px, 23vw, 112px);
        margin-left: calc(clamp(82px, 23vw, 112px) * -0.5);
        margin-top: calc(clamp(82px, 23vw, 112px) * -0.5);
        z-index: 6;
        overflow: visible;
        pointer-events: none;
        opacity: 0;
        visibility: hidden;
        will-change: transform, opacity;
      }

      #intro-fairy-2d.is-visible {
        visibility: visible;
      }

      .intro-fairy-visual {
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: visible;
        filter: drop-shadow(0 0 14px ${fairyGlowMin});
      }

      #intro-fairy-2d.is-shimmering .intro-fairy-visual {
        animation: introFairyShimmer 1.6s ease-in-out infinite;
      }

      @keyframes introFairyShimmer {
        0%, 100% { filter: drop-shadow(0 0 12px ${fairyGlowMin}); }
        50%      { filter: drop-shadow(0 0 26px ${fairyGlowMax}); }
      }

      .intro-fairy-svg {
        width: 100%;
        height: 100%;
        display: block;
        overflow: visible;
      }

      #intro-fx-layer {
        position: absolute;
        inset: 0;
        z-index: 5;
        pointer-events: none;
        overflow: hidden;
      }

      .intro-sparkle {
        position: absolute;
        width: 10px;
        height: 10px;
        margin-left: -5px;
        margin-top: -5px;
        border-radius: 50%;
        background: ${projectYellow};
        box-shadow: 0 0 10px ${projectYellow};
        pointer-events: none;
        will-change: transform, opacity;
      }

      @media (orientation: landscape) {
        #jungle-intro-overlay {
          --intro-sphere-size: clamp(78px, 19vh, 114px);
        }
        #intro-vine-wrap {
          height: clamp(120px, 34vh, 210px);
        }
        #intro-press-arrow {
          width: 44px;
          height: 44px;
        }
        #intro-press-label {
          top: calc(var(--intro-sphere-size) * 0.68 + 38px);
        }
      }
    `;
    document.head.appendChild(style);
  }

  function emit2DSparkles(cx, cy, count, colorCss, fallDown) {
    if (!fxLayerEl) return;
    const n = Math.max(4, count || 10);
    for (let i = 0; i < n; i++) {
      const dot = document.createElement('span');
      dot.className = 'intro-sparkle';
      const sz = 5 + Math.random() * 7;
      dot.style.width = `${sz}px`;
      dot.style.height = `${sz}px`;
      dot.style.left = `${cx}px`;
      dot.style.top = `${cy}px`;
      const col = (i % 3 === 0) ? '#ffffff' : (colorCss || THEME.projectYellow || '#ffe87c');
      dot.style.background = col;
      dot.style.boxShadow = `0 0 10px ${col}`;
      fxLayerEl.appendChild(dot);

      const ang = Math.random() * Math.PI * 2;
      const dist = 26 + Math.random() * 68;
      const dx = Math.cos(ang) * dist;
      const dy = fallDown ? (35 + Math.random() * 110) : (Math.sin(ang) * dist);
      const dur = 420 + Math.random() * 340;

      dot.animate([
        { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 0.95 },
        { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.15)`, opacity: 0 }
      ], {
        duration: dur,
        easing:   'cubic-bezier(0.22, 1, 0.36, 1)',
        fill:     'forwards'
      });

      trackTimeout(() => dot.remove(), dur + 40);
    }
  }

  // =========================================================================
  // 3. BUILD INTRO DOM LAYER
  // =========================================================================
  function mountIntroDom() {
    const old = document.getElementById('jungle-intro-overlay');
    if (old) old.remove();

    window.FairyKit.ensureHandwrittenFontLoaded();
    injectIntroStyles();

    introRootEl = document.createElement('div');
    introRootEl.id = 'jungle-intro-overlay';

    greenCurtainEl = document.createElement('div');
    greenCurtainEl.id = 'intro-green-curtain';

    vineWrapEl = document.createElement('div');
    vineWrapEl.id = 'intro-vine-wrap';

    const vineAsset = String(C.introVineAssetPath || 'procedural-svg').trim();
    if (vineAsset && vineAsset !== 'procedural-svg') {
      const clip = document.createElement('div');
      clip.className = 'intro-vine-img-clip';
      const img = document.createElement('img');
      img.className = 'intro-vine-img';
      img.src = vineAsset;
      img.alt = '';
      img.addEventListener('error', () => {
        vineWrapEl.insertAdjacentHTML('afterbegin', createProceduralVineSvg());
        clip.remove();
      }, { once: true });
      clip.appendChild(img);
      vineWrapEl.appendChild(clip);
    } else {
      vineWrapEl.innerHTML = createProceduralVineSvg();
    }

    const sphereAnchor = document.createElement('div');
    sphereAnchor.id = 'intro-sphere-anchor';

    sphereBtnEl = document.createElement('button');
    sphereBtnEl.id = 'intro-sphere-btn';
    sphereBtnEl.type = 'button';
    sphereBtnEl.setAttribute('aria-label', C.introPressMeText || 'Press me');
    const sphereVisual = document.createElement('span');
    sphereVisual.className = 'intro-sphere-visual';
    sphereVisual.innerHTML = createClickableBerrySphereSvg();
    sphereBtnEl.appendChild(sphereVisual);
    window.FairyKit.bindIsolatedTap(sphereBtnEl, handleSpherePressed);
    sphereAnchor.appendChild(sphereBtnEl);

    promptGroupEl = document.createElement('div');
    promptGroupEl.id = 'intro-prompt-group';

    const arrowEl = document.createElement('div');
    arrowEl.id = 'intro-press-arrow';
    const arrowInner = document.createElement('span');
    arrowInner.className = 'intro-arrow-inner';
    arrowInner.innerHTML = createPointingArrowSvg();
    arrowEl.appendChild(arrowInner);
    promptGroupEl.appendChild(arrowEl);

    const labelEl = document.createElement('div');
    labelEl.id = 'intro-press-label';
    const labelInner = document.createElement('span');
    labelInner.className = 'intro-press-inner';
    labelInner.textContent = C.introPressMeText || 'Press me';
    labelEl.appendChild(labelInner);
    promptGroupEl.appendChild(labelEl);

    sphereAnchor.appendChild(promptGroupEl);
    vineWrapEl.appendChild(sphereAnchor);
    greenCurtainEl.appendChild(vineWrapEl);
    introRootEl.appendChild(greenCurtainEl);

    fxLayerEl = document.createElement('div');
    fxLayerEl.id = 'intro-fx-layer';
    introRootEl.appendChild(fxLayerEl);

    fairy2dWrapEl = document.createElement('div');
    fairy2dWrapEl.id = 'intro-fairy-2d';
    const fairyVisual = document.createElement('div');
    fairyVisual.className = 'intro-fairy-visual';
    fairyVisual.innerHTML = createArticulated2DFairySvg();
    fairy2dWrapEl.appendChild(fairyVisual);
    introRootEl.appendChild(fairy2dWrapEl);

    wingLeftEl  = fairy2dWrapEl.querySelector('#intro-fairy-wing-left');
    wingRightEl = fairy2dWrapEl.querySelector('#intro-fairy-wing-right');

    document.body.appendChild(introRootEl);
  }

  // =========================================================================
  // 4. STEP 2 & 3: PLAYFUL PUSHING WITH STRUGGLE, RECOIL & CONTACT SHOVE
  // =========================================================================
  function startFairyPushPhase() {
    introState = 'pushing';
    logDebug('Step 2: 2D fairy entering to push foreground elements with playful struggle.');

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const loadingApi = window.JungleLoadingScreen;
    const rawTargets = (loadingApi && typeof loadingApi.getPushableTargets === 'function')
      ? loadingApi.getPushableTargets()
      : [];

    const fairyRect = fairy2dWrapEl.getBoundingClientRect();
    const fairyHalfW = Math.max(28, ((fairyRect && fairyRect.width > 0) ? fairyRect.width : 94) * 0.34);

    const orderRank = { bottomLeft: 0, centerBrand: 1, topRight: 2 };
    const targets = rawTargets
      .filter((t) => t && t.el)
      .sort((a, b) => (orderRank[a.key] ?? 9) - (orderRank[b.key] ?? 9))
      .map((t) => {
        const r = t.el.getBoundingClientRect();
        const computedT = window.getComputedStyle(t.el).transform;
        const baseMatrix = (computedT && computedT !== 'none') ? computedT : '';
        const pushDir = t.pushDir || (r.left + r.width * 0.5 < vw * 0.5 ? -1 : 1);

        let contactX = pushDir > 0 ? (r.left - fairyHalfW * 0.72) : (r.right + fairyHalfW * 0.72);
        contactX = Math.max(fairyHalfW + 6, Math.min(vw - fairyHalfW - 6, contactX));
        const contactY = Math.max(vh * 0.10, Math.min(vh * 0.90, r.top + r.height * 0.52));

        const travelPx = pushDir > 0
          ? (vw - r.left + 80)
          : (r.right + 80);

        t.el.style.transition = 'none';

        return {
          key:        t.key,
          el:         t.el,
          baseMatrix: baseMatrix,
          pushDir:    pushDir,
          contactX:   contactX,
          contactY:   contactY,
          travelPx:   Math.max(vw * 0.55, travelPx),
          offsetX:    0,
          offsetY:    0,
          tiltDeg:    0
        };
      });

    function applyTargetTransform(t, opacityVal) {
      t.el.style.transform =
        `translate3d(${t.offsetX.toFixed(1)}px, ${t.offsetY.toFixed(1)}px, 0) ` +
        `rotate(${t.tiltDeg.toFixed(2)}deg) ${t.baseMatrix}`;
      if (typeof opacityVal === 'number') {
        t.el.style.opacity = String(Math.max(0, Math.min(1, opacityVal)));
      }
    }

    const idleFlap   = Math.max(8, Number(C.introWingFlapSpeedIdle) || 24.0);
    const effortFlap = Math.max(idleFlap, Number(C.introWingFlapSpeedEffort) || 48.0);
    const speedMult  = Math.max(0.35, Number(C.introPushFairySpeed) || 1.0);
    const struggleOn = C.introPushStruggleEnabled !== false;
    const attempts   = struggleOn ? Math.max(1, Math.round(Number(C.introPushAttemptsPerItem) || 2)) : 1;
    const wobbleAmp  = Math.max(0, Number(C.introPushWobbleAmp) || 4.5);
    const shoveDur   = Math.max(0.4, Number(C.introPushDurationSec) || 0.90) / speedMult;
    const fairyGlow  = window.FairyKit.getHaloGlowRgba(0.95);

    fairy2d.x = vw * 1.08;
    fairy2d.y = vh * 0.78;
    fairy2d.scaleX = 1;
    fairy2d.scaleY = 1;
    fairy2d.rotDeg = 0;
    fairy2d.opacity = 1;
    fairy2d.flapSpeed = idleFlap;
    fairy2d.targetFlapSpeed = idleFlap;

    fairy2dWrapEl.style.transition = 'none';
    fairy2dWrapEl.classList.add('is-visible', 'is-shimmering');
    apply2DFairyTransform();
    setIntroFairyAudioVisible(true);

    let targetIdx = 0;
    let subPhase = targets.length > 0 ? 'approach' : 'exit-up';
    let attemptNum = 0;
    let subElapsed = 0;
    let subDur = 0.42 / speedMult;

    let startX = fairy2d.x;
    let startY = fairy2d.y;
    let ctrlX  = vw * 0.72;
    let ctrlY  = vh * 0.68;
    let recoilStartOffset = 0;
    let shoveStartOffset  = 0;
    let puffEmitted       = false;

    function beginApproach(idx) {
      const t = targets[idx];
      subPhase = 'approach';
      attemptNum = 0;
      subElapsed = 0;
      subDur = (idx === 0 ? 0.48 : 0.40) / speedMult;
      startX = fairy2d.x;
      startY = fairy2d.y;
      ctrlX = (startX + t.contactX) * 0.5;
      ctrlY = (startY + t.contactY) * 0.5 - Math.min(vh * 0.08, 48);
      fairy2d.targetFlapSpeed = idleFlap * 1.15;
    }

    function beginStruggleAttempt(t) {
      subPhase = 'struggle';
      subElapsed = 0;
      subDur = 0.58 / speedMult;
      recoilStartOffset = t.offsetX;
      puffEmitted = false;
      fairy2d.targetFlapSpeed = effortFlap;
      logDebug(`Struggling against "${t.key}" (attempt ${attemptNum + 1}/${attempts}).`);
    }

    function beginFinalShove(t) {
      subPhase = 'shove';
      subElapsed = 0;
      subDur = shoveDur;
      shoveStartOffset = t.offsetX;
      fairy2d.targetFlapSpeed = effortFlap * 1.08;
      emit2DSparkles(t.contactX + t.offsetX, t.contactY, 8, fairyGlow, false);
      logDebug(`Determined shove on "${t.key}" (${t.pushDir < 0 ? 'LEFT' : 'RIGHT'}).`);
    }

    function beginSettleAfterShove() {
      subPhase = 'settle';
      subElapsed = 0;
      subDur = 0.22 / speedMult;
      startX = fairy2d.x;
      startY = fairy2d.y;
      fairy2d.targetFlapSpeed = idleFlap;
    }

    function beginExitUp() {
      subPhase = 'exit-up';
      subElapsed = 0;
      subDur = 0.62 / speedMult;
      startX = fairy2d.x;
      startY = fairy2d.y;
      ctrlX  = vw * 0.46;
      ctrlY  = Math.min(startY, vh * 0.34);
      fairy2d.targetFlapSpeed = effortFlap * 0.95;
      logDebug('Step 3: 2D fairy curving up and off the top edge.');
    }

    if (targets.length > 0) {
      beginApproach(0);
    } else {
      beginExitUp();
    }

    let lastMs = performance.now();

    function stepPushLoop(now) {
      if (introState !== 'pushing') return;

      const dt = Math.min((now - lastMs) / 1000, 0.08);
      lastMs = now;
      subElapsed += dt;
      const p = Math.min(1.0, subElapsed / Math.max(0.05, subDur));
      const t = targets[targetIdx];

      if (subPhase === 'approach' && t) {
        const u = easeInOutQuad(p);
        const inv = 1.0 - u;
        const nextX = inv * inv * startX + 2 * inv * u * ctrlX + u * u * t.contactX;
        const nextY = inv * inv * startY + 2 * inv * u * ctrlY + u * u * t.contactY;
        const vx = nextX - fairy2d.x;

        fairy2d.x = nextX;
        fairy2d.y = nextY;
        fairy2d.rotDeg = Math.max(-18, Math.min(18, vx * 1.1));
        fairy2d.scaleX = 1.0;
        fairy2d.scaleY = 1.0;

        if (p >= 1.0) {
          if (attempts > 1) {
            beginStruggleAttempt(t);
          } else {
            beginFinalShove(t);
          }
        }
      } else if (subPhase === 'struggle' && t) {
        const nudgePx = Math.min(vw * 0.10, 38) * t.pushDir;

        if (p < 0.54) {
          const sp = p / 0.54;
          const strainCurve = easeOutCubic(sp);
          const jitterX = Math.sin(subElapsed * 44.0) * wobbleAmp * 0.45;
          const jitterY = Math.cos(subElapsed * 38.0) * wobbleAmp * 0.35;

          t.offsetX = recoilStartOffset + nudgePx * strainCurve;
          t.offsetY = Math.sin(subElapsed * 32.0) * (wobbleAmp * 0.25);
          t.tiltDeg = t.pushDir * (4.2 * strainCurve + Math.sin(subElapsed * 36.0) * 1.2);
          applyTargetTransform(t);

          fairy2d.x = t.contactX + t.offsetX - t.pushDir * 4 + jitterX;
          fairy2d.y = t.contactY + jitterY;
          fairy2d.rotDeg = t.pushDir * 16;
          fairy2d.scaleX = 0.86;
          fairy2d.scaleY = 1.12;
          fairy2d.targetFlapSpeed = effortFlap;

          if (!puffEmitted && sp > 0.35) {
            puffEmitted = true;
            emit2DSparkles(t.contactX + t.offsetX, t.contactY, 6, fairyGlow, false);
          }
        } else if (p < 0.80) {
          const rp = (p - 0.54) / 0.26;
          const easeR = easeOutCubic(rp);
          t.offsetX = recoilStartOffset + nudgePx * (1.0 - 0.65 * easeR);
          t.offsetY = 0;
          t.tiltDeg = t.pushDir * (4.2 * (1.0 - easeR) - Math.sin(rp * Math.PI) * 2.0);
          applyTargetTransform(t);

          const recoilBack = -t.pushDir * (44 * Math.sin(easeR * Math.PI * 0.5));
          fairy2d.x = t.contactX + t.offsetX + recoilBack;
          fairy2d.y = t.contactY - Math.sin(rp * Math.PI) * 10;
          fairy2d.rotDeg = -t.pushDir * (12 * Math.sin(rp * Math.PI));
          fairy2d.scaleX = 1.06;
          fairy2d.scaleY = 0.94;
          fairy2d.targetFlapSpeed = idleFlap * 1.1;
        } else {
          const wp = (p - 0.80) / 0.20;
          const easeW = easeInOutQuad(wp);
          const recoilX = t.contactX + t.offsetX - t.pushDir * 44;
          const targetContact = t.contactX + t.offsetX;
          fairy2d.x = recoilX + (targetContact - recoilX) * easeW;
          fairy2d.y = t.contactY + Math.sin(wp * Math.PI) * 5;
          fairy2d.rotDeg = t.pushDir * (14 * easeW);
          fairy2d.scaleX = 1.0 - 0.10 * easeW;
          fairy2d.scaleY = 1.0 + 0.08 * easeW;
          fairy2d.targetFlapSpeed = effortFlap;
        }

        if (p >= 1.0) {
          attemptNum++;
          if (attemptNum < attempts - 1) {
            beginStruggleAttempt(t);
          } else {
            beginFinalShove(t);
          }
        }
      } else if (subPhase === 'shove' && t) {
        const pulse = Math.sin(p * Math.PI * 3.0) * 0.018 * (1.0 - p);
        const moveCurve = Math.max(0, Math.min(1, Math.pow(p, 1.45) + pulse));
        const destOffset = t.pushDir * t.travelPx;

        t.offsetX = shoveStartOffset + (destOffset - shoveStartOffset) * moveCurve;
        t.offsetY = -Math.sin(p * Math.PI) * 8 + Math.sin(subElapsed * 24.0) * (wobbleAmp * 0.25) * (1.0 - p);
        t.tiltDeg = t.pushDir * (5.5 + 8.5 * moveCurve);
        const fadeOut = p > 0.78 ? (1.0 - (p - 0.78) / 0.22) : 1.0;
        applyTargetTransform(t, fadeOut);

        const desiredFairyX = t.contactX + t.offsetX - t.pushDir * 2;
        const maxReachX = t.pushDir > 0 ? (vw - fairyHalfW * 0.9) : (fairyHalfW * 0.9);
        const clampedFairyX = t.pushDir > 0
          ? Math.min(desiredFairyX, maxReachX)
          : Math.max(desiredFairyX, maxReachX);

        const strainFade = Math.max(0, 1.0 - Math.max(0, (p - 0.72) / 0.28));
        fairy2d.x = clampedFairyX + Math.sin(subElapsed * 38.0) * (wobbleAmp * 0.3) * strainFade;
        fairy2d.y = t.contactY + t.offsetY * 0.5;
        fairy2d.rotDeg = t.pushDir * (18 * strainFade);
        fairy2d.scaleX = 1.0 - 0.13 * strainFade;
        fairy2d.scaleY = 1.0 + 0.11 * strainFade;

        if (p >= 1.0) {
          t.el.style.opacity = '0';
          beginSettleAfterShove();
        }
      } else if (subPhase === 'settle') {
        const bob = Math.sin(p * Math.PI) * -9;
        fairy2d.x = startX;
        fairy2d.y = startY + bob;
        fairy2d.rotDeg = Math.sin(p * Math.PI * 2) * 5;
        fairy2d.scaleX = 1.0;
        fairy2d.scaleY = 1.0;

        if (p >= 1.0) {
          targetIdx++;
          if (targetIdx < targets.length) {
            beginApproach(targetIdx);
          } else {
            beginExitUp();
          }
        }
      } else if (subPhase === 'exit-up') {
        const u = easeInQuad(p);
        const inv = 1.0 - u;
        const endX = vw * 0.50;
        const endY = -vh * 0.18;

        const nextX = inv * inv * startX + 2 * inv * u * ctrlX + u * u * endX;
        const nextY = inv * inv * startY + 2 * inv * u * ctrlY + u * u * endY;
        const vx = nextX - fairy2d.x;

        fairy2d.x = nextX;
        fairy2d.y = nextY;
        fairy2d.rotDeg = Math.max(-20, Math.min(20, vx * 0.9));
        fairy2d.scaleX = 0.94;
        fairy2d.scaleY = 1.08;

        if (p >= 1.0) {
          stopMain2dLoop();
          fairy2dWrapEl.classList.remove('is-visible', 'is-shimmering');
          fairy2d.opacity = 0;
          apply2DFairyTransform();
          setIntroFairyAudioVisible(false);
          startVineGrowPhase();
          return;
        }
      }

      step2DWings(dt);
      apply2DFairyTransform();
      main2dRafId = requestAnimationFrame(stepPushLoop);
    }

    stopMain2dLoop();
    main2dRafId = requestAnimationFrame(stepPushLoop);
  }

  // =========================================================================
  // 5. STEP 4 & 5: 2D VINE GROWS DOWN + CLICKABLE 2D SPHERE + "PRESS ME"
  // =========================================================================
  function startVineGrowPhase() {
    introState = 'vine-growing';
    vineWrapEl.classList.add('is-active');

    const growSec = Math.max(0.3, Number(C.introVineGrowDurationSec) || 1.0);
    const growMs  = growSec * 1000;

    const imgClip = vineWrapEl.querySelector('.intro-vine-img-clip');
    if (imgClip) {
      requestAnimationFrame(() => {
        vineWrapEl.classList.add('is-grown');
      });
    } else {
      const stems = vineWrapEl.querySelectorAll('.intro-vine-stem, .intro-vine-stem-hi, .intro-vine-curl');
      stems.forEach((p) => {
        const len = typeof p.getTotalLength === 'function' ? Math.ceil(p.getTotalLength()) : 420;
        p.style.strokeDasharray = String(len);
        p.style.strokeDashoffset = String(len);
        p.style.transition = `stroke-dashoffset ${growMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
      });

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          stems.forEach((p) => {
            p.style.strokeDashoffset = '0';
          });
        });
      });

      const leaves = vineWrapEl.querySelectorAll('.intro-vine-leaf');
      leaves.forEach((leaf) => {
        const t = parseFloat(leaf.dataset.t) || 0.5;
        trackTimeout(() => {
          leaf.classList.add('is-popped');
        }, Math.round(t * growMs * 0.88));
      });
    }

    trackTimeout(() => {
      if (introState !== 'vine-growing') return;
      sphereBtnEl.classList.add('is-visible');
    }, Math.round(growMs * 0.72));

    trackTimeout(() => {
      if (introState !== 'vine-growing') return;
      introState = 'awaiting-press';
      sphereBtnEl.classList.add('is-clickable');
      promptGroupEl.classList.add('is-visible');
      logDebug('Step 5: Clickable 2D sphere + "Press me" arrow ready.');
    }, Math.round(growMs + 180));
  }

  // =========================================================================
  // 6. STEP 6 & 7: INTERACTIVE PRESSES -> SHARED SPAWN DELAY -> EMERGE ->
  //    GLIDE DOWN -> WIGGLE IN PLACE -> EXTRA 2.0s PLAYFUL 2D FLY-AROUND
  // =========================================================================
  function resolveNormalSpawnDelaySec() {
    if (C.introUseNormalFairySpawnDelay !== false && typeof BF_CFG.spawnDelaySec === 'number') {
      return Math.max(0, BF_CFG.spawnDelaySec);
    }
    return typeof BF_CFG.spawnDelaySec === 'number' ? Math.max(0, BF_CFG.spawnDelaySec) : 0.5;
  }

  function resolveDropDurationSec() {
    if (typeof C.introFairyDropDurationSec === 'number' && C.introFairyDropDurationSec > 0) {
      return C.introFairyDropDurationSec;
    }
    if (typeof BF_CFG.dropDownDurationSec === 'number' && BF_CFG.dropDownDurationSec > 0) {
      return BF_CFG.dropDownDurationSec;
    }
    return 0.35;
  }

  function resolveEndHoldSec() {
    if (typeof C.introFairyHoldAfterSettleSec === 'number') {
      return Math.max(0, C.introFairyHoldAfterSettleSec);
    }
    if (typeof C.introFairyHoldStillSec === 'number') {
      return Math.max(0, C.introFairyHoldStillSec);
    }
    return 3.0;
  }

  function resolveExtraFlyAroundSec() {
    if (typeof C.introFairyExtraFlyAroundSec === 'number') {
      return Math.max(0, C.introFairyExtraFlyAroundSec);
    }
    return 2.0;
  }

  function handleSpherePressed() {
    if (introState !== 'awaiting-press') return;

    const required = Math.max(1, Math.round(Number(C.introSpherePressesRequired) || 2));
    spherePressCount++;

    const rect = sphereBtnEl.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.46;

    logDebug(`Sphere pressed ${spherePressCount}/${required}.`);

    if (spherePressCount < required) {
      sphereBtnEl.classList.remove('is-shaking');
      void sphereBtnEl.offsetWidth;
      sphereBtnEl.classList.add('is-primed', 'is-shaking');
      emit2DSparkles(cx, cy, 12, THEME.projectYellow || '#ffe87c', false);

      promptGroupEl.classList.remove('is-visible');
      trackTimeout(() => {
        if (introState === 'awaiting-press') {
          promptGroupEl.classList.add('is-visible');
        }
      }, 260);
      return;
    }

    introState = 'waiting-spawn';
    sphereBtnEl.classList.remove('is-clickable', 'is-primed', 'is-shaking');
    sphereBtnEl.classList.add('is-opened');
    promptGroupEl.classList.remove('is-visible');

    emit2DSparkles(cx, cy + 4, 22, THEME.projectYellow || '#ffe87c', true);

    const spawnDelaySec = resolveNormalSpawnDelaySec();
    const spawnDelayMs  = Math.round(spawnDelaySec * 1000);
    logDebug(`Berry opened — waiting shared normal spawnDelaySec (${spawnDelaySec}s) before fairy emerges.`);

    trackTimeout(() => {
      if (introState !== 'waiting-spawn') return;
      startBerryEmergenceHoverAndFlyAround();
    }, spawnDelayMs);
  }

  function startBerryEmergenceHoverAndFlyAround() {
    introState = 'fairy-emerging';

    const rect  = sphereBtnEl.getBoundingClientRect();
    const coreX = rect.left + rect.width * 0.5;
    const coreY = rect.top + rect.height * 0.42;

    const dropDistPx   = Math.max(48, Number(C.introFairyDropDistancePx) || 108);
    const waitX        = coreX;
    const waitY        = Math.min(window.innerHeight * 0.78, coreY + dropDistPx);

    const dropDurSec   = resolveDropDurationSec();
    const holdSec      = resolveEndHoldSec();
    const flyAroundSec = resolveExtraFlyAroundSec();
    const flySpeed     = Math.max(0.25, Number(C.introFlyAroundSpeed) || 1.0);
    const spreadXFrac  = Math.max(0.08, Math.min(0.42, Number(C.introFlyAroundSpreadX) || 0.32));
    const spreadYFrac  = Math.max(0.06, Math.min(0.32, Number(C.introFlyAroundSpreadY) || 0.17));

    const wiggleAmp    = Math.max(0, Number(C.introFairyWiggleAmpPx) || 8);
    const wiggleTilt   = Math.max(0, Number(C.introFairyWiggleTiltDeg) || 7.5);
    const wiggleSpeed  = Math.max(0.5, Number(C.introFairyWiggleSpeed) || 4.2);
    const idleFlap     = Math.max(8, Number(C.introWingFlapSpeedIdle) || 24.0);

    fairy2d.x = coreX;
    fairy2d.y = coreY;
    fairy2d.scaleX = 0.16;
    fairy2d.scaleY = 0.16;
    fairy2d.rotDeg = 0;
    fairy2d.opacity = 0;
    fairy2d.flapSpeed = idleFlap * 1.18;
    fairy2d.targetFlapSpeed = idleFlap * 1.12;

    fairy2dWrapEl.style.transition = 'none';
    fairy2dWrapEl.classList.add('is-visible', 'is-shimmering');
    apply2DFairyTransform();
    setIntroFairyAudioVisible(true);

    logDebug(
      `Fairy emerging from berry -> gliding down ${dropDistPx}px (${dropDurSec}s) -> ` +
      `wiggling (${holdSec}s) -> playful 2D fly-around (${flyAroundSec}s).`
    );

    let phaseElapsed = 0;
    let flyStartX = waitX;
    let flyStartY = waitY;
    let flyDirSign = Math.random() < 0.5 ? 1 : -1;
    let lastMs = performance.now();

    function stepEmergeHoverAndFly(now) {
      if (
        introState !== 'fairy-emerging' &&
        introState !== 'fairy-hovering' &&
        introState !== 'fairy-fly-around'
      ) {
        return;
      }

      const dt = Math.min((now - lastMs) / 1000, 0.08);
      lastMs = now;
      phaseElapsed += dt;

      if (introState === 'fairy-emerging') {
        const p = Math.min(1.0, phaseElapsed / Math.max(0.12, dropDurSec));
        const eased = easeOutCubic(p);

        fairy2d.x = coreX + Math.sin(p * Math.PI) * 5;
        fairy2d.y = coreY + (waitY - coreY) * eased;
        const s = 0.16 + 0.84 * easeOutCubic(Math.min(1.0, p * 1.35));
        fairy2d.scaleX = s;
        fairy2d.scaleY = s;
        fairy2d.rotDeg = Math.sin(p * Math.PI) * 7;
        fairy2d.opacity = Math.min(1.0, p / 0.22);

        if (p >= 1.0) {
          introState = 'fairy-hovering';
          phaseElapsed = 0;
          fairy2d.targetFlapSpeed = idleFlap;
        }
      } else if (introState === 'fairy-hovering') {
        const t = phaseElapsed;
        const bobY  = Math.sin(t * wiggleSpeed) * wiggleAmp;
        const swayX = Math.cos(t * wiggleSpeed * 0.85) * (wiggleAmp * 0.38);
        const tilt  = Math.sin(t * wiggleSpeed * 1.32) * wiggleTilt;

        fairy2d.x = waitX + swayX;
        fairy2d.y = waitY + bobY;
        fairy2d.scaleX = 1.0;
        fairy2d.scaleY = 1.0;
        fairy2d.rotDeg = tilt;
        fairy2d.opacity = 1.0;

        if (phaseElapsed >= holdSec) {
          if (flyAroundSec > 0.05) {
            introState = 'fairy-fly-around';
            phaseElapsed = 0;
            flyStartX = fairy2d.x;
            flyStartY = fairy2d.y;
            fairy2d.targetFlapSpeed = idleFlap * 1.42;
            logDebug(`Starting extra ${flyAroundSec}s playful 2D fly-around before upward door exit.`);
          } else {
            stopMain2dLoop();
            startFinalExit();
            return;
          }
        }
      } else if (introState === 'fairy-fly-around') {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const centerX = vw * 0.50;
        const centerY = vh * 0.52;
        const marginX = Math.max(54, vw * 0.14);
        const marginY = Math.max(72, vh * 0.18);

        const ampX = Math.max(24, Math.min(vw * spreadXFrac, centerX - marginX));
        const ampY = Math.max(20, Math.min(vh * spreadYFrac, Math.min(centerY - marginY, vh - marginY - centerY)));

        const p = Math.min(1.0, phaseElapsed / Math.max(0.2, flyAroundSec));
        const baseT = easeInOutQuad(p);
        const baseX = flyStartX + (centerX - flyStartX) * baseT;
        const baseY = flyStartY + (centerY - flyStartY) * baseT;

        const env   = Math.pow(Math.sin(p * Math.PI), 0.85);
        const theta = p * Math.PI * 2 * flySpeed;

        const loopX = Math.sin(theta) * ampX * env * flyDirSign;
        const loopY = Math.sin(theta * 2.0) * ampY * env * 0.85 - Math.sin(p * Math.PI) * (ampY * 0.22);

        const nextX = Math.max(marginX, Math.min(vw - marginX, baseX + loopX));
        const nextY = Math.max(marginY, Math.min(vh - marginY, baseY + loopY));

        const vx = dt > 0.001 ? ((nextX - fairy2d.x) / dt) : 0;
        const targetBank = Math.max(-24, Math.min(24, vx * 0.042)) * (1.0 - Math.max(0, (p - 0.82) / 0.18));

        fairy2d.x = nextX;
        fairy2d.y = nextY;
        fairy2d.rotDeg += (targetBank - fairy2d.rotDeg) * Math.min(1, dt * 10);
        fairy2d.scaleX = 1.0 + Math.sin(p * Math.PI) * 0.05;
        fairy2d.scaleY = 1.0 + Math.sin(p * Math.PI) * 0.05;
        fairy2d.opacity = 1.0;

        if (p >= 1.0) {
          stopMain2dLoop();
          startFinalExit();
          return;
        }
      }

      step2DWings(dt);
      apply2DFairyTransform();
      main2dRafId = requestAnimationFrame(stepEmergeHoverAndFly);
    }

    stopMain2dLoop();
    main2dRafId = requestAnimationFrame(stepEmergeHoverAndFly);
  }

  // =========================================================================
  // 7. STEP 8 & 9: GREEN DOORS SLIDE UP + 2D FAIRY FADES OUT CLEANLY
  //    Does NOT reveal screen-overlay.js early — only sets introDone = true
  //    so screen-overlay.js waits until the user scans the QR code.
  // =========================================================================
  function startFinalExit() {
    introState = 'exiting';
    const flyUpSec = Math.max(0.25, Number(C.introGreenFlyUpDurationSec) || 0.9);
    const flyUpMs  = Math.round(flyUpSec * 1000);

    unregisterIntroFairyAudio();
    removeCaptureTapShield();

    // 1. Slide BOTH green split doors + 2D vine/berry straight UP off the top edge
    if (window.JungleLoadingScreen && typeof window.JungleLoadingScreen.flyUpAndRemove === 'function') {
      window.JungleLoadingScreen.flyUpAndRemove(flyUpMs);
    }
    if (greenCurtainEl) {
      greenCurtainEl.classList.add('is-flying-up');
    }

    // 2. Smoothly fade out the 2D intro fairy in place (no 3D fairy flies away)
    if (fairy2dWrapEl) {
      const fadeMs = Math.min(380, Math.round(flyUpMs * 0.45));
      fairy2dWrapEl.classList.remove('is-shimmering');
      fairy2dWrapEl.style.transition = `opacity ${fadeMs}ms ease`;
      fairy2d.opacity = 0;
      apply2DFairyTransform();
    }

    // 3. Clean up intro DOM once the upward door slide clears the viewport
    trackTimeout(() => {
      finishAndCleanupIntro();
    }, flyUpMs + 140);
  }

  function finishAndCleanupIntro() {
    if (hasCleanedUp) return;
    hasCleanedUp = true;
    introState = 'done';

    unregisterIntroFairyAudio();
    clearTrackedTimers();
    removeCaptureTapShield();
    stopMain2dLoop();

    if (introRootEl && introRootEl.parentNode) {
      introRootEl.parentNode.removeChild(introRootEl);
    }
    introRootEl = null;

    // Notify screen-overlay.js that introDone === true (HUD still waits for QR scan)
    if (window.JungleHud && typeof window.JungleHud.setIntroDone === 'function') {
      window.JungleHud.setIntroDone();
    }
    window.dispatchEvent(new CustomEvent('intro-sequence-complete'));
    logDebug('Step 9: Intro cleaned up — live AR camera clear, jungle HUD waiting for QR scan.');
  }

  function abortIntroOnXrError() {
    if (hasCleanedUp) return;
    hasCleanedUp = true;
    introState = 'done';
    unregisterIntroFairyAudio();
    clearTrackedTimers();
    removeCaptureTapShield();
    stopMain2dLoop();
    if (introRootEl && introRootEl.parentNode) {
      introRootEl.parentNode.removeChild(introRootEl);
    }
    introRootEl = null;
  }

  // =========================================================================
  // 8. BOOTSTRAP & TRIGGER TIMING
  // =========================================================================
  function beginIntroCountdown(reason) {
    if (hasStartedSequence || hasCleanedUp) return;
    hasStartedSequence = true;
    introState = 'holding';

    const holdMs = Math.max(0, Math.round((Number(C.introInitialHoldSec) ?? 1.0) * 1000));
    logDebug(`Step 1: Intro triggered (${reason}) — holding existing overlay for ${holdMs}ms.`);

    trackTimeout(() => {
      if (introState !== 'holding') return;
      startFairyPushPhase();
    }, holdMs);
  }

  function bootIntroSequence() {
    mountIntroDom();

    const sceneEl = document.querySelector('a-scene');
    if (sceneEl) {
      sceneEl.addEventListener('xrerror', abortIntroOnXrError, { once: true });
      sceneEl.addEventListener('cameraerror', abortIntroOnXrError, { once: true });
    }

    if (C.introWaitForArReady === false) {
      beginIntroCountdown('immediate');
    } else if (window.JungleLoadingScreen && typeof window.JungleLoadingScreen.waitForReady === 'function') {
      window.JungleLoadingScreen.waitForReady((reason) => {
        beginIntroCountdown(reason);
      });
    } else {
      beginIntroCountdown('direct-fallback');
    }

    window.IntroSequence = {
      getState: () => introState,
      isDone:   () => introState === 'done',
      skipNow:  () => {
        if (window.JungleLoadingScreen && typeof window.JungleLoadingScreen.removeImmediately === 'function') {
          window.JungleLoadingScreen.removeImmediately();
        }
        finishAndCleanupIntro();
      }
    };
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', bootIntroSequence, { once: true });
  } else {
    bootIntroSequence();
  }
})();