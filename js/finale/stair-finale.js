(function () {
  const ROOT_CFG = window.JungleConfig || {};
  const C        = ROOT_CFG.stairFinale || { enabled: true };
  const V        = ROOT_CFG.fairyVisuals || {};
  const ORDERS   = (ROOT_CFG.theme && ROOT_CFG.theme.renderOrder)
    ? ROOT_CFG.theme.renderOrder
    : { opaqueWorld: 20, translucentWorld: 21 };

  function fmtVec3(v) {
    return `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;
  }

  AFRAME.registerComponent('stair-finale-cta', {
    init: function () {
      if (!C.enabled) return;

      this.finaleTriggered = false;
      // Phases: 'idle' | 'swarm' | 'active' | 'staggered-converge' | 'complete'
      this.finalePhase = 'idle';
      this.swarmElapsed = 0;
      this.startTimerId = null;

      this.activeCirclerSlot = 0;
      this.circlerSwitchElapsed = 0;

      // Dedicated root-level world layer (independent of camera transform)
      this.sceneRoot = this.el.sceneEl.object3D;
      this.finaleLayer = new THREE.Group();
      this.finaleLayer.name = 'stair-finale-fairy-layer';
      this.sceneRoot.add(this.finaleLayer);

      if (window.StairCtaVisuals) {
        window.StairCtaVisuals.attachSparkleLayer(this.finaleLayer);
      }

      this.finaleFairies = [];
      this.companionFairies = [];
      this.openerFairies = [];
      this.waitingFairyCount = 0;
      this.finaleOpenedFlowersCount = 0;
      this.claimedTargets = new Set();
      this.unspawnedVinesOpenedCount = 0;
      this.mergedCount = 0;
      this.totalToMerge = 0;
      this.nextFairyUid = 0;

      // Reusable live camera pose & scratch vectors (zero per-frame allocations)
      this.camPose = {
        pos:     new THREE.Vector3(),
        quat:    new THREE.Quaternion(),
        right:   new THREE.Vector3(),
        up:      new THREE.Vector3(),
        forward: new THREE.Vector3()
      };
      this.tmpAnchorPos = new THREE.Vector3();
      this.tmpTargetPos = new THREE.Vector3();
      this.tmpStairPos = new THREE.Vector3();
      this.tmpStairInfo = { stairLogoFound: false, source: 'none' };
      this.tmpToTarget = new THREE.Vector3();
      this.tmpToCam = new THREE.Vector3();
      this.tmpClosestPt = new THREE.Vector3();
      this.tmpFromCam = new THREE.Vector3();
      this.tmpAccel = new THREE.Vector3();
      this.tmpPrevPos = new THREE.Vector3();
      this.tmpVel = new THREE.Vector3();
      this.tmpSide = new THREE.Vector3();
      this.tmpWorldUp = new THREE.Vector3(0, 1, 0);
      this.tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
      this.tmpLookMat = new THREE.Matrix4();
      this.tmpTargetQuat = new THREE.Quaternion();

      // Expose global StairCta API for glow-berry.js's synchronous tap raycaster & DevTools testing
      window.StairCta = {
        config:        C,
        isActive:      () => Boolean(window.StairCtaVisuals && window.StairCtaVisuals.isActive()),
        getHitTargets: () => window.StairCtaVisuals ? window.StairCtaVisuals.getHitTargets() : [],
        openUrl:       () => { if (window.StairCtaVisuals) window.StairCtaVisuals.openUrl(); },
        triggerFinale: () => this.handleCollectionComplete(),
        activateNow:   () => {
          if (window.StairCtaVisuals) {
            window.StairCtaVisuals.setTargetPower(1.0);
            window.StairCtaVisuals.setGrowthProgress(1.0);
            window.StairCtaVisuals.activate();
          }
        }
      };

      this.onCollectionComplete = this.handleCollectionComplete.bind(this);
      window.addEventListener('fairy-collection-complete', this.onCollectionComplete);

      if (C.debugLogs) {
        console.log('🌟 Stair Finale CTA armed — waiting for 5/5 fairy-collection-complete.');
      }
    },

    remove: function () {
      window.removeEventListener('fairy-collection-complete', this.onCollectionComplete);
      clearTimeout(this.startTimerId);
      if (window.StairCtaVisuals) window.StairCtaVisuals.disposeAll();
      this.detachAllFairies();
      if (window.StairCta) delete window.StairCta;
    },

    unregisterFinaleFairyAudio: function (f) {
      if (!f || !f.audioId) return;
      if (window.FairyAudio && typeof window.FairyAudio.unregisterFairyForAudio === 'function') {
        window.FairyAudio.unregisterFairyForAudio(f.audioId);
      }
      f.audioId = null;
    },

    // =========================================================================
    // 1. FINALE FAIRY FACTORY (Reuses Shared window.FairyKit Rig & Animations)
    // =========================================================================
    createFinaleFairy: function (role) {
      const uid = this.nextFairyUid++;
      const audioId = `finale-fairy-${role}-${uid}`;
      const rig = window.FairyKit.createFairyRig({
        name:                   `stair-finale-fairy-${role}-${uid}`,
        visible:                true,
        userDataFlag:           'isFinaleFairy',
        haloEnabled:            Boolean(V.haloEnabled),
        opaqueRenderOrder:      ORDERS.opaqueWorld,
        translucentRenderOrder: ORDERS.translucentWorld
      });

      this.finaleLayer.add(rig.root);

      if (window.FairyAudio && typeof window.FairyAudio.registerFairyForAudio === 'function') {
        window.FairyAudio.registerFairyForAudio(audioId, rig.root, {
          type:     '3d',
          category: 'world',
          visible:  true
        });
      }

      return Object.assign(rig, {
        uid:                uid,
        audioId:            audioId,
        role:               role, // 'opener' | 'companion' | 'waiting'
        active:             true,

        velocity:           new THREE.Vector3(),
        wingPhase:          Math.random() * Math.PI * 2,
        swarmAngle:         Math.random() * Math.PI * 2,
        swarmPhase:         Math.random() * Math.PI * 2,
        currentScaleMult:   1.0,

        companionSlotIdx:   0,
        hoverAngle:         Math.random() * Math.PI * 2,
        circlerAngle:       0,
        circlerDir:         Math.random() < 0.5 ? 1 : -1,

        openerState:        'seeking-berry',
        currentTargetEl:    null,
        currentTargetType:  null,
        legStartPos:        new THREE.Vector3(),
        legElapsed:         0,
        legDuration:        1.0,
        pauseElapsed:       0,

        emergePos:          new THREE.Vector3(),
        waitPos:            new THREE.Vector3(),
        baseYawRad:         0,
        lookStartSide:      Math.random() < 0.5 ? -1 : 1,
        dropElapsed:        0,
        waitElapsed:        0,

        convergeState:      'none', // 'none' | 'waiting-launch' | 'flying' | 'merged'
        launchDelaySec:     0,
        launchTimerElapsed: 0,
        convergeStartPos:   new THREE.Vector3(),
        convergeArcVec:     new THREE.Vector3(),
        convergeStartScale: 1.0,
        convergeElapsed:    0,
        convergeDuration:   1.5,
        avoidSideSign:      (uid % 2 === 0 ? 1 : -1)
      });
    },

    applyFairyMetricScales: function (f, M, scaleMult) {
      const rCore = Math.max(0.01, Number(C.fairyBaseRadius) || 0.055) * M * scaleMult;
      window.FairyKit.applyFairyDimensions(f, {
        coreRadiusScene:  rCore,
        haloRadiusScene:  rCore * (Number(C.haloRadiusMultiplier) || 2.05),
        wingWidthScene:   rCore * (Number(C.wingWidthMultiplier) || 2.20),
        wingHeightScene:  rCore * (Number(C.wingHeightMultiplier) || 1.42),
        haloEnabled:      Boolean(V.haloEnabled),
        wingPivotZFactor: -0.22
      });
    },

    animateFairyWings: function (f, dt, tSec, M, scaleMult, speedMultiplier) {
      const spdMult = (typeof speedMultiplier === 'number' && speedMultiplier > 0) ? speedMultiplier : 1.0;
      const baseHalo = Math.max(0.01, Number(C.fairyBaseRadius) || 0.055)
        * M * scaleMult * (Number(C.haloRadiusMultiplier) || 2.05);

      window.FairyKit.animateWingsAndHalo(f, f, dt, tSec, {
        flapSpeed:           (Number(V.wingFlapSpeed) || 34.0) * spdMult,
        flapAmpRad:          THREE.MathUtils.degToRad(Number(V.wingFlapAngleDeg) || 44.0),
        restYawRad:          0.34,
        baseHaloRadiusScene: baseHalo,
        pulsePhase:          f.swarmPhase,
        pulseFreq:           10.5,
        pulseAmp:            0.22
      });
    },

    // =========================================================================
    // 2. FINALE TRIGGER (5/5 -> DISMISS HUD FAIRIES -> 5-FAIRY 3D SWARM)
    // =========================================================================
    handleCollectionComplete: function () {
      if (!C.enabled || this.finaleTriggered) return;
      this.finaleTriggered = true;

      const delayMs = Math.max(0, Math.round((Number(C.startDelayAfterOverlaySec) || 0.75) * 1000));
      if (C.debugLogs) {
        console.log(`🌟 5/5 Fairies collected! Starting Stair Power-Up Finale in ${delayMs}ms...`);
      }

      this.startTimerId = setTimeout(() => {
        this.startTimerId = null;
        this.beginFinaleSequence();
      }, delayMs);
    },

    beginFinaleSequence: function () {
      if (window.FairyProgress && typeof window.FairyProgress.dismissPerchedFairies === 'function') {
        window.FairyProgress.dismissPerchedFairies(C.hudFadeOutSec, C.keepCounterVisibleDuringFinale);
      } else {
        window.dispatchEvent(new CustomEvent('finale-dismiss-hud-fairies', {
          detail: {
            fadeOutSec:         C.hudFadeOutSec,
            keepCounterVisible: C.keepCounterVisibleDuringFinale
          }
        }));
      }

      if (C.ctaUnlockTiming === 'on-finale-start' && window.StairCtaVisuals) {
        window.StairCtaVisuals.setTargetPower(0.35);
        window.StairCtaVisuals.activate();
      }

      const FK = window.FairyKit;
      const M = FK.getMeterScale();
      const hasCam = FK.getLiveCameraPose(this.el.sceneEl, this.camPose);
      const distScene = Math.max(0.4, Number(C.cameraAnchorDistance) || 1.35) * M;
      const orbitR = Math.max(0.05, Number(C.swarmOrbitRadius) || 0.34) * M;

      if (hasCam) {
        this.tmpAnchorPos.copy(this.camPose.pos).addScaledVector(this.camPose.forward, distScene);
      } else {
        this.tmpAnchorPos.set(0, 1.6, -distScene);
        this.camPose.right.set(1, 0, 0);
        this.camPose.up.set(0, 1, 0);
      }

      const openersTotal = Math.max(0, Math.round(Number(C.ceilingOpenerCount) || 2));
      const companionsTotal = Math.max(0, Math.round(Number(C.companionCount) || 3));
      const totalFairies = openersTotal + companionsTotal;

      this.finaleFairies = [];
      this.companionFairies = [];
      this.openerFairies = [];
      this.waitingFairyCount = 0;
      this.finaleOpenedFlowersCount = 0;
      this.claimedTargets.clear();
      this.unspawnedVinesOpenedCount = 0;

      for (let i = 0; i < totalFairies; i++) {
        const role = i < openersTotal ? 'opener' : 'companion';
        const f = this.createFinaleFairy(role);
        f.swarmAngle = (i / Math.max(1, totalFairies)) * Math.PI * 2;

        if (role === 'companion') {
          f.companionSlotIdx = this.companionFairies.length;
          this.companionFairies.push(f);
        } else {
          this.openerFairies.push(f);
        }

        f.root.position.copy(this.tmpAnchorPos)
          .addScaledVector(this.camPose.right, Math.cos(f.swarmAngle) * orbitR)
          .addScaledVector(this.camPose.up, Math.sin(f.swarmAngle) * orbitR * 0.65);

        f.currentScaleMult = 0.05;
        this.applyFairyMetricScales(f, M, f.currentScaleMult);
        this.finaleFairies.push(f);
      }

      this.activeCirclerSlot = this.companionFairies.length > 0
        ? Math.floor(Math.random() * this.companionFairies.length)
        : -1;
      this.circlerSwitchElapsed = 0;

      this.swarmElapsed = 0;
      this.finalePhase = 'swarm';
    },

    // =========================================================================
    // 3. CEILING OPENER TARGETING & WAITING FAIRY SPAWNING (100% IN FINALE)
    // =========================================================================
    hasRemainingUnopenedFlowers: function () {
      const mgr = window.GlowBerryManager;
      if (!mgr) return false;

      if (typeof mgr.getClosedBerries === 'function' && mgr.getClosedBerries().length > 0) {
        return true;
      }

      if (C.openUnspawnedVineTips
        && this.unspawnedVinesOpenedCount < (Number(C.maxUnspawnedVinesToOpen) || 10)
        && typeof mgr.getAvailableEmptyVines === 'function'
        && mgr.getAvailableEmptyVines().length > 0) {
        return true;
      }

      return false;
    },

    getFlowerCountForStaggerThreshold: function () {
      if (C.countModeForThreshold === 'total-opened-berries') {
        const openedNodes = this.el
          ? this.el.querySelectorAll('.glow-berry-entity[data-is-open="true"]')
          : [];
        return openedNodes.length;
      }
      return this.finaleOpenedFlowersCount;
    },

    assignNextCeilingTarget: function (f, M) {
      f.currentTargetEl = null;
      f.currentTargetType = null;

      const mgr = window.GlowBerryManager;
      let bestEl = null;
      let bestDistSq = Infinity;
      let bestType = null;

      if (mgr && typeof mgr.getClosedBerries === 'function') {
        const closedBerries = mgr.getClosedBerries();
        for (let i = 0; i < closedBerries.length; i++) {
          const berryEl = closedBerries[i];
          if (!berryEl || this.claimedTargets.has(berryEl) || berryEl.dataset.isOpen === 'true') continue;
          if (mgr.getBerryWorldPosition(berryEl, this.tmpTargetPos)) {
            const dSq = f.root.position.distanceToSquared(this.tmpTargetPos);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestEl = berryEl;
              bestType = 'berry';
            }
          }
        }
      }

      if (!bestEl && C.openUnspawnedVineTips
        && this.unspawnedVinesOpenedCount < (Number(C.maxUnspawnedVinesToOpen) || 10)
        && mgr && typeof mgr.getAvailableEmptyVines === 'function') {
        const emptyVines = mgr.getAvailableEmptyVines();
        for (let i = 0; i < emptyVines.length; i++) {
          const vineEl = emptyVines[i];
          if (!vineEl || this.claimedTargets.has(vineEl) || vineEl.dataset.hasBerry === 'true') continue;
          if (mgr.getVineTipWorldPosition(vineEl, this.tmpTargetPos)) {
            const dSq = f.root.position.distanceToSquared(this.tmpTargetPos);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestEl = vineEl;
              bestType = 'vine';
            }
          }
        }
      }

      if (bestEl) {
        this.claimedTargets.add(bestEl);
        f.currentTargetEl = bestEl;
        f.currentTargetType = bestType;
        f.openerState = 'seeking-berry';
        f.legStartPos.copy(f.root.position);
        f.legElapsed = 0;

        const distMeters = Math.sqrt(bestDistSq) / M;
        const speed = Math.max(1.0, Number(C.openerFlightSpeed) || 14.0);
        const maxDur = Math.max(0.35, Number(C.openerMaxLegDurationSec) || 1.45);
        f.legDuration = Math.max(0.30, Math.min(maxDur, distMeters / speed));
        return true;
      }

      f.openerState = 'opener-waiting';
      f.waitPos.copy(f.root.position);
      f.waitElapsed = 0;
      f.baseYawRad = Math.atan2(
        this.camPose.pos.x - f.waitPos.x,
        this.camPose.pos.z - f.waitPos.z
      );
      return false;
    },

    spawnWaitingFairyAtFlower: function (flowerWorldPos, M) {
      if (!C.spawnWaitingFairiesOnFinaleOpen) return;
      const cap = Math.max(0, Math.round(Number(C.maxNewWaitingFairies) || 30));
      if (this.waitingFairyCount >= cap) return;

      const f = this.createFinaleFairy('waiting');
      this.waitingFairyCount++;

      const belowOffsetY = (Number(C.waitingFairyOffsetBelowY) || 0.35) * M;
      f.emergePos.copy(flowerWorldPos);
      f.waitPos.copy(flowerWorldPos);
      f.waitPos.y -= belowOffsetY;

      f.root.position.copy(f.emergePos);
      f.dropElapsed = 0;
      f.waitElapsed = 0;
      f.baseYawRad = Math.atan2(
        this.camPose.pos.x - f.waitPos.x,
        this.camPose.pos.z - f.waitPos.z
      );
      this.tmpEuler.set(0, f.baseYawRad, 0, 'YXZ');
      f.root.quaternion.setFromEuler(this.tmpEuler);

      f.currentScaleMult = 0.1;
      this.applyFairyMetricScales(f, M, f.currentScaleMult);
      this.finaleFairies.push(f);
    },

    // =========================================================================
    // 4. WORLD-SPACE STEERING & ROTATING PLAYER-CIRCLER (SAFE HANDOFF)
    // =========================================================================
    getRemainingScreenCompanions: function () {
      const remaining = [];
      for (let i = 0; i < this.companionFairies.length; i++) {
        const f = this.companionFairies[i];
        if (f && f.active && f.convergeState !== 'flying' && f.convergeState !== 'merged') {
          remaining.push(f);
        }
      }
      return remaining;
    },

    assignCirclerFairy: function (fairy) {
      if (!fairy) {
        this.activeCirclerSlot = -1;
        return;
      }
      this.activeCirclerSlot = fairy.companionSlotIdx;
      this.circlerSwitchElapsed = 0;
      fairy.circlerAngle = Math.atan2(
        fairy.root.position.z - this.camPose.pos.z,
        fairy.root.position.x - this.camPose.pos.x
      );
      fairy.circlerDir = Math.random() < 0.5 ? 1 : -1;
    },

    switchPlayerCircler: function () {
      const remaining = this.getRemainingScreenCompanions();
      if (remaining.length === 0) {
        this.activeCirclerSlot = -1;
        return;
      }
      if (remaining.length === 1) {
        if (this.activeCirclerSlot !== remaining[0].companionSlotIdx) {
          this.assignCirclerFairy(remaining[0]);
        }
        return;
      }

      let chosen = null;
      if (C.circlerOrder === 'sequential') {
        const currPos = remaining.findIndex((f) => f.companionSlotIdx === this.activeCirclerSlot);
        chosen = remaining[(currPos + 1) % remaining.length];
      } else {
        const others = remaining.filter((f) => f.companionSlotIdx !== this.activeCirclerSlot);
        chosen = others.length > 0
          ? others[Math.floor(Math.random() * others.length)]
          : remaining[0];
      }

      this.assignCirclerFairy(chosen);
    },

    handoffCirclerFromDepartedFairy: function (departedFairy) {
      if (!C.circlerEnabled || departedFairy.companionSlotIdx !== this.activeCirclerSlot) return;

      const remaining = this.getRemainingScreenCompanions();
      if (remaining.length === 0) {
        this.activeCirclerSlot = -1;
        return;
      }

      const nextCircler = (C.circlerOrder === 'sequential')
        ? remaining[0]
        : remaining[Math.floor(Math.random() * remaining.length)];

      this.assignCirclerFairy(nextCircler);
    },

    updateCompanionWorldSteering: function (f, dt, tSec, M, isCircler) {
      const maxSpeedScene = Math.max(0.5, Number(C.companionReturnMaxSpeed) || 4.2) * M;
      const steerForce    = Math.max(1.0, Number(C.companionSteeringForce) || 16.0);
      const damping       = Math.max(0.5, Number(C.companionDamping) || 4.2);
      const compScale     = Math.max(0.2, Number(C.companionScale) || 0.88);
      const turnLerp      = Math.max(1.0, Number(C.companionTurnLerpSpeed) || 7.5);

      if (isCircler) {
        f.circlerAngle += dt * (Number(C.circlerOrbitSpeed) || 1.55) * f.circlerDir;
        const waveR = Math.sin(tSec * 1.6 + f.swarmPhase) * (Number(C.circlerRadiusWaveAmp) || 0.44);
        const radius = Math.max(0.35, (Number(C.circlerOrbitRadius) || 1.65) + waveR) * M;
        const heightY = ((Number(C.circlerHeightOffset) || 0.06) + Math.sin(tSec * 2.1 + f.swarmPhase) * 0.14) * M;

        this.tmpTargetPos.set(
          this.camPose.pos.x + Math.cos(f.circlerAngle) * radius,
          this.camPose.pos.y + heightY,
          this.camPose.pos.z + Math.sin(f.circlerAngle) * radius
        );
      } else {
        const anchors = Array.isArray(C.companionAnchorOffsets) ? C.companionAnchorOffsets : [];
        const off = anchors[f.companionSlotIdx] || { x: 0.24, y: 0.18, z: 0 };
        const baseDist = Math.max(0.45, Number(C.companionDistance) || 1.15) * M;
        const hoverR = Math.max(0, Number(C.companionHoverRadius) || 0.055) * M;
        const hoverSpd = Number(C.companionHoverSpeed) || 1.9;

        f.hoverAngle += dt * hoverSpd * (f.companionSlotIdx % 2 === 0 ? 1.0 : -0.9);
        const hX = Math.cos(f.hoverAngle) * hoverR;
        const hY = Math.sin(f.hoverAngle * 1.35 + f.swarmPhase) * hoverR;

        this.tmpTargetPos.copy(this.camPose.pos)
          .addScaledVector(this.camPose.forward, baseDist - (off.z || 0) * M)
          .addScaledVector(this.camPose.right, (off.x || 0) * M + hX)
          .addScaledVector(this.camPose.up, (off.y || 0) * M + hY);
      }

      this.tmpToTarget.copy(this.tmpTargetPos).sub(f.root.position);
      const effectiveForce = isCircler ? steerForce * 1.15 : steerForce;
      this.tmpAccel.copy(this.tmpToTarget).multiplyScalar(effectiveForce);

      f.velocity.addScaledVector(this.tmpAccel, dt);
      f.velocity.multiplyScalar(Math.exp(-damping * dt));

      const speedCap = isCircler ? maxSpeedScene * 1.25 : maxSpeedScene;
      const curSpeed = f.velocity.length();
      if (curSpeed > speedCap) {
        f.velocity.multiplyScalar(speedCap / curSpeed);
      }

      f.root.position.addScaledVector(f.velocity, dt);

      f.currentScaleMult += (compScale - f.currentScaleMult) * Math.min(1, dt * 6.0);
      this.applyFairyMetricScales(f, M, f.currentScaleMult);

      const speedMeters = f.velocity.length() / M;
      if (speedMeters > 0.28) {
        this.tmpAnchorPos.copy(f.root.position).add(f.velocity);
        this.tmpLookMat.lookAt(this.tmpAnchorPos, f.root.position, this.tmpWorldUp);
      } else {
        this.tmpLookMat.lookAt(this.camPose.pos, f.root.position, this.tmpWorldUp);
      }
      this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
      f.root.quaternion.slerp(this.tmpTargetQuat, 1.0 - Math.exp(-turnLerp * dt));

      const speedRatio = Math.min(1.0, speedMeters / Math.max(0.5, Number(C.companionReturnMaxSpeed) || 4.2));
      const flapMult = (isCircler ? 1.18 : 0.96) + speedRatio * 0.45;
      this.animateFairyWings(f, dt, tSec, M, f.currentScaleMult, flapMult);
    },

    // =========================================================================
    // 5. STAGGERED 1-7s QR LAUNCH SCHEDULER & CAMERA-SAFE ARC TAKEOFF
    // =========================================================================
    prepareStaggeredLaunches: function () {
      const activeList = this.finaleFairies.filter((f) => f && f.active);
      this.mergedCount = 0;
      this.totalToMerge = activeList.length;

      if (activeList.length === 0) {
        this.finalePhase = 'complete';
        if (window.StairCtaVisuals) {
          window.StairCtaVisuals.setTargetPower(1.0);
          window.StairCtaVisuals.setGrowthProgress(1.0);
          window.StairCtaVisuals.activate();
        }
        return;
      }

      if (C.ctaUnlockTiming === 'after-sweep' && window.StairCtaVisuals) {
        window.StairCtaVisuals.setClickableOnly(true);
      }

      const openedCount = this.getFlowerCountForStaggerThreshold();
      const threshold   = Math.max(1, Math.round(Number(C.staggerThresholdFlowerCount) || 7));
      const cfgMin      = Math.max(0, Number(C.staggerMinDelaySec) || 0);
      const cfgMax      = Math.max(cfgMin, Number(C.staggerMaxDelaySec) || cfgMin);
      const perFlower   = Math.max(0.1, Number(C.secondsPerFlowerBelowThreshold) || 1.0);

      let effectiveMin = cfgMin;
      let effectiveMax = cfgMax;

      if (!C.staggerLaunchEnabled) {
        const simDelay = Math.max(0, Number(C.preConvergePauseSec) || 0.6);
        effectiveMin = simDelay;
        effectiveMax = simDelay;
      } else if (openedCount <= 0) {
        effectiveMin = 0.0;
        effectiveMax = Math.min(1.0, Math.max(0.4, cfgMin * 0.8));
      } else if (openedCount < threshold) {
        effectiveMin = cfgMin;
        effectiveMax = Math.min(cfgMax, Math.max(cfgMin, openedCount * perFlower));
      } else {
        effectiveMin = cfgMin;
        effectiveMax = cfgMax;
      }

      const mode = (C.staggerDistributionMode === 'shuffled-intervals')
        ? 'shuffled-intervals'
        : 'random';

      if (C.staggerLaunchEnabled && C.staggerGroupMode === 'screen-fairies-last') {
        const ceilingGroup = activeList.filter((f) => f.role !== 'companion');
        const screenGroup  = activeList.filter((f) => f.role === 'companion');
        const totalSpan = Math.max(0, effectiveMax - effectiveMin);
        const splitPoint = effectiveMin + totalSpan * 0.70;

        const ceilingDelays = window.FairyKit.buildStaggerDelayList(ceilingGroup.length, effectiveMin, splitPoint, mode);
        const screenDelays  = window.FairyKit.buildStaggerDelayList(screenGroup.length, splitPoint, effectiveMax, mode);

        ceilingGroup.forEach((f, idx) => {
          f.convergeState = 'waiting-launch';
          f.launchDelaySec = ceilingDelays[idx];
          f.launchTimerElapsed = 0;
        });
        screenGroup.forEach((f, idx) => {
          f.convergeState = 'waiting-launch';
          f.launchDelaySec = screenDelays[idx];
          f.launchTimerElapsed = 0;
        });
      } else {
        const allDelays = window.FairyKit.buildStaggerDelayList(activeList.length, effectiveMin, effectiveMax, mode);
        activeList.forEach((f, idx) => {
          f.convergeState = 'waiting-launch';
          f.launchDelaySec = allDelays[idx];
          f.launchTimerElapsed = 0;
        });
      }

      this.finalePhase = 'staggered-converge';

      if (C.debugLogs) {
        window.FairyKit.getStairLogoWorldPos(this.tmpStairPos, this.tmpStairInfo);
        const M = window.FairyKit.getMeterScale();
        const groups = { waiting: 0, opener: 0, companion: 0 };
        activeList.forEach((f) => { if (groups[f.role] !== undefined) groups[f.role]++; });
        const camToStairM = this.camPose.pos.distanceTo(this.tmpStairPos) / M;

        console.log(
          `⏳ [Finale Launch] stairLogoFound=${this.tmpStairInfo.stairLogoFound} (${this.tmpStairInfo.source}) | ` +
          `StairWorld=${fmtVec3(this.tmpStairPos)} | CamWorld=${fmtVec3(this.camPose.pos)} | ` +
          `CamToStair=${camToStairM.toFixed(2)}m | ` +
          `Groups(waiting:${groups.waiting}, opener:${groups.opener}, companion:${groups.companion}) -> ALL targeting StairWorld | ` +
          `Window=${effectiveMin.toFixed(2)}s–${effectiveMax.toFixed(2)}s`
        );
      }
    },

    launchSingleFairyToStair: function (f, M) {
      window.FairyKit.getStairLogoWorldPos(this.tmpStairPos, this.tmpStairInfo);

      const speed  = Math.max(1.0, Number(C.convergeFlightSpeed) || 10.5);
      const minDur = Math.max(0.4, Number(C.convergeMinDurSec) || 0.95);
      const maxDur = Math.max(minDur, Number(C.convergeMaxDurSec) || 2.6);
      const spread = Math.max(0, Number(C.convergeArcSpread) || 1.15) * M;
      const clearanceScene = Math.max(0.2, Number(C.convergeCameraClearanceMeters) || 0.75) * M;

      f.convergeState = 'flying';
      f.convergeStartPos.copy(f.root.position);
      f.convergeStartScale = f.currentScaleMult;
      f.convergeElapsed = 0;

      this.tmpToTarget.copy(this.tmpStairPos).sub(f.convergeStartPos);
      const distScene = this.tmpToTarget.length();
      const distMeters = distScene / M;

      const jitter = 0.92 + Math.random() * 0.20;
      f.convergeDuration = Math.max(minDur, Math.min(maxDur, (distMeters / speed) * jitter));

      if (distScene > 0.0001) {
        this.tmpToTarget.divideScalar(distScene);
      } else {
        this.tmpToTarget.set(0, 0, -1);
      }

      this.tmpSide.crossVectors(this.tmpToTarget, this.tmpWorldUp);
      if (this.tmpSide.lengthSq() < 0.0001) {
        this.tmpSide.set(1, 0, 0);
      } else {
        this.tmpSide.normalize();
      }

      let chordPassesNearCamera = false;
      let sideSign = f.avoidSideSign;

      if (distScene > 0.05) {
        this.tmpToCam.copy(this.camPose.pos).sub(f.convergeStartPos);
        const proj = this.tmpToCam.dot(this.tmpToTarget);
        const tClosest = Math.max(0, Math.min(1, proj / distScene));

        if (tClosest > 0.04 && tClosest < 0.92) {
          this.tmpClosestPt.copy(f.convergeStartPos).addScaledVector(this.tmpToTarget, tClosest * distScene);
          this.tmpFromCam.copy(this.tmpClosestPt).sub(this.camPose.pos);
          const camDistScene = this.tmpFromCam.length();

          if (camDistScene < clearanceScene * 1.45) {
            chordPassesNearCamera = true;
            const latDot = this.tmpFromCam.dot(this.tmpSide);
            if (Math.abs(latDot) > 0.05 * M) {
              sideSign = latDot >= 0 ? 1 : -1;
            }
          }
        }
      }

      f.avoidSideSign = sideSign;
      const hopFactor = Math.min(1.0, Math.max(0.38, distMeters / 5.5));

      if (chordPassesNearCamera) {
        const avoidLat  = Math.max(spread * hopFactor, clearanceScene * 1.55);
        const avoidLift = Math.max(0.28 * M, clearanceScene * 0.55);
        f.convergeArcVec.set(0, 0, 0)
          .addScaledVector(this.tmpSide, sideSign * avoidLat)
          .addScaledVector(this.tmpWorldUp, avoidLift);
      } else {
        const latMag   = (0.40 + Math.random() * 0.65) * spread * hopFactor;
        const vertLift = (f.role === 'companion' ? 0.32 : 0.18) + Math.random() * 0.36;
        f.convergeArcVec.set(0, 0, 0)
          .addScaledVector(this.tmpSide, sideSign * latMag)
          .addScaledVector(this.tmpWorldUp, vertLift * spread * hopFactor);
      }

      if (f.role === 'companion') {
        this.handoffCirclerFromDepartedFairy(f);
      }

      if (C.debugLogs) {
        console.log(
          `🚀 [Finale Takeoff] ${f.role}#${f.uid} | Target=${fmtVec3(this.tmpStairPos)} | ` +
          `Dist=${distMeters.toFixed(2)}m | CameraAvoidArc=${chordPassesNearCamera}`
        );
      }
    },

    mergeFairyIntoStair: function (f, stairWorldPos) {
      if (f.convergeState === 'merged') return;
      f.convergeState = 'merged';
      f.active = false;
      f.root.visible = false;
      if (f.root.parent === this.finaleLayer) {
        this.finaleLayer.remove(f.root);
      }
      this.unregisterFinaleFairyAudio(f);

      this.mergedCount++;

      const isFirst = (this.mergedCount === 1);
      const isFinal = (this.mergedCount >= this.totalToMerge);
      const burstCount = (isFirst || isFinal)
        ? (Number(C.stairMergeBurstCount) || 22)
        : Math.max(5, Math.round((Number(C.stairMergeBurstCount) || 22) * 0.32));

      let nextScaleMult = 1.0;

      if (window.StairCtaVisuals) {
        nextScaleMult = window.StairCtaVisuals.recordFairyArrival(this.mergedCount, this.totalToMerge);
        window.StairCtaVisuals.emitGoldenMergeBurst(stairWorldPos, burstCount);

        if (C.ctaUnlockTiming === 'after-sweep' && !window.StairCtaVisuals.isActive()) {
          window.StairCtaVisuals.setClickableOnly(true);
        }

        if (isFinal) {
          window.StairCtaVisuals.setTargetPower(1.0);
          window.StairCtaVisuals.setGrowthProgress(1.0);
          window.StairCtaVisuals.activate();
        }
      }

      if (C.debugLogs) {
        const M = window.FairyKit.getMeterScale();
        const distM = f.root.position.distanceTo(stairWorldPos) / M;
        console.log(
          `✨ [Finale Arrival ${this.mergedCount}/${this.totalToMerge}] ${f.role}#${f.uid} | ` +
          `stairLogoFound=${this.tmpStairInfo.stairLogoFound} | ` +
          `StairWorld=${fmtVec3(stairWorldPos)} | CamWorld=${fmtVec3(this.camPose.pos)} | ` +
          `MergeDist=${distM.toFixed(2)}m | LogoTargetScale=${nextScaleMult.toFixed(2)}x`
        );
      }
    },

    // =========================================================================
    // 6. PER-FRAME ANIMATION TICK
    // =========================================================================
    tick: function (time, timeDelta) {
      if (!C.enabled) return;

      const dt = Math.min((timeDelta || 16) / 1000, 0.1);
      const tSec = time * 0.001;

      if (window.StairCtaVisuals) {
        window.StairCtaVisuals.tick(dt, tSec);
      }

      if (this.finalePhase === 'idle' || this.finalePhase === 'complete' || this.finaleFairies.length === 0) {
        return;
      }

      const FK = window.FairyKit;
      if (!FK.getLiveCameraPose(this.el.sceneEl, this.camPose)) return;

      const M = FK.getMeterScale();

      // PHASE 1: ALL 5 FAIRIES SWARM PLAYFULLY IN FRONT OF LIVE CAMERA
      if (this.finalePhase === 'swarm') {
        this.swarmElapsed += dt;
        const introDur = Math.max(0.4, Number(C.swarmIntroDurationSec) || 2.2);
        const distScene = Math.max(0.4, Number(C.cameraAnchorDistance) || 1.35) * M;
        const orbitR = Math.max(0.05, Number(C.swarmOrbitRadius) || 0.34) * M;
        const bobAmp = Math.max(0, Number(C.swarmBobAmplitude) || 0.10) * M;
        const spd = Number(C.swarmSpeed) || 2.6;

        this.tmpAnchorPos.copy(this.camPose.pos).addScaledVector(this.camPose.forward, distScene);
        const followAlpha = 1.0 - Math.exp(-7.5 * dt);

        for (let i = 0; i < this.finaleFairies.length; i++) {
          const f = this.finaleFairies[i];
          f.swarmAngle += dt * spd * (i % 2 === 0 ? 1.0 : -0.85);

          const localX = Math.cos(f.swarmAngle) * orbitR;
          const localY = Math.sin(f.swarmAngle * 1.4 + f.swarmPhase) * (orbitR * 0.55)
            + Math.sin(tSec * 3.8 + f.swarmPhase) * bobAmp;
          const localZ = Math.sin(f.swarmAngle * 0.85) * (orbitR * 0.45);

          this.tmpTargetPos.copy(this.tmpAnchorPos)
            .addScaledVector(this.camPose.right, localX)
            .addScaledVector(this.camPose.up, localY)
            .addScaledVector(this.camPose.forward, localZ);

          this.tmpPrevPos.copy(f.root.position);
          f.root.position.lerp(this.tmpTargetPos, followAlpha);
          if (dt > 0.001) {
            f.velocity.copy(f.root.position).sub(this.tmpPrevPos).divideScalar(dt);
          }

          f.currentScaleMult += (1.0 - f.currentScaleMult) * Math.min(1, dt * 8.0);
          this.applyFairyMetricScales(f, M, f.currentScaleMult);

          this.tmpLookMat.lookAt(this.camPose.pos, f.root.position, this.tmpWorldUp);
          this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
          f.root.quaternion.slerp(this.tmpTargetQuat, Math.min(1, dt * 10));

          this.animateFairyWings(f, dt, tSec, M, f.currentScaleMult, 1.05);
        }

        if (this.swarmElapsed >= introDur) {
          this.finalePhase = 'active';
          this.circlerSwitchElapsed = 0;

          const firstCircler = this.companionFairies[this.activeCirclerSlot];
          if (firstCircler) {
            this.assignCirclerFairy(firstCircler);
          }

          for (let i = 0; i < this.openerFairies.length; i++) {
            const f = this.openerFairies[i];
            const foundTarget = this.assignNextCeilingTarget(f, M);
            if (!foundTarget) {
              f.openerState = 'flourish';
              f.legStartPos.copy(f.root.position);
              f.legElapsed = 0;
              f.legDuration = 0.55;
            }
          }
        }
        return;
      }

      // PHASE 2: ACTIVE SWEEP (2 OPENERS + WAITING FAIRIES + 3 WORLD COMPANIONS)
      if (this.finalePhase === 'active') {
        if (C.circlerEnabled && this.companionFairies.length > 1) {
          this.circlerSwitchElapsed += dt;
          const switchInterval = Math.max(1.0, Number(C.circlerSwitchIntervalSec) || 3.0);
          if (this.circlerSwitchElapsed >= switchInterval) {
            this.circlerSwitchElapsed = 0;
            this.switchPlayerCircler();
          }
        }

        let allOpenersWaiting = true;

        for (let i = 0; i < this.finaleFairies.length; i++) {
          const f = this.finaleFairies[i];
          if (!f.active) continue;

          if (f.role === 'companion') {
            const isCircler = Boolean(C.circlerEnabled) && (f.companionSlotIdx === this.activeCirclerSlot);
            this.updateCompanionWorldSteering(f, dt, tSec, M, isCircler);
          } else if (f.role === 'waiting') {
            this.updateWaitingFairy(f, dt, tSec, M, false);
          } else if (f.role === 'opener') {
            this.updateCeilingOpenerFairy(f, dt, tSec, M);
            if (f.openerState !== 'opener-waiting') {
              allOpenersWaiting = false;
            }
          }
        }

        if (allOpenersWaiting) {
          if (this.hasRemainingUnopenedFlowers()) {
            for (let i = 0; i < this.openerFairies.length; i++) {
              this.assignNextCeilingTarget(this.openerFairies[i], M);
            }
          } else {
            this.prepareStaggeredLaunches();
          }
        }
        return;
      }

      // PHASE 3: STAGGERED QR LAUNCH & PROGRESSIVE STAIR LOGO GROWTH + POWER-UP
      if (this.finalePhase === 'staggered-converge') {
        const hasStair = FK.getStairLogoWorldPos(this.tmpStairPos, this.tmpStairInfo);
        const hitDistScene = Math.max(0.08, Number(C.convergeHitDistance) || 0.28) * M;
        const clearanceScene = Math.max(0.2, Number(C.convergeCameraClearanceMeters) || 0.75) * M;
        const mergeTargetScale = 0.85;

        if (C.circlerEnabled) {
          const remainingCompanions = this.getRemainingScreenCompanions();
          if (remainingCompanions.length > 1) {
            this.circlerSwitchElapsed += dt;
            const switchInterval = Math.max(1.0, Number(C.circlerSwitchIntervalSec) || 3.0);
            if (this.circlerSwitchElapsed >= switchInterval) {
              this.circlerSwitchElapsed = 0;
              this.switchPlayerCircler();
            }
          } else if (remainingCompanions.length === 1 && this.activeCirclerSlot !== remainingCompanions[0].companionSlotIdx) {
            this.assignCirclerFairy(remainingCompanions[0]);
          } else if (remainingCompanions.length === 0) {
            this.activeCirclerSlot = -1;
          }
        }

        let remainingActive = 0;

        for (let i = 0; i < this.finaleFairies.length; i++) {
          const f = this.finaleFairies[i];
          if (!f.active || f.convergeState === 'merged') continue;

          if (f.convergeState === 'waiting-launch') {
            f.launchTimerElapsed += dt;
            const timeLeft = f.launchDelaySec - f.launchTimerElapsed;

            if (timeLeft <= 0) {
              this.launchSingleFairyToStair(f, M);
              remainingActive++;
              continue;
            }

            if (f.role === 'companion') {
              const isCircler = Boolean(C.circlerEnabled) && (f.companionSlotIdx === this.activeCirclerSlot);
              this.updateCompanionWorldSteering(f, dt, tSec, M, isCircler);
            } else {
              const anticipateStair = hasStair && timeLeft <= 0.35;
              this.updateWaitingFairy(f, dt, tSec, M, anticipateStair);
            }
            remainingActive++;
            continue;
          }

          if (f.convergeState === 'flying') {
            f.convergeElapsed += dt;
            const rawT = Math.min(1.0, f.convergeElapsed / Math.max(0.2, f.convergeDuration));
            const easedT = rawT < 0.5
              ? 2 * rawT * rawT
              : 1 - Math.pow(-2 * rawT + 2, 2) / 2;

            this.tmpPrevPos.copy(f.root.position);

            const arcEnv = Math.sin(rawT * Math.PI);
            f.root.position.lerpVectors(f.convergeStartPos, this.tmpStairPos, easedT);
            f.root.position.addScaledVector(f.convergeArcVec, arcEnv);

            if (clearanceScene > 0.05 && rawT < 0.85) {
              const clearanceWeight = 1.0 - FK.smoothstep01((rawT - 0.62) / 0.23);
              this.tmpFromCam.copy(f.root.position).sub(this.camPose.pos);
              const curCamDist = this.tmpFromCam.length();
              if (curCamDist < clearanceScene && clearanceWeight > 0.01) {
                if (curCamDist < 0.001) {
                  this.tmpFromCam.copy(this.camPose.right).multiplyScalar(f.avoidSideSign);
                } else {
                  this.tmpFromCam.divideScalar(curCamDist);
                }
                const pushDist = (clearanceScene - curCamDist) * clearanceWeight;
                f.root.position.addScaledVector(this.tmpFromCam, pushDist);
              }
            }

            const endPinch = rawT > 0.85 ? (1.0 - ((rawT - 0.85) / 0.15) * 0.45) : 1.0;
            const targetScale = (f.convergeStartScale + (mergeTargetScale - f.convergeStartScale) * easedT) * endPinch;
            f.currentScaleMult = Math.max(0.12, targetScale);
            this.applyFairyMetricScales(f, M, f.currentScaleMult);

            this.tmpVel.copy(f.root.position).sub(this.tmpPrevPos);
            if (this.tmpVel.lengthSq() > 0.000001) {
              this.tmpAnchorPos.copy(f.root.position).add(this.tmpVel);
              this.tmpLookMat.lookAt(this.tmpAnchorPos, f.root.position, this.tmpWorldUp);
              this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
              f.root.quaternion.slerp(this.tmpTargetQuat, Math.min(1, dt * 12));
            }

            this.animateFairyWings(f, dt, tSec, M, f.currentScaleMult, 1.35);

            if (rawT >= 1.0 || f.root.position.distanceTo(this.tmpStairPos) <= hitDistScene) {
              this.mergeFairyIntoStair(f, this.tmpStairPos);
            } else {
              remainingActive++;
            }
          }
        }

        if (remainingActive === 0) {
          for (let i = 0; i < this.finaleFairies.length; i++) {
            this.unregisterFinaleFairyAudio(this.finaleFairies[i]);
          }
          this.finaleFairies = [];
          this.companionFairies = [];
          this.openerFairies = [];
          this.activeCirclerSlot = -1;
          this.finalePhase = 'complete';
          if (window.StairCtaVisuals) {
            window.StairCtaVisuals.setTargetPower(1.0);
            window.StairCtaVisuals.setGrowthProgress(1.0);
            window.StairCtaVisuals.activate();
          }

          if (C.debugLogs) {
            console.log('🌟 All staggered fairies merged into Stair Logo — Website CTA fully grown & powered!');
          }
        }
      }
    },

    updateWaitingFairy: function (f, dt, tSec, M, faceStairLogo) {
      const targetScale = (f.role === 'waiting')
        ? Math.max(0.5, Number(C.waitingFairyScaleMultiplier) || 3.2)
        : Math.max(1.0, Number(C.openerCeilingScaleMultiplier) || 3.6);

      const dropDur = Math.max(0, Number(C.waitingFairyDropDurationSec) || 0.28);
      if (f.role === 'waiting' && dropDur > 0 && f.dropElapsed < dropDur) {
        f.dropElapsed += dt;
        const t = Math.min(1.0, f.dropElapsed / dropDur);
        const eased = 1.0 - Math.pow(1.0 - t, 3);
        f.root.position.lerpVectors(f.emergePos, f.waitPos, eased);
        f.currentScaleMult = Math.max(0.1, targetScale * eased);
        this.applyFairyMetricScales(f, M, f.currentScaleMult);
        this.animateFairyWings(f, dt, tSec, M, f.currentScaleMult, 1.15);
        return;
      }

      f.waitElapsed += dt;
      f.currentScaleMult += (targetScale - f.currentScaleMult) * Math.min(1, dt * 6.0);
      this.applyFairyMetricScales(f, M, f.currentScaleMult);

      const bobAmp = Math.max(0, Number(C.waitingFairyBobAmp) || 0.08) * M;
      const bobSpd = Number(C.waitingFairyBobSpeed) || 3.8;
      const bobY = bobAmp > 0 ? Math.sin(f.waitElapsed * bobSpd + f.swarmPhase) * bobAmp : 0;
      f.root.position.set(f.waitPos.x, f.waitPos.y + bobY, f.waitPos.z);

      if (faceStairLogo) {
        this.tmpLookMat.lookAt(this.tmpStairPos, f.root.position, this.tmpWorldUp);
        this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
        f.root.quaternion.slerp(this.tmpTargetQuat, Math.min(1, dt * 9.0));
      } else if (C.waitingFairyLookAround) {
        const look = window.FairyKit.evaluateLookAround(f.waitElapsed, 2.0, 'glances', 2.2, f.lookStartSide);
        const yawOff = look.yawNorm * THREE.MathUtils.degToRad(68);
        const pitchOff = Math.sin(f.waitElapsed * 2.4 + f.swarmPhase) * 0.12;
        this.tmpEuler.set(pitchOff, f.baseYawRad + yawOff, -yawOff * 0.08, 'YXZ');
        this.tmpTargetQuat.setFromEuler(this.tmpEuler);
        f.root.quaternion.slerp(this.tmpTargetQuat, Math.min(1, dt * 8.0));
      }

      this.animateFairyWings(f, dt, tSec, M, f.currentScaleMult, 0.95);
    },

    updateCeilingOpenerFairy: function (f, dt, tSec, M) {
      const mgr = window.GlowBerryManager;
      const ceilingScale = Math.max(1.0, Number(C.openerCeilingScaleMultiplier) || 3.6);
      const hitDistScene = Math.max(0.08, Number(C.openerHitDistance) || 0.45) * M;
      const arcH = Math.max(0, Number(C.openerArcHeight) || 0.95) * M;

      if (f.openerState === 'flourish') {
        f.legElapsed += dt;
        const t = Math.min(1.0, f.legElapsed / Math.max(0.1, f.legDuration));
        this.tmpTargetPos.copy(f.legStartPos)
          .addScaledVector(this.camPose.up, 0.55 * M * Math.sin(t * Math.PI * 0.5))
          .addScaledVector(this.camPose.right, (f.uid % 2 === 0 ? -0.35 : 0.35) * M * t);
        f.root.position.lerp(this.tmpTargetPos, Math.min(1, dt * 8));
        f.currentScaleMult += (1.35 - f.currentScaleMult) * Math.min(1, dt * 5);
        this.applyFairyMetricScales(f, M, f.currentScaleMult);
        this.animateFairyWings(f, dt, tSec, M, f.currentScaleMult, 1.15);

        if (t >= 1.0) {
          f.openerState = 'opener-waiting';
          f.waitPos.copy(f.root.position);
          f.waitElapsed = 0;
          f.baseYawRad = Math.atan2(
            this.camPose.pos.x - f.waitPos.x,
            this.camPose.pos.z - f.waitPos.z
          );
        }
        return;
      }

      if (f.openerState === 'opener-waiting') {
        this.updateWaitingFairy(f, dt, tSec, M, false);
        return;
      }

      if (f.openerState === 'seeking-berry') {
        let hasPos = false;
        if (f.currentTargetEl && mgr) {
          if (f.currentTargetType === 'berry' && f.currentTargetEl.dataset.isOpen !== 'true') {
            hasPos = mgr.getBerryWorldPosition(f.currentTargetEl, this.tmpTargetPos);
          } else if (f.currentTargetType === 'vine' && f.currentTargetEl.dataset.hasBerry !== 'true') {
            hasPos = mgr.getVineTipWorldPosition(f.currentTargetEl, this.tmpTargetPos);
          }
        }

        if (!hasPos) {
          this.assignNextCeilingTarget(f, M);
          return;
        }

        f.legElapsed += dt;
        const rawT = Math.min(1.0, f.legElapsed / Math.max(0.15, f.legDuration));
        const easedT = rawT < 0.5
          ? 2 * rawT * rawT
          : 1 - Math.pow(-2 * rawT + 2, 2) / 2;

        this.tmpPrevPos.copy(f.root.position);
        f.root.position.lerpVectors(f.legStartPos, this.tmpTargetPos, easedT);
        f.root.position.y += Math.sin(rawT * Math.PI) * arcH;

        f.currentScaleMult += (ceilingScale - f.currentScaleMult) * Math.min(1, dt * 4.5);
        this.applyFairyMetricScales(f, M, f.currentScaleMult);

        this.tmpVel.copy(f.root.position).sub(this.tmpPrevPos);
        if (this.tmpVel.lengthSq() > 0.000001) {
          this.tmpAnchorPos.copy(f.root.position).add(this.tmpVel);
          this.tmpLookMat.lookAt(this.tmpAnchorPos, f.root.position, this.tmpWorldUp);
          this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
          f.root.quaternion.slerp(this.tmpTargetQuat, Math.min(1, dt * 10));
        }

        this.animateFairyWings(f, dt, tSec, M, f.currentScaleMult, 1.25);

        if (rawT >= 1.0 || f.root.position.distanceTo(this.tmpTargetPos) <= hitDistScene) {
          let didOpen = false;
          const openedWorldPos = this.tmpTargetPos.clone();

          if (f.currentTargetType === 'berry' && mgr && typeof mgr.openBerrySilently === 'function') {
            didOpen = mgr.openBerrySilently(f.currentTargetEl, Boolean(C.suppressNormalFairyAndOverlay));
          } else if (f.currentTargetType === 'vine' && mgr && typeof mgr.spawnAndOpenBerrySilently === 'function') {
            didOpen = mgr.spawnAndOpenBerrySilently(f.currentTargetEl, Boolean(C.suppressNormalFairyAndOverlay));
            if (didOpen) this.unspawnedVinesOpenedCount++;
          }

          if (didOpen) {
            this.finaleOpenedFlowersCount++;

            // 100% finale override: bypasses the normal berry chance so every
            // finale-opened berry spawns a waiting fairy for the Stair Logo wave.
            const forceFinaleFairy = C.forceFairyOnFinaleOpen !== false;
            const shouldSpawnWaiting = (mgr && typeof mgr.rollBerryHasFairy === 'function')
              ? mgr.rollBerryHasFairy('finale', forceFinaleFairy)
              : true;

            if (shouldSpawnWaiting) {
              this.spawnWaitingFairyAtFlower(openedWorldPos, M);
            }
          }

          const pauseSec = Math.max(0, Number(C.pausePerFlowerSec) || 0);
          if (pauseSec > 0) {
            f.openerState = 'pausing-berry';
            f.pauseElapsed = 0;
          } else {
            this.assignNextCeilingTarget(f, M);
          }
        }
        return;
      }

      if (f.openerState === 'pausing-berry') {
        f.pauseElapsed += dt;
        f.root.position.y += Math.sin(tSec * 12.0 + f.swarmPhase) * 0.04 * M * dt * 6;
        this.animateFairyWings(f, dt, tSec, M, f.currentScaleMult, 1.05);

        if (f.pauseElapsed >= Math.max(0, Number(C.pausePerFlowerSec) || 0.18)) {
          this.assignNextCeilingTarget(f, M);
        }
      }
    },

    detachAllFairies: function () {
      for (let i = 0; i < this.finaleFairies.length; i++) {
        const f = this.finaleFairies[i];
        this.unregisterFinaleFairyAudio(f);
        if (f.root && f.root.parent) f.root.parent.remove(f.root);
      }
      this.finaleFairies = [];
      this.companionFairies = [];
      this.openerFairies = [];

      if (this.finaleLayer && this.finaleLayer.parent) {
        this.finaleLayer.parent.remove(this.finaleLayer);
      }
    }
  });

  function ensureStairFinaleMounted() {
    if (!C.enabled) return;
    const container = document.getElementById('world-jungle-container');
    if (container && !container.hasAttribute('stair-finale-cta')) {
      container.setAttribute('stair-finale-cta', '');
    }
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', ensureStairFinaleMounted, { once: true });
  } else {
    ensureStairFinaleMounted();
  }
})();