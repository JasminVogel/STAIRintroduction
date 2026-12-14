(function () {
  const UI_CFG = (window.JungleConfig && window.JungleConfig.ui) ? window.JungleConfig.ui : {};
  const SO     = UI_CFG.screenOverlay || { enabled: true };

  if (!SO.enabled) return;

  const THEME     = (window.JungleConfig && window.JungleConfig.theme) ? window.JungleConfig.theme : {};
  const INTRO_CFG = UI_CFG.introSequence || {};
  const FP        = SO.fairyProgress || { enabled: true };

  const SHOW_ON_QR_SCAN      = SO.showJungleHudOnQrScan !== false;
  const OVERLAY_TRIGGER_MODE = SO.triggerMode || 'qr-scanned';
  const QR_TARGET_NAME       = SO.qrTargetName || 'StairTarget';
  const OVERLAY_OPACITY      = typeof SO.opacity === 'number' ? SO.opacity : 0.96;
  const ENABLE_GENTLE_SWAY   = SO.enableGentleSway !== false;
  const ENABLE_EDGE_VIGNETTE = SO.enableEdgeVignette !== false;
  const OVERLAY_PIECES       = SO.pieces || {};
  const USE_IMAGE_ASSETS     = Boolean(SO.useImageAssets);
  const IMAGE_ASSET_PATHS    = SO.imageAssetPaths || {};

  function createRng(seed) {
    let s = seed >>> 0;
    return function () {
      s += 0x6D2B79F5;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function injectOverlayStyles() {
    const oldStyle = document.getElementById('jungle-overlay-styles');
    if (oldStyle) oldStyle.remove();

    const sharedFont = THEME.sharedFontFamily || "'Shantell Sans', 'Comic Sans MS', 'Marker Felt', 'Trebuchet MS', cursive, sans-serif";
    const popMs      = Math.max(120, Math.round((Number(FP.fairyPopInDurationSec) || 0.48) * 1000));
    const glowSec    = Math.max(0.8, Number(FP.fairyGlowPulseSec) || 2.6);
    const glowMinPx  = Math.max(0, Number(FP.fairyGlowBlurMinPx) || 8);
    const glowMaxPx  = Math.max(glowMinPx, Number(FP.fairyGlowBlurMaxPx) || 18);
    const glowColor  = FP.fairyGlowColor || window.FairyKit.getHaloGlowRgba(0.85);
    const emptyOp    = Math.max(0.05, Math.min(0.85, Number(FP.emptySlotOpacity) || 0.24));
    const strokeW    = Math.max(0, Number(FP.counterStrokeWidthPx) || 0);

    const counterPillRule = FP.counterPillEnabled
      ? `
        background: ${FP.counterBgColor};
        border: 1.5px solid ${FP.counterBorderColor};
        border-radius: ${FP.counterBorderRadiusPx}px;
        padding: ${FP.counterPaddingY}px ${FP.counterPaddingX}px;
        ${FP.counterBlurPx > 0 ? `backdrop-filter: blur(${FP.counterBlurPx}px); -webkit-backdrop-filter: blur(${FP.counterBlurPx}px);` : ''}
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32);
      `
      : 'background: transparent; border: none; padding: 0; box-shadow: none;';

    const style = document.createElement('style');
    style.id = 'jungle-overlay-styles';
    style.textContent = `
      /* STRICT TOUCH PASS-THROUGH */
      #jungle-screen-overlay,
      #jungle-screen-overlay * {
        pointer-events: none !important;
        touch-action: none !important;
        user-select: none !important;
        -webkit-user-select: none !important;
        -webkit-touch-callout: none !important;
      }

      /* Starts strictly hidden until introDone && qrEverFound */
      #jungle-screen-overlay {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        height: 100dvh;
        z-index: 900; /* Above AR canvas; behind fairy-overlay.js (980), loader (9500) & stats */
        overflow: hidden;
        opacity: 0;
        visibility: hidden;
        transition: opacity 1.1s ease-out, visibility 0s linear 1.1s;
      }

      #jungle-screen-overlay.is-visible {
        opacity: ${OVERLAY_OPACITY};
        visibility: visible;
        transition: opacity 1.1s ease-out, visibility 0s linear 0s;
      }

      .jungle-vignette {
        position: absolute;
        inset: 0;
        z-index: 1;
        background:
          radial-gradient(ellipse at 50% 47%, rgba(0, 0, 0, 0) 48%, rgba(2, 13, 3, 0.58) 100%),
          linear-gradient(to top, rgba(2, 14, 4, 0.72) 0%, rgba(2, 14, 4, 0) 24%);
      }

      .jungle-slot {
        position: absolute;
        overflow: visible;
        will-change: transform;
        transition: transform 1.45s cubic-bezier(0.22, 1, 0.36, 1);
      }

      .jungle-transform {
        width: 100%;
        height: 100%;
        overflow: visible;
      }

      .jungle-sway-wrap {
        position: relative;
        width: 100%;
        height: auto;
        overflow: visible;
        will-change: transform;
      }

      .jungle-layer {
        position: relative;
        z-index: 1;
        display: block;
        width: 100%;
        height: auto;
        filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.55));
      }

      .jungle-slot-left-liane {
        top: -2vh;
        left: -2vw;
        width: 28vw;
        max-width: 195px;
        height: 96vh;
        z-index: 2;
        transform: translateX(-65%);
        transition-delay: 0.12s;
      }
      .jungle-slot-left-liane .jungle-transform,
      .jungle-slot-left-liane .jungle-sway-wrap {
        transform-origin: 0% 0%;
        height: 100%;
      }
      .jungle-slot-left-liane .jungle-layer {
        height: 100%;
        object-fit: fill;
      }

      .jungle-slot-right-liane {
        top: -2vh;
        right: -2vw;
        width: 28vw;
        max-width: 195px;
        height: 96vh;
        z-index: 2;
        transform: translateX(65%);
        transition-delay: 0.16s;
      }
      .jungle-slot-right-liane .jungle-transform,
      .jungle-slot-right-liane .jungle-sway-wrap {
        transform-origin: 100% 0%;
        height: 100%;
      }
      .jungle-slot-right-liane .jungle-layer {
        height: 100%;
        object-fit: fill;
      }

      .jungle-slot-top-left-vine {
        top: -1vh;
        left: 0;
        width: 56vw;
        max-width: 430px;
        z-index: 3;
        transform: translateY(-55%) scale(0.85);
        transition-delay: 0.2s;
      }
      .jungle-slot-top-left-vine .jungle-transform,
      .jungle-slot-top-left-vine .jungle-sway-wrap {
        transform-origin: 25% 0%;
      }

      .jungle-slot-top-left-leaf {
        top: -2vh;
        left: -3vw;
        width: 54vw;
        max-width: 420px;
        z-index: 4;
        transform: translate(-40%, -40%) scale(0.75);
        transition-delay: 0.08s;
      }
      .jungle-slot-top-left-leaf .jungle-transform,
      .jungle-slot-top-left-leaf .jungle-sway-wrap {
        transform-origin: 0% 0%;
      }

      .jungle-slot-top-right-leaf {
        top: -2vh;
        right: -3vw;
        width: 54vw;
        max-width: 420px;
        z-index: 4;
        transform: translate(40%, -40%) scale(0.75);
        transition-delay: 0.14s;
      }
      .jungle-slot-top-right-leaf .jungle-transform,
      .jungle-slot-top-right-leaf .jungle-sway-wrap {
        transform-origin: 100% 0%;
      }

      .jungle-slot-bottom-ferns {
        left: -4vw;
        bottom: -2vh;
        width: 108vw;
        height: 27vh;
        max-height: 310px;
        min-height: 150px;
        z-index: 5;
        transform: translateY(48%) scale(0.95);
        transition-delay: 0.05s;
      }
      .jungle-slot-bottom-ferns .jungle-transform,
      .jungle-slot-bottom-ferns .jungle-sway-wrap {
        height: 100%;
        transform-origin: 50% 100%;
      }
      .jungle-slot-bottom-ferns .jungle-layer {
        height: 100%;
        object-fit: cover;
      }

      #jungle-screen-overlay.is-visible .jungle-slot {
        transform: translate(0, 0) scale(1);
      }

      @keyframes jungleSwayBottom {
        0%, 100% { transform: rotate(-0.6deg) translateY(0px); }
        50%      { transform: rotate(0.7deg) translateY(3px); }
      }
      @keyframes jungleSwayTopLeft {
        0%, 100% { transform: rotate(-1.3deg); }
        50%      { transform: rotate(1.5deg); }
      }
      @keyframes jungleSwayTopRight {
        0%, 100% { transform: rotate(1.3deg); }
        50%      { transform: rotate(-1.5deg); }
      }
      @keyframes jungleSwayVine {
        0%, 100% { transform: rotate(-1.6deg) translateX(0px); }
        50%      { transform: rotate(1.7deg) translateX(3px); }
      }
      @keyframes jungleSwayLianeLeft {
        0%, 100% { transform: rotate(-1.2deg) translateX(0px); }
        50%      { transform: rotate(1.4deg) translateX(3px); }
      }
      @keyframes jungleSwayLianeRight {
        0%, 100% { transform: rotate(1.2deg) translateX(0px); }
        50%      { transform: rotate(-1.4deg) translateX(-3px); }
      }

      #jungle-screen-overlay.is-visible.sway-enabled .jungle-slot-bottom-ferns .jungle-sway-wrap {
        animation: jungleSwayBottom 7.5s ease-in-out infinite;
      }
      #jungle-screen-overlay.is-visible.sway-enabled .jungle-slot-top-left-leaf .jungle-sway-wrap {
        animation: jungleSwayTopLeft 6.2s ease-in-out infinite;
      }
      #jungle-screen-overlay.is-visible.sway-enabled .jungle-slot-top-right-leaf .jungle-sway-wrap {
        animation: jungleSwayTopRight 6.8s ease-in-out infinite;
      }
      #jungle-screen-overlay.is-visible.sway-enabled .jungle-slot-top-left-vine .jungle-sway-wrap {
        animation: jungleSwayVine 8.4s ease-in-out infinite;
      }
      #jungle-screen-overlay.is-visible.sway-enabled .jungle-slot-left-liane .jungle-sway-wrap {
        animation: jungleSwayLianeLeft 7.8s ease-in-out infinite;
      }
      #jungle-screen-overlay.is-visible.sway-enabled .jungle-slot-right-liane .jungle-sway-wrap {
        animation: jungleSwayLianeRight 8.2s ease-in-out infinite;
      }

      /* =================================================================
         LEAF-ATTACHED PERCHED FAIRIES (Inherit Parent Leaf Sway Directly)
         ================================================================= */
      .fph-leaf-fairy {
        position: absolute;
        z-index: 3;
        transform: translate(-50%, -50%);
        overflow: visible;
      }

      .fph-fairy-appear {
        width: 100%;
        height: 100%;
        opacity: 0;
        visibility: hidden;
        transform: scale(0.22);
        will-change: opacity, transform;
        transition:
          opacity ${popMs}ms ease,
          transform ${popMs}ms cubic-bezier(0.22, 1.32, 0.36, 1),
          visibility 0s linear ${popMs}ms;
      }

      .fph-leaf-fairy.show-empty .fph-fairy-appear {
        opacity: ${emptyOp};
        visibility: visible;
        transform: scale(0.84);
        filter: brightness(0.08) contrast(1.2);
        transition:
          opacity ${popMs}ms ease,
          transform ${popMs}ms cubic-bezier(0.22, 1.32, 0.36, 1),
          visibility 0s linear 0s;
      }

      .fph-leaf-fairy.is-collected .fph-fairy-appear {
        opacity: 1;
        visibility: visible;
        transform: scale(1);
        filter: none;
        transition:
          opacity ${popMs}ms ease,
          transform ${popMs}ms cubic-bezier(0.22, 1.32, 0.36, 1),
          visibility 0s linear 0s;
      }

      .fph-leaf-fairy.is-dismissed .fph-fairy-appear {
        opacity: 0 !important;
        visibility: hidden !important;
        transform: scale(1.38) !important;
        transition:
          opacity var(--fph-dismiss-ms, 450ms) ease,
          transform var(--fph-dismiss-ms, 450ms) cubic-bezier(0.22, 1, 0.36, 1),
          visibility 0s linear var(--fph-dismiss-ms, 450ms);
      }

      .fph-fairy-orient {
        width: 100%;
        height: 100%;
        display: block;
      }

      .fph-fairy-visual {
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        filter: drop-shadow(0 0 ${glowMinPx}px ${glowColor});
      }

      .fph-leaf-fairy.is-collected.glow-pulse .fph-fairy-visual {
        animation: fphPerchedGlowPulse ${glowSec}s ease-in-out infinite;
      }

      @keyframes fphPerchedGlowPulse {
        0%, 100% { filter: drop-shadow(0 0 ${glowMinPx}px ${glowColor}); }
        50%      { filter: drop-shadow(0 0 ${glowMaxPx}px ${glowColor}); }
      }

      .fph-fairy-img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
      }

      .fph-fairy-svg {
        display: block;
      }

      /* =================================================================
         TOP 0/5 COLLECTION COUNTER (Same Background Layer Inside Overlay)
         ================================================================= */
      #fph-counter-wrap {
        position: absolute;
        left: ${FP.counterPosX || '50%'};
        top: calc(${FP.counterPosY || '16px'} + env(safe-area-inset-top, 0px));
        transform: translateX(-50%);
        z-index: 10;
        transition: opacity 0.45s ease;
      }

      #fph-counter-wrap.is-hidden {
        opacity: 0;
        visibility: hidden;
      }

      #fph-counter-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        ${counterPillRule}
        transition: border-color 0.35s ease, box-shadow 0.35s ease;
      }

      #jungle-screen-overlay.is-complete #fph-counter-pill {
        ${FP.counterPillEnabled ? `
          border-color: ${FP.counterCompleteBorderColor || 'rgba(255, 240, 148, 0.88)'};
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.36), 0 0 18px rgba(255, 232, 124, 0.42);
        ` : ''}
      }

      #fph-counter-text {
        display: inline-block;
        font-family: ${sharedFont};
        font-size: ${Math.max(12, Number(FP.counterFontSizePx) || 26)}px;
        font-weight: ${FP.counterFontWeight || 700};
        line-height: 1.05;
        letter-spacing: ${FP.counterLetterSpacing || '0.04em'};
        color: ${FP.counterColor || '#fff9db'};
        -webkit-text-stroke: ${strokeW}px ${FP.counterStrokeColor || 'rgba(8, 34, 24, 0.92)'};
        paint-order: stroke fill;
        text-shadow: ${FP.counterTextShadow || '0 2px 8px rgba(0, 0, 0, 0.55)'};
        will-change: transform;
      }

      #fph-counter-text.is-popping {
        animation: fphScorePop 0.48s cubic-bezier(0.22, 1, 0.36, 1);
      }

      @keyframes fphScorePop {
        0%   { transform: scale(1); }
        42%  { transform: scale(1.34); }
        100% { transform: scale(1); }
      }

      @media (orientation: landscape) {
        .jungle-slot-bottom-ferns {
          height: 36vh;
          max-height: 220px;
        }
        .jungle-slot-top-left-leaf,
        .jungle-slot-top-right-leaf {
          width: 31vw;
        }
        .jungle-slot-top-left-vine {
          width: 34vw;
        }
        .jungle-slot-left-liane,
        .jungle-slot-right-liane {
          width: 15vw;
          max-width: 150px;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function createCrispCanvas(logicalW, logicalH) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);
    canvas.className = 'jungle-layer';

    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    return { canvas, ctx, w: logicalW, h: logicalH };
  }

  function drawFernFrond(ctx, opts) {
    const {
      x0, y0, cx, cy, x1, y1,
      leafPairs = 22,
      maxLeafLen = 58,
      leafWidth = 14,
      darkColor = '#072a07',
      midColor = '#166a14',
      tipColor = '#3fb829',
      stemColor = '#b4d67c',
      stemWidth = 4.2,
      rng
    } = opts;

    const ptAt = (t) => {
      const mt = 1 - t;
      return {
        x: mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
        y: mt * mt * y0 + 2 * mt * t * cy + t * t * y1
      };
    };
    const angAt = (t) => {
      const dx = 2 * (1 - t) * (cx - x0) + 2 * t * (x1 - cx);
      const dy = 2 * (1 - t) * (cy - y0) + 2 * t * (y1 - cy);
      return Math.atan2(dy, dx);
    };

    for (let i = 1; i <= leafPairs; i++) {
      const t = i / (leafPairs + 0.8);
      const p = ptAt(t);
      const spineAngle = angAt(t);
      const envelope = Math.sin(Math.pow(t, 0.72) * Math.PI);
      const len = maxLeafLen * envelope * (0.88 + rng() * 0.24);
      const wid = leafWidth * (0.45 + 0.65 * envelope);

      if (len < 4) continue;

      for (const side of [-1, 1]) {
        const spread = side * (1.12 - t * 0.42) + (rng() - 0.5) * 0.08;
        const leafAngle = spineAngle + spread;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(leafAngle);

        const grad = ctx.createLinearGradient(0, 0, len, 0);
        grad.addColorStop(0, darkColor);
        grad.addColorStop(0.55, midColor);
        grad.addColorStop(1, tipColor);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(len * 0.25, -wid * 0.72, len * 0.68, -wid * 0.45, len, -wid * 0.06);
        ctx.bezierCurveTo(len * 0.66,  wid * 0.42, len * 0.25,  wid * 0.62, 0, 0);
        ctx.closePath();
        ctx.fill();

        if (len > 22) {
          ctx.strokeStyle = 'rgba(175, 225, 110, 0.26)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(2, 0);
          ctx.lineTo(len * 0.78, 0);
          ctx.stroke();
        }

        ctx.restore();
      }
    }

    const stemSteps = 26;
    for (let s = 0; s < stemSteps; s++) {
      const t0 = s / stemSteps;
      const t1 = (s + 1) / stemSteps;
      const p0 = ptAt(t0);
      const p1 = ptAt(t1);

      ctx.strokeStyle = stemColor;
      ctx.lineWidth = Math.max(0.7, stemWidth * (1 - t0 * 0.88));
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
  }

  function drawPalmFrond(ctx, opts) {
    const {
      x0, y0, cx, cy, x1, y1,
      bladeCount = 36,
      maxBladeLen = 132,
      bladeWidth = 8.5,
      droopBias = 0.35,
      darkColor = '#051f06',
      midColor = '#145a13',
      tipColor = '#349822',
      stemColor = '#5b8a36',
      rng
    } = opts;

    const ptAt = (t) => {
      const mt = 1 - t;
      return {
        x: mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
        y: mt * mt * y0 + 2 * mt * t * cy + t * t * y1
      };
    };
    const angAt = (t) => {
      const dx = 2 * (1 - t) * (cx - x0) + 2 * t * (x1 - cx);
      const dy = 2 * (1 - t) * (cy - y0) + 2 * t * (y1 - cy);
      return Math.atan2(dy, dx);
    };

    for (let i = 2; i <= bladeCount; i++) {
      const t = i / (bladeCount + 1);
      const p = ptAt(t);
      const spineAngle = angAt(t);
      const envelope = Math.sin(Math.pow(t, 0.65) * Math.PI);
      const len = maxBladeLen * envelope * (0.85 + rng() * 0.3);
      if (len < 10) continue;

      for (const side of [-1, 1]) {
        const baseBladeAngle = spineAngle + side * (0.92 - t * 0.45) + (rng() - 0.5) * 0.14;
        const tipX = p.x + Math.cos(baseBladeAngle) * len;
        const tipY = p.y + Math.sin(baseBladeAngle) * len + len * droopBias;
        const midX = (p.x + tipX) * 0.5;
        const midY = (p.y + tipY) * 0.5 - len * 0.08;

        const grad = ctx.createLinearGradient(p.x, p.y, tipX, tipY);
        grad.addColorStop(0, darkColor);
        grad.addColorStop(0.55, midColor);
        grad.addColorStop(1, tipColor);

        const nx = -Math.sin(baseBladeAngle) * bladeWidth * (0.5 + 0.5 * envelope);
        const ny =  Math.cos(baseBladeAngle) * bladeWidth * (0.5 + 0.5 * envelope);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.quadraticCurveTo(midX + nx * 0.6, midY + ny * 0.6, tipX, tipY);
        ctx.quadraticCurveTo(midX - nx * 0.4, midY - ny * 0.4, p.x, p.y);
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.strokeStyle = stemColor;
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }

  function drawBroadLeafCluster(ctx, x, y, count, rng) {
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * 0.85 + rng() * Math.PI * 0.9;
      const len = 55 + rng() * 65;
      const wid = 22 + rng() * 20;

      ctx.save();
      ctx.translate(x + (rng() - 0.5) * 70, y + (rng() - 0.5) * 35);
      ctx.rotate(ang);

      const grad = ctx.createLinearGradient(0, 0, len, 0);
      grad.addColorStop(0, '#052205');
      grad.addColorStop(0.6, '#146e14');
      grad.addColorStop(1, '#36a825');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(len * 0.3, -wid, len * 0.78, -wid * 0.65, len, 0);
      ctx.bezierCurveTo(len * 0.78,  wid * 0.65, len * 0.3,  wid, 0, 0);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(155, 220, 105, 0.35)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(4, 0);
      ctx.lineTo(len * 0.85, 0);
      ctx.stroke();

      ctx.restore();
    }
  }

  function drawHangingVineLoop(ctx, x0, y0, cx, cy, x1, y1, rng) {
    const ptAt = (t) => {
      const mt = 1 - t;
      return {
        x: mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
        y: mt * mt * y0 + 2 * mt * t * cy + t * t * y1
      };
    };

    ctx.strokeStyle = '#183812';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();

    const palette = ['#082708', '#0f440e', '#1c6b17', '#2f8c21', '#48ad2f'];
    const leafSamples = 210;

    for (let i = 0; i < leafSamples; i++) {
      const t = rng();
      const p = ptAt(t);
      const spread = 16 + Math.sin(t * Math.PI) * 20;
      const lx = p.x + (rng() - 0.5) * spread * 1.9;
      const ly = p.y + (rng() - 0.35) * spread * 1.8;
      const size = 5 + rng() * 9.5;
      const rot = rng() * Math.PI * 2;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.fillStyle = palette[Math.floor(rng() * palette.length)];
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.bezierCurveTo(size * 0.9, -size * 0.3, size * 0.75, size * 0.8, 0, size);
      ctx.bezierCurveTo(-size * 0.75, size * 0.8, -size * 0.9, -size * 0.3, 0, -size);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function drawLianeStrand(ctx, opts) {
    const {
      baseX,
      height,
      waveAmp = 22,
      waveFreq = 2.4,
      phase = 0,
      stemWidth = 7,
      stemColor = '#2b401c',
      stemHighlight = '#567536',
      leafCount = 58,
      leafScale = 1.0,
      palette = ['#062206', '#0e470d', '#1c7017', '#329622', '#4ec232'],
      rng
    } = opts;

    const pointAt = (t) => {
      const y = -20 + t * (height + 40);
      const x = baseX
        + Math.sin(t * Math.PI * waveFreq + phase) * waveAmp
        + Math.cos(t * Math.PI * (waveFreq * 0.55) + phase * 1.3) * (waveAmp * 0.45);
      return { x, y };
    };

    ctx.strokeStyle = stemHighlight;
    ctx.lineWidth = 1.6;
    for (let k = 0; k < 6; k++) {
      const t = 0.14 + (k / 6) * 0.72 + (rng() - 0.5) * 0.06;
      const p = pointAt(t);
      const reach = 24 + rng() * 34;
      const drop = 20 + rng() * 30;

      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.bezierCurveTo(
        p.x + reach * 0.9, p.y + drop * 0.25,
        p.x + reach * 1.1, p.y + drop * 0.95,
        p.x + reach * 0.55, p.y + drop * 0.75
      );
      ctx.stroke();
    }

    const steps = 64;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.strokeStyle = stemColor;
    ctx.lineWidth = stemWidth;
    ctx.beginPath();
    for (let s = 0; s <= steps; s++) {
      const p = pointAt(s / steps);
      s === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();

    ctx.strokeStyle = stemHighlight;
    ctx.lineWidth = Math.max(1.2, stemWidth * 0.34);
    ctx.beginPath();
    for (let s = 0; s <= steps; s++) {
      const p = pointAt(s / steps);
      s === 0 ? ctx.moveTo(p.x + 1.5, p.y) : ctx.lineTo(p.x + 1.5, p.y);
    }
    ctx.stroke();

    for (let i = 0; i < leafCount; i++) {
      const t = 0.03 + (i / leafCount) * 0.94 + (rng() - 0.5) * 0.02;
      const p = pointAt(Math.max(0, Math.min(1, t)));

      const side = (i % 2 === 0) ? 1 : -1;
      const len = (24 + rng() * 30) * leafScale;
      const wid = len * (0.36 + rng() * 0.14);
      const angle = (side > 0)
        ? (0.45 + rng() * 0.85)
        : (Math.PI - 0.45 - rng() * 0.85);

      const lx = p.x + side * (2 + rng() * 8);
      const ly = p.y + (rng() - 0.5) * 10;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(angle);

      const baseCol = palette[Math.floor(rng() * 2)];
      const tipCol  = palette[2 + Math.floor(rng() * (palette.length - 2))];
      const grad = ctx.createLinearGradient(0, 0, len, 0);
      grad.addColorStop(0, baseCol);
      grad.addColorStop(1, tipCol);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(len * 0.25, -wid * 0.95, len * 0.72, -wid * 0.55, len, 0);
      ctx.bezierCurveTo(len * 0.72,  wid * 0.55, len * 0.25,  wid * 0.95, 0, 0);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(170, 230, 115, 0.28)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.lineTo(len * 0.8, 0);
      ctx.stroke();

      ctx.restore();
    }
  }

  function buildTopLeftLeafCanvas() {
    const rng = createRng(20831);
    const { canvas, ctx } = createCrispCanvas(520, 540);

    drawPalmFrond(ctx, { x0: -25, y0: 45,  cx: 120, cy: 110, x1: 270, y1: 265, maxBladeLen: 125, bladeCount: 34, darkColor: '#031504', midColor: '#0b3d0b', tipColor: '#1d6f18', stemColor: '#2c541f', rng });
    drawPalmFrond(ctx, { x0: -30, y0: 165, cx: 80,  cy: 245, x1: 195, y1: 425, maxBladeLen: 112, bladeCount: 30, darkColor: '#041a05', midColor: '#0e490d', tipColor: '#247f1c', stemColor: '#3a6626', rng });
    drawPalmFrond(ctx, { x0: -20, y0: -15, cx: 145, cy: 65,  x1: 345, y1: 185, maxBladeLen: 132, bladeCount: 36, darkColor: '#062606', midColor: '#166814', tipColor: '#39a825', stemColor: '#699940', rng });
    drawPalmFrond(ctx, { x0: -20, y0: 105, cx: 105, cy: 175, x1: 245, y1: 355, maxBladeLen: 118, bladeCount: 32, darkColor: '#082f07', midColor: '#1b7a17', tipColor: '#45ba2b', stemColor: '#7eb04e', rng });
    drawPalmFrond(ctx, { x0: 15,  y0: -25, cx: 175, cy: 35,  x1: 385, y1: 105, maxBladeLen: 112, bladeCount: 30, darkColor: '#052205', midColor: '#156413', tipColor: '#3bb026', stemColor: '#74a846', rng });

    return canvas;
  }

  function buildTopRightLeafCanvas() {
    const rng = createRng(88423);
    const { canvas, ctx, w } = createCrispCanvas(520, 540);

    drawPalmFrond(ctx, { x0: w + 25, y0: 40,  cx: w - 125, cy: 125, x1: w - 285, y1: 285, maxBladeLen: 128, bladeCount: 34, darkColor: '#031404', midColor: '#0a3a0a', tipColor: '#1a6816', stemColor: '#2a501e', rng });
    drawPalmFrond(ctx, { x0: w + 30, y0: 185, cx: w - 80,  cy: 275, x1: w - 185, y1: 455, maxBladeLen: 115, bladeCount: 30, darkColor: '#041805', midColor: '#0e470c', tipColor: '#227c1b', stemColor: '#376124', rng });
    drawPalmFrond(ctx, { x0: w + 20, y0: -15, cx: w - 145, cy: 70,  x1: w - 345, y1: 205, maxBladeLen: 135, bladeCount: 36, darkColor: '#062606', midColor: '#176c14', tipColor: '#3baa26', stemColor: '#6f9e44', rng });
    drawPalmFrond(ctx, { x0: w + 20, y0: 115, cx: w - 105, cy: 205, x1: w - 235, y1: 385, maxBladeLen: 120, bladeCount: 32, darkColor: '#072e07', midColor: '#1d7d18', tipColor: '#48bd2d', stemColor: '#82b552', rng });
    drawPalmFrond(ctx, { x0: w - 15, y0: -25, cx: w - 175, cy: 38,  x1: w - 385, y1: 115, maxBladeLen: 114, bladeCount: 30, darkColor: '#052205', midColor: '#166613', tipColor: '#3eb528', stemColor: '#76ab48', rng });

    return canvas;
  }

  function buildTopLeftVineCanvas() {
    const rng = createRng(55901);
    const { canvas, ctx } = createCrispCanvas(520, 290);

    drawHangingVineLoop(ctx, 25, -10, 145, 225, 345, -10, rng);
    drawHangingVineLoop(ctx, 95, -10, 240, 265, 435, -10, rng);

    return canvas;
  }

  function buildSideLianeCanvas(side) {
    const rng = createRng(side === 'left' ? 73129 : 91457);
    const { canvas, ctx, w, h } = createCrispCanvas(260, 960);

    ctx.save();
    if (side === 'right') {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }

    drawLianeStrand(ctx, {
      baseX: 28,
      height: h,
      waveAmp: 16,
      waveFreq: 2.1,
      phase: 0.4,
      stemWidth: 9,
      stemColor: '#11240d',
      stemHighlight: '#24451a',
      leafCount: 54,
      leafScale: 1.05,
      palette: ['#031404', '#082c08', '#114d10', '#1c6d17', '#2b8a20'],
      rng
    });

    drawLianeStrand(ctx, {
      baseX: 68,
      height: h * 0.96,
      waveAmp: 26,
      waveFreq: 2.6,
      phase: 1.7,
      stemWidth: 6.5,
      stemColor: '#233b18',
      stemHighlight: '#4e7532',
      leafCount: 60,
      leafScale: 0.92,
      palette: ['#062406', '#0f4c0e', '#1e7818', '#35a324', '#50cc34'],
      rng
    });

    drawLianeStrand(ctx, {
      baseX: 105,
      height: h * 0.72,
      waveAmp: 22,
      waveFreq: 3.1,
      phase: 3.0,
      stemWidth: 4.2,
      stemColor: '#365424',
      stemHighlight: '#79a84c',
      leafCount: 40,
      leafScale: 0.76,
      palette: ['#093008', '#176614', '#2a911f', '#48bd2f', '#72db4b'],
      rng
    });

    ctx.restore();
    return canvas;
  }

  function buildBottomFernsCanvas() {
    const rng = createRng(104729);
    const { canvas, ctx, h } = createCrispCanvas(1080, 360);

    const backFronds = [
      { x0: 40,  y0: h + 15, cx: 110, cy: 130, x1: 270,  y1: 110, maxLeafLen: 56, leafPairs: 22 },
      { x0: 210, y0: h + 20, cx: 290, cy: 120, x1: 455,  y1: 140, maxLeafLen: 60, leafPairs: 24 },
      { x0: 460, y0: h + 25, cx: 470, cy: 150, x1: 350,  y1: 155, maxLeafLen: 52, leafPairs: 20 },
      { x0: 540, y0: h + 25, cx: 565, cy: 115, x1: 685,  y1: 130, maxLeafLen: 56, leafPairs: 22 },
      { x0: 760, y0: h + 20, cx: 745, cy: 155, x1: 635,  y1: 185, maxLeafLen: 48, leafPairs: 20 },
      { x0: 850, y0: h + 20, cx: 900, cy: 135, x1: 1030, y1: 155, maxLeafLen: 54, leafPairs: 20 },
      { x0: 990, y0: h + 15, cx: 930, cy: 140, x1: 860,  y1: 95,  maxLeafLen: 48, leafPairs: 19 }
    ];
    backFronds.forEach((f) => drawFernFrond(ctx, {
      ...f,
      leafWidth: 15,
      darkColor: '#031604',
      midColor:  '#09360a',
      tipColor:  '#155913',
      stemColor: '#3f6328',
      stemWidth: 3.4,
      rng
    }));

    drawBroadLeafCluster(ctx, 70,  h - 35, 11, rng);
    drawBroadLeafCluster(ctx, 185, h - 18, 8,  rng);
    drawBroadLeafCluster(ctx, 980, h - 25, 7,  rng);

    const midFronds = [
      { x0: -10, y0: h - 30, cx: 105, cy: 145, x1: 255, y1: 185, maxLeafLen: 52, leafPairs: 21 },
      { x0: 140, y0: h + 25, cx: 230, cy: 165, x1: 375, y1: 215, maxLeafLen: 55, leafPairs: 22 },
      { x0: 365, y0: h + 25, cx: 430, cy: 170, x1: 545, y1: 205, maxLeafLen: 52, leafPairs: 21 },
      { x0: 660, y0: h + 25, cx: 745, cy: 180, x1: 880, y1: 215, maxLeafLen: 52, leafPairs: 21 },
      { x0: 840, y0: h + 25, cx: 810, cy: 165, x1: 720, y1: 110, maxLeafLen: 44, leafPairs: 20 },
      { x0: 935, y0: h + 25, cx: 925, cy: 175, x1: 955, y1: 115, maxLeafLen: 42, leafPairs: 19 }
    ];
    midFronds.forEach((f) => drawFernFrond(ctx, {
      ...f,
      leafWidth: 14,
      darkColor: '#072b07',
      midColor:  '#177215',
      tipColor:  '#39b027',
      stemColor: '#9fc769',
      stemWidth: 4.0,
      rng
    }));

    const heroFronds = [
      { x0: 215, y0: h + 15, cx: 275, cy: 155, x1: 435, y1: 185, maxLeafLen: 56, leafPairs: 22, stemWidth: 4.8 },
      { x0: 575, y0: h + 18, cx: 535, cy: 155, x1: 605, y1: 62,  maxLeafLen: 50, leafPairs: 24, stemWidth: 5.2 },
      { x0: 325, y0: h + 20, cx: 440, cy: 200, x1: 580, y1: 255, maxLeafLen: 48, leafPairs: 20, stemWidth: 4.4 },
      { x0: 615, y0: h + 18, cx: 735, cy: 215, x1: 865, y1: 285, maxLeafLen: 48, leafPairs: 20, stemWidth: 4.6 },
      { x0: 15,  y0: h - 10, cx: 120, cy: 180, x1: 245, y1: 235, maxLeafLen: 46, leafPairs: 19, stemWidth: 4.4 }
    ];
    heroFronds.forEach((f) => drawFernFrond(ctx, {
      ...f,
      leafWidth: 15,
      darkColor: '#0b3a09',
      midColor:  '#1f8a1b',
      tipColor:  '#55cf33',
      stemColor: '#cfe695',
      rng
    }));

    return canvas;
  }

  function createImageLayer(src) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.className = 'jungle-layer';
    return img;
  }

  function buildConfiguredSlot(pieceKey, slotClassName, buildCanvasFn) {
    const cfg = OVERLAY_PIECES[pieceKey];
    if (!cfg || !cfg.enabled) return null;

    const slot = document.createElement('div');
    slot.className = `jungle-slot ${slotClassName}`;
    slot.dataset.leafId = pieceKey;

    const transformWrap = document.createElement('div');
    transformWrap.className = 'jungle-transform';
    const ox = typeof cfg.offsetX === 'number' ? cfg.offsetX : 0;
    const oy = typeof cfg.offsetY === 'number' ? cfg.offsetY : 0;
    const sc = typeof cfg.scale   === 'number' ? cfg.scale   : 1.0;
    transformWrap.style.transform = `translate(${ox}vw, ${oy}vh) scale(${sc})`;

    const swayWrap = document.createElement('div');
    swayWrap.className = 'jungle-sway-wrap';

    const visualEl = USE_IMAGE_ASSETS
      ? createImageLayer(IMAGE_ASSET_PATHS[pieceKey])
      : buildCanvasFn();

    swayWrap.appendChild(visualEl);
    transformWrap.appendChild(swayWrap);
    slot.appendChild(transformWrap);

    return { pieceKey, slotEl: slot, swayWrapEl: swayWrap };
  }

  function buildPerchedFairyElement(slotCfg, index) {
    const fairyEl = document.createElement('div');
    fairyEl.className = `fph-leaf-fairy fph-leaf-fairy-${index + 1}`;
    if (FP.showEmptySlots) {
      fairyEl.classList.add('show-empty');
    }
    if (FP.fairyGlowPulseEnabled) {
      fairyEl.classList.add('glow-pulse');
    }

    const sizePx = Math.max(20, Number(slotCfg.sizePx) || 48);
    fairyEl.style.left = slotCfg.offsetX || '50%';
    fairyEl.style.top = slotCfg.offsetY || '50%';
    fairyEl.style.width = `${sizePx}px`;
    fairyEl.style.height = `${sizePx}px`;

    const appearEl = document.createElement('div');
    appearEl.className = 'fph-fairy-appear';

    const orientEl = document.createElement('div');
    orientEl.className = 'fph-fairy-orient';
    const rot = Number(slotCfg.rotationDeg) || 0;
    const scaleX = slotCfg.flipX ? -1 : 1;
    orientEl.style.transform = `rotate(${rot}deg) scaleX(${scaleX})`;

    const visualEl = document.createElement('div');
    visualEl.className = 'fph-fairy-visual';
    visualEl.style.animationDelay = `${(index * 0.45).toFixed(2)}s`;

    const configuredSrc = String(THEME.fairyImageSrc || './assets/fairy.png').trim();
    const isPlaceholderSrc = !configuredSrc || configuredSrc.includes('[PATH/FILENAME');

    if (isPlaceholderSrc) {
      visualEl.innerHTML = window.FairyKit.createFallbackFairySvg(`fphLeaf_${index}`, 'fph-fairy-svg');
    } else {
      const img = document.createElement('img');
      img.className = 'fph-fairy-img';
      img.src = configuredSrc;
      img.alt = '';
      img.decoding = 'async';

      img.addEventListener('error', () => {
        if (FP.debugLogs) {
          console.warn(`⚠️ Perched fairy image not found at "${configuredSrc}" — showing glowing SVG fallback.`);
        }
        visualEl.innerHTML = window.FairyKit.createFallbackFairySvg(`fphLeaf_${index}`, 'fph-fairy-svg');
      }, { once: true });

      visualEl.appendChild(img);
    }

    orientEl.appendChild(visualEl);
    appearEl.appendChild(orientEl);
    fairyEl.appendChild(appearEl);
    return fairyEl;
  }

  function buildUnlockOrder(slotCount) {
    const indices = [];
    for (let i = 0; i < slotCount; i++) {
      indices.push(i);
    }

    if (FP.unlockOrderMode === 'fixed-shuffled' && Array.isArray(FP.fixedShuffledOrder)) {
      const seen = new Set();
      const ordered = [];
      FP.fixedShuffledOrder.forEach((idx) => {
        if (Number.isInteger(idx) && idx >= 0 && idx < slotCount && !seen.has(idx)) {
          seen.add(idx);
          ordered.push(idx);
        }
      });
      indices.forEach((idx) => {
        if (!seen.has(idx)) ordered.push(idx);
      });
      return ordered;
    }

    return window.FairyKit.shuffleInPlace(indices);
  }

  function formatCounterText(current, total) {
    const template = String(FP.counterFormat || '{current}/{total}');
    return template
      .replace('{current}', String(current))
      .replace('{total}', String(total));
  }

  function mountJungleOverlay() {
    const existing = document.getElementById('jungle-screen-overlay');
    if (existing) existing.remove();

    window.FairyKit.ensureHandwrittenFontLoaded();
    injectOverlayStyles();

    const wrapper = document.createElement('div');
    wrapper.id = 'jungle-screen-overlay';
    if (ENABLE_GENTLE_SWAY) {
      wrapper.classList.add('sway-enabled');
    }

    if (ENABLE_EDGE_VIGNETTE) {
      const vignette = document.createElement('div');
      vignette.className = 'jungle-vignette';
      wrapper.appendChild(vignette);
    }

    const builtPieces = [
      buildConfiguredSlot('leftLiane',    'jungle-slot-left-liane',     () => buildSideLianeCanvas('left')),
      buildConfiguredSlot('rightLiane',   'jungle-slot-right-liane',    () => buildSideLianeCanvas('right')),
      buildConfiguredSlot('topLeftVine',  'jungle-slot-top-left-vine',  buildTopLeftVineCanvas),
      buildConfiguredSlot('topLeftLeaf',  'jungle-slot-top-left-leaf',  buildTopLeftLeafCanvas),
      buildConfiguredSlot('topRightLeaf', 'jungle-slot-top-right-leaf', buildTopRightLeafCanvas),
      buildConfiguredSlot('bottomFerns',  'jungle-slot-bottom-ferns',   buildBottomFernsCanvas)
    ];

    const swayWrapByLeafId = {};
    builtPieces.forEach((entry) => {
      if (entry && entry.slotEl) {
        wrapper.appendChild(entry.slotEl);
        swayWrapByLeafId[entry.pieceKey] = entry.swayWrapEl;
      }
    });

    const totalGoal = Math.max(1, Math.round(Number(FP.totalFairiesToCollect) || 5));
    let collectedCount = 0;
    let hasDispatchedComplete = false;
    let counterWrapEl = null;
    let counterTextEl = null;
    const fairyEls = [];
    const pendingTimers = new Set();

    if (FP.enabled) {
      if (FP.counterEnabled) {
        counterWrapEl = document.createElement('div');
        counterWrapEl.id = 'fph-counter-wrap';

        const counterPill = document.createElement('div');
        counterPill.id = 'fph-counter-pill';

        counterTextEl = document.createElement('span');
        counterTextEl.id = 'fph-counter-text';
        counterTextEl.textContent = formatCounterText(0, totalGoal);

        counterPill.appendChild(counterTextEl);
        counterWrapEl.appendChild(counterPill);
        wrapper.appendChild(counterWrapEl);
      }

      const configuredSlots = Array.isArray(FP.fairySlots) ? FP.fairySlots : [];
      const slotCount = Math.min(totalGoal, configuredSlots.length);

      for (let i = 0; i < slotCount; i++) {
        const slotCfg = configuredSlots[i];
        const fairyEl = buildPerchedFairyElement(slotCfg, i);
        const parentSwayWrap = swayWrapByLeafId[slotCfg.leafId];

        if (parentSwayWrap) {
          parentSwayWrap.appendChild(fairyEl);
        } else {
          wrapper.appendChild(fairyEl);
        }
        fairyEls.push(fairyEl);
      }
    }

    let unlockOrder = buildUnlockOrder(fairyEls.length);
    document.body.appendChild(wrapper);

    // =====================================================================
    // STRICT VISIBILITY GATE: Stays hidden until introDone && qrEverFound
    //   - introDone === false -> hidden during 2D intro & green doors
    //   - introDone === true && qrEverFound === false -> clean live camera
    //   - introDone === true && qrEverFound === true -> smoothly reveals ONCE
    // =====================================================================
    const introActive = Boolean(INTRO_CFG.introEnabled);
    let introDone = !introActive || Boolean(
      window.IntroSequence
      && typeof window.IntroSequence.getState === 'function'
      && window.IntroSequence.getState() === 'done'
    );
    let qrEverFound = Boolean(window.frozenAnchor && window.frozenAnchor.locked);
    let hasRevealed = false;
    let qrPollIntervalId = null;

    const revealOverlay = () => {
      if (hasRevealed) return;
      hasRevealed = true;
      if (qrPollIntervalId) {
        clearInterval(qrPollIntervalId);
        qrPollIntervalId = null;
      }
      requestAnimationFrame(() => wrapper.classList.add('is-visible'));
    };

    const tryRevealJungleHud = () => {
      if (hasRevealed) return;
      if (introDone && qrEverFound) {
        revealOverlay();
      }
    };

    const setIntroDone = () => {
      if (introDone) return;
      introDone = true;
      tryRevealJungleHud();
    };

    const setQrScanned = () => {
      if (qrEverFound) return;
      qrEverFound = true;
      if (qrPollIntervalId) {
        clearInterval(qrPollIntervalId);
        qrPollIntervalId = null;
      }
      tryRevealJungleHud();
    };

    const updateCounterDisplay = (shouldPop) => {
      if (!counterTextEl) return;
      counterTextEl.textContent = formatCounterText(collectedCount, totalGoal);
      if (shouldPop && FP.scorePopAnimation) {
        counterTextEl.classList.remove('is-popping');
        void counterTextEl.offsetWidth;
        counterTextEl.classList.add('is-popping');
      }
    };

    const dismissPerchedFairies = (fadeOutSec, keepCounterVisible) => {
      const ms = Math.max(80, Math.round((Number(fadeOutSec) || 0.45) * 1000));
      fairyEls.forEach((el) => {
        el.style.setProperty('--fph-dismiss-ms', `${ms}ms`);
        el.classList.add('is-dismissed');
      });
      if (keepCounterVisible === false && counterWrapEl) {
        counterWrapEl.classList.add('is-hidden');
      }
    };

    const handleFinaleDismissEvent = (event) => {
      const detail = (event && event.detail) ? event.detail : {};
      dismissPerchedFairies(detail.fadeOutSec, detail.keepCounterVisible);
    };

    const applyOneCollectedFairy = () => {
      if (!FP.enabled) return;
      // Collecting a fairy implies QR was scanned & intro finished
      introDone = true;
      qrEverFound = true;
      revealOverlay();

      if (FP.capScoreAtTotal && collectedCount >= totalGoal) return;

      const stepIdx = collectedCount;
      collectedCount++;
      updateCounterDisplay(true);

      if (stepIdx < unlockOrder.length) {
        const targetSlotIdx = unlockOrder[stepIdx];
        const targetFairyEl = fairyEls[targetSlotIdx];
        if (targetFairyEl) {
          targetFairyEl.classList.add('is-collected');
        }
      }

      if (collectedCount >= totalGoal && !hasDispatchedComplete) {
        hasDispatchedComplete = true;
        wrapper.classList.add('is-complete');

        window.dispatchEvent(new CustomEvent('fairy-collection-complete', {
          detail: {
            collected: collectedCount,
            total:     totalGoal
          }
        }));
      }
    };

    const handleOverlayFairyClicked = () => {
      if (!FP.enabled) return;
      const delayMs = Math.max(0, Math.round((Number(FP.revealDelaySec) || 0) * 1000));

      if (delayMs <= 0) {
        applyOneCollectedFairy();
        return;
      }

      const timerId = setTimeout(() => {
        pendingTimers.delete(timerId);
        applyOneCollectedFairy();
      }, delayMs);

      pendingTimers.add(timerId);
    };

    if (FP.enabled) {
      window.addEventListener('fairy-overlay-collected', handleOverlayFairyClicked);
      window.addEventListener('finale-dismiss-hud-fairies', handleFinaleDismissEvent);
    }

    const sceneEl = document.querySelector('a-scene');

    // Track intro completion (unlocks gate ONLY if QR has already been scanned)
    if (introActive) {
      window.addEventListener('intro-sequence-complete', setIntroDone, { once: true });
    }

    // Track first QR scan (stays hidden until introDone && qrEverFound)
    if (SHOW_ON_QR_SCAN || OVERLAY_TRIGGER_MODE === 'qr-scanned' || OVERLAY_TRIGGER_MODE === 'qr-locked') {
      window.addEventListener('qr-target-scanned', setQrScanned, { once: true });

      if (sceneEl) {
        const onQrScanned = ({ detail }) => {
          if (!detail || !detail.name || detail.name === QR_TARGET_NAME) {
            sceneEl.removeEventListener('xrimagefound', onQrScanned);
            setQrScanned();
          }
        };
        sceneEl.addEventListener('xrimagefound', onQrScanned);
      }

      // Safety fallback if window.frozenAnchor.locked flips after xrimagefound
      qrPollIntervalId = setInterval(() => {
        if (qrEverFound || hasRevealed) {
          clearInterval(qrPollIntervalId);
          qrPollIntervalId = null;
        } else if (window.frozenAnchor && window.frozenAnchor.locked) {
          setQrScanned();
        }
      }, 200);

      tryRevealJungleHud();
    } else if (OVERLAY_TRIGGER_MODE === 'immediate') {
      revealOverlay();
    } else if (sceneEl) {
      sceneEl.addEventListener('realityready', revealOverlay, { once: true });
    } else {
      revealOverlay();
    }

    // Shared HUD controller called directly by handoff-to-world.js (on first xrimagefound)
    // and intro-sequence.js (on intro completion)
    window.JungleHud = {
      setQrScanned: setQrScanned,
      setIntroDone: setIntroDone,
      showJungleHud: () => {
        introDone = true;
        qrEverFound = true;
        revealOverlay();
      },
      isVisible:    () => hasRevealed,
      getGateState: () => ({ introDone: introDone, qrEverFound: qrEverFound, visible: hasRevealed })
    };

    window.setJungleOverlay = (show) => {
      const wantShow = Boolean(show);
      if (wantShow) {
        revealOverlay();
        return;
      }
      hasRevealed = false;
      wrapper.classList.remove('is-visible');
    };

    window.FairyProgress = {
      config:                FP,
      getCollected:          () => collectedCount,
      getTotal:              () => totalGoal,
      isComplete:            () => collectedCount >= totalGoal,
      collectOne:            () => applyOneCollectedFairy(),
      dismissPerchedFairies: dismissPerchedFairies,
      reset: () => {
        pendingTimers.forEach((id) => clearTimeout(id));
        pendingTimers.clear();
        collectedCount = 0;
        hasDispatchedComplete = false;
        wrapper.classList.remove('is-complete');
        if (counterWrapEl) counterWrapEl.classList.remove('is-hidden');
        fairyEls.forEach((el) => el.classList.remove('is-collected', 'is-dismissed'));
        unlockOrder = buildUnlockOrder(fairyEls.length);
        updateCounterDisplay(false);
      }
    };

    window.addEventListener('beforeunload', () => {
      pendingTimers.forEach((id) => clearTimeout(id));
      pendingTimers.clear();
      if (qrPollIntervalId) {
        clearInterval(qrPollIntervalId);
        qrPollIntervalId = null;
      }
      window.removeEventListener('fairy-overlay-collected', handleOverlayFairyClicked);
      window.removeEventListener('finale-dismiss-hud-fairies', handleFinaleDismissEvent);
      window.removeEventListener('intro-sequence-complete', setIntroDone);
      window.removeEventListener('qr-target-scanned', setQrScanned);
    });
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', mountJungleOverlay);
  } else {
    mountJungleOverlay();
  }
})();