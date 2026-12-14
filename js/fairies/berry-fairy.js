(function () {
  const C = (window.JungleConfig && window.JungleConfig.berryFairy) ? window.JungleConfig.berryFairy : { enabled: true };
  const V = (window.JungleConfig && window.JungleConfig.fairyVisuals) ? window.JungleConfig.fairyVisuals : {};
  const ORDERS = (window.JungleConfig && window.JungleConfig.theme && window.JungleConfig.theme.renderOrder)
    ? window.JungleConfig.theme.renderOrder
    : { opaqueWorld: 20, translucentWorld: 21 };

  AFRAME.registerComponent('berry-fairy-manager', {
    init: function () {
      if (!C.enabled) return;

      this.sceneRoot = this.el.sceneEl.object3D;
      this.fairyLayer = new THREE.Group();
      this.fairyLayer.name = 'berry-fairy-layer';
      this.sceneRoot.add(this.fairyLayer);

      this.fairyPool = [];
      this.activeFairies = [];
      this.pendingTimers = new Set();
      this._lastEventTimeMs = 0;
      this.nextAudioUid = 0;

      // Reusable live camera pose & scratch vectors (zero per-frame allocations)
      this.camPose = {
        pos:     new THREE.Vector3(),
        quat:    new THREE.Quaternion(),
        right:   new THREE.Vector3(),
        up:      new THREE.Vector3(),
        forward: new THREE.Vector3()
      };
      this.tmpFrontPos = new THREE.Vector3();
      this.tmpMidPos = new THREE.Vector3();
      this.tmpSideArcPos = new THREE.Vector3();
      this.tmpCtrlPos = new THREE.Vector3();
      this.tmpFromCam = new THREE.Vector3();
      this.tmpToCam = new THREE.Vector3();
      this.tmpDir = new THREE.Vector3();
      this.tmpSide = new THREE.Vector3();
      this.tmpPrevPos = new THREE.Vector3();
      this.tmpVel = new THREE.Vector3();
      this.tmpVisualPos = new THREE.Vector3();
      this.tmpLookTarget = new THREE.Vector3();
      this.tmpWorldUp = new THREE.Vector3(0, 1, 0);
      this.tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
      this.tmpTargetQuat = new THREE.Quaternion();
      this.tmpLookMat = new THREE.Matrix4();

      const warmCount = Math.min(2, C.maxPoolSize || 12);
      for (let i = 0; i < warmCount; i++) {
        this.fairyPool.push(this.createPooledFairy());
      }

      this.onBerryOpened = this.handleBerryOpened.bind(this);
      this.el.addEventListener('berry-opened', this.onBerryOpened);
      window.addEventListener('glow-berry-opened', this.onBerryOpened);

      if (C.debugLogs) {
        console.log(
          `🧚 Berry Fairy Manager ready | FrontApproach: ${C.alwaysApproachFromFront} (${C.frontApproachScope}) | ` +
          `FrontDist: ${C.frontEntryDistance}m | HeadClearance: ${C.headClearanceRadius}m`
        );
      }
    },

    remove: function () {
      this.el.removeEventListener('berry-opened', this.onBerryOpened);
      window.removeEventListener('glow-berry-opened', this.onBerryOpened);
      this.clearAllPendingTimers();
      this.detachAll();
    },

    unregisterFairyAudio: function (fairy) {
      if (!fairy || !fairy.audioId) return;
      if (window.FairyAudio && typeof window.FairyAudio.unregisterFairyForAudio === 'function') {
        window.FairyAudio.unregisterFairyForAudio(fairy.audioId);
      }
      fairy.audioId = null;
    },

    isOverlayBlockingNewFairies: function () {
      return Boolean(
        window.FairyOverlay
        && typeof window.FairyOverlay.isLockedForNewFairies === 'function'
        && window.FairyOverlay.isLockedForNewFairies()
      );
    },

    shouldUseFrontApproach: function () {
      if (!C.alwaysApproachFromFront) return false;

      if (C.frontApproachScope === 'first-five-only') {
        if (window.FairyProgress && typeof window.FairyProgress.isComplete === 'function') {
          return !window.FairyProgress.isComplete();
        }
        if (window.FairyProgress && typeof window.FairyProgress.getCollected === 'function') {
          const total = typeof window.FairyProgress.getTotal === 'function'
            ? window.FairyProgress.getTotal()
            : 5;
          return window.FairyProgress.getCollected() < total;
        }
      }

      return true;
    },

    // =========================================================================
    // 1. POOLED PROCEDURAL FAIRY RIG (Built via shared window.FairyKit)
    // =========================================================================
    createPooledFairy: function () {
      const rig = window.FairyKit.createFairyRig({
        name:                   'berry-winged-sphere',
        visible:                false,
        userDataFlag:           'isBerryFairy',
        haloEnabled:            Boolean(V.haloEnabled),
        opaqueRenderOrder:      ORDERS.opaqueWorld,
        translucentRenderOrder: ORDERS.translucentWorld
      });

      return Object.assign(rig, {
        inUse:                   false,
        audioId:                 null,
        phase:                   'dropping',
        useFrontApproach:        true,
        meterScale:              1.0,
        emergePos:               new THREE.Vector3(),
        waitPos:                 new THREE.Vector3(),
        basePos:                 new THREE.Vector3(),
        swingStartPos:           new THREE.Vector3(),
        baseYawRad:              0,
        lookStartSide:           1,
        swingSide:               1,
        initialDist:             1.0,
        dropElapsed:             0,
        hoverElapsed:            0,
        swingElapsed:            0,
        swingDuration:           1.1,
        settleElapsed:           0,
        approachElapsed:         0,
        approachStartDistMeters: 1.2,
        approachDistMeters:      1.2,
        flightElapsed:           0,
        wingPhase:               0,
        bobPhase:                0,
        swoopSide:               1
      });
    },

    acquireFairy: function () {
      for (let i = 0; i < this.fairyPool.length; i++) {
        if (!this.fairyPool[i].inUse) {
          this.fairyPool[i].inUse = true;
          return this.fairyPool[i];
        }
      }

      if (this.fairyPool.length < (C.maxPoolSize || 12)) {
        const created = this.createPooledFairy();
        created.inUse = true;
        this.fairyPool.push(created);
        return created;
      }

      const recycled = this.activeFairies.shift();
      if (recycled) {
        this.unregisterFairyAudio(recycled);
        recycled.inUse = true;
        return recycled;
      }
      return null;
    },

    despawnFairy: function (fairy, activeIndex, didHitCamera) {
      if (typeof activeIndex === 'number' && activeIndex >= 0) {
        this.activeFairies.splice(activeIndex, 1);
      }

      this.unregisterFairyAudio(fairy);
      fairy.inUse = false;
      fairy.root.visible = false;
      if (fairy.root.parent === this.fairyLayer) {
        this.fairyLayer.remove(fairy.root);
      }

      if (didHitCamera && window.FairyOverlay && typeof window.FairyOverlay.onCameraHit === 'function') {
        window.FairyOverlay.onCameraHit();
      }

      if (C.debugLogs) {
        console.log(didHitCamera
          ? '✨ Winged sphere arrived head-on at camera and despawned cleanly.'
          : '✨ Winged sphere timed out and despawned cleanly.'
        );
      }
    },

    getEffectiveFrontDistMeters: function () {
      const hitDist = Math.max(0.05, Number(C.cameraHitDistance) || 0.35);
      const rawFront = window.FairyKit.readNonNegativeNumber(C.frontEntryDistance, 1.2);
      return Math.max(hitDist + 0.15, rawFront);
    },

    computeFrontEntryWorldPos: function (outVec, M) {
      const frontDist = this.getEffectiveFrontDistMeters();
      const offX = window.FairyKit.readFiniteNumber(C.frontEntryOffsetX, 0.0);
      const offY = window.FairyKit.readFiniteNumber(C.frontEntryOffsetY, 0.0);

      outVec.copy(this.camPose.pos)
        .addScaledVector(this.camPose.forward, frontDist * M)
        .addScaledVector(this.camPose.right, offX * M)
        .addScaledVector(this.camPose.up, offY * M);
      return outVec;
    },

    // =========================================================================
    // 2. PHASE TRANSITION HELPERS (Swing to Front -> Front Settle -> Final Rush)
    // =========================================================================
    beginFlightFromWait: function (f, M) {
      const FK = window.FairyKit;
      f.basePos.copy(f.root.position);
      f.flightElapsed = 0;

      if (!f.useFrontApproach) {
        f.phase = 'flying';
        f.initialDist = Math.max(0.1, f.basePos.distanceTo(this.camPose.pos));
        return;
      }

      // Phase 1: Curve smoothly around to the live front staging point
      f.phase = 'swinging-to-front';
      f.swingStartPos.copy(f.root.position);
      f.swingElapsed = 0;

      this.tmpFromCam.copy(f.swingStartPos).sub(this.camPose.pos);
      const rightProj = this.tmpFromCam.dot(this.camPose.right);
      if (Math.abs(rightProj) > 0.12 * M) {
        f.swingSide = rightProj >= 0 ? 1 : -1;
      } else {
        f.swingSide = f.swoopSide;
      }

      this.computeFrontEntryWorldPos(this.tmpFrontPos, M);
      const chordMeters = f.swingStartPos.distanceTo(this.tmpFrontPos) / M;

      const startDist = this.tmpFromCam.length();
      const forwardDot = startDist > 0.001
        ? this.tmpFromCam.dot(this.camPose.forward) / startDist
        : 1.0;
      const behindExtraMeters = forwardDot < 0.3
        ? (0.3 - forwardDot) * Math.max(0.6, FK.readNonNegativeNumber(C.headClearanceRadius, 0.65)) * 1.4
        : 0;

      const swingSpeed = Math.max(0.5, Number(C.swingToFrontSpeed) || 8.5);
      const minDur = Math.max(0.2, FK.readNonNegativeNumber(C.swingToFrontMinDurationSec, 0.65));
      const maxDur = Math.max(minDur, FK.readNonNegativeNumber(C.swingToFrontMaxDurationSec, 1.75));
      f.swingDuration = Math.max(minDur, Math.min(maxDur, (chordMeters + behindExtraMeters) / swingSpeed));
    },

    beginFinalFrontApproach: function (f, M) {
      f.phase = 'final-approach';
      f.approachElapsed = 0;
      f.basePos.copy(f.root.position);

      const frontDist = this.getEffectiveFrontDistMeters();
      const liveDistMeters = Math.max(0.1, f.root.position.distanceTo(this.camPose.pos) / M);

      f.approachStartDistMeters = C.lockApproachToFrontAxis ? frontDist : liveDistMeters;
      f.approachDistMeters = f.approachStartDistMeters;
    },

    computeOverlayTintDistance: function (remainingDistMeters, startDistMeters, hitDistMeters) {
      const overlayStartDist = (
        window.FairyOverlay
        && window.FairyOverlay.config
        && Number(window.FairyOverlay.config.tintStartDistance) > 0
      )
        ? Number(window.FairyOverlay.config.tintStartDistance)
        : 1.2;

      if (startDistMeters < overlayStartDist && startDistMeters > hitDistMeters + 0.01) {
        const progress = Math.max(0, Math.min(1,
          (startDistMeters - remainingDistMeters) / (startDistMeters - hitDistMeters)
        ));
        return overlayStartDist - progress * (overlayStartDist - hitDistMeters);
      }
      return remainingDistMeters;
    },

    // =========================================================================
    // 3. EVENT HANDLER & 0.5s DELAYED SPAWN AT OPENED BERRY'S WORLD POSITION
    // =========================================================================
    handleBerryOpened: function (event) {
      if (!C.enabled || !event || !event.detail) return;

      const now = performance.now();
      if (now - this._lastEventTimeMs < 40) return;
      this._lastEventTimeMs = now;

      this.scheduleSpawnFromDetail(event.detail);
    },

    scheduleSpawnFromDetail: function (detail) {
      if (!detail || (!detail.position && !detail.worldPosition)) return;

      if (this.isOverlayBlockingNewFairies()) return;
      if (!C.allowMultiple && (this.activeFairies.length > 0 || this.pendingTimers.size > 0)) return;

      const M = detail.meterScale || window.FairyKit.getMeterScale();
      const savedLocalPos = detail.position ? detail.position.clone() : null;
      const savedWorldPos = detail.worldPosition ? detail.worldPosition.clone() : null;
      const berryEl = detail.berryEl || null;
      const delayMs = Math.round(window.FairyKit.readNonNegativeNumber(C.spawnDelaySec, 0.5) * 1000);

      const timerId = setTimeout(() => {
        this.pendingTimers.delete(timerId);
        if (this.isOverlayBlockingNewFairies()) return;
        if (!C.allowMultiple && this.activeFairies.length > 0) return;
        this.spawnWingedSphere(savedLocalPos, savedWorldPos, M, berryEl);
      }, delayMs);

      this.pendingTimers.add(timerId);
    },

    spawnWingedSphere: function (savedLocalPos, savedWorldPos, meterScale, berryEl) {
      const fairy = this.acquireFairy();
      if (!fairy) return;

      const FK = window.FairyKit;
      const M = meterScale || FK.getMeterScale();

      this.el.object3D.updateMatrixWorld(true);
      const emergeWorldPos = new THREE.Vector3();

      if (berryEl && berryEl.object3D && berryEl.parentNode) {
        const cfg = (window.BerryBuilder && window.BerryBuilder.config) ? window.BerryBuilder.config : null;
        const sy = parseFloat(berryEl.dataset.targetScaleY) || M;
        const localOrigin = berryEl.object3D.position.clone();
        localOrigin.y -= (cfg && typeof cfg.coreOffsetY === 'number' ? cfg.coreOffsetY : 0.40) * sy;
        localOrigin.y += FK.readFiniteNumber(C.spawnOffsetY, -0.35) * M;
        emergeWorldPos.copy(localOrigin).applyMatrix4(this.el.object3D.matrixWorld);
      } else if (savedLocalPos) {
        const localOrigin = savedLocalPos.clone();
        localOrigin.y += FK.readFiniteNumber(C.spawnOffsetY, -0.35) * M;
        emergeWorldPos.copy(localOrigin).applyMatrix4(this.el.object3D.matrixWorld);
      } else if (savedWorldPos) {
        emergeWorldPos.copy(savedWorldPos);
        emergeWorldPos.y += FK.readFiniteNumber(C.spawnOffsetY, -0.35) * M;
      }

      const hasCam = FK.getLiveCameraPose(this.el.sceneEl, this.camPose);

      if (hasCam && C.spawnForwardNudge > 0) {
        this.tmpToCam.copy(this.camPose.pos).sub(emergeWorldPos);
        const rawDist = this.tmpToCam.length();
        const nudge = Math.min(C.spawnForwardNudge * M, rawDist * 0.25);
        if (rawDist > 0.05 && nudge > 0) {
          emergeWorldPos.addScaledVector(this.tmpToCam.divideScalar(rawDist), nudge);
        }
      }

      const waitBelowMeters = FK.readFiniteNumber(C.waitOffsetBelowFlowerY, 0.48);
      const waitWorldPos = emergeWorldPos.clone();
      waitWorldPos.y -= waitBelowMeters * M;

      const rCore = Math.max(0.01, Number(C.sphereRadius) || 0.30) * M;
      const rHalo = Math.max(rCore * 1.15, Number(C.haloRadius) || 0.62) * M;
      FK.applyFairyDimensions(fairy, {
        coreRadiusScene:  rCore,
        haloRadiusScene:  rHalo,
        wingWidthScene:   Math.max(0.02, Number(C.wingWidth) || 0.65) * M,
        wingHeightScene:  Math.max(0.02, Number(C.wingHeight) || 0.42) * M,
        haloEnabled:      Boolean(V.haloEnabled),
        wingPivotZFactor: -0.24
      });

      let baseYawRad = 0;
      if (hasCam) {
        baseYawRad = Math.atan2(
          this.camPose.pos.x - waitWorldPos.x,
          this.camPose.pos.z - waitWorldPos.z
        );
      }

      const dropDurSec = FK.readNonNegativeNumber(C.dropDownDurationSec, 0.3);
      const waitSec = FK.readNonNegativeNumber(C.hoverWaitDurationSec, 2.0);
      const shouldDrop = dropDurSec > 0 && Math.abs(waitBelowMeters) > 0.001;

      fairy.meterScale = M;
      fairy.useFrontApproach = this.shouldUseFrontApproach();
      fairy.emergePos.copy(emergeWorldPos);
      fairy.waitPos.copy(waitWorldPos);
      fairy.basePos.copy(shouldDrop ? emergeWorldPos : waitWorldPos);
      fairy.baseYawRad = baseYawRad;
      fairy.lookStartSide = Math.random() < 0.5 ? -1 : 1;
      fairy.dropElapsed = 0;
      fairy.hoverElapsed = 0;
      fairy.swingElapsed = 0;
      fairy.settleElapsed = 0;
      fairy.approachElapsed = 0;
      fairy.flightElapsed = 0;
      fairy.wingPhase = Math.random() * Math.PI * 2;
      fairy.bobPhase = Math.random() * Math.PI * 2;
      fairy.swoopSide = Math.random() < 0.5 ? -1 : 1;
      fairy.swingSide = fairy.swoopSide;

      fairy.root.position.copy(fairy.basePos);
      fairy.root.scale.set(1, 1, 1);
      this.tmpEuler.set(0, baseYawRad, 0, 'YXZ');
      fairy.root.quaternion.setFromEuler(this.tmpEuler);
      fairy.root.visible = true;

      if (shouldDrop) {
        fairy.phase = 'dropping';
      } else if (waitSec > 0) {
        fairy.phase = 'hovering';
      } else {
        this.beginFlightFromWait(fairy, M);
      }

      if (fairy.root.parent !== this.fairyLayer) {
        this.fairyLayer.add(fairy.root);
      }

      this.unregisterFairyAudio(fairy);
      fairy.audioId = `berry-fairy-${this.nextAudioUid++}`;
      if (window.FairyAudio && typeof window.FairyAudio.registerFairyForAudio === 'function') {
        window.FairyAudio.registerFairyForAudio(fairy.audioId, fairy.root, {
          type:     '3d',
          category: 'world',
          visible:  true
        });
      }

      this.activeFairies.push(fairy);
    },

    // =========================================================================
    // 4. PER-FRAME ANIMATION TICK
    //    dropping -> hovering -> swinging-to-front -> front-settle -> final-approach
    // =========================================================================
    tick: function (time, timeDelta) {
      if (!C.enabled || this.activeFairies.length === 0) return;

      const FK = window.FairyKit;
      if (!FK.getLiveCameraPose(this.el.sceneEl, this.camPose)) return;

      const dt = Math.min((timeDelta || 16) / 1000, 0.1);
      const tSec = time * 0.001;
      const flapAmpRad = THREE.MathUtils.degToRad(Number(V.wingFlapAngleDeg) || 44.0);
      const baseFlapSpeed = Number(V.wingFlapSpeed) || 34.0;

      const dropDurSec = FK.readNonNegativeNumber(C.dropDownDurationSec, 0.3);
      const hoverWaitSec = FK.readNonNegativeNumber(C.hoverWaitDurationSec, 2.0);
      const hoverBobAmp = FK.readNonNegativeNumber(C.hoverBobAmplitude, 0.02);
      const hoverBobSpd = FK.readNonNegativeNumber(C.hoverBobSpeed, 4.0);
      const hoverFlapMult = FK.readNonNegativeNumber(C.hoverWingFlapMultiplier, 1.0);

      const lookEnabled = Boolean(C.lookAroundEnabled);
      const lookMaxYawRad = THREE.MathUtils.degToRad(FK.readNonNegativeNumber(C.lookAroundMaxAngleDeg, 110.0));
      const lookSpeed = FK.readNonNegativeNumber(C.lookAroundSpeed, 2.2);
      const lookPitchRad = THREE.MathUtils.degToRad(FK.readFiniteNumber(C.lookAroundPitchDeg, 8.0));
      const lookPattern = (C.lookAroundPattern === 'sweep') ? 'sweep' : 'glances';
      const turnSmooth = Math.max(0.5, FK.readNonNegativeNumber(C.flightTurnSmoothness, 8.5));

      const hitDistMeters = Math.max(0.05, Number(C.cameraHitDistance) || 0.35);
      const frontDistMeters = this.getEffectiveFrontDistMeters();
      const clearanceMeters = Math.min(
        FK.readNonNegativeNumber(C.headClearanceRadius, 0.65),
        frontDistMeters * 0.85
      );
      const frontSettleSec = FK.readNonNegativeNumber(C.frontSettlePauseSec, 0.05);
      const finalSpeed = Math.max(0.2, Number(C.finalApproachSpeed) || 3.45);
      const approachCurveAmp = FK.readNonNegativeNumber(C.finalApproachCurveAmp, 0.02);
      const maxFlightSec = Math.max(0.5, Number(C.maxFlightSec) || 10.0);
      const arriveMult = Math.max(0.1, Math.min(2.0, Number(C.arriveScaleMultiplier) || 0.32));

      let closestTintDistMeters = Infinity;
      let anyHitThisFrame = false;

      for (let i = this.activeFairies.length - 1; i >= 0; i--) {
        const f = this.activeFairies[i];
        const M = f.meterScale > 0.0001 ? f.meterScale : 1.0;
        const baseHaloScene = Math.max(0.02, Number(C.haloRadius) || 0.62) * M;

        // STAGE 1: GLIDE DOWN BELOW OPENED FLOWER
        if (f.phase === 'dropping') {
          f.dropElapsed += dt;
          const rawT = dropDurSec > 0 ? Math.min(1.0, f.dropElapsed / dropDurSec) : 1.0;
          const easedT = 1.0 - Math.pow(1.0 - rawT, 3);

          f.root.position.lerpVectors(f.emergePos, f.waitPos, easedT);
          f.root.scale.set(1, 1, 1);
          this.tmpEuler.set(0, f.baseYawRad, 0, 'YXZ');
          f.root.quaternion.setFromEuler(this.tmpEuler);

          FK.animateWingsAndHalo(f, f, dt, tSec, {
            flapSpeed:           baseFlapSpeed * hoverFlapMult,
            flapAmpRad:          flapAmpRad,
            restYawRad:          -0.36,
            baseHaloRadiusScene: baseHaloScene,
            pulsePhase:          f.bobPhase
          });

          if (rawT >= 1.0) {
            f.basePos.copy(f.waitPos);
            f.root.position.copy(f.waitPos);
            f.hoverElapsed = 0;
            if (hoverWaitSec > 0) {
              f.phase = 'hovering';
            } else {
              this.beginFlightFromWait(f, M);
            }
          }
          continue;
        }

        // STAGE 2: WAIT BELOW FLOWER, BOB & CURIOUSLY LOOK AROUND
        if (f.phase === 'hovering') {
          f.hoverElapsed += dt;

          const hoverBobY = (hoverBobAmp > 0)
            ? Math.sin(f.hoverElapsed * hoverBobSpd) * hoverBobAmp * M
            : 0;

          f.root.position.set(f.waitPos.x, f.waitPos.y + hoverBobY, f.waitPos.z);
          f.root.scale.set(1, 1, 1);

          let yawOffset = 0;
          let pitchOffset = 0;
          let rollOffset = 0;

          if (lookEnabled && lookMaxYawRad > 0) {
            const look = FK.evaluateLookAround(
              f.hoverElapsed,
              hoverWaitSec,
              lookPattern,
              lookSpeed,
              f.lookStartSide
            );
            yawOffset = look.yawNorm * lookMaxYawRad;
            pitchOffset = look.pitchNorm * lookPitchRad;
            rollOffset = -look.yawNorm * 0.10;
          }

          this.tmpEuler.set(pitchOffset, f.baseYawRad + yawOffset, rollOffset, 'YXZ');
          this.tmpTargetQuat.setFromEuler(this.tmpEuler);
          f.root.quaternion.slerp(this.tmpTargetQuat, 1.0 - Math.exp(-12.0 * dt));

          FK.animateWingsAndHalo(f, f, dt, tSec, {
            flapSpeed:           baseFlapSpeed * hoverFlapMult,
            flapAmpRad:          flapAmpRad,
            restYawRad:          -0.36,
            baseHaloRadiusScene: baseHaloScene,
            pulsePhase:          f.bobPhase
          });

          if (f.hoverElapsed >= hoverWaitSec) {
            this.beginFlightFromWait(f, M);
          }
          continue;
        }

        // PHASE 1: OUT-OF-VIEW-SAFE CURVE AROUND TO FRONT STAGING POINT
        if (f.phase === 'swinging-to-front') {
          f.swingElapsed += dt;
          const dur = Math.max(0.2, f.swingDuration);
          const rawT = Math.min(1.0, f.swingElapsed / dur);
          const u = rawT < 0.5
            ? 2 * rawT * rawT
            : 1 - Math.pow(-2 * rawT + 2, 2) / 2;

          this.computeFrontEntryWorldPos(this.tmpFrontPos, M);

          this.tmpFromCam.copy(f.swingStartPos).sub(this.camPose.pos);
          const startDist = this.tmpFromCam.length();
          const forwardDot = startDist > 0.001
            ? this.tmpFromCam.dot(this.camPose.forward) / startDist
            : 1.0;
          const behindFactor = Math.max(0, Math.min(1, (0.55 - forwardDot) / 1.55));

          this.tmpMidPos.lerpVectors(f.swingStartPos, this.tmpFrontPos, 0.52);
          const gentleSwoop = (C.swoopEnabled && C.swoopAmplitude > 0) ? C.swoopAmplitude : 0.45;
          this.tmpMidPos.addScaledVector(
            this.camPose.right,
            f.swingSide * gentleSwoop * M * (1.0 - behindFactor)
          );

          const sideClearMeters = Math.max(clearanceMeters * 1.45, frontDistMeters * 0.85);
          this.tmpSideArcPos.copy(this.camPose.pos)
            .addScaledVector(this.camPose.right, f.swingSide * sideClearMeters * M)
            .addScaledVector(this.camPose.forward, frontDistMeters * 0.42 * M)
            .addScaledVector(this.camPose.up, FK.readFiniteNumber(C.frontEntryOffsetY, 0.0) * M);

          this.tmpCtrlPos.lerpVectors(this.tmpMidPos, this.tmpSideArcPos, behindFactor);

          const invU = 1.0 - u;
          this.tmpPrevPos.copy(f.root.position);
          this.tmpVisualPos.set(0, 0, 0)
            .addScaledVector(f.swingStartPos, invU * invU)
            .addScaledVector(this.tmpCtrlPos, 2 * invU * u)
            .addScaledVector(this.tmpFrontPos, u * u);

          if (C.bobAmplitude > 0) {
            const bobEnv = Math.sin(rawT * Math.PI);
            this.tmpVisualPos.y += Math.sin(tSec * (Number(C.bobSpeed) || 8.0) + f.bobPhase)
              * C.bobAmplitude * 0.65 * M * bobEnv;
          }

          // Head-clearance bubble safeguard
          const clearanceScene = clearanceMeters * M;
          if (clearanceScene > 0.01) {
            this.tmpFromCam.copy(this.tmpVisualPos).sub(this.camPose.pos);
            const curCamDist = this.tmpFromCam.length();
            if (curCamDist < clearanceScene) {
              if (curCamDist < 0.001) {
                this.tmpFromCam.copy(this.camPose.right).multiplyScalar(f.swingSide);
              } else {
                this.tmpFromCam.divideScalar(curCamDist);
                if (this.tmpFromCam.dot(this.camPose.forward) < -0.45) {
                  this.tmpFromCam.addScaledVector(this.camPose.right, f.swingSide * 0.5).normalize();
                }
              }
              this.tmpVisualPos.copy(this.camPose.pos).addScaledVector(this.tmpFromCam, clearanceScene);
            }
          }

          f.root.position.copy(this.tmpVisualPos);

          const curScale = 1.0 + (arriveMult - 1.0) * u;
          f.root.scale.set(curScale, curScale, curScale);

          this.tmpVel.copy(f.root.position).sub(this.tmpPrevPos);
          if (rawT < 0.78 && this.tmpVel.lengthSq() > 0.000001) {
            this.tmpLookTarget.copy(f.root.position).add(this.tmpVel);
            this.tmpLookMat.lookAt(this.tmpLookTarget, f.root.position, this.tmpWorldUp);
          } else {
            this.tmpLookMat.lookAt(this.camPose.pos, f.root.position, this.tmpWorldUp);
          }
          this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
          f.root.quaternion.slerp(this.tmpTargetQuat, 1.0 - Math.exp(-turnSmooth * dt));

          FK.animateWingsAndHalo(f, f, dt, tSec, {
            flapSpeed:           baseFlapSpeed * 1.12,
            flapAmpRad:          flapAmpRad,
            restYawRad:          -0.36,
            baseHaloRadiusScene: baseHaloScene,
            pulsePhase:          f.bobPhase
          });

          if (!C.delayTintUntilFrontApproach) {
            const distM = f.root.position.distanceTo(this.camPose.pos) / M;
            if (distM < closestTintDistMeters) closestTintDistMeters = distM;
          }

          if (rawT >= 1.0) {
            f.root.position.copy(this.tmpFrontPos);
            f.basePos.copy(this.tmpFrontPos);
            if (frontSettleSec > 0) {
              f.phase = 'front-settle';
              f.settleElapsed = 0;
            } else {
              this.beginFinalFrontApproach(f, M);
            }
          }
          continue;
        }

        // OPTIONAL FRONT BEAT: BRIEF HOVER RIGHT IN FRONT OF USER'S GAZE
        if (f.phase === 'front-settle') {
          f.settleElapsed += dt;
          this.computeFrontEntryWorldPos(this.tmpFrontPos, M);

          const settleBob = Math.sin(tSec * 9.0 + f.bobPhase) * 0.015 * M;
          this.tmpFrontPos.addScaledVector(this.camPose.up, settleBob);
          f.root.position.lerp(this.tmpFrontPos, 1.0 - Math.exp(-12.0 * dt));
          f.root.scale.set(arriveMult, arriveMult, arriveMult);

          this.tmpLookMat.lookAt(this.camPose.pos, f.root.position, this.tmpWorldUp);
          this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
          f.root.quaternion.slerp(this.tmpTargetQuat, 1.0 - Math.exp(-12.0 * dt));

          FK.animateWingsAndHalo(f, f, dt, tSec, {
            flapSpeed:           baseFlapSpeed * 1.08,
            flapAmpRad:          flapAmpRad,
            restYawRad:          -0.36,
            baseHaloRadiusScene: baseHaloScene,
            pulsePhase:          f.bobPhase
          });

          if (!C.delayTintUntilFrontApproach) {
            const distM = f.root.position.distanceTo(this.camPose.pos) / M;
            if (distM < closestTintDistMeters) closestTintDistMeters = distM;
          }

          if (f.settleElapsed >= frontSettleSec) {
            this.beginFinalFrontApproach(f, M);
          }
          continue;
        }

        // PHASE 2: HEAD-ON FINAL APPROACH INTO THE LIVE CAMERA
        if (f.phase === 'final-approach') {
          f.approachElapsed += dt;

          let remainingDistMeters = 0;
          let progress = 0;

          if (C.lockApproachToFrontAxis) {
            f.approachDistMeters = Math.max(0, f.approachDistMeters - finalSpeed * dt);
            remainingDistMeters = f.approachDistMeters;

            const span = Math.max(0.05, f.approachStartDistMeters - hitDistMeters);
            progress = Math.max(0, Math.min(1, (f.approachStartDistMeters - remainingDistMeters) / span));

            const offsetFade = 1.0 - progress;
            const offX = FK.readFiniteNumber(C.frontEntryOffsetX, 0.0) * offsetFade;
            const offY = FK.readFiniteNumber(C.frontEntryOffsetY, 0.0) * offsetFade;

            this.tmpVisualPos.copy(this.camPose.pos)
              .addScaledVector(this.camPose.forward, remainingDistMeters * M)
              .addScaledVector(this.camPose.right, offX * M)
              .addScaledVector(this.camPose.up, offY * M);
          } else {
            this.tmpToCam.copy(this.camPose.pos).sub(f.basePos);
            const distScene = this.tmpToCam.length();
            const stepScene = finalSpeed * M * dt;

            if (distScene > 0.001) {
              this.tmpDir.copy(this.tmpToCam).divideScalar(distScene);
              f.basePos.addScaledVector(this.tmpDir, Math.min(stepScene, distScene));
            }
            remainingDistMeters = Math.max(0, f.basePos.distanceTo(this.camPose.pos) / M);

            const span = Math.max(0.05, f.approachStartDistMeters - hitDistMeters);
            progress = Math.max(0, Math.min(1, (f.approachStartDistMeters - remainingDistMeters) / span));
            this.tmpVisualPos.copy(f.basePos);
          }

          if (approachCurveAmp > 0) {
            const env = Math.sin(progress * Math.PI);
            const weaveX = Math.sin(tSec * 11.0 + f.bobPhase) * approachCurveAmp * M * env * f.swingSide;
            const weaveY = Math.cos(tSec * 9.0 + f.bobPhase) * approachCurveAmp * 0.7 * M * env;
            this.tmpVisualPos
              .addScaledVector(this.camPose.right, weaveX)
              .addScaledVector(this.camPose.up, weaveY);
          }

          f.root.position.copy(this.tmpVisualPos);
          f.root.scale.set(arriveMult, arriveMult, arriveMult);

          this.tmpLookMat.lookAt(this.camPose.pos, f.root.position, this.tmpWorldUp);
          this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
          f.root.quaternion.slerp(this.tmpTargetQuat, 1.0 - Math.exp(-14.0 * dt));

          FK.animateWingsAndHalo(f, f, dt, tSec, {
            flapSpeed:           baseFlapSpeed * 1.28,
            flapAmpRad:          flapAmpRad,
            restYawRad:          -0.36,
            baseHaloRadiusScene: baseHaloScene,
            pulsePhase:          f.bobPhase
          });

          const hitCamera = remainingDistMeters <= hitDistMeters;
          const timedOut = f.approachElapsed >= maxFlightSec;

          if (hitCamera || timedOut) {
            if (hitCamera) anyHitThisFrame = true;
            this.despawnFairy(f, i, hitCamera);
            continue;
          }

          const tintDist = this.computeOverlayTintDistance(
            remainingDistMeters,
            f.approachStartDistMeters,
            hitDistMeters
          );
          if (tintDist < closestTintDistMeters) {
            closestTintDistMeters = tintDist;
          }
          continue;
        }

        // FALLBACK DIRECT FLIGHT (Used only if alwaysApproachFromFront is false or scope is 'first-five-only')
        f.flightElapsed += dt;

        this.tmpToCam.copy(this.camPose.pos).sub(f.basePos);
        const distToCam = this.tmpToCam.length();
        const hitDistScene = hitDistMeters * M;

        let stepScene = 0;
        let progress = 0;

        if (C.useFixedDuration) {
          const totalDur = Math.max(0.2, Number(C.flightDurationSec) || 1.5);
          const remaining = Math.max(0.016, totalDur - f.flightElapsed);
          stepScene = distToCam * Math.min(1.0, dt / remaining);
          progress = Math.min(1.0, f.flightElapsed / totalDur);
        } else {
          stepScene = Math.max(0.1, Number(C.flightSpeed) || 8.0) * M * dt;
          progress = Math.max(0, Math.min(1.0, 1.0 - (distToCam / Math.max(0.01, f.initialDist))));
        }

        const hitCamera = distToCam <= hitDistScene || (distToCam - stepScene) <= hitDistScene;
        const timedOut = f.flightElapsed >= maxFlightSec;

        if (hitCamera || timedOut) {
          if (hitCamera) anyHitThisFrame = true;
          this.despawnFairy(f, i, hitCamera);
          continue;
        }

        this.tmpDir.copy(this.tmpToCam).divideScalar(distToCam);
        f.basePos.addScaledVector(this.tmpDir, stepScene);

        const remainingDistMeters = Math.max(0, (distToCam - stepScene) / M);
        if (remainingDistMeters < closestTintDistMeters) {
          closestTintDistMeters = remainingDistMeters;
        }

        const envelope = Math.sin(progress * Math.PI);
        this.tmpVisualPos.copy(f.basePos);

        if (C.swoopEnabled && C.swoopAmplitude > 0) {
          this.tmpSide.crossVectors(this.tmpDir, this.tmpWorldUp);
          if (this.tmpSide.lengthSq() < 0.0001) {
            this.tmpSide.set(1, 0, 0);
          } else {
            this.tmpSide.normalize();
          }
          this.tmpVisualPos.addScaledVector(
            this.tmpSide,
            f.swoopSide * C.swoopAmplitude * M * envelope
          );
        }

        if (C.bobAmplitude > 0) {
          const bobOffset = Math.sin(tSec * (Number(C.bobSpeed) || 8.0) + f.bobPhase)
            * C.bobAmplitude * M * envelope;
          this.tmpVisualPos.y += bobOffset;
        }

        f.root.position.copy(this.tmpVisualPos);

        const currentMult = 1.0 + (arriveMult - 1.0) * progress;
        f.root.scale.set(currentMult, currentMult, currentMult);

        this.tmpLookMat.lookAt(this.camPose.pos, f.root.position, this.tmpWorldUp);
        this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
        f.root.quaternion.slerp(this.tmpTargetQuat, 1.0 - Math.exp(-turnSmooth * dt));

        FK.animateWingsAndHalo(f, f, dt, tSec, {
          flapSpeed:           baseFlapSpeed,
          flapAmpRad:          flapAmpRad,
          restYawRad:          -0.36,
          baseHaloRadiusScene: baseHaloScene,
          pulsePhase:          f.bobPhase
        });
      }

      // Drive fairy-overlay.js yellowish-white wash ONLY from Phase 2 (or legacy direct flights)
      if (!anyHitThisFrame && window.FairyOverlay) {
        if (Number.isFinite(closestTintDistMeters)) {
          window.FairyOverlay.updateApproach(closestTintDistMeters, hitDistMeters);
        } else if (typeof window.FairyOverlay.clearApproachIfIdle === 'function') {
          window.FairyOverlay.clearApproachIfIdle();
        }
      }
    },

    clearAllPendingTimers: function () {
      this.pendingTimers.forEach((id) => clearTimeout(id));
      this.pendingTimers.clear();
    },

    detachAll: function () {
      for (let i = 0; i < this.fairyPool.length; i++) {
        const f = this.fairyPool[i];
        this.unregisterFairyAudio(f);
        if (f.root && f.root.parent) {
          f.root.parent.remove(f.root);
        }
      }
      this.fairyPool = [];
      this.activeFairies = [];

      if (this.fairyLayer && this.fairyLayer.parent) {
        this.fairyLayer.parent.remove(this.fairyLayer);
      }
    }
  });

  function ensureBerryFairyMounted() {
    if (!C.enabled) return;
    const container = document.getElementById('world-jungle-container');
    if (container && !container.hasAttribute('berry-fairy-manager')) {
      container.setAttribute('berry-fairy-manager', '');
    }
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', ensureBerryFairyMounted, { once: true });
  } else {
    ensureBerryFairyMounted();
  }
})();