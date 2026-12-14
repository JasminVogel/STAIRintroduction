(function () {
  const BERRIES_CFG = (window.JungleConfig && window.JungleConfig.berries) ? window.JungleConfig.berries : {};
  const C = BERRIES_CFG.interaction || {
    exclusionCellRange:          0,
    neighborLockoutRadiusMeters: 0.0,
    showConsoleLogs:             false,
    allowReclose:                false,
    berryHitboxRadius:           0.85,
    showAvailableVineCues:       true,
    cueBudColor:                 '#ffe87c',
    cueAuraColor:                '#6effa8',
    cueBudRadius:                0.24,
    cueAuraRadius:               0.58,
    cueAuraOpacity:              0.32,
    cuePulseSpeed:               2.6,
    cueShowOnlyAfterSprout:      true,
    cueTipTapRadius:             0.90,
    showTapRipple:               true
  };

  const SPAWN_CFG = BERRIES_CFG.fairySpawnChance || {
    firstBerryAlwaysHasFairy:     true,
    normalBerryFairyChance:       0.6,
    finaleAlwaysHasFairy:         true,
    applyChanceInFreePlay:        true,
    maxConsecutiveEmptyBerries:   0,
    emptyBerrySprinkleMultiplier: 1.0,
    debugLogs:                    false
  };

  const THEME  = (window.JungleConfig && window.JungleConfig.theme) ? window.JungleConfig.theme : {};
  const ORDERS = THEME.renderOrder || { opaqueWorld: 20, translucentWorld: 21 };

  AFRAME.registerComponent('glow-berry-manager', {
    init: function () {
      this.blockedGridCells = new Set();
      this.spawnedBerryTips = [];
      this.spawnedBerries = [];

      // Manual berry opening counters for the 1st-guaranteed -> 60% fairy spawn rule
      this.manualOpenedBerryCount = 0;
      this.consecutiveEmptyBerries = 0;

      this.MAX_CUE_INSTANCES = 600;
      this.vineCues = [];
      this.cueByVine = new WeakMap();
      this.cueCoreMesh = null;
      this.cueAuraMesh = null;
      this.cueDummy = new THREE.Object3D();
      this.lastVineSyncTime = 0;

      this.raycaster = new THREE.Raycaster();
      this.pointerNdc = new THREE.Vector2();
      this.tempWorldTip = new THREE.Vector3();
      this.tempToTip = new THREE.Vector3();

      this.touchStart = { x: 0, y: 0, time: 0, active: false };
      this.lastTouchEndTime = 0;

      if (C.showTapRipple) {
        this.injectTapRippleStyles();
      }

      if (C.showAvailableVineCues) {
        this.initInstancedTapCues();
      }

      this.onVineReady = this.handleVineReady.bind(this);
      this.onTouchStart = this.handleTouchStart.bind(this);
      this.onTouchEnd = this.handleTouchEnd.bind(this);
      this.onClick = this.handleClick.bind(this);

      this.el.addEventListener('ceiling-vine-ready', this.onVineReady);

      window.addEventListener('touchstart', this.onTouchStart, { passive: true, capture: true });
      window.addEventListener('touchend', this.onTouchEnd, { passive: true, capture: true });
      window.addEventListener('click', this.onClick, { capture: true });

      // Programmatic helpers consumed by js/finale/stair-finale.js's 2 ceiling sweeper fairies
      window.GlowBerryManager = {
        getClosedBerries:          () => this.getClosedBerries(),
        getBerryWorldPosition:     (berryEl, outVec) => this.getBerryWorldPosition(berryEl, outVec),
        openBerrySilently:         (berryEl, suppressNormalFairyAndOverlay) =>
          this.openBerrySilently(berryEl, suppressNormalFairyAndOverlay),
        getAvailableEmptyVines:    () => this.getAvailableEmptyVines(),
        getVineTipWorldPosition:   (vineEl, outVec) => this.getVineTipWorldPosition(vineEl, outVec),
        spawnAndOpenBerrySilently: (vineEl, suppressNormalFairyAndOverlay) =>
          this.spawnAndOpenBerrySilently(vineEl, suppressNormalFairyAndOverlay),
        rollBerryHasFairy:         (mode, forceFairy) => this.rollBerryHasFairy(mode, forceFairy),
        getManualOpenedBerryCount: () => this.manualOpenedBerryCount
      };

      if (!window.BerryBuilder) {
        console.error('❌ window.BerryBuilder missing! Make sure js/berries/berry-builder.js loads BEFORE glow-berry.js.');
      }
    },

    remove: function () {
      this.el.removeEventListener('ceiling-vine-ready', this.onVineReady);
      window.removeEventListener('touchstart', this.onTouchStart, { capture: true });
      window.removeEventListener('touchend', this.onTouchEnd, { capture: true });
      window.removeEventListener('click', this.onClick, { capture: true });
      if (this.cueCoreMesh) this.el.object3D.remove(this.cueCoreMesh);
      if (this.cueAuraMesh) this.el.object3D.remove(this.cueAuraMesh);
      if (window.GlowBerryManager) delete window.GlowBerryManager;
    },

    logDebug: function (message) {
      if (C.showConsoleLogs) {
        console.log('🫐 [Tap]', message);
      }
    },

    // =========================================================================
    // FAIRY SPAWN CHANCE ROLLER (1st Guaranteed -> 60% Normal -> 100% Finale)
    // =========================================================================
    rollBerryHasFairy: function (mode, forceFairy) {
      const normalizedMode = (mode === 'finale') ? 'finale' : 'normal';
      const chance = Math.max(
        0,
        Math.min(1, typeof SPAWN_CFG.normalBerryFairyChance === 'number' ? SPAWN_CFG.normalBerryFairyChance : 0.6)
      );
      const shouldLog = Boolean(SPAWN_CFG.debugLogs || C.showConsoleLogs);

      // FINALE OVERRIDE: 100% fairy spawn, bypassing the 60% roll & manual counters
      if (normalizedMode === 'finale') {
        const finaleGuaranteed = Boolean(forceFairy !== false || SPAWN_CFG.finaleAlwaysHasFairy !== false);
        let rollVal = 0.0;
        let hasFairy = true;
        let reason = 'finale-100%-override';

        if (!finaleGuaranteed) {
          rollVal = Math.random();
          hasFairy = rollVal < chance;
          reason = 'finale-rolled';
        }

        if (shouldLog) {
          console.log(
            `🎲 [Berry Fairy Chance] mode: finale | manualOpenedBerryCount: ${this.manualOpenedBerryCount} | ` +
            `roll: ${rollVal.toFixed(2)} (${reason}) | hasFairy: ${hasFairy}`
          );
        }
        return hasFairy;
      }

      // NORMAL MANUAL OPEN: Increment manual count & apply 1st-guaranteed -> 60% rule
      this.manualOpenedBerryCount++;

      const firstGuaranteed = SPAWN_CFG.firstBerryAlwaysHasFairy !== false;
      const isFreePlay = Boolean(
        window.FairyProgress
        && typeof window.FairyProgress.isComplete === 'function'
        && window.FairyProgress.isComplete()
      );
      const applyInFreePlay = SPAWN_CFG.applyChanceInFreePlay !== false;
      const maxEmpty = Math.max(0, Math.round(Number(SPAWN_CFG.maxConsecutiveEmptyBerries) || 0));

      let rollVal = 0.0;
      let hasFairy = false;
      let reason = '';

      if (forceFairy === true) {
        hasFairy = true;
        reason = 'forced';
      } else if (this.manualOpenedBerryCount === 1 && firstGuaranteed) {
        hasFairy = true;
        reason = '1st-berry-guaranteed';
      } else if (isFreePlay && !applyInFreePlay) {
        hasFairy = true;
        reason = 'free-play-guaranteed';
      } else if (maxEmpty > 0 && this.consecutiveEmptyBerries >= maxEmpty) {
        hasFairy = true;
        reason = `pity-after-${this.consecutiveEmptyBerries}-empty`;
      } else {
        rollVal = Math.random();
        hasFairy = rollVal < chance;
        reason = `threshold<${chance.toFixed(2)}`;
      }

      if (hasFairy) {
        this.consecutiveEmptyBerries = 0;
      } else {
        this.consecutiveEmptyBerries++;
      }

      if (shouldLog) {
        console.log(
          `🎲 [Berry Fairy Chance] mode: normal | manualOpenedBerryCount: ${this.manualOpenedBerryCount} | ` +
          `roll: ${rollVal.toFixed(2)} (${reason}) | hasFairy: ${hasFairy}`
        );
      }

      return hasFairy;
    },

    // Triggers berry-particles.js directly (bypassing berry-fairy.js listeners) with optional
    // count multiplier so empty berries still feel responsive with golden sprinkles.
    emitSprinklesDirectly: function (burstOrigin, meterScale, countMultiplier) {
      const mult = (typeof countMultiplier === 'number' && Number.isFinite(countMultiplier))
        ? Math.max(0, countMultiplier)
        : 1.0;
      if (mult <= 0) return;

      const particleComp = this.el.components && this.el.components['berry-particle-manager'];
      const pCfg = (window.BerryParticles && window.BerryParticles.config) ? window.BerryParticles.config : null;
      const origCount = (pCfg && typeof pCfg.particleCount === 'number') ? pCfg.particleCount : null;

      try {
        if (pCfg && origCount !== null && Math.abs(mult - 1.0) > 0.001) {
          pCfg.particleCount = Math.max(1, Math.round(origCount * mult));
        }

        if (particleComp && typeof particleComp.startEmitter === 'function') {
          particleComp.startEmitter(burstOrigin, meterScale);
        } else if (window.BerryParticles && typeof window.BerryParticles.spawnAt === 'function') {
          window.BerryParticles.spawnAt(burstOrigin, meterScale);
        }
      } finally {
        if (pCfg && origCount !== null) {
          pCfg.particleCount = origCount;
        }
      }
    },

    // =========================================================================
    // PROGRAMMATIC HELPERS FOR FINALE CEILING SWEEPER FAIRIES
    // =========================================================================
    getClosedBerries: function () {
      return this.spawnedBerries.filter((b) => b && b.parentNode && b.dataset.isOpen !== 'true');
    },

    getBerryWorldPosition: function (berryEl, outVec) {
      if (!berryEl || !berryEl.object3D || !berryEl.parentNode) return false;
      const M = window.FairyKit.getMeterScale();
      const cfg = (window.BerryBuilder && window.BerryBuilder.config) ? window.BerryBuilder.config : null;
      const sy = parseFloat(berryEl.dataset.targetScaleY) || M;

      this.el.object3D.updateMatrixWorld(true);
      outVec.copy(berryEl.object3D.position);
      outVec.y -= (cfg && typeof cfg.coreOffsetY === 'number' ? cfg.coreOffsetY : 0.40) * sy;
      outVec.applyMatrix4(this.el.object3D.matrixWorld);
      return true;
    },

    getAvailableEmptyVines: function () {
      const available = [];
      for (let i = 0; i < this.vineCues.length; i++) {
        const cue = this.vineCues[i];
        if (cue && cue.vineEl && cue.vineEl.dataset.hasBerry !== 'true' && cue.targetVis > 0) {
          available.push(cue.vineEl);
        }
      }
      return available;
    },

    getVineTipWorldPosition: function (vineEl, outVec) {
      if (!vineEl || !vineEl.object3D) return false;
      const tipLocal = vineEl._containerTipPos || this.computeExactContainerTip(vineEl);
      this.el.object3D.updateMatrixWorld(true);
      outVec.copy(tipLocal).applyMatrix4(this.el.object3D.matrixWorld);
      return true;
    },

    // Opens a closed berry silently for the finale: switches to opened model + plays pop +
    // emits full golden sprinkles directly WITHOUT triggering regular berry-fairy.js or overlay.
    openBerrySilently: function (berryEl, suppressNormalFairyAndOverlay) {
      if (!berryEl || berryEl.dataset.isOpen === 'true') return false;

      if (suppressNormalFairyAndOverlay === false) {
        this.toggleBerryState(berryEl);
        return true;
      }

      this.applyBerryVisualState(berryEl, true);

      const M = window.FairyKit.getMeterScale();
      const cfg = window.BerryBuilder.config;
      const sx = parseFloat(berryEl.dataset.targetScaleX) || (cfg.berryScale * cfg.berryScaleX * M);
      const sy = parseFloat(berryEl.dataset.targetScaleY) || (cfg.berryScale * cfg.berryScaleY * M);
      const sz = parseFloat(berryEl.dataset.targetScaleZ) || (cfg.berryScale * cfg.berryScaleZ * M);

      berryEl.removeAttribute('animation__pop');
      berryEl.setAttribute('animation__pop', {
        property: 'scale',
        from:     `${sx * 0.72} ${sy * 0.72} ${sz * 0.72}`,
        to:       `${sx} ${sy} ${sz}`,
        dur:      380,
        easing:   'easeOutBack'
      });

      const burstOrigin = berryEl.object3D.position.clone();
      burstOrigin.y -= (cfg.coreOffsetY || 0.40) * sy;

      this.emitSprinklesDirectly(burstOrigin, M, 1.0);
      return true;
    },

    spawnAndOpenBerrySilently: function (vineEl, suppressNormalFairyAndOverlay) {
      if (!vineEl || vineEl.dataset.hasBerry === 'true' || !window.BerryBuilder) return false;

      const col = parseInt(vineEl.dataset.gridCol, 10);
      const row = parseInt(vineEl.dataset.gridRow, 10);
      if (Number.isNaN(col) || Number.isNaN(row)) return false;

      const rawTipLocal = vineEl._containerTipPos
        ? vineEl._containerTipPos.clone()
        : this.computeExactContainerTip(vineEl);

      if (this.isVineLockedOut(col, row, rawTipLocal)) return false;

      this.lockGridCellAndNeighbors(col, row, rawTipLocal);
      vineEl.dataset.hasBerry = 'true';
      this.refreshAvailableCueStates();

      const M = window.FairyKit.getMeterScale();
      const cfg = window.BerryBuilder.config;
      const spawnLocalPos = rawTipLocal.clone();
      spawnLocalPos.x += (cfg.berryOffsetX || 0) * M;
      spawnLocalPos.y += (cfg.berryOffsetY || 0) * M;
      spawnLocalPos.z += (cfg.berryOffsetZ || 0) * M;

      const berryEl = this.spawnBerryAt(spawnLocalPos, col, row, M);
      if (berryEl) {
        this.openBerrySilently(berryEl, suppressNormalFairyAndOverlay !== false);
        return true;
      }
      return false;
    },

    // =========================================================================
    // LIGHTWEIGHT 3D PULSING TIP CUES (2 InstancedMesh Draw Calls Total)
    // =========================================================================
    initInstancedTapCues: function () {
      const budColor = C.cueBudColor || THEME.projectYellow || '#ffe87c';
      const coreGeo = new THREE.SphereGeometry(1.0, 10, 8);
      const coreMat = new THREE.MeshBasicMaterial({
        color:       new THREE.Color(budColor),
        transparent: false,
        depthTest:   true,
        depthWrite:  true
      });

      this.cueCoreMesh = new THREE.InstancedMesh(coreGeo, coreMat, this.MAX_CUE_INSTANCES);
      this.cueCoreMesh.name = 'available-vine-cue-cores';
      this.cueCoreMesh.count = 0;
      this.cueCoreMesh.frustumCulled = false;
      this.cueCoreMesh.renderOrder = ORDERS.opaqueWorld;
      this.cueCoreMesh.userData.isCueMesh = true;
      this.el.object3D.add(this.cueCoreMesh);

      const auraGeo = new THREE.SphereGeometry(1.0, 10, 8);
      const auraMat = new THREE.MeshBasicMaterial({
        color:       new THREE.Color(C.cueAuraColor || '#6effa8'),
        transparent: true,
        opacity:     C.cueAuraOpacity ?? 0.32,
        depthTest:   true,
        depthWrite:  false,
        blending:    THREE.AdditiveBlending
      });

      this.cueAuraMesh = new THREE.InstancedMesh(auraGeo, auraMat, this.MAX_CUE_INSTANCES);
      this.cueAuraMesh.name = 'available-vine-cue-auras';
      this.cueAuraMesh.count = 0;
      this.cueAuraMesh.frustumCulled = false;
      this.cueAuraMesh.renderOrder = ORDERS.translucentWorld;
      this.cueAuraMesh.userData.isCueMesh = true;
      this.el.object3D.add(this.cueAuraMesh);
    },

    handleVineReady: function (event) {
      const vineEl = event && event.detail ? event.detail.vineEl : null;
      if (vineEl) {
        this.registerVineCue(vineEl);
      }
    },

    registerVineCue: function (vineEl) {
      if (!C.showAvailableVineCues || !this.cueCoreMesh) return;
      if (!vineEl || this.cueByVine.has(vineEl)) return;
      if (this.vineCues.length >= this.MAX_CUE_INSTANCES) return;

      if (!vineEl._containerTipPos) {
        if (!vineEl.getObject3D('mesh')) return;
        vineEl._containerTipPos = this.computeExactContainerTip(vineEl);
      }

      const col = parseInt(vineEl.dataset.gridCol, 10);
      const row = parseInt(vineEl.dataset.gridRow, 10);
      const sproutReadyAt = parseFloat(vineEl.dataset.sproutReadyAt) || 0;
      const tipLocal = vineEl._containerTipPos.clone();

      const isAvailable = !Number.isNaN(col) && !Number.isNaN(row)
        && !this.isVineLockedOut(col, row, tipLocal)
        && vineEl.dataset.hasBerry !== 'true';

      const cue = {
        vineEl:        vineEl,
        col:           col,
        row:           row,
        tipLocal:      tipLocal,
        sproutReadyAt: sproutReadyAt,
        phase:         Math.random() * Math.PI * 2,
        currentVis:    0,
        targetVis:     isAvailable ? 1 : 0
      };

      this.vineCues.push(cue);
      this.cueByVine.set(vineEl, cue);

      this.cueCoreMesh.count = this.vineCues.length;
      this.cueAuraMesh.count = this.vineCues.length;
    },

    syncUnregisteredVines: function () {
      const vineNodes = this.el.querySelectorAll('.ceiling-vine-target');
      vineNodes.forEach((vineEl) => {
        if (!this.cueByVine.has(vineEl) && (vineEl._containerTipPos || vineEl.getObject3D('mesh'))) {
          this.registerVineCue(vineEl);
        }
      });
    },

    refreshAvailableCueStates: function () {
      for (let i = 0; i < this.vineCues.length; i++) {
        const cue = this.vineCues[i];
        const available = !this.isVineLockedOut(cue.col, cue.row, cue.tipLocal)
          && cue.vineEl.dataset.hasBerry !== 'true';
        cue.targetVis = available ? 1 : 0;
      }
    },

    tick: function (time, timeDelta) {
      if (!C.showAvailableVineCues || !this.cueCoreMesh || !this.cueAuraMesh) return;

      const now = performance.now();
      if (now - this.lastVineSyncTime > 600) {
        this.lastVineSyncTime = now;
        this.syncUnregisteredVines();
      }

      const count = this.vineCues.length;
      if (count === 0) return;

      const M = window.FairyKit.getMeterScale();
      const dt = Math.min((timeDelta || 16) / 1000, 0.1);
      const fadeSpeed = Math.min(dt * 7.5, 1.0);
      const tSec = time * 0.001;

      const baseBudRadius = (C.cueBudRadius ?? 0.24) * M;
      const baseAuraRadius = (C.cueAuraRadius ?? 0.58) * M;
      const pulseSpeed = C.cuePulseSpeed ?? 2.6;

      for (let i = 0; i < count; i++) {
        const cue = this.vineCues[i];

        const readyToShow = !C.cueShowOnlyAfterSprout || now >= cue.sproutReadyAt;
        const desiredVis = (cue.targetVis > 0 && readyToShow) ? 1 : 0;

        cue.currentVis += (desiredVis - cue.currentVis) * fadeSpeed;
        if (Math.abs(desiredVis - cue.currentVis) < 0.005) {
          cue.currentVis = desiredVis;
        }

        if (cue.currentVis <= 0.005) {
          this.cueDummy.position.set(0, -9999, 0);
          this.cueDummy.scale.set(0, 0, 0);
          this.cueDummy.updateMatrix();
          this.cueCoreMesh.setMatrixAt(i, this.cueDummy.matrix);
          this.cueAuraMesh.setMatrixAt(i, this.cueDummy.matrix);
          continue;
        }

        const wave = 0.5 + 0.5 * Math.sin(tSec * pulseSpeed + cue.phase);
        const budScale = baseBudRadius * cue.currentVis * (0.85 + 0.28 * wave);
        const auraScale = baseAuraRadius * cue.currentVis * (0.78 + 0.45 * wave);

        this.cueDummy.position.copy(cue.tipLocal);

        this.cueDummy.scale.set(budScale, budScale, budScale);
        this.cueDummy.updateMatrix();
        this.cueCoreMesh.setMatrixAt(i, this.cueDummy.matrix);

        this.cueDummy.scale.set(auraScale, auraScale, auraScale);
        this.cueDummy.updateMatrix();
        this.cueAuraMesh.setMatrixAt(i, this.cueDummy.matrix);
      }

      this.cueCoreMesh.instanceMatrix.needsUpdate = true;
      this.cueAuraMesh.instanceMatrix.needsUpdate = true;
    },

    // =========================================================================
    // 2D THUMB TAP RIPPLE (Zero WebGL Draw Calls, pointer-events: none)
    // =========================================================================
    injectTapRippleStyles: function () {
      if (document.getElementById('glow-berry-ripple-styles')) return;

      const yellow = THEME.projectYellow || '#ffe87c';
      const style = document.createElement('style');
      style.id = 'glow-berry-ripple-styles';
      style.textContent = `
        .glow-berry-tap-ripple {
          position: fixed;
          width: 44px;
          height: 44px;
          margin-left: -22px;
          margin-top: -22px;
          border-radius: 50%;
          border: 2.5px solid ${yellow};
          pointer-events: none !important;
          touch-action: none !important;
          z-index: 940;
          transform: scale(0.35);
          opacity: 0.95;
          animation: glowBerryRipplePop 0.42s ease-out forwards;
        }
        @keyframes glowBerryRipplePop {
          0%   { transform: scale(0.35); opacity: 0.95; }
          100% { transform: scale(1.65); opacity: 0; }
        }
      `;
      document.head.appendChild(style);
    },

    spawnTapRipple: function (clientX, clientY, colorHex) {
      if (!C.showTapRipple) return;

      const ring = document.createElement('div');
      ring.className = 'glow-berry-tap-ripple';
      ring.style.left = `${clientX}px`;
      ring.style.top = `${clientY}px`;
      ring.style.borderColor = colorHex || THEME.projectYellow || '#ffe87c';
      document.body.appendChild(ring);

      setTimeout(() => ring.remove(), 450);
    },

    isUiElement: function (target) {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(target.closest('.rs-base, #jungle-loading-screen, #fairy-overlay-btn, button, a, input'));
    },

    handleTouchStart: function (event) {
      if (!event.touches || event.touches.length !== 1) return;
      if (this.isUiElement(event.target)) return;

      const t = event.touches[0];
      this.touchStart.x = t.clientX;
      this.touchStart.y = t.clientY;
      this.touchStart.time = performance.now();
      this.touchStart.active = true;
    },

    handleTouchEnd: function (event) {
      if (!this.touchStart.active) return;
      this.touchStart.active = false;
      this.lastTouchEndTime = performance.now();

      if (!event.changedTouches || event.changedTouches.length === 0) return;
      if (this.isUiElement(event.target)) return;

      const t = event.changedTouches[0];
      const dx = t.clientX - this.touchStart.x;
      const dy = t.clientY - this.touchStart.y;
      const elapsedMs = this.lastTouchEndTime - this.touchStart.time;

      if (Math.hypot(dx, dy) > 40 || elapsedMs > 700) return;

      this.processScreenTap(t.clientX, t.clientY);
    },

    handleClick: function (event) {
      if (performance.now() - this.lastTouchEndTime < 450) return;
      if (this.isUiElement(event.target)) return;

      this.processScreenTap(event.clientX, event.clientY);
    },

    // =========================================================================
    // MOBILE TOUCH RAYCASTER:
    //   Priority 1: Existing Procedural Berries -> Open & roll fairy chance
    //   Priority 2: Powered-Up QR Stair Website CTA (synchronous inside gesture)
    //   Priority 3: Direct hit on actual visible vine geometry -> Exact vine
    //   Priority 4: Touch assist on glowing tip buds & tight vine hitboxes
    // =========================================================================
    processScreenTap: function (clientX, clientY) {
      const sceneEl = this.el.sceneEl;
      if (!sceneEl || !sceneEl.camera) return;
      if (!window.frozenAnchor || !window.frozenAnchor.locked) return;
      if (!window.BerryBuilder) return;

      const canvas = sceneEl.canvas;
      const rect = canvas ? canvas.getBoundingClientRect() : null;
      const left   = (rect && rect.width > 0)  ? rect.left   : 0;
      const top    = (rect && rect.height > 0) ? rect.top    : 0;
      const width  = (rect && rect.width > 0)  ? rect.width  : window.innerWidth;
      const height = (rect && rect.height > 0) ? rect.height : window.innerHeight;

      this.pointerNdc.x = ((clientX - left) / width) * 2 - 1;
      this.pointerNdc.y = -((clientY - top) / height) * 2 + 1;

      const cam = sceneEl.camera;
      cam.updateMatrixWorld(true);
      if (cam.projectionMatrixInverse) {
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      }

      this.el.object3D.updateMatrixWorld(true);
      this.raycaster.setFromCamera(this.pointerNdc, cam);

      // PRIORITY 1: Existing Glow Berry -> Open it
      if (this.spawnedBerries.length > 0) {
        const berryRoots = this.spawnedBerries.map((b) => b.object3D);
        const berryHits = this.raycaster.intersectObjects(berryRoots, true);

        for (let i = 0; i < berryHits.length; i++) {
          const hitObj = berryHits[i].object;
          if (!hitObj.userData.isBerryHitbox && !this.isEffectivelyVisible(hitObj)) continue;

          const berryEl = this.findOwnerEntity(hitObj, 'glow-berry-entity');
          if (berryEl) {
            this.spawnTapRipple(clientX, clientY, '#ffe66d');
            this.toggleBerryState(berryEl);
            return;
          }
        }
      }

      // PRIORITY 2: Powered-Up QR Stair Website CTA (Synchronous inside user tap gesture)
      if (window.StairCta && typeof window.StairCta.isActive === 'function' && window.StairCta.isActive()) {
        const ctaTargets = window.StairCta.getHitTargets();
        if (ctaTargets && ctaTargets.length > 0) {
          const payloadEl = document.getElementById('target-payload');
          if (payloadEl && payloadEl.object3D) {
            payloadEl.object3D.updateMatrixWorld(true);
          }
          const ctaHits = this.raycaster.intersectObjects(ctaTargets, false);
          if (ctaHits.length > 0) {
            this.spawnTapRipple(clientX, clientY, '#fff3a1');
            window.StairCta.openUrl();
            return;
          }
        }
      }

      // PRIORITY 3: Direct hit on actual visible vine meshes
      const vineNodes = this.el.querySelectorAll('.ceiling-vine-target');
      if (vineNodes.length === 0) return;

      const realVineMeshes = [];
      const vineHitboxMeshes = [];

      vineNodes.forEach((el) => {
        if (!el.object3D || !el.object3D.visible) return;
        el.object3D.traverse((node) => {
          if (!node.isMesh) return;
          if (node.userData.isVineHitbox) {
            vineHitboxMeshes.push(node);
          } else {
            realVineMeshes.push(node);
          }
        });
      });

      const directHits = this.raycaster.intersectObjects(realVineMeshes, false);
      if (directHits.length > 0) {
        for (let i = 0; i < directHits.length; i++) {
          const tappedVineEl = this.findOwnerEntity(directHits[i].object, 'ceiling-vine-target');
          if (tappedVineEl) {
            this.trySpawnBerryOnVine(tappedVineEl, clientX, clientY);
            return;
          }
        }
      }

      // PRIORITY 4A: Tap assist directly on a pulsing available vine tip bud
      const M = window.FairyKit.getMeterScale();
      const tipAssistVine = this.findClosestTappedTipCue(M);
      if (tipAssistVine) {
        this.trySpawnBerryOnVine(tipAssistVine, clientX, clientY);
        return;
      }

      // PRIORITY 4B: Fallback to tight invisible vine hitboxes
      const boxHits = this.raycaster.intersectObjects(vineHitboxMeshes, false);
      if (boxHits.length > 0) {
        for (let i = 0; i < boxHits.length; i++) {
          const tappedVineEl = this.findOwnerEntity(boxHits[i].object, 'ceiling-vine-target');
          if (tappedVineEl) {
            this.trySpawnBerryOnVine(tappedVineEl, clientX, clientY);
            return;
          }
        }
      }

      this.spawnTapRipple(clientX, clientY, 'rgba(255, 255, 255, 0.45)');
    },

    findClosestTappedTipCue: function (meterScale) {
      if (this.vineCues.length === 0) return null;

      const rayOrigin = this.raycaster.ray.origin;
      const rayDir = this.raycaster.ray.direction;
      const containerMatrix = this.el.object3D.matrixWorld;
      const tapRadiusSq = Math.pow((C.cueTipTapRadius ?? 0.90) * meterScale, 2);

      let bestVine = null;
      let bestForwardDist = Infinity;

      for (let i = 0; i < this.vineCues.length; i++) {
        const cue = this.vineCues[i];
        if (cue.targetVis <= 0) continue;

        this.tempWorldTip.copy(cue.tipLocal).applyMatrix4(containerMatrix);
        this.tempToTip.copy(this.tempWorldTip).sub(rayOrigin);

        const forwardDist = this.tempToTip.dot(rayDir);
        if (forwardDist <= 0.05) continue;

        const perpDistSq = this.tempToTip.lengthSq() - (forwardDist * forwardDist);
        if (perpDistSq <= tapRadiusSq && forwardDist < bestForwardDist) {
          bestForwardDist = forwardDist;
          bestVine = cue.vineEl;
        }
      }

      return bestVine;
    },

    isEffectivelyVisible: function (obj) {
      let curr = obj;
      while (curr) {
        if (curr.visible === false) return false;
        curr = curr.parent;
      }
      return true;
    },

    findOwnerEntity: function (threeObj, className) {
      let curr = threeObj;
      while (curr) {
        if (curr.el && curr.el.classList && curr.el.classList.contains(className)) {
          return curr.el;
        }
        curr = curr.parent;
      }
      return null;
    },

    // =========================================================================
    // CONFIGURABLE NEIGHBOR LOCKOUT LOGIC
    // =========================================================================
    isGridCellBlocked: function (col, row) {
      const range = C.exclusionCellRange ?? 0;
      if (range < 0) return false;
      return this.blockedGridCells.has(`${col},${row}`);
    },

    isWithinBerryRadius: function (tipLocal) {
      const radiusM = C.neighborLockoutRadiusMeters || 0;
      if (radiusM <= 0 || !tipLocal || this.spawnedBerryTips.length === 0) {
        return false;
      }

      const M = window.FairyKit.getMeterScale();
      const radiusSq = Math.pow(radiusM * M, 2);

      for (let i = 0; i < this.spawnedBerryTips.length; i++) {
        const existingTip = this.spawnedBerryTips[i];
        const dx = tipLocal.x - existingTip.x;
        const dz = tipLocal.z - existingTip.z;
        if ((dx * dx + dz * dz) <= radiusSq) {
          return true;
        }
      }
      return false;
    },

    isVineLockedOut: function (col, row, tipLocal) {
      return this.isGridCellBlocked(col, row) || this.isWithinBerryRadius(tipLocal);
    },

    lockGridCellAndNeighbors: function (col, row, rawTipLocal) {
      const range = C.exclusionCellRange ?? 0;
      if (range >= 0) {
        const r = Math.floor(range);
        for (let dRow = -r; dRow <= r; dRow++) {
          for (let dCol = -r; dCol <= r; dCol++) {
            this.blockedGridCells.add(`${col + dCol},${row + dRow}`);
          }
        }
      }

      if (rawTipLocal) {
        this.spawnedBerryTips.push(rawTipLocal.clone());
      }
    },

    getFinalVineScale: function (vineEl) {
      const fromDataset = parseFloat(vineEl.dataset.targetScale);
      if (!Number.isNaN(fromDataset) && fromDataset > 0) return fromDataset;

      const anim = vineEl.getAttribute('animation__sprout');
      if (anim && anim.to) {
        const firstVal = parseFloat(String(anim.to).trim().split(/\s+/)[0]);
        if (!Number.isNaN(firstVal) && firstVal > 0) return firstVal;
      }

      return vineEl.object3D.scale.x || 1.0;
    },

    computeExactContainerTip: function (vineEl) {
      const finalScale = this.getFinalVineScale(vineEl);
      const savedScale = vineEl.object3D.scale.clone();

      vineEl.object3D.scale.set(finalScale, finalScale, finalScale);
      vineEl.object3D.updateMatrix();
      vineEl.object3D.updateMatrixWorld(true);

      const invContainer = new THREE.Matrix4().copy(this.el.object3D.matrixWorld).invert();
      const toContainer = new THREE.Matrix4();
      const vertex = new THREE.Vector3();

      const meshEntries = [];
      let minY = Infinity;
      let maxY = -Infinity;

      vineEl.object3D.traverse((node) => {
        if (node.isMesh && node.geometry && node.geometry.attributes && node.geometry.attributes.position && !node.userData.isVineHitbox) {
          toContainer.multiplyMatrices(invContainer, node.matrixWorld);
          const posAttr = node.geometry.attributes.position;
          meshEntries.push({ posAttr, matrix: toContainer.clone() });

          for (let i = 0; i < posAttr.count; i++) {
            vertex.fromBufferAttribute(posAttr, i).applyMatrix4(toContainer);
            if (vertex.y < minY) minY = vertex.y;
            if (vertex.y > maxY) maxY = vertex.y;
          }
        }
      });

      vineEl.object3D.scale.copy(savedScale);
      vineEl.object3D.updateMatrix();
      vineEl.object3D.updateMatrixWorld(true);

      if (meshEntries.length === 0 || !Number.isFinite(minY)) {
        return vineEl.object3D.position.clone();
      }

      const spanY = Math.max(maxY - minY, 0.001);
      const tipThreshold = minY + (spanY * 0.05);
      let sumX = 0;
      let sumZ = 0;
      let count = 0;

      for (let mIdx = 0; mIdx < meshEntries.length; mIdx++) {
        const entry = meshEntries[mIdx];
        for (let i = 0; i < entry.posAttr.count; i++) {
          vertex.fromBufferAttribute(entry.posAttr, i).applyMatrix4(entry.matrix);
          if (vertex.y <= tipThreshold) {
            sumX += vertex.x;
            sumZ += vertex.z;
            count++;
          }
        }
      }

      if (count > 0) {
        return new THREE.Vector3(sumX / count, minY, sumZ / count);
      }
      return vineEl.object3D.position.clone();
    },

    trySpawnBerryOnVine: function (vineEl, clientX, clientY) {
      if (vineEl.dataset.hasBerry === 'true') {
        this.spawnTapRipple(clientX, clientY, '#ffd86b');
        return;
      }

      const col = parseInt(vineEl.dataset.gridCol, 10);
      const row = parseInt(vineEl.dataset.gridRow, 10);
      if (Number.isNaN(col) || Number.isNaN(row)) return;

      const rawTipLocal = vineEl._containerTipPos
        ? vineEl._containerTipPos.clone()
        : this.computeExactContainerTip(vineEl);

      if (this.isVineLockedOut(col, row, rawTipLocal)) {
        this.spawnTapRipple(clientX, clientY, '#ff6b6b');
        return;
      }

      this.lockGridCellAndNeighbors(col, row, rawTipLocal);
      vineEl.dataset.hasBerry = 'true';
      this.refreshAvailableCueStates();

      const M = window.FairyKit.getMeterScale();
      const cfg = window.BerryBuilder.config;

      const spawnLocalPos = rawTipLocal.clone();
      spawnLocalPos.x += (cfg.berryOffsetX || 0) * M;
      spawnLocalPos.y += (cfg.berryOffsetY || 0) * M;
      spawnLocalPos.z += (cfg.berryOffsetZ || 0) * M;

      this.spawnTapRipple(clientX, clientY, '#6effa8');
      this.spawnBerryAt(spawnLocalPos, col, row, M);
    },

    // =========================================================================
    // SPAWN PROCEDURAL BERRY AT VINE BOTTOM TIP (Calls window.BerryBuilder)
    // =========================================================================
    spawnBerryAt: function (localPos, col, row, meterScale) {
      const cfg = window.BerryBuilder.config;

      const berryEl = document.createElement('a-entity');
      berryEl.classList.add('glow-berry-entity');
      berryEl.dataset.gridCol = String(col);
      berryEl.dataset.gridRow = String(row);
      berryEl.dataset.isOpen = 'false';

      const rotX = cfg.berryRotationX || 0;
      const rotY = cfg.berryRandomizeY
        ? ((cfg.berryRotationY || 0) + Math.random() * 360)
        : (cfg.berryRotationY || 0);
      const rotZ = cfg.berryRotationZ || 0;

      berryEl.setAttribute('position', `${localPos.x} ${localPos.y} ${localPos.z}`);
      berryEl.setAttribute('rotation', `${rotX} ${rotY} ${rotZ}`);
      berryEl.setAttribute('scale', '0 0 0');

      const baseScale = cfg.berryScale || 1.0;
      const finalScaleX = Math.max(baseScale * (cfg.berryScaleX || 1.0) * meterScale, 0.0001);
      const finalScaleY = Math.max(baseScale * (cfg.berryScaleY || 1.0) * meterScale, 0.0001);
      const finalScaleZ = Math.max(baseScale * (cfg.berryScaleZ || 1.0) * meterScale, 0.0001);

      berryEl.dataset.targetScaleX = String(finalScaleX);
      berryEl.dataset.targetScaleY = String(finalScaleY);
      berryEl.dataset.targetScaleZ = String(finalScaleZ);

      const closedGroup = window.BerryBuilder.buildClosedBerry();
      const openGroup   = window.BerryBuilder.buildOpenedBerry();

      closedGroup.visible = true;
      openGroup.visible   = false;

      berryEl.object3D.add(closedGroup);
      berryEl.object3D.add(openGroup);

      berryEl._berryState = {
        closedGroup: closedGroup,
        openGroup:   openGroup
      };

      const hitboxRadiusWorld = (C.berryHitboxRadius ?? 0.85) * meterScale;
      const hitGeo = new THREE.SphereGeometry(1.0, 8, 8);
      const hitMat = new THREE.MeshBasicMaterial({
        colorWrite:  false,
        depthWrite:  false,
        depthTest:   false,
        transparent: false,
        side:        THREE.DoubleSide
      });
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.name = 'glow-berry-tap-hitbox';
      hitMesh.position.set(0, -(cfg.stemHeight + cfg.closedPodHeight * 0.8), 0);
      hitMesh.scale.set(
        hitboxRadiusWorld / finalScaleX,
        hitboxRadiusWorld / finalScaleY,
        hitboxRadiusWorld / finalScaleZ
      );
      hitMesh.userData.isBerryHitbox = true;
      hitMesh.renderOrder = cfg.opaqueRenderOrder || ORDERS.opaqueWorld;
      berryEl.object3D.add(hitMesh);

      berryEl.setAttribute('animation__spawn', {
        property: 'scale',
        from:     '0 0 0',
        to:       `${finalScaleX} ${finalScaleY} ${finalScaleZ}`,
        dur:      600,
        easing:   'easeOutBack'
      });

      this.el.appendChild(berryEl);
      this.spawnedBerries.push(berryEl);

      this.logDebug(`Spawned Closed Berry in grid (${col}, ${row})`);
      return berryEl;
    },

    applyBerryVisualState: function (berryEl, isOpen) {
      const state = berryEl._berryState;
      if (!state) return;

      state.closedGroup.visible = !isOpen;
      state.openGroup.visible   = isOpen;
      berryEl.dataset.isOpen    = isOpen ? 'true' : 'false';
    },

    toggleBerryState: function (berryEl) {
      const currentlyOpen = berryEl.dataset.isOpen === 'true';
      if (currentlyOpen && !C.allowReclose) return;

      const nextOpen = !currentlyOpen;
      this.applyBerryVisualState(berryEl, nextOpen);

      const M = window.FairyKit.getMeterScale();
      const cfg = window.BerryBuilder.config;
      const sx = parseFloat(berryEl.dataset.targetScaleX) || (cfg.berryScale * cfg.berryScaleX * M);
      const sy = parseFloat(berryEl.dataset.targetScaleY) || (cfg.berryScale * cfg.berryScaleY * M);
      const sz = parseFloat(berryEl.dataset.targetScaleZ) || (cfg.berryScale * cfg.berryScaleZ * M);

      berryEl.removeAttribute('animation__pop');
      berryEl.setAttribute('animation__pop', {
        property: 'scale',
        from:     `${sx * 0.72} ${sy * 0.72} ${sz * 0.72}`,
        to:       `${sx} ${sy} ${sz}`,
        dur:      380,
        easing:   'easeOutBack'
      });

      if (nextOpen) {
        const burstOrigin = berryEl.object3D.position.clone();
        burstOrigin.y -= (cfg.coreOffsetY || 0.40) * sy;

        const hasFairy = this.rollBerryHasFairy('normal', false);
        berryEl.dataset.hasFairy = hasFairy ? 'true' : 'false';

        if (!hasFairy) {
          // Empty berry (40%): open petals + play golden sprinkles directly.
          // Do NOT emit 'berry-opened' / 'glow-berry-opened' so no fairy spawns,
          // no overlay/tint/fact triggers, and no tap lock is ever set.
          const emptyMult = (typeof SPAWN_CFG.emptyBerrySprinkleMultiplier === 'number')
            ? SPAWN_CFG.emptyBerrySprinkleMultiplier
            : 1.0;
          this.emitSprinklesDirectly(burstOrigin, M, emptyMult);
          return;
        }

        // Fairy berry (1st guaranteed / 60% after): normal sprinkles + berry-fairy.js + overlay flow
        this.el.object3D.updateMatrixWorld(true);
        const worldOrigin = burstOrigin.clone().applyMatrix4(this.el.object3D.matrixWorld);

        const openDetail = {
          position:      burstOrigin,
          worldPosition: worldOrigin,
          meterScale:    M,
          berryEl:       berryEl,
          hasFairy:      true
        };

        if (this.el.components && this.el.components['berry-particle-manager']) {
          this.el.emit('berry-opened', openDetail, false);
        } else if (window.BerryParticles && typeof window.BerryParticles.spawnAt === 'function') {
          window.BerryParticles.spawnAt(burstOrigin, M);
        }

        window.dispatchEvent(new CustomEvent('glow-berry-opened', { detail: openDetail }));
      }
    }
  });
})();