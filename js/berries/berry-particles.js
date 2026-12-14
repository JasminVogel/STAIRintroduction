(function () {
  const C = (window.JungleConfig && window.JungleConfig.berries && window.JungleConfig.berries.particles)
    ? window.JungleConfig.berries.particles
    : {
        enabled:                   true,
        effectDuration:            1.0,
        fadeStartDistance:         1.45,
        maxFallDistance:           5.95,
        particleCount:             56,
        initialBurstRatio:         0.45,
        particleSize:              0.0722,
        sizeVariation:             0.70,
        spreadRadius:              0.56,
        verticalJitter:            0.32,
        fallSpeed:                 2.95,
        fallSpeedVariation:        0.30,
        horizontalDrift:           0.16,
        twinkleSpeed:              11.0,
        particleColor:             '#ffe66d',
        particleEmissive:          '#ffaa1d',
        particleEmissiveIntensity: 0.95,
        maxOpacity:                0.95,
        additiveBlending:          true,
        renderOrder:               21,
        maxPoolSize:               180
      };

  AFRAME.registerComponent('berry-particle-manager', {
    init: function () {
      this.particleLayer = new THREE.Group();
      this.particleLayer.name = 'glow-berry-particles-layer';
      this.particleLayer.renderOrder = C.renderOrder;
      this.el.object3D.add(this.particleLayer);

      // Single shared diamond-sparkle geometry across all pooled particles
      this.sharedGeometry = new THREE.OctahedronGeometry(1.0, 0);

      this.particlePool = [];
      this.activeParticles = [];
      this.activeEmitters = [];

      const initialPoolCount = Math.min(C.particleCount, C.maxPoolSize);
      for (let i = 0; i < initialPoolCount; i++) {
        this.particlePool.push(this.createPooledParticle());
      }

      this.onBerryOpened = this.handleBerryOpened.bind(this);
      this.el.addEventListener('berry-opened', this.onBerryOpened);

      window.BerryParticles = {
        config:  C,
        spawnAt: (localPos, meterScale) => this.startEmitter(localPos, meterScale)
      };

      console.log(
        `✨ Berry Particle Manager ready | Duration: ${C.effectDuration}s | ` +
        `Fade: ${C.fadeStartDistance}m -> ${C.maxFallDistance}m | RenderOrder: ${C.renderOrder}`
      );
    },

    remove: function () {
      this.el.removeEventListener('berry-opened', this.onBerryOpened);
      this.disposeAll();
      if (this.particleLayer && this.particleLayer.parent) {
        this.particleLayer.parent.remove(this.particleLayer);
      }
      if (window.BerryParticles) {
        delete window.BerryParticles;
      }
    },

    createPooledParticle: function () {
      const mat = new THREE.MeshStandardMaterial({
        color:             new THREE.Color(C.particleColor),
        emissive:          new THREE.Color(C.particleEmissive),
        emissiveIntensity: C.particleEmissiveIntensity,
        roughness:         0.25,
        metalness:         0.15,
        transparent:       true,
        opacity:           C.maxOpacity,
        depthTest:         true,
        depthWrite:        false,
        blending:          C.additiveBlending ? THREE.AdditiveBlending : THREE.NormalBlending
      });

      const mesh = new THREE.Mesh(this.sharedGeometry, mat);
      mesh.name = 'golden-sprinkle-particle';
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = C.renderOrder;
      mesh.userData.isParticle = true;

      // Never intercept or block taps meant for nearby vines or Glow Berries
      window.FairyKit.disableRaycast(mesh);

      this.particleLayer.add(mesh);

      return {
        mesh:             mesh,
        material:         mat,
        inUse:            false,
        fallenMeters:     0,
        fallSpeedMeters:  C.fallSpeed,
        driftX:           0,
        driftZ:           0,
        swayPhase:        0,
        spinSpeedX:       0,
        spinSpeedY:       0,
        baseRadiusMeters: C.particleSize,
        meterScale:       1.0
      };
    },

    acquireParticle: function () {
      for (let i = 0; i < this.particlePool.length; i++) {
        if (!this.particlePool[i].inUse) {
          this.particlePool[i].inUse = true;
          return this.particlePool[i];
        }
      }

      if (this.particlePool.length < C.maxPoolSize) {
        const created = this.createPooledParticle();
        created.inUse = true;
        this.particlePool.push(created);
        return created;
      }

      const recycled = this.activeParticles.shift();
      if (recycled) {
        recycled.inUse = true;
        return recycled;
      }

      return null;
    },

    releaseParticle: function (p) {
      p.inUse = false;
      p.mesh.visible = false;
      p.mesh.scale.set(0, 0, 0);
    },

    handleBerryOpened: function (event) {
      if (!C.enabled || !event || !event.detail || !event.detail.position) return;
      const M = event.detail.meterScale || window.FairyKit.getMeterScale();
      this.startEmitter(event.detail.position, M);
    },

    startEmitter: function (localPos, meterScale) {
      if (!C.enabled || !localPos) return;

      const M = meterScale || 1.0;
      const totalToEmit = Math.max(1, Math.round(C.particleCount));
      const duration = Math.max(0.05, Number(C.effectDuration) || 1.0);
      const burstCount = Math.min(
        totalToEmit,
        Math.max(1, Math.round(totalToEmit * Math.max(0, Math.min(1, C.initialBurstRatio))))
      );

      const emitter = {
        origin:          localPos.clone(),
        meterScale:      M,
        elapsed:         0,
        duration:        duration,
        totalToEmit:     totalToEmit,
        emittedCount:    0,
        spawnRatePerSec: (totalToEmit - burstCount) / duration
      };

      for (let i = 0; i < burstCount; i++) {
        this.spawnSingleSprinkle(emitter);
      }

      if (emitter.emittedCount < emitter.totalToEmit) {
        this.activeEmitters.push(emitter);
      }
    },

    spawnSingleSprinkle: function (emitter) {
      const p = this.acquireParticle();
      if (!p) return;

      const M = emitter.meterScale;
      emitter.emittedCount++;

      const angle = Math.random() * Math.PI * 2;
      const radialDist = Math.sqrt(Math.random()) * C.spreadRadius * M;
      const offsetX = Math.cos(angle) * radialDist;
      const offsetZ = Math.sin(angle) * radialDist;
      const offsetY = (Math.random() - 0.5) * C.verticalJitter * M;

      p.meterScale = M;
      p.fallenMeters = 0;

      const speedVar = 1.0 + (Math.random() * 2 - 1) * C.fallSpeedVariation;
      p.fallSpeedMeters = Math.max(0.05, C.fallSpeed * speedVar);

      const driftMag = C.horizontalDrift * (0.4 + Math.random() * 0.8);
      p.driftX = Math.cos(angle) * driftMag;
      p.driftZ = Math.sin(angle) * driftMag;
      p.swayPhase = Math.random() * Math.PI * 2;

      p.spinSpeedX = (Math.random() - 0.5) * C.twinkleSpeed;
      p.spinSpeedY = (Math.random() - 0.5) * C.twinkleSpeed;

      const sizeVar = 1.0 + (Math.random() * 2 - 1) * C.sizeVariation;
      p.baseRadiusMeters = Math.max(0.004, C.particleSize * sizeVar);

      p.material.color.set(C.particleColor);
      p.material.emissive.set(C.particleEmissive);
      p.material.emissiveIntensity = C.particleEmissiveIntensity;
      p.material.opacity = C.maxOpacity;
      p.mesh.renderOrder = C.renderOrder;

      p.mesh.position.set(
        emitter.origin.x + offsetX,
        emitter.origin.y + offsetY,
        emitter.origin.z + offsetZ
      );
      p.mesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI
      );

      const s = p.baseRadiusMeters * M;
      p.mesh.scale.set(s * 0.85, s * 1.35, s * 0.85);
      p.mesh.visible = true;

      this.activeParticles.push(p);
    },

    tick: function (time, timeDelta) {
      if (this.activeEmitters.length === 0 && this.activeParticles.length === 0) return;

      const dt = Math.min((timeDelta || 16) / 1000, 0.1);
      const tSec = time * 0.001;

      // 1. Update active emitters
      for (let i = this.activeEmitters.length - 1; i >= 0; i--) {
        const em = this.activeEmitters[i];
        em.elapsed += dt;

        const clampedElapsed = Math.min(em.elapsed, em.duration);
        const burstCount = em.totalToEmit - Math.round(em.spawnRatePerSec * em.duration);
        const targetCount = Math.min(
          em.totalToEmit,
          burstCount + Math.floor(clampedElapsed * em.spawnRatePerSec)
        );

        while (em.emittedCount < targetCount) {
          this.spawnSingleSprinkle(em);
        }

        if (em.elapsed >= em.duration || em.emittedCount >= em.totalToEmit) {
          this.activeEmitters.splice(i, 1);
        }
      }

      // 2. Update falling sprinkles & apply fall-distance fade-out
      const fadeStart = Math.max(0, Number(C.fadeStartDistance) || 0.45);
      const maxFall = Math.max(fadeStart + 0.02, Number(C.maxFallDistance) || 0.95);
      const fadeSpan = maxFall - fadeStart;

      for (let i = this.activeParticles.length - 1; i >= 0; i--) {
        const p = this.activeParticles[i];
        const M = p.meterScale;

        const stepMeters = p.fallSpeedMeters * dt;
        p.fallenMeters += stepMeters;

        if (p.fallenMeters >= maxFall) {
          this.releaseParticle(p);
          this.activeParticles.splice(i, 1);
          continue;
        }

        const swayX = Math.cos(tSec * 4.2 + p.swayPhase) * (C.horizontalDrift * 0.35);
        const swayZ = Math.sin(tSec * 3.7 + p.swayPhase) * (C.horizontalDrift * 0.35);

        p.mesh.position.y -= stepMeters * M;
        p.mesh.position.x += (p.driftX + swayX) * dt * M;
        p.mesh.position.z += (p.driftZ + swayZ) * dt * M;

        p.mesh.rotation.x += p.spinSpeedX * dt;
        p.mesh.rotation.y += p.spinSpeedY * dt;

        let fadeRatio = 1.0;
        if (p.fallenMeters > fadeStart) {
          fadeRatio = Math.max(0, 1.0 - ((p.fallenMeters - fadeStart) / fadeSpan));
        }

        const twinkle = 0.82 + 0.18 * Math.sin(tSec * C.twinkleSpeed + p.swayPhase);
        p.material.opacity = C.maxOpacity * fadeRatio * twinkle;

        const scaleFactor = (0.35 + 0.65 * fadeRatio) * p.baseRadiusMeters * M;
        p.mesh.scale.set(scaleFactor * 0.85, scaleFactor * 1.35, scaleFactor * 0.85);
      }
    },

    disposeAll: function () {
      for (let i = 0; i < this.particlePool.length; i++) {
        const p = this.particlePool[i];
        if (p.mesh && p.mesh.parent) {
          p.mesh.parent.remove(p.mesh);
        }
        if (p.material) {
          p.material.dispose();
        }
      }
      this.particlePool = [];
      this.activeParticles = [];
      this.activeEmitters = [];

      if (this.sharedGeometry) {
        this.sharedGeometry.dispose();
        this.sharedGeometry = null;
      }
    }
  });
})();