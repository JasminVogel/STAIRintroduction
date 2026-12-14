(function () {
  const noopRaycast = function () {};
  let sharedResources = null;

  function getConfig() {
    return window.JungleConfig || {};
  }

  function getVisualConfig() {
    const cfg = getConfig();
    return cfg.fairyVisuals || {
      sphereColor:             '#fffbe0',
      sphereEmissiveColor:     '#db66ff',
      sphereEmissiveIntensity: 1.50,
      haloEnabled:             true,
      haloColor:               '#fb7cff',
      haloOpacity:             0.38,
      wingColor:               '#f2fff8',
      wingOpacity:             0.68,
      wingFlapSpeed:           34.0,
      wingFlapAngleDeg:        44.0
    };
  }

  function getRenderOrders() {
    const cfg = getConfig();
    return (cfg.theme && cfg.theme.renderOrder) ? cfg.theme.renderOrder : {
      qrUnderlay:       1,
      letterBorder:     4,
      qrWall:           5,
      depthBarrier:     15,
      opaqueWorld:      20,
      translucentWorld: 21
    };
  }

  // =========================================================================
  // 1. SHARED NUMERIC, ANGLE, RANDOM & STAGGER-DELAY HELPERS
  // =========================================================================
  function readNonNegativeNumber(val, fallback) {
    return (typeof val === 'number' && !Number.isNaN(val)) ? Math.max(0, val) : fallback;
  }

  function readFiniteNumber(val, fallback) {
    return (typeof val === 'number' && Number.isFinite(val)) ? val : fallback;
  }

  function smoothstep01(t) {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  }

  function shortestAngleDiffRad(targetRad, currentRad) {
    let diff = targetRad - currentRad;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
  }

  function quaternionAngleDeg(qA, qB) {
    const dot = Math.min(1.0, Math.abs(qA.dot(qB)));
    return THREE.MathUtils.radToDeg(2.0 * Math.acos(dot));
  }

  function shuffleInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function buildStaggerDelayList(count, minSec, maxSec, mode) {
    const delays = [];
    if (count <= 0) return delays;

    const span = Math.max(0, maxSec - minSec);
    if (span <= 0.0001) {
      for (let i = 0; i < count; i++) delays.push(minSec);
      return delays;
    }

    if (mode === 'shuffled-intervals' && count > 1) {
      const bucketSpan = span / count;
      for (let i = 0; i < count; i++) {
        const jitter = (0.12 + Math.random() * 0.76) * bucketSpan;
        delays.push(minSec + i * bucketSpan + jitter);
      }
      return shuffleInPlace(delays);
    }

    for (let i = 0; i < count; i++) {
      delays.push(minSec + Math.random() * span);
    }
    return delays;
  }

  // =========================================================================
  // 2. LIVE XR CAMERA, STAIR LOGO WORLD POSE, SCALE & RAYCAST-IGNORE HELPERS
  // =========================================================================
  function getMeterScale() {
    return (window.frozenAnchor && window.frozenAnchor.meterScale > 0.0001)
      ? window.frozenAnchor.meterScale
      : 1.0;
  }

  function getLiveCameraPose(sceneEl, outPose) {
    const camObj = (sceneEl && sceneEl.camera)
      ? sceneEl.camera
      : (() => {
          const camEl = document.getElementById('main-camera');
          return camEl ? camEl.object3D : null;
        })();

    if (!camObj) return false;

    if (typeof camObj.updateWorldMatrix === 'function') {
      camObj.updateWorldMatrix(true, false);
    } else {
      camObj.updateMatrixWorld(true);
    }
    camObj.getWorldPosition(outPose.pos);
    camObj.getWorldQuaternion(outPose.quat);
    if (outPose.right)   outPose.right.set(1, 0, 0).applyQuaternion(outPose.quat);
    if (outPose.up)      outPose.up.set(0, 1, 0).applyQuaternion(outPose.quat);
    if (outPose.forward) outPose.forward.set(0, 0, -1).applyQuaternion(outPose.quat);
    return true;
  }

  // Computes the exact live WORLD position of #stair-sign (updating parent #target-payload
  // and #wall-vines first so dead-zone QR readjustments & logoOffsetX/Y/Z stay included).
  function getStairLogoWorldPos(outVec, outInfo) {
    const logoEl = (window.QrWallAnchor && typeof window.QrWallAnchor.getLogoEntity === 'function')
      ? window.QrWallAnchor.getLogoEntity()
      : document.getElementById('stair-sign');

    if (logoEl && logoEl.object3D) {
      if (typeof logoEl.object3D.updateWorldMatrix === 'function') {
        logoEl.object3D.updateWorldMatrix(true, false);
      } else {
        const payloadEl = (window.QrWallAnchor && typeof window.QrWallAnchor.getPayloadEntity === 'function')
          ? window.QrWallAnchor.getPayloadEntity()
          : document.getElementById('target-payload');
        if (payloadEl && payloadEl.object3D) {
          payloadEl.object3D.updateMatrixWorld(true);
        }
        logoEl.object3D.updateMatrixWorld(true);
      }

      logoEl.object3D.getWorldPosition(outVec);

      const isOriginZero = outVec.lengthSq() < 0.000001;
      const anchorMoved = Boolean(
        window.frozenAnchor
        && window.frozenAnchor.locked
        && window.frozenAnchor.position.lengthSq() > 0.001
      );

      if (!isOriginZero || !anchorMoved) {
        if (outInfo) {
          outInfo.stairLogoFound = true;
          outInfo.source = 'stair-sign';
        }
        return true;
      }
    }

    if (window.QrWallAnchor && typeof window.QrWallAnchor.getLockedPose === 'function') {
      const locked = window.QrWallAnchor.getLockedPose();
      if (locked && locked.position && locked.position.lengthSq() > 0.000001) {
        outVec.copy(locked.position);
        if (outInfo) {
          outInfo.stairLogoFound = false;
          outInfo.source = 'qr-anchor-locked-pose';
        }
        return true;
      }
    }

    if (window.frozenAnchor && window.frozenAnchor.locked) {
      outVec.copy(window.frozenAnchor.position);
      if (outInfo) {
        outInfo.stairLogoFound = false;
        outInfo.source = 'frozen-anchor-fallback';
      }
      return true;
    }

    if (outInfo) {
      outInfo.stairLogoFound = false;
      outInfo.source = 'none';
    }
    return false;
  }

  function disableRaycast(object3D) {
    if (!object3D) return;
    object3D.traverse((node) => {
      if (node.isMesh || node.isSprite || node.isLine) {
        node.raycast = noopRaycast;
      }
    });
  }

  // =========================================================================
  // 3. SINGLE PROCEDURAL 3D BULB FAIRY FACTORY & SHARED MOTION PRIMITIVES
  //    Shared geometries & materials keep every fairy identical and light on GPU.
  // =========================================================================
  function createNormalizedWingGeometry() {
    const shape = new THREE.Shape();
    shape.moveTo(0.0, 0.0);
    shape.bezierCurveTo(0.24, 0.42, 0.72, 0.56, 0.98, 0.24);
    shape.bezierCurveTo(1.06, 0.10, 0.88, -0.26, 0.56, -0.34);
    shape.bezierCurveTo(0.30, -0.40, 0.12, -0.14, 0.0, 0.0);
    return new THREE.ShapeGeometry(shape, 10);
  }

  function getSharedResources() {
    if (sharedResources) return sharedResources;

    const V = getVisualConfig();
    sharedResources = {
      coreGeo:    new THREE.SphereGeometry(1.0, 16, 12),
      haloGeo:    new THREE.SphereGeometry(1.0, 14, 10),
      wingGeo:    createNormalizedWingGeometry(),
      sparkleGeo: new THREE.OctahedronGeometry(1.0, 0),

      coreMat: new THREE.MeshStandardMaterial({
        color:             new THREE.Color(V.sphereColor || '#fffbe0'),
        emissive:          new THREE.Color(V.sphereEmissiveColor || '#db66ff'),
        emissiveIntensity: readFiniteNumber(V.sphereEmissiveIntensity, 1.50),
        roughness:         0.2,
        metalness:         0.08,
        transparent:       false,
        depthTest:         true,
        depthWrite:        true
      }),

      haloMat: new THREE.MeshBasicMaterial({
        color:       new THREE.Color(V.haloColor || '#fb7cff'),
        transparent: true,
        opacity:     readFiniteNumber(V.haloOpacity, 0.38),
        depthTest:   true,
        depthWrite:  false,
        blending:    THREE.AdditiveBlending
      }),

      wingMat: new THREE.MeshBasicMaterial({
        color:       new THREE.Color(V.wingColor || '#f2fff8'),
        transparent: true,
        opacity:     readFiniteNumber(V.wingOpacity, 0.68),
        side:        THREE.DoubleSide,
        depthTest:   true,
        depthWrite:  false
      })
    };

    return sharedResources;
  }

  // Updates shared 3D fairy materials live if window.JungleConfig.fairyVisuals is edited at runtime
  function syncFairyVisuals() {
    if (!sharedResources) return;
    const V = getVisualConfig();

    sharedResources.coreMat.color.set(V.sphereColor || '#fffbe0');
    sharedResources.coreMat.emissive.set(V.sphereEmissiveColor || '#db66ff');
    sharedResources.coreMat.emissiveIntensity = readFiniteNumber(V.sphereEmissiveIntensity, 1.50);
    sharedResources.coreMat.needsUpdate = true;

    sharedResources.haloMat.color.set(V.haloColor || '#fb7cff');
    sharedResources.haloMat.opacity = readFiniteNumber(V.haloOpacity, 0.38);
    sharedResources.haloMat.needsUpdate = true;

    sharedResources.wingMat.color.set(V.wingColor || '#f2fff8');
    sharedResources.wingMat.opacity = readFiniteNumber(V.wingOpacity, 0.68);
    sharedResources.wingMat.needsUpdate = true;
  }

  function createFairyRig(opts) {
    const o = opts || {};
    const res = getSharedResources();
    const V = getVisualConfig();
    const orders = getRenderOrders();

    const opaqueOrder = readFiniteNumber(o.opaqueRenderOrder, orders.opaqueWorld);
    const transOrder  = readFiniteNumber(o.translucentRenderOrder, orders.translucentWorld);
    const tagKey      = o.userDataFlag || 'isBerryFairy';

    const root = new THREE.Group();
    root.name = o.name || 'procedural-fairy-rig';
    if (o.visible === false) root.visible = false;

    const coreMesh = new THREE.Mesh(res.coreGeo, res.coreMat);
    coreMesh.name = 'fairy-core-sphere';
    coreMesh.renderOrder = opaqueOrder;
    coreMesh.frustumCulled = false;
    coreMesh.userData[tagKey] = true;
    coreMesh.raycast = noopRaycast;
    root.add(coreMesh);

    const haloMesh = new THREE.Mesh(res.haloGeo, res.haloMat);
    haloMesh.name = 'fairy-halo-sphere';
    haloMesh.renderOrder = transOrder;
    haloMesh.frustumCulled = false;
    haloMesh.userData[tagKey] = true;
    haloMesh.raycast = noopRaycast;
    haloMesh.visible = (typeof o.haloEnabled === 'boolean') ? o.haloEnabled : Boolean(V.haloEnabled);
    root.add(haloMesh);

    const rightWingPivot = new THREE.Group();
    rightWingPivot.name = 'fairy-wing-right-pivot';
    const rightWingMesh = new THREE.Mesh(res.wingGeo, res.wingMat);
    rightWingMesh.renderOrder = transOrder;
    rightWingMesh.frustumCulled = false;
    rightWingMesh.userData[tagKey] = true;
    rightWingMesh.raycast = noopRaycast;
    rightWingPivot.add(rightWingMesh);
    root.add(rightWingPivot);

    const leftWingPivot = new THREE.Group();
    leftWingPivot.name = 'fairy-wing-left-pivot';
    const leftWingMesh = new THREE.Mesh(res.wingGeo, res.wingMat);
    leftWingMesh.renderOrder = transOrder;
    leftWingMesh.frustumCulled = false;
    leftWingMesh.userData[tagKey] = true;
    leftWingMesh.raycast = noopRaycast;
    leftWingPivot.add(leftWingMesh);
    root.add(leftWingPivot);

    return {
      root:           root,
      coreMesh:       coreMesh,
      haloMesh:       haloMesh,
      rightWingPivot: rightWingPivot,
      rightWingMesh:  rightWingMesh,
      leftWingPivot:  leftWingPivot,
      leftWingMesh:   leftWingMesh
    };
  }

  function applyFairyDimensions(rig, dims) {
    const rCore   = Math.max(0.005, dims.coreRadiusScene);
    const rHalo   = Math.max(rCore * 1.1, dims.haloRadiusScene);
    const wWidth  = Math.max(0.01, dims.wingWidthScene);
    const wHeight = Math.max(0.01, dims.wingHeightScene);
    const pivotZ  = (typeof dims.wingPivotZFactor === 'number') ? dims.wingPivotZFactor : -0.22;

    rig.coreMesh.scale.set(rCore, rCore, rCore);
    rig.haloMesh.visible = Boolean(dims.haloEnabled);
    rig.haloMesh.scale.set(rHalo, rHalo, rHalo);

    rig.rightWingPivot.position.set(rCore * 0.78, rCore * 0.12, rCore * pivotZ);
    rig.rightWingMesh.scale.set(wWidth, wHeight, 1.0);

    rig.leftWingPivot.position.set(-rCore * 0.78, rCore * 0.12, rCore * pivotZ);
    rig.leftWingMesh.scale.set(-wWidth, wHeight, 1.0);
  }

  function animateWingsAndHalo(rig, state, dt, tSec, opts) {
    const V = getVisualConfig();
    const flapSpeed  = (opts && typeof opts.flapSpeed === 'number') ? opts.flapSpeed : (Number(V.wingFlapSpeed) || 34.0);
    const flapAmpRad = (opts && typeof opts.flapAmpRad === 'number')
      ? opts.flapAmpRad
      : THREE.MathUtils.degToRad(Number(V.wingFlapAngleDeg) || 44.0);
    const restYaw    = (opts && typeof opts.restYawRad === 'number') ? opts.restYawRad : -0.36;

    state.wingPhase += dt * flapSpeed;
    const flap = Math.sin(state.wingPhase) * flapAmpRad;
    const cant = Math.cos(state.wingPhase) * 0.14;

    rig.rightWingPivot.rotation.set(0, restYaw + flap, cant);
    rig.leftWingPivot.rotation.set(0, -restYaw - flap, -cant);

    if (rig.haloMesh.visible && opts && opts.baseHaloRadiusScene > 0) {
      const pulsePhase = (typeof opts.pulsePhase === 'number') ? opts.pulsePhase : 0;
      const pulseFreq  = (typeof opts.pulseFreq === 'number') ? opts.pulseFreq : 10.0;
      const pulseAmp   = (typeof opts.pulseAmp === 'number') ? opts.pulseAmp : 0.10;
      const pulse = opts.baseHaloRadiusScene * (0.94 + pulseAmp * Math.sin(tSec * pulseFreq + pulsePhase));
      rig.haloMesh.scale.set(pulse, pulse, pulse);
    }
  }

  function evaluateLookAround(elapsedSec, totalWaitSec, pattern, speed, startSide) {
    if (pattern === 'sweep') {
      const phase = elapsedSec * speed;
      return {
        yawNorm:   Math.sin(phase) * startSide,
        pitchNorm: Math.sin(phase * 1.5 + 0.4)
      };
    }

    const cycleDur = Math.max(0.4, (totalWaitSec > 0 ? totalWaitSec : 2.0) * (2.2 / Math.max(0.2, speed)));
    const u = (elapsedSec / cycleDur) % 1.0;

    let yawNorm = 0;
    let pitchNorm = 0;

    if (u < 0.20) {
      const k = smoothstep01(u / 0.20);
      yawNorm = k;
      pitchNorm = Math.sin(k * Math.PI) * 0.45 + k * 0.55;
    } else if (u < 0.46) {
      const holdT = (u - 0.20) / 0.26;
      yawNorm = 1.0 - Math.sin(holdT * Math.PI) * 0.06;
      pitchNorm = 0.55 + Math.sin(holdT * Math.PI) * 0.25;
    } else if (u < 0.72) {
      const k = smoothstep01((u - 0.46) / 0.26);
      yawNorm = 1.0 - 2.0 * k;
      pitchNorm = 0.55 - 1.15 * k;
    } else if (u < 0.93) {
      const holdT = (u - 0.72) / 0.21;
      yawNorm = -1.0 + Math.sin(holdT * Math.PI) * 0.06;
      pitchNorm = -0.60 - Math.sin(holdT * Math.PI) * 0.20;
    } else {
      const k = smoothstep01((u - 0.93) / 0.07);
      yawNorm = -1.0 + k;
      pitchNorm = -0.60 * (1.0 - k);
    }

    return {
      yawNorm:   yawNorm * startSide,
      pitchNorm: pitchNorm
    };
  }

  function disposeSharedResources() {
    if (!sharedResources) return;
    if (sharedResources.coreGeo)    sharedResources.coreGeo.dispose();
    if (sharedResources.haloGeo)    sharedResources.haloGeo.dispose();
    if (sharedResources.wingGeo)    sharedResources.wingGeo.dispose();
    if (sharedResources.sparkleGeo) sharedResources.sparkleGeo.dispose();
    if (sharedResources.coreMat)    sharedResources.coreMat.dispose();
    if (sharedResources.haloMat)    sharedResources.haloMat.dispose();
    if (sharedResources.wingMat)    sharedResources.wingMat.dispose();
    sharedResources = null;
  }

  // =========================================================================
  // 4. SHARED 2D UI HELPERS (Font, Color Sync, Fallback Fairy SVG, Tap Guard)
  // =========================================================================
  function ensureHandwrittenFontLoaded() {
    const theme = getConfig().theme || {};
    if (theme.loadGoogleFont === false) return;
    if (document.getElementById('jungle-shared-google-font')) return;

    const link = document.createElement('link');
    link.id = 'jungle-shared-google-font';
    link.rel = 'stylesheet';
    link.href = theme.googleFontHref || 'https://fonts.googleapis.com/css2?family=Shantell+Sans:wght@600;700&display=swap';
    (document.head || document.documentElement).appendChild(link);
  }

  function parseRgbTriplet(colorInput, fallback) {
    const str = String(colorInput || fallback || '255, 248, 214').trim();
    const hexMatch = str.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) {
      let hex = hexMatch[1];
      if (hex.length === 3) {
        hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
      }
      return `${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)}`;
    }
    const rgbMatch = str.match(/(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/);
    if (rgbMatch) {
      return `${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}`;
    }
    return fallback || '255, 248, 214';
  }

  // Derives CSS rgba(...) directly from fairyVisuals.haloColor so 2D HUD fairies match 3D glow
  function getHaloGlowRgba(alpha) {
    const V = getVisualConfig();
    const rgb = parseRgbTriplet(V.haloColor || V.sphereEmissiveColor || '#fb7cff', '251, 124, 255');
    const clampedA = Math.max(0, Math.min(1, readFiniteNumber(alpha, 0.85)));
    return `rgba(${rgb}, ${clampedA})`;
  }

  // Fallback 2D bulb-fairy SVG dynamically tinted from window.JungleConfig.fairyVisuals
  function createFallbackFairySvg(uniquePrefix, cssClassName) {
    const V = getVisualConfig();
    const coreColor = V.sphereColor || '#fffbe0';
    const glowCore  = V.sphereEmissiveColor || '#db66ff';
    const haloColor = V.haloColor || glowCore;
    const wingColor = V.wingColor || '#f2fff8';

    const prefix = String(uniquePrefix || 'fkFairy').replace(/[^a-zA-Z0-9_-]/g, '');
    const haloId = `${prefix}_Halo`;
    const wingId = `${prefix}_Wing`;
    const cls    = cssClassName || 'fk-fairy-svg';
    return `
      <svg class="${cls}" viewBox="0 0 140 140" width="100%" height="100%" aria-hidden="true">
        <defs>
          <radialGradient id="${haloId}" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.98"/>
            <stop offset="32%" stop-color="${glowCore}" stop-opacity="0.82"/>
            <stop offset="68%" stop-color="${haloColor}" stop-opacity="0.38"/>
            <stop offset="100%" stop-color="${haloColor}" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="${wingId}" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92"/>
            <stop offset="100%" stop-color="${wingColor}" stop-opacity="0.48"/>
          </linearGradient>
        </defs>
        <circle cx="70" cy="70" r="56" fill="url(#${haloId})"/>
        <path d="M62 68 C46 42, 16 32, 14 54 C12 68, 36 74, 58 72 Z" fill="url(#${wingId})" stroke="#ffffff" stroke-opacity="0.7" stroke-width="1.4"/>
        <path d="M62 74 C44 82, 24 98, 34 108 C44 114, 56 96, 62 78 Z" fill="url(#${wingId})" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1.2"/>
        <path d="M78 68 C94 42, 124 32, 126 54 C128 68, 104 74, 82 72 Z" fill="url(#${wingId})" stroke="#ffffff" stroke-opacity="0.7" stroke-width="1.4"/>
        <path d="M78 74 C96 82, 116 98, 106 108 C96 114, 84 96, 78 78 Z" fill="url(#${wingId})" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1.2"/>
        <circle cx="70" cy="70" r="19" fill="${coreColor}" stroke="${glowCore}" stroke-width="2.6"/>
        <circle cx="64" cy="64" r="6" fill="#ffffff" opacity="0.95"/>
      </svg>
    `;
  }

  function bindIsolatedTap(el, onTrigger) {
    if (!el || typeof onTrigger !== 'function') return;
    let lastTouchMs = 0;

    el.addEventListener('touchstart', (e) => {
      e.stopPropagation();
    }, { passive: true });

    el.addEventListener('touchend', (e) => {
      e.preventDefault();
      e.stopPropagation();
      lastTouchMs = performance.now();
      onTrigger(e);
    });

    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('pointerup', (e) => e.stopPropagation());

    el.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - lastTouchMs < 450) return;
      onTrigger(e);
    });
  }

  window.FairyKit = {
    readNonNegativeNumber:       readNonNegativeNumber,
    readFiniteNumber:            readFiniteNumber,
    smoothstep01:                smoothstep01,
    shortestAngleDiffRad:        shortestAngleDiffRad,
    quaternionAngleDeg:          quaternionAngleDeg,
    shuffleInPlace:              shuffleInPlace,
    buildStaggerDelayList:       buildStaggerDelayList,
    getMeterScale:               getMeterScale,
    getLiveCameraPose:           getLiveCameraPose,
    getStairLogoWorldPos:        getStairLogoWorldPos,
    disableRaycast:              disableRaycast,
    getSharedResources:          getSharedResources,
    syncFairyVisuals:            syncFairyVisuals,
    createFairyRig:              createFairyRig,
    applyFairyDimensions:        applyFairyDimensions,
    animateWingsAndHalo:         animateWingsAndHalo,
    evaluateLookAround:          evaluateLookAround,
    disposeSharedResources:      disposeSharedResources,
    ensureHandwrittenFontLoaded: ensureHandwrittenFontLoaded,
    parseRgbTriplet:             parseRgbTriplet,
    getHaloGlowRgba:             getHaloGlowRgba,
    createFallbackFairySvg:      createFallbackFairySvg,
    bindIsolatedTap:             bindIsolatedTap
  };
})();