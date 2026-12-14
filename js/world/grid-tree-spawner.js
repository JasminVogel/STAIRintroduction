(function () {
  const G = (window.JungleConfig && window.JungleConfig.ceilingGrid) ? window.JungleConfig.ceilingGrid : {};
  const ORDERS = (window.JungleConfig && window.JungleConfig.theme && window.JungleConfig.theme.renderOrder)
    ? window.JungleConfig.theme.renderOrder
    : { depthBarrier: 15, opaqueWorld: 20 };

  const MODEL_POOL = Array.isArray(G.modelPool) && G.modelPool.length > 0
    ? G.modelPool
    : [{ id: '#ceiling-vine-glb', flipZ: 0, yOffset: 0.0, scaleAdjust: 1.0, weight: 3 }];

  AFRAME.registerComponent('grid-tree-spawner', {
    init: function () {
      this.hasGeneratedForest = false;
      this.spawnedTreePositions = [];
      this.debugGridMesh = null;
      this.depthClearBarrier = null;

      // Install Depth-Clear Barrier (renderOrder = 15) once on startup so ALL ceiling
      // models, berries & tap cues (renderOrder = 20+) paint on top of fixed QR models (order 5).
      this.installDepthClearBarrier();
    },

    installDepthClearBarrier: function () {
      if (this.depthClearBarrier) return;

      const geo = new THREE.PlaneGeometry(0.001, 0.001);
      const mat = new THREE.MeshBasicMaterial({
        colorWrite:  false,
        depthWrite:  false,
        depthTest:   false,
        transparent: false
      });

      const barrier = new THREE.Mesh(geo, mat);
      barrier.name = 'vine-to-tree-depth-clear-barrier';
      barrier.frustumCulled = false;
      barrier.renderOrder = ORDERS.depthBarrier;

      barrier.onBeforeRender = (renderer) => {
        renderer.clearDepth();
      };

      this.el.sceneEl.object3D.add(barrier);
      this.depthClearBarrier = barrier;
    },

    tick: function () {
      if (!this.hasGeneratedForest && window.frozenAnchor && window.frozenAnchor.locked) {
        this.hasGeneratedForest = true;
        this.generateWallAlignedForest();
      }
    },

    generateWallAlignedForest: function () {
      const M = window.FairyKit.getMeterScale();

      const qrPos = window.frozenAnchor.position;
      const wallYawRad = typeof window.frozenAnchor.wallYawRadians === 'number'
        ? window.frozenAnchor.wallYawRadians
        : 0;
      const wallYawDeg = THREE.MathUtils.radToDeg(wallYawRad);

      this.el.setAttribute('position', `${qrPos.x} ${qrPos.y} ${qrPos.z}`);
      this.el.setAttribute('rotation', `0 ${wallYawDeg} 0`);
      this.el.setAttribute('scale', '1 1 1');
      this.el.object3D.position.copy(qrPos);
      this.el.object3D.rotation.set(0, wallYawRad, 0);
      this.el.object3D.scale.set(1, 1, 1);
      this.el.object3D.updateMatrixWorld(true);

      const localCeilingY   = (G.ceilingHeightOffset ?? 7.0) * M;
      const totalWidthX     = (G.spawnAreaWidthX     ?? 60.0) * M;
      const totalLengthZ    = (G.spawnAreaLengthZ    ?? 80.0) * M;
      const wallDepthBuffer = (G.wallDepthBuffer     ?? -50.0) * M;
      const gridOffsetX     = (G.gridOffsetX         ?? 0.0) * M;
      const gridOffsetZ     = (G.gridOffsetZ         ?? 0.0) * M;
      const minTreeDist     = (G.minTreeDistance     ?? 7.0) * M;

      const subX = G.gridSubdivisionsX || 10;
      const subZ = G.gridSubdivisionsZ || 10;
      const minPerCell = G.minTreesPerCell ?? 1;
      const maxPerCell = G.maxTreesPerCell ?? 2;

      const cellWidthX  = totalWidthX / subX;
      const cellLengthZ = totalLengthZ / subZ;

      const startLocalX = -(totalWidthX / 2) + gridOffsetX;
      const startLocalZ = wallDepthBuffer + gridOffsetZ;

      if (G.showDebugRedGrid) {
        this.drawRedCeilingGrid(startLocalX, startLocalZ, localCeilingY, totalWidthX, totalLengthZ, cellWidthX, cellLengthZ, subX, subZ, M);
      }

      let spawnCounter = 0;

      for (let row = 0; row < subZ; row++) {
        for (let col = 0; col < subX; col++) {
          const cellMinX = startLocalX + (col * cellWidthX);
          const cellMinZ = startLocalZ + (row * cellLengthZ);

          const countInThisCell = Math.floor(
            Math.random() * (maxPerCell - minPerCell + 1)
          ) + minPerCell;

          for (let t = 0; t < countInThisCell; t++) {
            let validSpotFound = false;
            let localX = 0;
            let localZ = 0;

            for (let attempt = 0; attempt < 15; attempt++) {
              localX = cellMinX + (Math.random() * cellWidthX);
              localZ = cellMinZ + (Math.random() * cellLengthZ);

              let overlaps = false;
              for (let i = 0; i < this.spawnedTreePositions.length; i++) {
                const existing = this.spawnedTreePositions[i];
                if (Math.hypot(localX - existing.x, localZ - existing.z) < minTreeDist) {
                  overlaps = true;
                  break;
                }
              }

              if (!overlaps) {
                validSpotFound = true;
                break;
              }
            }

            if (validSpotFound) {
              this.spawnedTreePositions.push({ x: localX, z: localZ });
              this.spawnCeilingModelAt(localX, localCeilingY, localZ, col, row, spawnCounter, M);
              spawnCounter++;
            }
          }
        }
      }

      console.log(
        `🌿 Spawned ${spawnCounter} ceiling GLB instances from a pool of ${MODEL_POOL.length} model(s) | ` +
        `QR Pos: (${qrPos.x.toFixed(2)}, ${qrPos.y.toFixed(2)}, ${qrPos.z.toFixed(2)}) | ` +
        `Yaw: ${wallYawDeg.toFixed(1)}° | Shift: (X: ${G.gridOffsetX ?? 0}, Z: ${G.gridOffsetZ ?? 0})`
      );
    },

    drawRedCeilingGrid: function (startX, startZ, ceilingY, totalWidthX, totalLengthZ, cellWidthX, cellLengthZ, subX, subZ, M) {
      const vertices = [];
      const endX = startX + totalWidthX;
      const endZ = startZ + totalLengthZ;

      for (let col = 0; col <= subX; col++) {
        const x = startX + (col * cellWidthX);
        vertices.push(x, ceilingY, startZ);
        vertices.push(x, ceilingY, endZ);
      }

      for (let row = 0; row <= subZ; row++) {
        const z = startZ + (row * cellLengthZ);
        vertices.push(startX, ceilingY, z);
        vertices.push(endX, ceilingY, z);
      }

      const gridGeo = new THREE.BufferGeometry();
      gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      const gridMat = new THREE.LineBasicMaterial({ color: 0xff0000 });

      this.debugGridMesh = new THREE.LineSegments(gridGeo, gridMat);
      this.debugGridMesh.frustumCulled = false;
      this.debugGridMesh.renderOrder = ORDERS.opaqueWorld;
      this.el.object3D.add(this.debugGridMesh);

      const arrowLen = 3.0 * M;
      const arrowVerts = [
        0, 0, 0,  0, 0, arrowLen,
        0, 0, 0,  0, ceilingY, 0
      ];
      const arrowGeo = new THREE.BufferGeometry();
      arrowGeo.setAttribute('position', new THREE.Float32BufferAttribute(arrowVerts, 3));
      const arrowMat = new THREE.LineBasicMaterial({ color: 0x00ffff });
      const arrowMesh = new THREE.LineSegments(arrowGeo, arrowMat);
      arrowMesh.frustumCulled = false;
      arrowMesh.renderOrder = ORDERS.opaqueWorld;
      this.el.object3D.add(arrowMesh);
    },

    applyModelRenderPriorityAndHitbox: function (modelEl, finalScale) {
      const onGlbReady = () => {
        const rootMesh = modelEl.getObject3D('mesh');
        if (!rootMesh) return;

        rootMesh.traverse((node) => {
          if (node.isMesh && !node.userData.isVineHitbox) {
            node.renderOrder = ORDERS.opaqueWorld;

            const mats = Array.isArray(node.material) ? node.material : [node.material];
            mats.forEach((m) => {
              if (!m) return;
              m.depthTest = true;
              if (!m.transparent) {
                m.depthWrite = true;
              }
              m.needsUpdate = true;
            });
          }
        });

        if (modelEl._vineMetricsReady) return;
        modelEl._vineMetricsReady = true;

        const savedScale = modelEl.object3D.scale.clone();
        modelEl.object3D.scale.set(1, 1, 1);
        modelEl.object3D.updateMatrix();
        modelEl.object3D.updateMatrixWorld(true);

        const invVineWorld = new THREE.Matrix4().copy(modelEl.object3D.matrixWorld).invert();
        const relMatrix = new THREE.Matrix4();
        const vertex = new THREE.Vector3();
        const localBox = new THREE.Box3();

        const downInVineLocal = new THREE.Vector3(0, -1, 0)
          .applyQuaternion(modelEl.object3D.quaternion.clone().invert())
          .normalize();

        const meshEntries = [];
        let minDownScore = Infinity;
        let maxDownScore = -Infinity;

        rootMesh.traverse((node) => {
          if (node.isMesh && node.geometry && node.geometry.attributes && node.geometry.attributes.position && !node.userData.isVineHitbox) {
            relMatrix.multiplyMatrices(invVineWorld, node.matrixWorld);
            const posAttr = node.geometry.attributes.position;
            meshEntries.push({ posAttr, matrix: relMatrix.clone() });

            for (let i = 0; i < posAttr.count; i++) {
              vertex.fromBufferAttribute(posAttr, i).applyMatrix4(relMatrix);
              localBox.expandByPoint(vertex);

              const downScore = vertex.dot(downInVineLocal);
              if (downScore < minDownScore) minDownScore = downScore;
              if (downScore > maxDownScore) maxDownScore = downScore;
            }
          }
        });

        const localTip = new THREE.Vector3(0, 0, 0);
        if (meshEntries.length > 0 && Number.isFinite(maxDownScore)) {
          const verticalSpan = Math.max(maxDownScore - minDownScore, 0.001);
          const tipThreshold = maxDownScore - (verticalSpan * 0.05);

          let sumX = 0;
          let sumY = 0;
          let sumZ = 0;
          let tipCount = 0;

          for (let mIdx = 0; mIdx < meshEntries.length; mIdx++) {
            const entry = meshEntries[mIdx];
            const posAttr = entry.posAttr;
            const mat = entry.matrix;

            for (let i = 0; i < posAttr.count; i++) {
              vertex.fromBufferAttribute(posAttr, i).applyMatrix4(mat);
              if (vertex.dot(downInVineLocal) >= tipThreshold) {
                sumX += vertex.x;
                sumY += vertex.y;
                sumZ += vertex.z;
                tipCount++;
              }
            }
          }

          if (tipCount > 0) {
            localTip.set(sumX / tipCount, sumY / tipCount, sumZ / tipCount);
            const delta = maxDownScore - localTip.dot(downInVineLocal);
            localTip.addScaledVector(downInVineLocal, delta);
          } else if (!localBox.isEmpty()) {
            localBox.getCenter(localTip);
          }
        }

        const finalMatrix = new THREE.Matrix4().compose(
          modelEl.object3D.position,
          modelEl.object3D.quaternion,
          new THREE.Vector3(finalScale, finalScale, finalScale)
        );
        const containerTipPos = localTip.clone().applyMatrix4(finalMatrix);

        modelEl._localTipPos = localTip;
        modelEl._containerTipPos = containerTipPos;

        if (!localBox.isEmpty()) {
          const size = localBox.getSize(new THREE.Vector3());
          const center = localBox.getCenter(new THREE.Vector3());
          const widthMult = G.vineHitboxWidthMultiplier || 2.0;

          const padW = Math.max(size.x, 0.14) * widthMult;
          const padH = Math.max(size.y, 0.35);
          const padD = Math.max(size.z, 0.14) * widthMult;

          const hitGeo = new THREE.BoxGeometry(padW, padH, padD);
          const hitMat = new THREE.MeshBasicMaterial({
            colorWrite:  false,
            depthWrite:  false,
            depthTest:   false,
            transparent: false,
            side:        THREE.DoubleSide
          });
          const hitMesh = new THREE.Mesh(hitGeo, hitMat);
          hitMesh.name = 'ceiling-vine-tap-hitbox';
          hitMesh.position.copy(center);
          hitMesh.userData.isVineHitbox = true;
          hitMesh.renderOrder = ORDERS.opaqueWorld;
          modelEl.object3D.add(hitMesh);
        }

        modelEl.object3D.scale.copy(savedScale);
        modelEl.object3D.updateMatrix();
        modelEl.object3D.updateMatrixWorld(true);

        this.el.emit('ceiling-vine-ready', { vineEl: modelEl }, false);
      };

      modelEl.addEventListener('model-loaded', onGlbReady, { once: true });
      if (modelEl.getObject3D('mesh')) {
        onGlbReady();
      }
    },

    pickRandomCeilingModel: function () {
      const totalWeight = MODEL_POOL.reduce((sum, item) => sum + (item.weight || 1), 0);
      let roll = Math.random() * totalWeight;

      for (let i = 0; i < MODEL_POOL.length; i++) {
        roll -= (MODEL_POOL[i].weight || 1);
        if (roll <= 0) return MODEL_POOL[i];
      }
      return MODEL_POOL[0];
    },

    spawnCeilingModelAt: function (localX, ceilingBaseY, localZ, col, row, index, meterScale) {
      const modelEl = document.createElement('a-entity');
      modelEl.classList.add('ceiling-vine-target');
      modelEl.dataset.gridCol = String(col);
      modelEl.dataset.gridRow = String(row);

      const cfg = this.pickRandomCeilingModel();
      const finalY = ceilingBaseY + ((cfg.yOffset || 0) * meterScale);
      const randomYawDeg = Math.random() * 360;

      const minScale = G.minTreeScale ?? 7;
      const maxScale = G.maxTreeScale ?? 16;
      const randomScaleMultiplier = minScale + (Math.random() * (maxScale - minScale));
      const finalScale = randomScaleMultiplier * (cfg.scaleAdjust || 1.0) * meterScale;

      const sproutDelayMs = index * 30;
      const sproutDurMs = 1000;
      modelEl.dataset.targetScale = String(finalScale);
      modelEl.dataset.sproutReadyAt = String(performance.now() + sproutDelayMs + sproutDurMs * 0.85);

      modelEl.setAttribute('gltf-model', cfg.id);
      modelEl.setAttribute('position', `${localX} ${finalY} ${localZ}`);
      modelEl.setAttribute('rotation', `0 ${randomYawDeg} ${cfg.flipZ}`);
      modelEl.setAttribute('scale', '0 0 0');

      modelEl.object3D.position.set(localX, finalY, localZ);
      modelEl.object3D.rotation.order = 'YXZ';
      modelEl.object3D.rotation.set(
        0,
        THREE.MathUtils.degToRad(randomYawDeg),
        THREE.MathUtils.degToRad(cfg.flipZ)
      );

      modelEl.setAttribute('animation__sprout', {
        property: 'scale',
        from:     '0 0 0',
        to:       `${finalScale} ${finalScale} ${finalScale}`,
        delay:    sproutDelayMs,
        dur:      sproutDurMs,
        easing:   'easeOutBack'
      });

      this.applyModelRenderPriorityAndHitbox(modelEl, finalScale);
      this.el.appendChild(modelEl);
    }
  });
})();