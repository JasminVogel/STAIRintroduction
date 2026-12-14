(function () {
  const C = (window.JungleConfig && window.JungleConfig.berries && window.JungleConfig.berries.builder)
    ? window.JungleConfig.berries.builder
    : {
        berryScale:                   1.6,
        berryScaleX:                  1.0,
        berryScaleY:                  1.0,
        berryScaleZ:                  1.0,
        berryRotationX:               0,
        berryRotationY:               0,
        berryRotationZ:               0,
        berryRandomizeY:              true,
        berryOffsetX:                 0.0,
        berryOffsetY:                 0.0,
        berryOffsetZ:                 0.0,
        stemEnabled:                  true,
        stemTopRadius:                0.095,
        stemBottomRadius:             0.070,
        stemHeight:                   0.20,
        stemTiltZDeg:                 6,
        stemColor:                    '#5a3b22',
        stemRoughness:                0.85,
        stemMetalness:                0.05,
        closedLobeCount:              3,
        closedPodRadius:              0.44,
        closedPodHeight:              0.47,
        closedCreaseDepth:            0.19,
        closedBottomTaper:            0.14,
        closedStemOverlap:            0.14,
        closedShellColor:             '#cfa834',
        closedShellMetalness:         0.72,
        closedShellRoughness:         0.28,
        closedShellEmissiveColor:     '#ffaa22',
        closedShellEmissiveIntensity: 0.14,
        petalCount:                   3,
        petalLength:                  0.86,
        petalWidth:                   0.76,
        petalThickness:               0.13,
        petalCupDepth:                0.26,
        petalTipNotch:                0.11,
        petalOpenAngleDeg:            68,
        petalRadialOffset:            0.07,
        petalHingeOffsetY:            0.17,
        openPetalColor:               '#d8b03a',
        openPetalMetalness:           0.74,
        openPetalRoughness:           0.25,
        openPetalEmissiveColor:       '#e2d627',
        openPetalEmissiveIntensity:   0.34,
        coreOffsetY:                  0.40,
        arilRadius:                   0.27,
        arilScaleY:                   0.92,
        arilColor:                    '#ffffff',
        arilRoughness:                0.55,
        arilMetalness:                0.04,
        arilEmissiveColor:            '#000000',
        arilEmissiveIntensity:        0.0,
        openAuraEnabled:              false,
        openAuraRadius:               0.62,
        openAuraColor:                '#ff6b4a',
        openAuraOpacity:              0.22,
        opaqueRenderOrder:            20,
        auraRenderOrder:              21
      };

  // Enforce Layer 4 renderOrder & depth rules on every generated berry mesh
  function applyLayerPriority(mesh, isTranslucentAura) {
    mesh.renderOrder = isTranslucentAura ? C.auraRenderOrder : C.opaqueRenderOrder;
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((m) => {
      if (!m) return;
      m.depthTest = true;
      m.depthWrite = !isTranslucentAura;
      m.needsUpdate = true;
    });
  }

  // -----------------------------------------------------------------------
  // SUB-PART 1: FLARED WOODY STEM / CAP (Top sits at Y = 0)
  // -----------------------------------------------------------------------
  function createStemMesh() {
    const geo = new THREE.CylinderGeometry(
      C.stemTopRadius,
      C.stemBottomRadius,
      C.stemHeight,
      10
    );

    const mat = new THREE.MeshStandardMaterial({
      color:     new THREE.Color(C.stemColor),
      roughness: C.stemRoughness,
      metalness: C.stemMetalness
    });

    const stem = new THREE.Mesh(geo, mat);
    stem.name = 'berry-stem';
    stem.position.set(0, -C.stemHeight * 0.5, 0);
    stem.rotation.z = THREE.MathUtils.degToRad(C.stemTiltZDeg);
    applyLayerPriority(stem, false);
    return stem;
  }

  // -----------------------------------------------------------------------
  // SUB-PART 2: SCULPTED 3-LOBED CLOSED POD GEOMETRY
  // -----------------------------------------------------------------------
  function createClosedPodGeometry() {
    const geo = new THREE.SphereGeometry(1.0, 36, 24);
    const pos = geo.attributes.position;
    const lobes = Math.max(1, Math.round(C.closedLobeCount));

    for (let i = 0; i < pos.count; i++) {
      const sx = pos.getX(i);
      const sy = pos.getY(i);
      const sz = pos.getZ(i);

      const clampedY = Math.max(-1, Math.min(1, sy));
      const theta = Math.acos(clampedY);
      const sinTheta = Math.sin(theta);
      const phi = Math.atan2(sz, sx);

      const lobeWave = Math.abs(Math.sin((lobes * phi) * 0.5));
      const roundedLobe = Math.pow(lobeWave, 0.45);
      const creaseFactor = 1.0 - (C.closedCreaseDepth * (1.0 - roundedLobe) * Math.pow(sinTheta, 1.15));

      const bottomTaper = sy < 0 ? (1.0 + sy * C.closedBottomTaper) : 1.0;
      const radialScale = C.closedPodRadius * creaseFactor * bottomTaper;

      pos.setXYZ(
        i,
        sx * radialScale,
        sy * C.closedPodHeight,
        sz * radialScale
      );
    }

    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  // -----------------------------------------------------------------------
  // SUB-PART 3: WATER-TIGHT CUPPED HEART-NOTCHED PETAL GEOMETRY
  // -----------------------------------------------------------------------
  function createCuppedPetalGeometry() {
    const geo = new THREE.SphereGeometry(1.0, 22, 16);
    const pos = geo.attributes.position;

    const halfWidth = C.petalWidth * 0.5;
    const halfThick = C.petalThickness * 0.5;
    const hingeCupOffset = -C.petalCupDepth * (Math.pow(-0.45, 2) * 0.55);

    for (let i = 0; i < pos.count; i++) {
      const sx = pos.getX(i);
      const sy = pos.getY(i);
      const sz = pos.getZ(i);

      const v = (1.0 - sy) * 0.5;
      const widthFlare = 0.56 + 0.58 * Math.sin(Math.pow(v, 0.68) * Math.PI * 0.86);
      const px = sx * halfWidth * widthFlare;

      const notchFactor = C.petalTipNotch * Math.pow(v, 2.4) * Math.exp(-sx * sx * 5.5);
      const py = -(v - notchFactor) * C.petalLength;

      const nx = halfWidth > 0.0001 ? (px / halfWidth) : 0;
      const cupZ = -C.petalCupDepth * (nx * nx * 0.65 + Math.pow(v - 0.45, 2) * 0.55);
      const pz = (sz * halfThick) + (cupZ - hingeCupOffset);

      pos.setXYZ(i, px, py, pz);
    }

    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  // =========================================================================
  // BUILDER 1: CLOSED BERRY GROUP (Attached at Y = 0, hangs downward along -Y)
  // =========================================================================
  function buildClosedBerry() {
    const group = new THREE.Group();
    group.name = 'procedural-berry-closed';

    if (C.stemEnabled) {
      group.add(createStemMesh());
    }

    const podGeo = createClosedPodGeometry();
    const podMat = new THREE.MeshStandardMaterial({
      color:             new THREE.Color(C.closedShellColor),
      metalness:         C.closedShellMetalness,
      roughness:         C.closedShellRoughness,
      emissive:          new THREE.Color(C.closedShellEmissiveColor),
      emissiveIntensity: C.closedShellEmissiveIntensity
    });

    const podMesh = new THREE.Mesh(podGeo, podMat);
    podMesh.name = 'berry-closed-pod';
    podMesh.position.set(0, -(C.stemHeight - C.closedStemOverlap) - C.closedPodHeight, 0);
    applyLayerPriority(podMesh, false);
    group.add(podMesh);

    return group;
  }

  // =========================================================================
  // BUILDER 2: OPENED BERRY GROUP (Glowing Golden Petals + Non-Glowing White Sphere)
  // =========================================================================
  function buildOpenedBerry() {
    const group = new THREE.Group();
    group.name = 'procedural-berry-opened';

    if (C.stemEnabled) {
      group.add(createStemMesh());
    }

    const petalCount = Math.max(1, Math.round(C.petalCount));
    const sharedPetalGeo = createCuppedPetalGeometry();
    const sharedPetalMat = new THREE.MeshStandardMaterial({
      color:             new THREE.Color(C.openPetalColor),
      metalness:         C.openPetalMetalness,
      roughness:         C.openPetalRoughness,
      emissive:          new THREE.Color(C.openPetalEmissiveColor),
      emissiveIntensity: C.openPetalEmissiveIntensity
    });

    const openAngleRad = THREE.MathUtils.degToRad(C.petalOpenAngleDeg);

    for (let i = 0; i < petalCount; i++) {
      const radialPivot = new THREE.Group();
      radialPivot.name = `berry-petal-pivot-${i}`;
      radialPivot.position.set(0, -C.petalHingeOffsetY, 0);
      radialPivot.rotation.y = (i / petalCount) * Math.PI * 2;

      const hingeGroup = new THREE.Group();
      hingeGroup.position.set(0, 0, C.petalRadialOffset);
      hingeGroup.rotation.x = -openAngleRad;

      const petalMesh = new THREE.Mesh(sharedPetalGeo, sharedPetalMat);
      petalMesh.name = `berry-open-petal-${i}`;
      applyLayerPriority(petalMesh, false);

      hingeGroup.add(petalMesh);
      radialPivot.add(hingeGroup);
      group.add(radialPivot);
    }

    // Clean, non-glowing pure white inner sphere tucked inside the golden petals
    const arilGeo = new THREE.SphereGeometry(C.arilRadius, 24, 18);
    const arilMat = new THREE.MeshStandardMaterial({
      color:             new THREE.Color(C.arilColor),
      roughness:         C.arilRoughness,
      metalness:         C.arilMetalness,
      emissive:          new THREE.Color(C.arilEmissiveColor),
      emissiveIntensity: C.arilEmissiveIntensity
    });

    const arilMesh = new THREE.Mesh(arilGeo, arilMat);
    arilMesh.name = 'berry-open-aril';
    arilMesh.position.set(0, -C.coreOffsetY, 0);
    arilMesh.scale.set(1.0, C.arilScaleY, 1.0);
    applyLayerPriority(arilMesh, false);
    group.add(arilMesh);

    if (C.openAuraEnabled) {
      const auraGeo = new THREE.SphereGeometry(C.openAuraRadius, 16, 12);
      const auraMat = new THREE.MeshBasicMaterial({
        color:       new THREE.Color(C.openAuraColor),
        transparent: true,
        opacity:     C.openAuraOpacity,
        blending:    THREE.AdditiveBlending
      });

      const auraMesh = new THREE.Mesh(auraGeo, auraMat);
      auraMesh.name = 'berry-open-aura';
      auraMesh.position.set(0, -C.coreOffsetY, 0);
      applyLayerPriority(auraMesh, true);
      group.add(auraMesh);
    }

    return group;
  }

  window.BerryBuilder = {
    config:           C,
    buildClosedBerry: buildClosedBerry,
    buildOpenedBerry: buildOpenedBerry
  };
})();