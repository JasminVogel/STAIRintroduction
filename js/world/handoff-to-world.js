(function () {
  const QR_CFG = (window.JungleConfig && window.JungleConfig.qrWall) ? window.JungleConfig.qrWall : {};
  const POS    = QR_CFG.positions   || { logoOffsetX: 0.0, logoOffsetY: 0.15, logoOffsetZ: 0.14 };
  const ORBIT  = QR_CFG.orbitAnchor || {};
  const LOGO   = QR_CFG.logo        || {};
  const PHYS_W = QR_CFG.physicalWidthMeters || 0.15;

  function createPoseAccumulator() {
    return {
      count:    0,
      posSum:   new THREE.Vector3(),
      quatRef:  new THREE.Quaternion(),
      quatSum:  new THREE.Quaternion(0, 0, 0, 0),
      scaleSum: 0
    };
  }

  function resetPoseAccumulator(acc) {
    acc.count = 0;
    acc.posSum.set(0, 0, 0);
    acc.quatSum.set(0, 0, 0, 0);
    acc.scaleSum = 0;
  }

  function pushPoseSample(acc, pos, quat, scale) {
    acc.posSum.add(pos);
    if (acc.count === 0) {
      acc.quatRef.copy(quat);
      acc.quatSum.set(quat.x, quat.y, quat.z, quat.w);
    } else {
      // Align hemisphere (q and -q represent the same rotation) to prevent 180° flips
      const sign = acc.quatRef.dot(quat) < 0 ? -1 : 1;
      acc.quatSum.x += quat.x * sign;
      acc.quatSum.y += quat.y * sign;
      acc.quatSum.z += quat.z * sign;
      acc.quatSum.w += quat.w * sign;
    }
    acc.scaleSum += scale;
    acc.count++;
  }

  function readAveragedPose(acc, outPos, outQuat) {
    const n = Math.max(1, acc.count);
    outPos.copy(acc.posSum).divideScalar(n);
    outQuat.copy(acc.quatSum);
    if (outQuat.lengthSq() > 0.000001) {
      outQuat.normalize();
    } else {
      outQuat.copy(acc.quatRef);
    }
    return acc.scaleSum / n;
  }

  AFRAME.registerComponent('handoff-to-world', {
    schema: {
      handoffDelayMs:     { type: 'number', default: 1200 },
      qrHeightAboveFloor: { type: 'number', default: 1.3 }
    },

    init: function () {
      this.hasFound = false;
      this.hasDetachedPayload = false;
      this.hasLockedInitialPose = false;
      this.isTargetVisible = false;
      this.foundAtMs = 0;
      this.targetName = this.el.getAttribute('name') || 'StairTarget';

      // Initial stabilization accumulator & safety timer
      this.initialAcc = createPoseAccumulator();
      this.initialStabilizeTimerId = null;

      // Latest raw optical pose from 8th Wall's Image Target events
      this.hasCapturedPose = false;
      this.latestTargetPos = new THREE.Vector3();
      this.latestTargetQuat = new THREE.Quaternion();
      this.latestTargetScale = 1.0;

      // Locked reference pose (center of the current dead-zone orbit radius)
      this.lockedPosition = new THREE.Vector3();
      this.lockedQuaternion = new THREE.Quaternion();
      this.lockedYawRad = 0;
      this.lockedScale = 1.0;
      this.initialLockedScale = 1.0;

      // Dead-zone confirmation accumulator & smooth/snap readjustment state
      this.confirmAcc = createPoseAccumulator();
      this.cooldownUntilMs = 0;
      this.isReadjusting = false;
      this.readjustElapsedSec = 0;
      this.goalPos = new THREE.Vector3();
      this.goalQuat = new THREE.Quaternion();
      this.goalYawRad = 0;
      this.goalScale = 1.0;
      this.lastDebugLogMs = 0;

      // Reusable scratch vectors (zero per-frame GC allocations)
      this.tmpForward = new THREE.Vector3();
      this.tmpScaleVec = new THREE.Vector3();
      this.tmpAvgPos = new THREE.Vector3();
      this.tmpAvgQuat = new THREE.Quaternion();
      this.debugOrbitMesh = null;

      // Cached wall & ceiling references
      this.logoPlaneEl = document.getElementById(LOGO.entityId || 'stair-sign');
      this.logoBaseScale = new THREE.Vector3(1, 1, 1);
      this.logoFinalWidth = LOGO.logoWidth || 1.25;
      this.logoFinalHeight = LOGO.logoHeight || 0.60;
      this.payloadEl = document.getElementById('target-payload');
      this.wallVinesEl = document.getElementById('wall-vines');
      this.jungleEl = null;

      this.setupQrLogoSign();
      this.setupExtraQrRenderPriority();

      // Anchor helper consumed directly by js/finale/stair-cta-visuals.js & stair-finale.js
      window.QrWallAnchor = {
        getLogoEntity:    () => this.logoPlaneEl || document.getElementById(LOGO.entityId || 'stair-sign'),
        getPayloadEntity: () => this.payloadEl,
        getLogoMetrics:   () => ({
          width:     this.logoFinalWidth,
          height:    this.logoFinalHeight,
          baseScale: this.logoBaseScale.clone(),
          baseColor: LOGO.logoColor || '#ffffff'
        }),
        getLockedPose: () => ({
          position:   this.lockedPosition.clone(),
          quaternion: this.lockedQuaternion.clone(),
          scale:      this.lockedScale,
          yawRad:     this.lockedYawRad
        })
      };

      // 8th Wall Image Target events
      this.onTargetFound = ({ detail }) => {
        if (!detail || detail.name !== this.targetName) return;
        this.isTargetVisible = true;
        this.captureRawTargetPose(detail);

        if (!this.hasFound) {
          this.hasFound = true;
          this.foundAtMs = performance.now();

          window.dispatchEvent(new CustomEvent('qr-target-scanned', {
            detail: { name: this.targetName }
          }));

          this.detachPayloadAndPlaceRaw(
            this.latestTargetPos,
            this.latestTargetQuat,
            this.latestTargetScale
          );

          if (this.wallVinesEl) {
            this.wallVinesEl.setAttribute('animation__grow', {
              property: 'scale',
              from:     '0 0 0',
              to:       '1 1 1',
              dur:      1500,
              easing:   'easeOutElastic'
            });
          }

          this.collectInitialSampleOrFinalize();
          return;
        }

        if (!this.hasLockedInitialPose) {
          this.collectInitialSampleOrFinalize();
          return;
        }

        this.evaluateDeadZoneAndMaybeReadjust();
      };

      this.onTargetUpdated = ({ detail }) => {
        if (!detail || detail.name !== this.targetName) return;
        this.isTargetVisible = true;
        this.captureRawTargetPose(detail);

        if (!this.hasFound) return;

        if (!this.hasLockedInitialPose) {
          this.collectInitialSampleOrFinalize();
          return;
        }

        this.evaluateDeadZoneAndMaybeReadjust();
      };

      this.onTargetLost = ({ detail } = {}) => {
        if (detail && detail.name && detail.name !== this.targetName) return;
        this.isTargetVisible = false;
        resetPoseAccumulator(this.confirmAcc);

        if (this.hasFound && !this.hasLockedInitialPose && this.initialAcc.count > 0) {
          this.finalizeInitialLockedPose();
        }

        if (this.hasFound && this.payloadEl) {
          this.payloadEl.object3D.visible = true;
        }

        if (this.isReadjusting) {
          this.freezeMidGlideAsLockedPose();
        }
      };

      this.el.sceneEl.addEventListener('xrimagefound', this.onTargetFound);
      this.el.sceneEl.addEventListener('xrimageupdated', this.onTargetUpdated);
      this.el.sceneEl.addEventListener('xrimagelost', this.onTargetLost);
    },

    remove: function () {
      clearTimeout(this.initialStabilizeTimerId);
      if (this.el && this.el.sceneEl) {
        this.el.sceneEl.removeEventListener('xrimagefound', this.onTargetFound);
        this.el.sceneEl.removeEventListener('xrimageupdated', this.onTargetUpdated);
        this.el.sceneEl.removeEventListener('xrimagelost', this.onTargetLost);
      }
      this.disposeDebugOrbitVisual();
      if (window.QrWallAnchor) delete window.QrWallAnchor;
    },

    getJungleContainer: function () {
      if (!this.jungleEl) {
        this.jungleEl = document.getElementById('world-jungle-container');
      }
      return this.jungleEl;
    },

    getLiveMeterScale: function (scaleSample) {
      if (typeof scaleSample === 'number' && scaleSample > 0.0001) {
        return scaleSample / PHYS_W;
      }
      if (this.lockedScale > 0.0001) {
        return this.lockedScale / PHYS_W;
      }
      return window.FairyKit.getMeterScale();
    },

    computeDistanceMeters: function (posA, posB, meterScale, horizontalOnly) {
      const safeM = meterScale > 0.0001 ? meterScale : 1.0;
      const dx = posA.x - posB.x;
      const dy = horizontalOnly ? 0 : (posA.y - posB.y);
      const dz = posA.z - posB.z;
      return Math.sqrt(dx * dx + dy * dy + dz * dz) / safeM;
    },

    isScaleSpike: function (candidateScale, referenceScale) {
      if (!(candidateScale > 0.0001) || !(referenceScale > 0.0001)) return false;
      const maxRatio = Number(ORBIT.maxScaleChangeRatio) || 0;
      if (maxRatio <= 1.0) return false;
      const ratio = candidateScale / referenceScale;
      return ratio > maxRatio || ratio < (1.0 / maxRatio);
    },

    resolveAppliedPayloadScale: function (candidateScale) {
      if (ORBIT.scaleReadjustMode === 'lock-initial') {
        return this.initialLockedScale > 0.0001 ? this.initialLockedScale : this.lockedScale;
      }
      if (typeof candidateScale === 'number' && candidateScale > 0.0001) {
        return candidateScale;
      }
      return this.lockedScale;
    },

    logScaleDiagnostics: function (tag, distMeters, angleDiffDeg) {
      if (!ORBIT.debugLogs) return;
      const payloadScale = this.payloadEl ? this.payloadEl.object3D.scale.x : 0;
      const logoEl = this.logoPlaneEl || document.getElementById(LOGO.entityId || 'stair-sign');
      const logoScale = logoEl ? logoEl.object3D.scale.x : 0;
      console.log(
        `🎯 [QR Anchor] ${tag} | ` +
        `LivePos (${this.latestTargetPos.x.toFixed(3)}, ${this.latestTargetPos.y.toFixed(3)}, ${this.latestTargetPos.z.toFixed(3)}) | ` +
        `LockedPos (${this.lockedPosition.x.toFixed(3)}, ${this.lockedPosition.y.toFixed(3)}, ${this.lockedPosition.z.toFixed(3)}) | ` +
        `Dist: ${distMeters.toFixed(3)}m | Angle: ${angleDiffDeg.toFixed(1)}° | ` +
        `LiveScale: ${this.latestTargetScale.toFixed(4)} | PayloadScale: ${payloadScale.toFixed(4)} | LogoScale: ${logoScale.toFixed(3)}`
      );
    },

    // =========================================================================
    // OPTIONAL OFF-BY-DEFAULT WIREFRAME DEAD-ZONE VISUALIZER (TESTING ONLY)
    // =========================================================================
    updateDebugOrbitVisual: function () {
      if (!ORBIT.debugShowOrbitRadius) {
        this.disposeDebugOrbitVisual();
        return;
      }

      const M = this.getLiveMeterScale(this.lockedScale);
      const radiusScene = Math.max(0.01, Number(ORBIT.readjustRadiusMeters) || 0.15) * M;

      if (!this.debugOrbitMesh) {
        let geo;
        if (ORBIT.useHorizontalDistanceOnly) {
          geo = new THREE.RingGeometry(0.96, 1.0, 36);
          geo.rotateX(-Math.PI / 2);
        } else {
          geo = new THREE.SphereGeometry(1.0, 16, 12);
        }
        const mat = new THREE.MeshBasicMaterial({
          color:       0x00ffe1,
          wireframe:   true,
          transparent: true,
          opacity:     0.32,
          depthTest:   true,
          depthWrite:  false
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = 'qr-deadzone-orbit-debug';
        mesh.renderOrder = 21;
        mesh.frustumCulled = false;
        window.FairyKit.disableRaycast(mesh);
        this.el.sceneEl.object3D.add(mesh);
        this.debugOrbitMesh = mesh;
      }

      this.debugOrbitMesh.position.copy(this.lockedPosition);
      this.debugOrbitMesh.scale.set(radiusScene, radiusScene, radiusScene);
      this.debugOrbitMesh.visible = true;
    },

    disposeDebugOrbitVisual: function () {
      if (!this.debugOrbitMesh) return;
      if (this.debugOrbitMesh.parent) {
        this.debugOrbitMesh.parent.remove(this.debugOrbitMesh);
      }
      if (this.debugOrbitMesh.geometry) this.debugOrbitMesh.geometry.dispose();
      if (this.debugOrbitMesh.material) this.debugOrbitMesh.material.dispose();
      this.debugOrbitMesh = null;
    },

    // =========================================================================
    // 1. STANDALONE CENTERED STAIR LOGO PNG SETUP (#stair-sign)
    // =========================================================================
    setupQrLogoSign: function () {
      const planeEl = document.getElementById(LOGO.entityId || 'stair-sign');
      const imgEl = document.getElementById(LOGO.assetId || 'stair-png');
      if (!planeEl) return;
      this.logoPlaneEl = planeEl;

      const applySignMaterialAndLayer = () => {
        const clampedOpacity = Math.max(0, Math.min(1, LOGO.logoOpacity));
        const useTransparentPass = Boolean(LOGO.logoTransparent) || clampedOpacity < 1.0;

        planeEl.object3D.traverse((node) => {
          if (!node.isMesh || node.userData.isStairCtaHitbox) return;
          if (node.parent && node.parent.name === 'stair-finale-cta-group') return;

          node.frustumCulled = false;
          node.renderOrder = LOGO.logoRenderOrder;

          const mats = Array.isArray(node.material) ? node.material : [node.material];
          mats.forEach((m) => {
            if (!m) return;
            m.opacity = clampedOpacity;
            m.transparent = useTransparentPass;
            m.alphaTest = LOGO.logoAlphaTest;
            m.depthTest = true;
            m.depthWrite = !useTransparentPass;
            m.needsUpdate = true;
          });
        });
      };

      const applyAllLogoSettings = () => {
        planeEl.setAttribute('visible', Boolean(LOGO.logoVisible));
        planeEl.object3D.visible = Boolean(LOGO.logoVisible);

        const finalWidth = Math.max(0.001, Number(LOGO.logoWidth) || 1.0);
        let finalHeight = Math.max(0.001, Number(LOGO.logoHeight) || 0.5);

        if (LOGO.logoAutoMatchAspectRatio && imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
          finalHeight = finalWidth * (imgEl.naturalHeight / imgEl.naturalWidth);
        }

        this.logoFinalWidth = finalWidth;
        this.logoFinalHeight = finalHeight;

        planeEl.setAttribute('geometry', {
          primitive: 'plane',
          width:     finalWidth,
          height:    finalHeight
        });

        const sx = (LOGO.logoScale || 1.0) * (LOGO.logoScaleX || 1.0);
        const sy = (LOGO.logoScale || 1.0) * (LOGO.logoScaleY || 1.0);
        this.logoBaseScale.set(sx, sy, 1);

        const ox = typeof POS.logoOffsetX === 'number' ? POS.logoOffsetX : 0.0;
        const oy = typeof POS.logoOffsetY === 'number' ? POS.logoOffsetY : 0.15;
        const oz = typeof POS.logoOffsetZ === 'number' ? POS.logoOffsetZ : 0.14;

        planeEl.setAttribute('position', `${ox} ${oy} ${oz}`);
        planeEl.setAttribute('rotation', `${LOGO.logoRotationX} ${LOGO.logoRotationY} ${LOGO.logoRotationZ}`);
        planeEl.setAttribute('scale', `${sx} ${sy} 1`);

        planeEl.object3D.position.set(ox, oy, oz);
        planeEl.object3D.rotation.order = 'YXZ';
        planeEl.object3D.rotation.set(
          THREE.MathUtils.degToRad(LOGO.logoRotationX),
          THREE.MathUtils.degToRad(LOGO.logoRotationY),
          THREE.MathUtils.degToRad(LOGO.logoRotationZ)
        );
        planeEl.object3D.scale.set(sx, sy, 1);

        const clampedOpacity = Math.max(0, Math.min(1, LOGO.logoOpacity));
        const useTransparentPass = Boolean(LOGO.logoTransparent) || clampedOpacity < 1.0;

        planeEl.setAttribute('material', {
          src:         `#${LOGO.assetId}`,
          shader:      'flat',
          color:       LOGO.logoColor || '#ffffff',
          opacity:     clampedOpacity,
          transparent: useTransparentPass,
          alphaTest:   LOGO.logoAlphaTest,
          side:        LOGO.logoSide || 'double',
          depthTest:   true,
          depthWrite:  !useTransparentPass
        });

        applySignMaterialAndLayer();
      };

      this._applyLogoSettings = applyAllLogoSettings;

      applyAllLogoSettings();
      if (!planeEl.hasLoaded) {
        planeEl.addEventListener('loaded', applyAllLogoSettings, { once: true });
      }
      planeEl.addEventListener('object3dset', applySignMaterialAndLayer);
      planeEl.addEventListener('materialtextureloaded', applySignMaterialAndLayer);

      if (imgEl && !imgEl.complete) {
        imgEl.addEventListener('load', applyAllLogoSettings, { once: true });
        imgEl.addEventListener('error', () => {
          console.error(`❌ Could not load Stair Logo PNG: "${imgEl.getAttribute('src')}" — check filename & capitalization in ./assets/`);
        }, { once: true });
      }

      window.updateQrLogo = (overrides) => {
        if (overrides && typeof overrides === 'object') {
          ['logoOffsetX', 'logoOffsetY', 'logoOffsetZ'].forEach((key) => {
            if (key in overrides) POS[key] = overrides[key];
          });
          Object.assign(LOGO, overrides);
        }
        applyAllLogoSettings();
      };
    },

    setupExtraQrRenderPriority: function () {
      const underlays = this.el.querySelectorAll('.qr-underlay');
      underlays.forEach((el) => {
        const applyUnderlay = () => {
          el.object3D.traverse((node) => {
            if (node.isMesh) {
              node.renderOrder = 1;
              const mats = Array.isArray(node.material) ? node.material : [node.material];
              mats.forEach((m) => {
                if (!m) return;
                m.depthWrite = false;
                m.needsUpdate = true;
              });
            }
          });
        };
        el.hasLoaded ? applyUnderlay() : el.addEventListener('loaded', applyUnderlay, { once: true });
      });
    },

    captureRawTargetPose: function (detail) {
      if (detail.position) {
        this.latestTargetPos.set(detail.position.x, detail.position.y, detail.position.z);
        this.hasCapturedPose = true;
      }
      if (detail.rotation) {
        this.latestTargetQuat.set(
          detail.rotation.x,
          detail.rotation.y,
          detail.rotation.z,
          detail.rotation.w
        ).normalize();
      }
      if (typeof detail.scale === 'number' && detail.scale > 0.0001) {
        this.latestTargetScale = detail.scale;
      }
    },

    computeWallAlignmentFromQuat: function (qrWorldQuat) {
      this.tmpForward.set(0, 0, 1).applyQuaternion(qrWorldQuat);
      this.tmpForward.y = 0;
      if (this.tmpForward.lengthSq() > 0.0001) {
        this.tmpForward.normalize();
      } else {
        this.tmpForward.set(0, 0, 1);
      }
      const wallYawRadians = Math.atan2(this.tmpForward.x, this.tmpForward.z);
      return { qrForwardArrow: this.tmpForward.clone(), wallYawRadians };
    },

    // Detaches #target-payload directly under <a-scene> once (zero matrix decomposition drift)
    detachPayloadAndPlaceRaw: function (pos, quat, scale) {
      if (!this.payloadEl) return;
      const sceneObj = this.el.sceneEl.object3D;
      const payloadObj = this.payloadEl.object3D;

      if (!this.hasDetachedPayload) {
        this.hasDetachedPayload = true;
        sceneObj.add(payloadObj);
      }

      const safeScale = scale > 0.0001 ? scale : 1.0;
      payloadObj.position.copy(pos);
      payloadObj.quaternion.copy(quat);
      payloadObj.scale.set(safeScale, safeScale, safeScale);
      payloadObj.visible = true;
      payloadObj.updateMatrixWorld(true);
    },

    // =========================================================================
    // 2. INITIAL DETECTION: BRIEF MULTI-FRAME STABILIZATION -> DEAD-ZONE LOCK
    // =========================================================================
    collectInitialSampleOrFinalize: function () {
      if (this.hasLockedInitialPose || !this.hasCapturedPose) return;

      pushPoseSample(
        this.initialAcc,
        this.latestTargetPos,
        this.latestTargetQuat,
        this.latestTargetScale
      );

      const avgScale = readAveragedPose(this.initialAcc, this.tmpAvgPos, this.tmpAvgQuat);
      this.detachPayloadAndPlaceRaw(this.tmpAvgPos, this.tmpAvgQuat, avgScale);

      const neededFrames = Math.max(1, Math.round(Number(ORBIT.initialStabilizeFrames) || 6));
      if (this.initialAcc.count >= neededFrames) {
        this.finalizeInitialLockedPose();
        return;
      }

      if (!this.initialStabilizeTimerId) {
        const maxWaitMs = Math.max(100, Number(ORBIT.initialStabilizeMaxMs) || 500);
        this.initialStabilizeTimerId = setTimeout(() => {
          this.initialStabilizeTimerId = null;
          if (!this.hasLockedInitialPose && this.initialAcc.count > 0) {
            this.finalizeInitialLockedPose();
          }
        }, maxWaitMs);
      }
    },

    finalizeInitialLockedPose: function () {
      if (this.hasLockedInitialPose || !this.payloadEl) return;
      clearTimeout(this.initialStabilizeTimerId);
      this.initialStabilizeTimerId = null;
      this.hasLockedInitialPose = true;

      const avgScale = this.initialAcc.count > 0
        ? readAveragedPose(this.initialAcc, this.tmpAvgPos, this.tmpAvgQuat)
        : this.latestTargetScale;

      if (this.initialAcc.count === 0) {
        this.tmpAvgPos.copy(this.latestTargetPos);
        this.tmpAvgQuat.copy(this.latestTargetQuat);
      }

      const activeScale = avgScale > 0.0001 ? avgScale : 1.0;
      const { qrForwardArrow, wallYawRadians } = this.computeWallAlignmentFromQuat(this.tmpAvgQuat);

      this.detachPayloadAndPlaceRaw(this.tmpAvgPos, this.tmpAvgQuat, activeScale);

      this.lockedPosition.copy(this.tmpAvgPos);
      this.lockedQuaternion.copy(this.tmpAvgQuat);
      this.lockedYawRad = wallYawRadians;
      this.lockedScale = activeScale;
      this.initialLockedScale = activeScale;

      window.frozenAnchor.position.copy(this.tmpAvgPos);
      window.frozenAnchor.meterScale = activeScale / PHYS_W;
      window.frozenAnchor.floorY = this.tmpAvgPos.y - this.data.qrHeightAboveFloor;
      window.frozenAnchor.wallNormal.copy(qrForwardArrow);
      window.frozenAnchor.wallYawRadians = wallYawRadians;
      window.frozenAnchor.locked = true;

      this.cooldownUntilMs = performance.now() + (Math.max(0, Number(ORBIT.readjustCooldownSec) || 0) * 1000);
      this.updateDebugOrbitVisual();
      this.logScaleDiagnostics(`INITIAL LOCK (${this.initialAcc.count} frames)`, 0, 0);
    },

    // =========================================================================
    // 3. DEAD-ZONE ORBIT RADIUS CHECK (Runs Only on Active QR Tracking Updates)
    // =========================================================================
    evaluateDeadZoneAndMaybeReadjust: function () {
      if (!this.hasCapturedPose || !this.hasLockedInitialPose) return;

      const liveM = this.getLiveMeterScale(this.latestTargetScale);
      const maxJump = (typeof ORBIT.maxSnapJumpMeters === 'number' && ORBIT.maxSnapJumpMeters > 0)
        ? ORBIT.maxSnapJumpMeters
        : Infinity;

      if (this.isReadjusting) {
        const jumpFromGoal = this.computeDistanceMeters(
          this.latestTargetPos,
          this.goalPos,
          liveM,
          Boolean(ORBIT.useHorizontalDistanceOnly)
        );
        const scaleBad = this.isScaleSpike(this.latestTargetScale, this.goalScale);

        if (jumpFromGoal <= maxJump && !scaleBad) {
          this.goalPos.lerp(this.latestTargetPos, 0.35);
          this.goalQuat.slerp(this.latestTargetQuat, 0.35).normalize();
          const { wallYawRadians } = this.computeWallAlignmentFromQuat(this.goalQuat);
          this.goalYawRad = wallYawRadians;
          const nextScale = this.resolveAppliedPayloadScale(this.latestTargetScale);
          this.goalScale += (nextScale - this.goalScale) * 0.35;
        }
        return;
      }

      const now = performance.now();
      if (now < this.cooldownUntilMs) {
        resetPoseAccumulator(this.confirmAcc);
        return;
      }

      const distMeters = this.computeDistanceMeters(
        this.latestTargetPos,
        this.lockedPosition,
        liveM,
        Boolean(ORBIT.useHorizontalDistanceOnly)
      );
      const scaleSpike = this.isScaleSpike(this.latestTargetScale, this.lockedScale);

      if (distMeters > maxJump || scaleSpike) {
        if (ORBIT.debugLogs && (now - this.lastDebugLogMs >= 450)) {
          this.lastDebugLogMs = now;
          console.warn(
            `⚠️ [QR Anchor] Ignored tracking spike | Dist: ${distMeters.toFixed(2)}m | ` +
            `LiveScale: ${this.latestTargetScale.toFixed(4)} vs Locked: ${this.lockedScale.toFixed(4)}`
          );
        }
        return;
      }

      const radiusMeters = Math.max(0, Number(ORBIT.readjustRadiusMeters) || 0.15);
      const angleThresholdDeg = (typeof ORBIT.readjustAngleDeg === 'number' && ORBIT.readjustAngleDeg > 0)
        ? ORBIT.readjustAngleDeg
        : Infinity;

      const angleDiffDeg = Number.isFinite(angleThresholdDeg)
        ? window.FairyKit.quaternionAngleDeg(this.lockedQuaternion, this.latestTargetQuat)
        : 0;

      const outsideRadius = distMeters > radiusMeters;
      const outsideAngle  = Number.isFinite(angleThresholdDeg) && (angleDiffDeg > angleThresholdDeg);
      const isOutsideDeadZone = outsideRadius || outsideAngle;

      if (ORBIT.debugLogs && (now - this.lastDebugLogMs >= 500)) {
        this.lastDebugLogMs = now;
        this.logScaleDiagnostics(
          `CHECK (${isOutsideDeadZone ? `OUT ${this.confirmAcc.count + 1}/${ORBIT.confirmOutsideFrames}` : 'IN DEAD-ZONE'})`,
          distMeters,
          angleDiffDeg
        );
      }

      if (!isOutsideDeadZone) {
        resetPoseAccumulator(this.confirmAcc);
        return;
      }

      pushPoseSample(
        this.confirmAcc,
        this.latestTargetPos,
        this.latestTargetQuat,
        this.latestTargetScale
      );

      const neededFrames = Math.max(1, Math.round(Number(ORBIT.confirmOutsideFrames) || 1));
      if (this.confirmAcc.count < neededFrames) return;

      const avgScale = readAveragedPose(this.confirmAcc, this.tmpAvgPos, this.tmpAvgQuat);
      resetPoseAccumulator(this.confirmAcc);

      const appliedScale = this.resolveAppliedPayloadScale(avgScale);
      const { wallYawRadians: liveYawRad } = this.computeWallAlignmentFromQuat(this.tmpAvgQuat);

      this.goalPos.copy(this.tmpAvgPos);
      this.goalQuat.copy(this.tmpAvgQuat);
      this.goalYawRad = liveYawRad;
      this.goalScale = appliedScale;

      if (ORBIT.readjustMode === 'snap') {
        this.commitLockedPose(this.goalPos, this.goalQuat, this.goalYawRad, this.goalScale);
        this.cooldownUntilMs = now + (Math.max(0, Number(ORBIT.readjustCooldownSec) || 0) * 1000);
        this.logScaleDiagnostics('SNAP READJUST COMMITTED', distMeters, angleDiffDeg);
      } else {
        this.isReadjusting = true;
        this.readjustElapsedSec = 0;
        this.logScaleDiagnostics('SMOOTH READJUST STARTED', distMeters, angleDiffDeg);
      }
    },

    commitLockedPose: function (pos, quat, yawRad, appliedScale) {
      const safeScale = this.resolveAppliedPayloadScale(appliedScale);

      this.lockedPosition.copy(pos);
      this.lockedQuaternion.copy(quat).normalize();
      this.lockedYawRad = yawRad;
      this.lockedScale = safeScale;

      if (this.payloadEl) {
        const payloadObj = this.payloadEl.object3D;
        payloadObj.position.copy(this.lockedPosition);
        payloadObj.quaternion.copy(this.lockedQuaternion);
        payloadObj.scale.set(safeScale, safeScale, safeScale);
        payloadObj.visible = true;
        payloadObj.updateMatrixWorld(true);
      }

      if (ORBIT.applyReadjustToCeilingGrid) {
        const wallYawDeg = THREE.MathUtils.radToDeg(yawRad);
        const qrForwardArrow = new THREE.Vector3(Math.sin(yawRad), 0, Math.cos(yawRad)).normalize();

        window.frozenAnchor.position.copy(this.lockedPosition);
        window.frozenAnchor.wallNormal.copy(qrForwardArrow);
        window.frozenAnchor.wallYawRadians = yawRad;
        window.frozenAnchor.floorY = this.lockedPosition.y - this.data.qrHeightAboveFloor;
        window.frozenAnchor.locked = true;

        const jungleEl = this.getJungleContainer();
        if (jungleEl) {
          jungleEl.object3D.position.copy(this.lockedPosition);
          jungleEl.object3D.rotation.order = 'YXZ';
          jungleEl.object3D.rotation.set(0, yawRad, 0);
          jungleEl.object3D.updateMatrixWorld(true);

          jungleEl.setAttribute('position', `${this.lockedPosition.x} ${this.lockedPosition.y} ${this.lockedPosition.z}`);
          jungleEl.setAttribute('rotation', `0 ${wallYawDeg} 0`);
        }
      }

      this.updateDebugOrbitVisual();
    },

    freezeMidGlideAsLockedPose: function () {
      this.isReadjusting = false;
      this.readjustElapsedSec = 0;

      if (this.payloadEl) {
        const payloadObj = this.payloadEl.object3D;
        const { wallYawRadians } = this.computeWallAlignmentFromQuat(payloadObj.quaternion);
        this.lockedPosition.copy(payloadObj.position);
        this.lockedQuaternion.copy(payloadObj.quaternion).normalize();
        this.lockedYawRad = wallYawRadians;
        this.lockedScale = payloadObj.scale.x > 0.0001 ? payloadObj.scale.x : this.lockedScale;
        payloadObj.visible = true;
        payloadObj.updateMatrixWorld(true);
      }

      if (ORBIT.applyReadjustToCeilingGrid) {
        const jungleEl = this.getJungleContainer();
        if (jungleEl) {
          const pos = jungleEl.object3D.position;
          const yawRad = jungleEl.object3D.rotation.y;
          const yawDeg = THREE.MathUtils.radToDeg(yawRad);

          jungleEl.setAttribute('position', `${pos.x} ${pos.y} ${pos.z}`);
          jungleEl.setAttribute('rotation', `0 ${yawDeg} 0`);

          window.frozenAnchor.position.copy(pos);
          window.frozenAnchor.wallYawRadians = yawRad;
          window.frozenAnchor.wallNormal.set(Math.sin(yawRad), 0, Math.cos(yawRad)).normalize();
          window.frozenAnchor.floorY = pos.y - this.data.qrHeightAboveFloor;
        }
      }

      this.updateDebugOrbitVisual();
      this.logScaleDiagnostics('FROZEN ON TRACKING LOST', 0, 0);
    },

    // =========================================================================
    // 4. TICK: SMOOTH GLIDE ONLY AFTER LEAVING THE DEAD-ZONE ORBIT RADIUS
    // =========================================================================
    tick: function (time, timeDelta) {
      if (this.hasFound && this.payloadEl && !this.payloadEl.object3D.visible) {
        this.payloadEl.object3D.visible = true;
      }

      // Safety check: guarantee #wall-vines settles at 1 1 1 if elastic grow was interrupted
      if (this.hasFound && this.wallVinesEl && (performance.now() - this.foundAtMs > 1700)) {
        if (this.wallVinesEl.object3D.scale.x < 0.05) {
          this.wallVinesEl.setAttribute('scale', '1 1 1');
          this.wallVinesEl.object3D.scale.set(1, 1, 1);
        }
      }

      if (!this.isReadjusting || !this.isTargetVisible) {
        return;
      }

      const dt = Math.min((timeDelta || 16) / 1000, 0.1);
      this.readjustElapsedSec += dt;

      const alpha = 1.0 - Math.exp(-Math.max(0.2, Number(ORBIT.readjustSmoothSpeed) || 5.5) * dt);
      const goalM = this.getLiveMeterScale(this.goalScale);

      let remainingPosMeters = 0;
      let remainingAngleDeg = 0;
      let remainingScaleRatio = 0;

      if (this.payloadEl) {
        const payloadObj = this.payloadEl.object3D;
        payloadObj.position.lerp(this.goalPos, alpha);
        payloadObj.quaternion.slerp(this.goalQuat, alpha).normalize();

        const targetScale = this.resolveAppliedPayloadScale(this.goalScale);
        this.tmpScaleVec.set(targetScale, targetScale, targetScale);
        payloadObj.scale.lerp(this.tmpScaleVec, alpha);
        payloadObj.updateMatrixWorld(true);

        remainingPosMeters = this.computeDistanceMeters(
          payloadObj.position,
          this.goalPos,
          goalM,
          Boolean(ORBIT.useHorizontalDistanceOnly)
        );
        remainingAngleDeg = window.FairyKit.quaternionAngleDeg(payloadObj.quaternion, this.goalQuat);
        remainingScaleRatio = targetScale > 0.0001
          ? Math.abs(payloadObj.scale.x - targetScale) / targetScale
          : 0;
      }

      if (ORBIT.applyReadjustToCeilingGrid) {
        const jungleEl = this.getJungleContainer();
        if (jungleEl) {
          const jungleObj = jungleEl.object3D;
          jungleObj.position.lerp(this.goalPos, alpha);

          const yawDelta = window.FairyKit.shortestAngleDiffRad(this.goalYawRad, jungleObj.rotation.y);
          const nextYaw = jungleObj.rotation.y + (yawDelta * alpha);
          jungleObj.rotation.order = 'YXZ';
          jungleObj.rotation.set(0, nextYaw, 0);
          jungleObj.updateMatrixWorld(true);

          window.frozenAnchor.position.copy(jungleObj.position);
          window.frozenAnchor.wallYawRadians = nextYaw;
          window.frozenAnchor.wallNormal.set(Math.sin(nextYaw), 0, Math.cos(nextYaw)).normalize();
          window.frozenAnchor.floorY = jungleObj.position.y - this.data.qrHeightAboveFloor;
        }
      }

      const posSettled   = remainingPosMeters  <= (Number(ORBIT.lerpPosToleranceMeters) || 0.012);
      const angleSettled = remainingAngleDeg   <= (Number(ORBIT.lerpAngleToleranceDeg)  || 0.6);
      const scaleSettled = remainingScaleRatio <= (Number(ORBIT.lerpScaleToleranceRatio) || 0.015);
      const timedOut     = this.readjustElapsedSec >= (Number(ORBIT.lerpMaxDurationSec) || 1.8);

      if ((posSettled && angleSettled && scaleSettled) || timedOut) {
        this.commitLockedPose(this.goalPos, this.goalQuat, this.goalYawRad, this.goalScale);
        this.isReadjusting = false;
        this.readjustElapsedSec = 0;
        this.cooldownUntilMs = performance.now() + (Math.max(0, Number(ORBIT.readjustCooldownSec) || 0) * 1000);
        this.logScaleDiagnostics(timedOut ? 'SMOOTH SETTLED (TIMEOUT)' : 'SMOOTH SETTLED', remainingPosMeters, remainingAngleDeg);
      }
    }
  });
})();