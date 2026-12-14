(function () {
  const ROOT_CFG = window.JungleConfig || {};
  const THEME    = ROOT_CFG.theme || {};
  const ORDERS   = THEME.renderOrder || { letterBorder: 4, qrWall: 5, translucentWorld: 21 };
  const C        = ROOT_CFG.stairFinale || {};

  function getStartScaleMult() {
    return Math.max(0.2, Number(C.ctaStartScaleMultiplier) || 1.0);
  }

  function getMaxScaleMult() {
    const start = getStartScaleMult();
    return Math.max(start, Number(C.ctaMaxScaleMultiplier) || 1.45);
  }

  let isCtaActive = false;
  let ctaVisualsMounted = false;
  let ctaTargetPower = 0;
  let ctaVisualPower = 0;
  let ctaImpactBoost = 0;
  let lastCtaOpenMs = 0;

  // Non-compounding progressive growth state (captured relative to immutable baseLogoScale)
  let baseLogoScale = null;
  let arrivedFairyCount = 0;
  let totalConvergingFairies = 0;
  let currentGrowMult = getStartScaleMult();
  let targetGrowMult  = getStartScaleMult();
  let arrivalBump     = 0;

  let ctaGroup = null;
  let ctaOutlineMesh = null;
  let ctaOutlineMat = null;
  let ctaHitboxMesh = null;
  let pendingImgLoadEl = null;
  let pendingImgLoadHandler = null;

  let sparkleLayer = null;
  let burstSparkles = [];

  function getLogoEntity() {
    if (window.QrWallAnchor && typeof window.QrWallAnchor.getLogoEntity === 'function') {
      return window.QrWallAnchor.getLogoEntity();
    }
    return document.getElementById('stair-sign');
  }

  function ensureBaseLogoScaleCaptured() {
    if (baseLogoScale) return baseLogoScale;

    if (window.QrWallAnchor && typeof window.QrWallAnchor.getLogoMetrics === 'function') {
      const m = window.QrWallAnchor.getLogoMetrics();
      if (m && m.baseScale) {
        baseLogoScale = m.baseScale.clone();
        return baseLogoScale;
      }
    }

    const logoEl = getLogoEntity();
    if (logoEl && logoEl.object3D) {
      baseLogoScale = logoEl.object3D.scale.clone();
      return baseLogoScale;
    }

    baseLogoScale = new THREE.Vector3(1, 1, 1);
    return baseLogoScale;
  }

  function getStairSourceImage() {
    const imgEl = document.getElementById('stair-png');
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      return imgEl;
    }
    const logoEl = getLogoEntity();
    const logoMesh = logoEl ? logoEl.getObject3D('mesh') : null;
    const mapImg = (logoMesh && logoMesh.material && logoMesh.material.map)
      ? logoMesh.material.map.image
      : null;
    if (mapImg && (mapImg.naturalWidth || mapImg.width) > 0) {
      return mapImg;
    }
    return null;
  }

  // Renders a padded transparent canvas containing ONLY the crisp yellow border +
  // optional soft outer glow hugging the exact opaque letter pixels of STAIR.png.
  function createLetterOutlineTexture(srcImg) {
    const natW = srcImg.naturalWidth || srcImg.width;
    const natH = srcImg.naturalHeight || srcImg.height;
    if (!natW || !natH) return null;

    const maxWorkDim = 512;
    const workScale = maxWorkDim / Math.max(natW, natH);
    const workW = Math.max(32, Math.round(natW * workScale));
    const workH = Math.max(32, Math.round(natH * workScale));

    const thickness   = Math.max(1, Number(C.ctaLetterBorderThicknessPx) || 8);
    const softGlow    = Math.max(0, Number(C.ctaLetterBorderSoftGlowPx) || 0);
    const cfgPad      = Math.max(4, Math.round(Number(C.ctaLetterBorderCanvasPadPx) || 28));
    const pad         = Math.max(cfgPad, Math.ceil(thickness + softGlow * 1.6) + 4);

    const paddedW     = workW + pad * 2;
    const paddedH     = workH + pad * 2;
    const borderColor = THEME.projectYellow || '#ffe87c';

    // Step 1: Build exact yellow-tinted silhouette of STAIR.png letters
    const tintCanvas = document.createElement('canvas');
    tintCanvas.width = workW;
    tintCanvas.height = workH;
    const tintCtx = tintCanvas.getContext('2d');
    tintCtx.drawImage(srcImg, 0, 0, workW, workH);
    tintCtx.globalCompositeOperation = 'source-in';
    tintCtx.fillStyle = borderColor;
    tintCtx.fillRect(0, 0, workW, workH);

    // Step 2: Stamp radial multi-offset outline & optional glow onto padded canvas
    const outCanvas = document.createElement('canvas');
    outCanvas.width = paddedW;
    outCanvas.height = paddedH;
    const outCtx = outCanvas.getContext('2d');
    outCtx.clearRect(0, 0, paddedW, paddedH);

    if (softGlow > 0) {
      outCtx.save();
      outCtx.shadowColor = borderColor;
      outCtx.shadowBlur = softGlow;
      const glowSteps = 12;
      const glowRad = thickness * 0.85;
      for (let i = 0; i < glowSteps; i++) {
        const ang = (i / glowSteps) * Math.PI * 2;
        outCtx.drawImage(
          tintCanvas,
          pad + Math.cos(ang) * glowRad,
          pad + Math.sin(ang) * glowRad
        );
      }
      outCtx.restore();
    }

    const outerSteps = 28;
    for (let i = 0; i < outerSteps; i++) {
      const ang = (i / outerSteps) * Math.PI * 2;
      outCtx.drawImage(
        tintCanvas,
        pad + Math.cos(ang) * thickness,
        pad + Math.sin(ang) * thickness
      );
    }

    if (thickness > 3) {
      const midSteps = 16;
      const midRad = thickness * 0.5;
      for (let i = 0; i < midSteps; i++) {
        const ang = (i / midSteps) * Math.PI * 2;
        outCtx.drawImage(
          tintCanvas,
          pad + Math.cos(ang) * midRad,
          pad + Math.sin(ang) * midRad
        );
      }
    }

    // Step 3: Knock out exact opaque letter interior (matching alphaTest: 0.5 on STAIR.png)
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = workW;
    maskCanvas.height = workH;
    const maskCtx = maskCanvas.getContext('2d');
    maskCtx.drawImage(srcImg, 0, 0, workW, workH);

    try {
      const imgData = maskCtx.getImageData(0, 0, workW, workH);
      const data = imgData.data;
      for (let i = 3; i < data.length; i += 4) {
        data[i] = data[i] >= 128 ? 255 : 0;
      }
      maskCtx.putImageData(imgData, 0, 0);
    } catch (err) {
      if (C.debugLogs) {
        console.warn('⚠️ Using direct alpha knockout for Stair letter border:', err);
      }
    }

    outCtx.globalCompositeOperation = 'destination-out';
    outCtx.drawImage(maskCanvas, pad, pad);
    outCtx.globalCompositeOperation = 'source-over';

    const tex = new THREE.CanvasTexture(outCanvas);
    if ('colorSpace' in tex && THREE.SRGBColorSpace) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if ('encoding' in tex && THREE.sRGBEncoding) {
      tex.encoding = THREE.sRGBEncoding;
    }
    tex.needsUpdate = true;

    return {
      texture:     tex,
      widthRatio:  paddedW / workW,
      heightRatio: paddedH / workH
    };
  }

  function buildLetterOutlineMesh(logoW, logoH) {
    if (!C.ctaLetterBorderEnabled || !ctaGroup) return;

    const srcImg = getStairSourceImage();
    if (!srcImg) {
      const imgEl = document.getElementById('stair-png');
      if (imgEl && !imgEl.complete && !pendingImgLoadHandler) {
        pendingImgLoadEl = imgEl;
        pendingImgLoadHandler = () => {
          pendingImgLoadEl = null;
          pendingImgLoadHandler = null;
          if (ctaGroup && !ctaOutlineMesh) {
            buildLetterOutlineMesh(logoW, logoH);
          }
        };
        imgEl.addEventListener('load', pendingImgLoadHandler, { once: true });
        imgEl.addEventListener('error', () => {
          if (C.debugLogs) {
            console.warn('⚠️ Stair PNG failed to load — letter border skipped cleanly.');
          }
        }, { once: true });
      }
      return;
    }

    const result = createLetterOutlineTexture(srcImg);
    if (!result || !result.texture) return;

    const outlineGeo = new THREE.PlaneGeometry(
      logoW * result.widthRatio,
      logoH * result.heightRatio
    );
    const outlineMat = new THREE.MeshBasicMaterial({
      map:         result.texture,
      color:       new THREE.Color('#ffffff'),
      transparent: true,
      opacity:     0.0,
      side:        THREE.DoubleSide,
      depthTest:   true,
      depthWrite:  false
    });

    const outlineMesh = new THREE.Mesh(outlineGeo, outlineMat);
    outlineMesh.name = 'stair-cta-letter-border';
    outlineMesh.position.set(0, 0, -0.008); // Directly behind STAIR.png to prevent z-fighting
    outlineMesh.renderOrder = ORDERS.letterBorder;
    outlineMesh.frustumCulled = false;
    window.FairyKit.disableRaycast(outlineMesh);

    ctaOutlineMesh = outlineMesh;
    ctaOutlineMat = outlineMat;
    ctaGroup.add(outlineMesh);
  }

  function disposeVisualsOnly() {
    if (pendingImgLoadEl && pendingImgLoadHandler) {
      pendingImgLoadEl.removeEventListener('load', pendingImgLoadHandler);
      pendingImgLoadEl = null;
      pendingImgLoadHandler = null;
    }
    if (!ctaGroup) return;
    if (ctaGroup.parent) ctaGroup.parent.remove(ctaGroup);
    ctaGroup.traverse((node) => {
      if (node.isMesh) {
        if (node.geometry) node.geometry.dispose();
        if (node.material) {
          if (node.material.map) node.material.map.dispose();
          node.material.dispose();
        }
      }
    });
    ctaGroup = null;
    ctaOutlineMesh = null;
    ctaOutlineMat = null;
    ctaHitboxMesh = null;
    ctaVisualsMounted = false;
  }

  function ensureMounted() {
    if (ctaVisualsMounted && ctaGroup) return;

    const logoEl = getLogoEntity();
    if (!logoEl || !logoEl.object3D) return;

    ensureBaseLogoScaleCaptured();

    const metrics = (window.QrWallAnchor && window.QrWallAnchor.getLogoMetrics)
      ? window.QrWallAnchor.getLogoMetrics()
      : { width: 1.25, height: 0.60 };

    disposeVisualsOnly();

    const group = new THREE.Group();
    group.name = 'stair-finale-cta-group';
    ctaGroup = group;
    ctaVisualsMounted = true;

    const logoW = metrics.width || 1.25;
    const logoH = metrics.height || 0.60;

    // 1. Alpha-hugging yellow letter border strictly around STAIR.png letters (no box)
    buildLetterOutlineMesh(logoW, logoH);

    // 2. Invisible tap hitbox aligned cleanly over #stair-sign (scales automatically with #stair-sign!)
    const pad = Math.max(1.0, Number(C.ctaHitboxPadding) || 1.25);
    const hitGeo = new THREE.PlaneGeometry(logoW * pad, logoH * pad);
    const hitMat = new THREE.MeshBasicMaterial({
      colorWrite:  false,
      depthWrite:  false,
      depthTest:   false,
      transparent: false,
      side:        THREE.DoubleSide
    });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.name = 'stair-cta-tap-hitbox';
    hitMesh.position.set(0, 0, 0.03);
    hitMesh.userData.isStairCtaHitbox = true;
    hitMesh.renderOrder = ORDERS.qrWall;
    hitMesh.frustumCulled = false;
    group.add(hitMesh);

    ctaHitboxMesh = hitMesh;
    logoEl.object3D.add(group);
  }

  // =========================================================================
  // PROGRESSIVE GROWTH CONTROLS (Strictly Clamped to [start, max], Non-Compounding)
  // =========================================================================
  function setGrowthProgress(ratio) {
    const startScale = getStartScaleMult();
    const maxScale   = getMaxScaleMult();

    if (!C.ctaGrowOnArrivalEnabled) {
      targetGrowMult = startScale;
      return targetGrowMult;
    }

    const r = Math.max(0, Math.min(1, Number(ratio) || 0));
    const eased = (C.ctaGrowEasing === 'linear')
      ? r
      : (1.0 - Math.pow(1.0 - r, 2)); // 'ease-out': noticeable rewarding swell on early arrivals

    const desired = startScale + (maxScale - startScale) * eased;
    // Monotonic & strictly clamped so late/re-triggered callbacks can never exceed ctaMaxScaleMultiplier
    targetGrowMult = Math.min(maxScale, Math.max(targetGrowMult, desired));
    return targetGrowMult;
  }

  function recordFairyArrival(arrived, total) {
    ensureMounted();
    const safeTotal   = Math.max(1, Math.round(Number(total) || 1));
    const safeArrived = Math.max(0, Math.min(safeTotal, Math.round(Number(arrived) || 0)));

    totalConvergingFairies = safeTotal;
    arrivedFairyCount = Math.max(arrivedFairyCount, safeArrived);

    const ratio = arrivedFairyCount / safeTotal;
    setTargetPower(ratio);
    setGrowthProgress(ratio);
    addImpactBoost(0.45);

    const bumpAmt = Math.max(0, Number(C.ctaArrivalBumpAmount) || 0);
    if (C.ctaGrowOnArrivalEnabled && bumpAmt > 0) {
      arrivalBump = Math.min(bumpAmt * 1.35, arrivalBump + bumpAmt);
    }

    return targetGrowMult;
  }

  function activate() {
    ensureMounted();
    const wasActive = isCtaActive;
    isCtaActive = true;

    if (!wasActive && C.debugLogs) {
      console.log(`🌟 Stair Logo CTA active! Tapping #stair-sign opens: ${ROOT_CFG.ctaWebsiteUrl}`);
    }
  }

  function setClickableOnly(flag) {
    isCtaActive = Boolean(flag);
  }

  function setTargetPower(powerVal) {
    ctaTargetPower = Math.max(ctaTargetPower, Math.min(1.0, Number(powerVal) || 0));
  }

  function addImpactBoost(amount) {
    ctaImpactBoost = Math.min(1.0, ctaImpactBoost + (Number(amount) || 0.45));
  }

  function getHitTargets() {
    if (!isCtaActive) return [];
    const targets = [];
    if (ctaHitboxMesh) targets.push(ctaHitboxMesh);

    const logoEl = getLogoEntity();
    if (logoEl) {
      const logoMesh = logoEl.getObject3D('mesh');
      if (logoMesh) targets.push(logoMesh);
    }
    return targets;
  }

  // Triggered synchronously inside glow-berry.js's native tap handler to avoid popup blockers
  function openUrl() {
    if (!isCtaActive) return;
    const url = String(ROOT_CFG.ctaWebsiteUrl || '').trim();
    if (!url) return;

    const now = performance.now();
    if (now - lastCtaOpenMs < (Number(C.ctaTapCooldownMs) || 1200)) return;
    lastCtaOpenMs = now;

    if (C.debugLogs) {
      console.log(`🌐 Opening Stair CTA website: ${url}`);
    }

    if (ROOT_CFG.ctaOpenInNewTab !== false) {
      const popup = window.open(url, '_blank', 'noopener,noreferrer');
      if (!popup) {
        window.location.assign(url);
      }
    } else {
      window.location.assign(url);
    }
  }

  // =========================================================================
  // GOLDEN MERGE SPARKLE BURSTS (Attached to Finale World Layer)
  // =========================================================================
  function attachSparkleLayer(parentGroup) {
    sparkleLayer = parentGroup;
  }

  function emitGoldenMergeBurst(worldPos, count) {
    if (!sparkleLayer) return;
    const M = window.FairyKit.getMeterScale();
    const res = window.FairyKit.getSharedResources();
    const n = Math.max(1, Math.round(count || 10));
    const yellowHex = THEME.projectYellow || '#ffe87c';

    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color:       new THREE.Color(i % 3 === 0 ? '#ffffff' : yellowHex),
        transparent: true,
        opacity:     0.95,
        depthTest:   true,
        depthWrite:  false,
        blending:    THREE.AdditiveBlending
      });

      const mesh = new THREE.Mesh(res.sparkleGeo, mat);
      mesh.position.copy(worldPos);
      mesh.renderOrder = ORDERS.translucentWorld;
      mesh.frustumCulled = false;
      window.FairyKit.disableRaycast(mesh);
      sparkleLayer.add(mesh);

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = (0.45 + Math.random() * 0.95) * M;

      burstSparkles.push({
        mesh:     mesh,
        material: mat,
        age:      0,
        lifetime: 0.6 + Math.random() * 0.45,
        vx:       Math.sin(phi) * Math.cos(theta) * speed,
        vy:       Math.cos(phi) * speed,
        vz:       Math.sin(phi) * Math.sin(theta) * speed,
        baseSize: (0.024 + Math.random() * 0.028) * M,
        spinX:    (Math.random() - 0.5) * 12,
        spinY:    (Math.random() - 0.5) * 12
      });
    }
  }

  function tick(dt, tSec) {
    // 1. Update golden merge burst sparkles
    for (let i = burstSparkles.length - 1; i >= 0; i--) {
      const s = burstSparkles[i];
      s.age += dt;
      if (s.age >= s.lifetime) {
        if (s.mesh.parent) s.mesh.parent.remove(s.mesh);
        s.material.dispose();
        burstSparkles.splice(i, 1);
        continue;
      }
      const life = 1.0 - (s.age / s.lifetime);
      const drag = Math.pow(0.92, dt * 60);
      s.vx *= drag;
      s.vy *= drag;
      s.vz *= drag;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      s.mesh.rotation.x += s.spinX * dt;
      s.mesh.rotation.y += s.spinY * dt;
      s.material.opacity = life * life;
      const sz = s.baseSize * (0.3 + 0.7 * life);
      s.mesh.scale.set(sz * 0.85, sz * 1.35, sz * 0.85);
    }

    // 2. Animate progressive growth, arrival bump & synced pulsation on #stair-sign ONLY
    if (!ctaVisualsMounted && !isCtaActive) return;

    ctaVisualPower += (ctaTargetPower - ctaVisualPower) * Math.min(1.0, dt * 3.5);
    ctaImpactBoost = Math.max(0, ctaImpactBoost - dt * 2.4);

    const growSpeed = Math.max(0.5, Number(C.ctaGrowSmoothSpeed) || 5.0);
    const growAlpha = 1.0 - Math.exp(-growSpeed * dt);
    currentGrowMult += (targetGrowMult - currentGrowMult) * growAlpha;
    arrivalBump *= Math.exp(-7.5 * dt);
    if (arrivalBump < 0.0005) arrivalBump = 0;

    const logoEl = getLogoEntity();
    if (!logoEl || !logoEl.object3D) return;

    const baseScale = ensureBaseLogoScaleCaptured();
    const power = Math.max(0, Math.min(1, ctaVisualPower));
    const wave = 0.5 + 0.5 * Math.sin(tSec * (Number(C.ctaPulseSpeed) || 3.2));

    // Multiply pulsation cleanly around the current grown scale (never resets to 1.0 or compounds!)
    const pulseFactor = C.ctaPulseEnabled
      ? (1.0 + wave * Math.max(0, Number(C.ctaPulseScaleAmount) || 0.07) * power)
      : 1.0;

    const displayScaleMult = (currentGrowMult + arrivalBump) * pulseFactor;

    logoEl.object3D.scale.set(
      baseScale.x * displayScaleMult,
      baseScale.y * displayScaleMult,
      1
    );

    if (ctaOutlineMat) {
      const maxOpacity = Math.max(0, Math.min(1, Number(C.ctaLetterBorderOpacity) || 0.96));
      const pulseMin = Math.max(0, Math.min(1, Number(C.ctaBorderPulseMin) || 0.72));
      const pulseMax = Math.max(pulseMin, Math.min(1.2, Number(C.ctaBorderPulseMax) || 1.0));
      const pulseBorderFactor = C.ctaPulseEnabled
        ? (pulseMin + (pulseMax - pulseMin) * wave)
        : 1.0;

      const finalOpacity = Math.min(1.0, (maxOpacity * power * pulseBorderFactor) + (ctaImpactBoost * 0.25));
      ctaOutlineMat.opacity = finalOpacity;
      if (ctaOutlineMesh) {
        ctaOutlineMesh.visible = finalOpacity > 0.005;
      }
    }
  }

  function disposeAll() {
    disposeVisualsOnly();
    for (let i = 0; i < burstSparkles.length; i++) {
      const s = burstSparkles[i];
      if (s.mesh && s.mesh.parent) s.mesh.parent.remove(s.mesh);
      if (s.material) s.material.dispose();
    }
    burstSparkles = [];
    sparkleLayer = null;
  }

  window.StairCtaVisuals = {
    attachSparkleLayer:   attachSparkleLayer,
    ensureMounted:        ensureMounted,
    activate:             activate,
    setClickableOnly:     setClickableOnly,
    setTargetPower:       setTargetPower,
    setGrowthProgress:    setGrowthProgress,
    recordFairyArrival:   recordFairyArrival,
    addImpactBoost:       addImpactBoost,
    getCurrentScaleMult:  () => currentGrowMult,
    getTargetScaleMult:   () => targetGrowMult,
    isActive:             () => isCtaActive,
    getHitTargets:        getHitTargets,
    openUrl:              openUrl,
    emitGoldenMergeBurst: emitGoldenMergeBurst,
    tick:                 tick,
    disposeAll:           disposeAll
  };
})();