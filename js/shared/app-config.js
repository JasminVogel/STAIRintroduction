(function () {
  const JUNGLE_CONFIG = {
    // =====================================================================
    // WEBSITE DESTINATION URL — EDIT THIS FIRST!
    // =====================================================================
    ctaWebsiteUrl:   'https://stair.ch/events/', // <<< INSERT YOUR WEBSITE URL HERE
    ctaOpenInNewTab: true,                       // true = new tab (with same-tab fallback if blocked) | false = same tab

    // =====================================================================
    // 1. SHARED THEME TOKENS & RENDER ORDER PRIORITIES
    // =====================================================================
    theme: {
      projectYellow:    '#ffe87c', // Exact matching yellow across buds & STAIR letter border
      sharedFontFamily: "'Shantell Sans', 'Comic Sans MS', 'Marker Felt', 'Trebuchet MS', cursive, sans-serif",
      loadGoogleFont:   true,
      googleFontHref:   'https://fonts.googleapis.com/css2?family=Shantell+Sans:wght@600;700&display=swap',

      // Strict WebGL depth-sorting tiers:
      //   QR Wall (4/5) -> Depth-Clear Barrier (15) -> Ceiling Vines, Berries & Fairies (20/21)
      renderOrder: {
        qrUnderlay:       1,
        letterBorder:     4,
        qrWall:           5,
        depthBarrier:     15,
        opaqueWorld:      20,
        translucentWorld: 21
      }
    },

    // =====================================================================
    // 2. SINGLE SOURCE OF TRUTH — PROCEDURAL BULB FAIRY VISUALS & GLOW
    //    Drives all 3D fairies and all 2D procedural SVG bulb fairies.
    // =====================================================================
    fairyVisuals: {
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
    },

    // =====================================================================
    // 2B. FAIRY AUDIO — SINGLE LOOPING SOUND WHILE ANY FAIRY IS ON SCREEN
    //     (js/shared/fairy-audio.js — never stacks or restarts across fairies)
    // =====================================================================
    fairyAudio: {
      fairySoundEnabled:         true,                      // Master toggle for fairy loop audio
      fairySoundUrl:             './assets/FairySound.wav', // <<< REPLACE WITH YOUR .wav PATH RELATIVE TO index.html
      fairySoundVolume:          0.15,                      // Clamped 0.0 - 1.0
      fairySoundFadeInSec:       0.0,                       // Smooth fade-in when 0 -> 1 fairies appear on screen
      fairySoundFadeOutSec:      0.55,                      // Smooth fade-out when N -> 0 fairies remain on screen
      fairySoundRequireOnScreen: true,                      // true = frustum/viewport check | false = any active fairy
      fairySoundPlayInIntro:     true,                      // Play while the 2D intro fairy is visible (after 1st tap unlock)
      fairySoundPlayInOverlay:   true,                      // Play while the clickable 2D fairy overlay button is visible
      debugLogs:                 false                      // Console-only logging (no on-screen debug text)
    },

    // =====================================================================
    // 3. QR WALL LOGO & DEAD-ZONE ORBIT RADIUS (js/world/handoff-to-world.js)
    // =====================================================================
    qrWall: {
      physicalWidthMeters: 0.15,

      // Centered Stair Logo offsets in QR-target widths (1.0 = full QR width)
      positions: {
        logoOffsetX: 0.0,
        logoOffsetY: 0.15,
        logoOffsetZ: 0.14
      },

      // Dead-zone orbit radius controls (stops constant jitter & scale mismatch)
      orbitAnchor: {
        readjustRadiusMeters:       0.15,
        readjustMode:               'smooth',       // 'smooth' | 'snap'
        readjustSmoothSpeed:        5.5,
        readjustAngleDeg:           15.0,
        confirmOutsideFrames:       4,
        readjustCooldownSec:        0.8,
        useHorizontalDistanceOnly:  false,
        maxSnapJumpMeters:          2.5,
        applyReadjustToCeilingGrid: false,

        initialStabilizeFrames:     6,
        initialStabilizeMaxMs:      500,

        scaleReadjustMode:          'match-target', // 'match-target' | 'lock-initial'
        maxScaleChangeRatio:        2.5,

        lerpPosToleranceMeters:     0.012,
        lerpAngleToleranceDeg:      0.6,
        lerpScaleToleranceRatio:    0.015,
        lerpMaxDurationSec:         1.8,

        debugLogs:                  false,
        debugShowOrbitRadius:       false
      },

      logo: {
        logoVisible:              true,
        entityId:                 'stair-sign',
        assetId:                  'stair-png',
        logoWidth:                1.25,
        logoHeight:               0.60,
        logoAutoMatchAspectRatio: true,
        logoScale:                1.0,
        logoScaleX:               1.0,
        logoScaleY:               1.0,
        logoRotationX:            0,
        logoRotationY:            0,
        logoRotationZ:            0,
        logoColor:                '#ffffff',
        logoOpacity:              1.0,
        logoTransparent:          false,
        logoAlphaTest:            0.5,
        logoSide:                 'double',
        logoRenderOrder:          5
      }
    },

    // =====================================================================
    // 4. CEILING VINE GRID (js/world/grid-tree-spawner.js)
    // =====================================================================
    ceilingGrid: {
      showDebugRedGrid: false,
      modelPool: [
        { id: '#ceiling-vine-glb', flipZ: 0, yOffset: 0.0, scaleAdjust: 1.0, weight: 3 }
      ],
      vineHitboxWidthMultiplier: 1.5,
      ceilingHeightOffset:       7.0,
      wallDepthBuffer:          -50.0,
      gridOffsetX:               0.0,
      gridOffsetZ:               0.0,
      spawnAreaWidthX:           60.0,
      spawnAreaLengthZ:          80.0,
      gridSubdivisionsX:         10,
      gridSubdivisionsZ:         10,
      minTreesPerCell:           1,
      maxTreesPerCell:           10,
      minTreeDistance:           6.5,
      minTreeScale:              10,
      maxTreeScale:              26
    },

    // =====================================================================
    // 5. GLOW BERRIES, GOLDEN SPRINKLES, INTERACTION & FAIRY SPAWN CHANCE
    // =====================================================================
    berries: {
      builder: {
        berryScale:  1.6,
        berryScaleX: 1.0,
        berryScaleY: 1.0,
        berryScaleZ: 1.0,

        berryRotationX:  0,
        berryRotationY:  0,
        berryRotationZ:  0,
        berryRandomizeY: true,

        berryOffsetX: 0.0,
        berryOffsetY: 0.0,
        berryOffsetZ: 0.0,

        stemEnabled:      true,
        stemTopRadius:    0.095,
        stemBottomRadius: 0.070,
        stemHeight:       0.20,
        stemTiltZDeg:     6,
        stemColor:        '#5a3b22',
        stemRoughness:    0.85,
        stemMetalness:    0.05,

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

        petalCount:                 3,
        petalLength:                0.86,
        petalWidth:                 0.76,
        petalThickness:             0.13,
        petalCupDepth:              0.26,
        petalTipNotch:              0.11,
        petalOpenAngleDeg:          68,
        petalRadialOffset:          0.07,
        petalHingeOffsetY:          0.17,
        openPetalColor:             '#d8b03a',
        openPetalMetalness:         0.74,
        openPetalRoughness:         0.25,
        openPetalEmissiveColor:     '#e2d627',
        openPetalEmissiveIntensity: 0.34,

        coreOffsetY:           0.40,
        arilRadius:            0.27,
        arilScaleY:            0.92,
        arilColor:             '#ffffff',
        arilRoughness:         0.55,
        arilMetalness:         0.04,
        arilEmissiveColor:     '#000000',
        arilEmissiveIntensity: 0.0,

        openAuraEnabled:  false,
        openAuraRadius:   1.42,
        openAuraColor:    '#ff6b4a',
        openAuraOpacity:  0.22,

        opaqueRenderOrder: 20,
        auraRenderOrder:   21
      },

      particles: {
        enabled:                   true,
        effectDuration:            1.0,
        fadeStartDistance:         1.45,
        maxFallDistance:           5.95,
        particleCount:             56,
        initialBurstRatio:         0.45,
        particleSize:              0.0822,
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
      },

      interaction: {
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
      },

      fairySpawnChance: {
        firstBerryAlwaysHasFairy:     true,  // 1st manually opened berry always contains a fairy (100%)
        normalBerryFairyChance:       0.4,   // 40% chance from the 2nd manually opened berry onward
        finaleAlwaysHasFairy:         true,  // 100% override for berries opened during the Stair Logo finale
        applyChanceInFreePlay:        true,  // true = manual taps after 5/5 keep chance | false = always spawn
        maxConsecutiveEmptyBerries:   5,     // 0 = disabled (pure RNG); e.g. 2 = force fairy after 2 empties
        emptyBerrySprinkleMultiplier: 0.8,   // 1.0 = identical sprinkles on empty berries; e.g. 0.6 = subtler burst
        debugLogs:                    false  // Console-only roll/result logging (never drawn on screen)
      }
    },

    // =====================================================================
    // 6. REGULAR BERRY FAIRY — FRONT-APPROACH FLIGHT (js/fairies/berry-fairy.js)
    // =====================================================================
    berryFairy: {
      enabled:   true,
      debugLogs: false,

      spawnDelaySec:     0.2,
      allowMultiple:     true,
      spawnOffsetY:     -0.35,
      spawnForwardNudge: 0.35,

      waitOffsetBelowFlowerY:  0.66,
      dropDownDurationSec:     0.3,
      hoverWaitDurationSec:    1.0,
      hoverBobAmplitude:       0.02,
      hoverBobSpeed:           4.0,
      hoverWingFlapMultiplier: 1.0,

      lookAroundEnabled:     true,
      lookAroundPattern:     'glances',
      lookAroundMaxAngleDeg: 110.0,
      lookAroundSpeed:       2.2,
      lookAroundPitchDeg:    8.0,
      flightTurnSmoothness:  8.5,

      alwaysApproachFromFront:     true,
      frontApproachScope:          'all-regular-flights',
      frontEntryDistance:          1.2,
      frontEntryOffsetX:           0.0,
      frontEntryOffsetY:           0.0,
      swingToFrontSpeed:           8.5,
      swingToFrontMinDurationSec:  0.65,
      swingToFrontMaxDurationSec:  1.75,
      headClearanceRadius:         0.65,
      frontSettlePauseSec:         0.05,
      finalApproachSpeed:          3.45,
      lockApproachToFrontAxis:     true,
      finalApproachCurveAmp:       0.02,
      delayTintUntilFrontApproach: true,

      sphereRadius: 0.40,
      haloRadius:   0.62,
      wingWidth:    0.65,
      wingHeight:   0.42,

      useFixedDuration:      true,
      flightDurationSec:     1.5,
      flightSpeed:           8.0,
      arriveScaleMultiplier: 0.32,

      swoopEnabled:      true,
      swoopAmplitude:    0.75,
      bobAmplitude:      0.22,
      bobSpeed:          8.0,

      cameraHitDistance: 0.35,
      maxFlightSec:      10.0,
      maxPoolSize:       12
    },

    // =====================================================================
    // 7. UI OVERLAYS (js/ui/*)
    // =====================================================================
    ui: {
      // -------------------------------------------------------------------
      // 2D INTERACTIVE STARTUP INTRO SEQUENCE (js/ui/intro-sequence.js)
      // -------------------------------------------------------------------
      introSequence: {
        introEnabled:               true,             // Master toggle (false = skips 2D intro, slides doors on ready)
        introWaitForArReady:        true,             // true = waits for AR camera ready before 1s hold | false = immediate
        introInitialHoldSec:        0.3,              // Hold existing green screen elements before 2D fairy enters

        // 2D Fairy Wing Flutter (dynamic speed between calm flight/hover & pushing/exit effort)
        introWingFlapSpeedIdle:     24.0,             // Wing flutter speed (rad/sec) during gliding & wiggling
        introWingFlapSpeedEffort:   48.0,             // Faster, harder flutter (rad/sec) while straining/pushing & exiting
        introWingFlapAngleDeg:      28.0,             // Peak 2D wing sweep angle (degrees) from wing root

        // Playful Contact Pushing With Struggle & Recoil (instead of abruptly kicking away)
        introPushStruggleEnabled:   true,             // true = brace, resist, recoil & follow-through shove
        introPushAttemptsPerItem:   2,                // 2 = 1st effort bump + recoil, then determined full shove off-screen
        introPushWobbleAmp:         4.5,              // Strain jitter & element wobble amplitude (px)
        introPushDurationSec:       0.90,             // Duration (sec) of the final determined follow-through shove per item
        introPushFairySpeed:        1.0,              // Overall speed multiplier for approach & top-exit flights

        // Downward 2D Vine & Clickable 2D Glow Berry Sphere
        introVineAssetPath:         'procedural-svg', // 'procedural-svg' or optional PNG path (e.g. './assets/vine.png')
        introVineGrowDurationSec:   1.0,              // Downward 2D vine growth duration (sec)
        introSpherePressesRequired: 2,                // 1st press cracks bud + re-shows "Press me", final press releases fairy
        introPressMeText:           'Press me',       // Matches fairy-overlay.js font & pointing SVG arrow

        // Berry-Matched Emergence -> Glide Down -> Wiggle in Place
        introUseNormalFairySpawnDelay: true,          // true = reads berryFairy.spawnDelaySec (0.5s) directly from above
        introFairyDropDurationSec:     null,          // null = mirrors berryFairy.dropDownDurationSec (0.3s); or set custom sec
        introFairyDropDistancePx:      108,           // Downward glide distance (px) from opened berry center to wait spot
        introFairyWiggleAmpPx:         8,             // Gentle vertical bob amplitude (px) while hovering below berry
        introFairyWiggleTiltDeg:       7.5,           // Playful side-to-side tilt wiggle (degrees) while hovering
        introFairyWiggleSpeed:         4.2,           // Wiggle & bob rhythm (rad/sec)

        // End-Frame Hold -> Extra 2.0s Playful 2D Fly-Around -> Upward Green Doors Exit
        introFairyHoldAfterSettleSec:  3.0,           // Hold duration (sec) wiggling below opened berry before fly-around
        introFairyExtraFlyAroundSec:   2.0,           // Extra 2.0s of active 2D figure-8 flight before doors slide upward
        introFlyAroundSpeed:           1.0,           // Loop speed multiplier (1.0 = one full graceful figure-8 in 2.0s)
        introFlyAroundSpreadX:         0.32,          // Horizontal loop reach (fraction of viewport width, clamped to margins)
        introFlyAroundSpreadY:         0.17,          // Vertical loop reach (fraction of viewport height, clamped to margins)

        greenDoorExitDirection:        'up',          // 'up' = green split doors slide straight upward | 'sides' = sideways
        introGreenFlyUpDurationSec:    0.9,           // Upward exit duration (sec) for green split doors & 2D vine/berry
        debugLogs:                     false          // Console-only diagnostics (never draws on-screen text)
      },

      loadingScreen: {
        enabled:               true,
        bgOuterColor:          '#0a6654',
        bgMiddleColor:         '#0c7e63',
        bgInnerColor:          '#14a378',
        middleFrameInsetX:     '9.5%',
        middleFrameInsetY:     '6.2%',
        innerFrameInsetX:      '17.5%',
        innerFrameInsetY:      '15.2%',
        centerBrand: {
          enabled:       true,
          imageSrc:      '',
          text:          'STAIR',
          color:         '#e8f1f0',
          showStairIcon: true,
          offsetX:       0,
          offsetY:       -1.5,
          scale:         1.0
        },
        pictures: {
          topRight: {
            enabled:     true,
            src:         './assets/Stan.png',
            width:       '37%',
            height:      'auto',
            maxWidth:    '220px',
            top:         '0.5%',
            right:       '5%',
            bottom:      'auto',
            left:        'auto',
            offsetX:     0,
            offsetY:     -4.5, // Vertical tweak in vh (~-38px / ~1 cm upward on mobile for gap above STAIR logo)
            scale:       1.0,
            rotationDeg: 0
          },
          bottomLeft: {
            enabled:     true,
            src:         './assets/Stella.png',
            width:       '41%',
            height:      'auto',
            maxWidth:    '245px',
            top:         'auto',
            right:       'auto',
            bottom:      '1.5%',
            left:        '9%',
            offsetX:     0,
            offsetY:     0,
            scale:       1.0,
            rotationDeg: 0
          }
        },
        slideDurationMs:       1100,
        slideEasing:           'cubic-bezier(0.76, 0, 0.24, 1)',
        openDelayMs:           350,
        minVisibleMs:          650,
        fallbackOpenTimeoutMs: 10000,
        removeDomAfterOpen:    true
      },

      screenOverlay: {
        enabled:               true,
        showJungleHudOnQrScan: true,         // true = hidden during intro & clean camera; reveals ONLY on QR scan (introDone && qrEverFound)
        triggerMode:           'qr-scanned',
        qrTargetName:          'StairTarget',
        opacity:               0.96,
        enableGentleSway:      true,
        enableEdgeVignette:    true,
        useImageAssets:        false,
        pieces: {
          topLeftLeaf:  { enabled: true, scale: 1.18, offsetX: 0, offsetY: 0 },
          topRightLeaf: { enabled: true, scale: 1.18, offsetX: 0, offsetY: 0 },
          topLeftVine:  { enabled: true, scale: 1.0,  offsetX: 0, offsetY: 0 },
          leftLiane:    { enabled: true, scale: 1.0,  offsetX: 0, offsetY: 0 },
          rightLiane:   { enabled: true, scale: 1.0,  offsetX: 0, offsetY: 0 },
          bottomFerns:  { enabled: true, scale: 1.0,  offsetX: 0, offsetY: 0 }
        },
        imageAssetPaths: {
          topLeftLeaf:  './assets/overlay/top-left-palm.webp',
          topRightLeaf: './assets/overlay/top-right-palm.webp',
          topLeftVine:  './assets/overlay/top-left-vine.webp',
          leftLiane:    './assets/overlay/left-liane.webp',
          rightLiane:   './assets/overlay/right-liane.webp',
          bottomFerns:  './assets/overlay/bottom-ferns.webp'
        },
        fairyProgress: {
          enabled:                    true,
          debugLogs:                  false,
          totalFairiesToCollect:      5,
          capScoreAtTotal:            true,
          revealDelaySec:             0.25,
          unlockOrderMode:            'random-per-session',
          fixedShuffledOrder:         [0, 3, 1, 4, 2],
          fairyPopInDurationSec:      0.48,
          fairyGlowPulseEnabled:      true,
          fairyGlowColor:             null, // null = auto-syncs with fairyVisuals.haloColor (#fb7cff)
          fairyGlowBlurMinPx:         8,
          fairyGlowBlurMaxPx:         18,
          fairyGlowPulseSec:          2.6,
          showEmptySlots:             false,
          emptySlotOpacity:           0.24,
          fairySlots: [
            { leafId: 'bottomFerns',  offsetX: '74%', offsetY: '42%', sizePx: 50, rotationDeg:  14, flipX: true  },
            { leafId: 'topLeftVine',  offsetX: '48%', offsetY: '62%', sizePx: 44, rotationDeg: -19, flipX: false },
            { leafId: 'rightLiane',   offsetX: '44%', offsetY: '36%', sizePx: 54, rotationDeg: -11, flipX: true  },
            { leafId: 'leftLiane',    offsetX: '46%', offsetY: '64%', sizePx: 47, rotationDeg:  16, flipX: false },
            { leafId: 'topRightLeaf', offsetX: '46%', offsetY: '48%', sizePx: 42, rotationDeg:  -8, flipX: true  }
          ],
          counterEnabled:             true,
          counterFormat:              '{current}/{total}',
          counterPosX:                '50%',
          counterPosY:                '30px',
          counterFontSizePx:          26,
          counterFontWeight:          700,
          counterLetterSpacing:       '0.04em',
          counterColor:               '#fff9db',
          counterStrokeColor:         'rgba(8, 34, 24, 0.92)',
          counterStrokeWidthPx:       3.0,
          counterTextShadow:          '0 2px 8px rgba(0, 0, 0, 0.55), 0 0 12px rgba(255, 232, 124, 0.45)',
          scorePopAnimation:          true,
          counterPillEnabled:         true,
          counterBgColor:             'rgba(7, 34, 25, 0.68)',
          counterBorderColor:         'rgba(255, 232, 124, 0.44)',
          counterCompleteBorderColor: 'rgba(255, 240, 148, 0.88)',
          counterPaddingX:            18,
          counterPaddingY:            6,
          counterBorderRadiusPx:      999,
          counterBlurPx:              6
        }
      },

      fairyOverlay: {
        enabled:   true,
        debugLogs: false,

        tintStartDistance: 1.2,
        tintColorRgb:      '116, 166, 93',
        tintMaxOpacity:    0.65,
        tintUseRadialGlow: true,
        tintCurvePower:    1.35,

        fairyButtonDelaySec:     2.5,
        fairyButtonPosX:         '50%',
        fairyButtonPosY:         '80%',
        fairyButtonSizePx:       145,
        fairyButtonFadeInSec:    0.35,
        fairyButtonPulseEnabled: true,

        factEnabled: true,
        facts: [
          'STAIR host regulary event ranging from parties to get-together to meet new friends.',
          'STAIR offers a lot of FREE goods for students during their events.',
          'The most visited event every semester is the Pub Crawl, with around 150 to 180 studies attending.',
          'STAIR built a livingroom for studies to take a break from studing and play competitive games together. This room is located on the 4th floor.',
          'STAIR members serve as your dedicated points of contact. They are here to support you with any school-related concerns, including academic challenges or any form of mistreatment.'
        ],
        randomStart:           true,
        factShowAt:            'on-hit',
        factApproachThreshold: 0.35,
        factFadeInDelaySec:    0.15,
        factFadeInSec:         0.55,
        factPosX:              '50%',
        factPosY:              '40%',
        factMaxWidth:          '84vw',
        factMaxWidthPx:        440,
        factFontSizePx:        20,
        factFontWeight:        700,
        factLineHeight:        1.34,
        factTextAlign:         'center',
        factColor:             '#0e1311',
        factStrokeColor:       'rgba(255, 250, 228, 0.90)',
        factStrokeWidthPx:     2.2,
        factTextShadow:        '0 0 12px rgba(255, 246, 202, 0.85), 0 2px 6px rgba(255, 248, 214, 0.65)',
        factBgColor:           '255, 252, 236',
        factBgOpacity:         0.0,
        factPaddingX:          16,
        factPaddingY:          10,
        factBorderRadiusPx:    18,

        pressMeEnabled:       true,
        pressMeText:          'Collect me',
        pressMeUppercase:     false,
        pressMeClickable:     false,
        pressMeOffsetX:       -6,
        pressMeOffsetY:       -126,
        pressMeRotationDeg:   -5,
        pressMeFontSizePx:    26,
        pressMeLetterSpacing: '0.04em',
        pressMeColor:         '#0e1311',
        pressMeStrokeColor:   'rgba(255, 250, 228, 0.92)',
        pressMeStrokeWidthPx: 3.5,
        pressMeGlowColor:     'rgba(255, 246, 202, 0.72)',

        arrowOffsetX:         4,
        arrowOffsetY:         -78,
        arrowRotationDeg:     0,
        arrowSizePx:          56,
        arrowScale:           1.0,
        arrowColor:           '#0e1311',
        arrowStrokeWidth:     5.5,
        arrowOutlineColor:    'rgba(255, 250, 228, 0.88)',

        pressMeAnimate:       true,
        pressMePulseSpeedSec: 1.75,
        pressMeBouncePx:      6,

        resetFadeOutSec:                  0.5,
        blockSceneTapsWhileActive:        true,
        lockNewFairiesWhileOverlayActive: true,
        postResetTapGraceMs:              320,
        zIndex:                           980
      }
    },

    // =====================================================================
    // 8. STAIR LOGO POWER-UP FINALE & CTA (js/finale/*)
    // =====================================================================
    stairFinale: {
      enabled:   true,
      debugLogs: false, // Console-only target/arrival logs (never renders on screen)

      // Yellow letter border around STAIR.png (no rectangular box)
      ctaLetterBorderEnabled:     true,
      ctaLetterBorderThicknessPx: 10,
      ctaLetterBorderSoftGlowPx:  13,
      ctaLetterBorderCanvasPadPx: 28,
      ctaLetterBorderOpacity:     0.96,

      // Progressive Stair Logo growth as each staggered fairy arrives
      ctaGrowOnArrivalEnabled: true,
      ctaStartScaleMultiplier: 2.0,        // Initial scale relative to base Stair Logo size
      ctaMaxScaleMultiplier:   3.65,       // Final powered-up scale once all fairies arrive
      ctaGrowSmoothSpeed:      5.0,        // Smooth swell speed after each arrival
      ctaArrivalBumpAmount:    0.06,       // Quick pop/overshoot on each arrival (0 = disable)
      ctaGrowEasing:           'ease-out', // 'linear' | 'ease-out'

      // Pulsation around the current grown scale
      ctaPulseEnabled:     true,
      ctaPulseSpeed:       3.2,
      ctaPulseScaleAmount: 0.5,
      ctaBorderPulseMin:   1.72,
      ctaBorderPulseMax:   4.0,
      ctaUnlockTiming:     'after-sweep',
      ctaHitboxPadding:    2.25,
      ctaTapCooldownMs:    1200,

      // Trigger, intro swarm & 2/3 split
      startDelayAfterOverlaySec:      0.75,
      hudFadeOutSec:                  0.45,
      keepCounterVisibleDuringFinale: true,
      swarmIntroDurationSec:          2.2,

      cameraAnchorDistance: 1.35,
      swarmOrbitRadius:     0.34,
      swarmBobAmplitude:    0.10,
      swarmSpeed:           2.6,

      companionCount:       3,
      ceilingOpenerCount:   2,

      fairyBaseRadius:      0.055,
      haloRadiusMultiplier: 2.05,
      wingWidthMultiplier:  2.20,
      wingHeightMultiplier: 1.42,

      // World-space steering (3 screen/player fairies)
      companionDistance: 1.15,
      companionAnchorOffsets: [
        { x: -0.26, y:  0.23, z:  0.00 },
        { x:  0.26, y:  0.19, z: -0.05 },
        { x: -0.19, y: -0.24, z:  0.04 }
      ],
      companionReturnMaxSpeed: 4.2,
      companionSteeringForce:  16.0,
      companionDamping:        4.2,
      companionHoverRadius:    0.055,
      companionHoverSpeed:     1.9,
      companionScale:          0.88,
      companionTurnLerpSpeed:  7.5,

      // Rotating player-circler
      circlerEnabled:           true,
      circlerSwitchIntervalSec: 3.0,
      circlerOrbitRadius:       1.65,
      circlerHeightOffset:      0.06,
      circlerOrbitSpeed:        1.55,
      circlerRadiusWaveAmp:     0.44,
      circlerOrder:             'random-other',

      // 2 ceiling openers & waiting fairies
      openerFlightSpeed:               14.0,
      openerMaxLegDurationSec:         1.45,
      openerHitDistance:               0.45,
      openerCeilingScaleMultiplier:    3.6,
      openerArcHeight:                 0.95,
      pausePerFlowerSec:               0.18,
      openUnspawnedVineTips:           false,
      maxUnspawnedVinesToOpen:         10,
      suppressNormalFairyAndOverlay:   true,

      spawnWaitingFairiesOnFinaleOpen: true,
      forceFairyOnFinaleOpen:          true, // Finale override: every finale-opened berry spawns a waiting fairy
      waitingFairyScaleMultiplier:     3.2,
      waitingFairyOffsetBelowY:        0.35,
      waitingFairyDropDurationSec:     0.28,
      waitingFairyBobAmp:              0.08,
      waitingFairyBobSpeed:            3.8,
      waitingFairyLookAround:          true,
      maxNewWaitingFairies:            30,

      // Staggered 1-7s QR launch window (scaled down for < 7 opened flowers)
      staggerLaunchEnabled:           true,
      staggerMinDelaySec:             1.0,
      staggerMaxDelaySec:             7.0,
      staggerThresholdFlowerCount:    7,
      secondsPerFlowerBelowThreshold: 1.0,
      staggerDistributionMode:        'random',
      staggerGroupMode:               'all-together-window',
      countModeForThreshold:          'opened-in-finale',
      preConvergePauseSec:            0.6,

      // Convergence flight arcs & camera-clearance bubble
      convergeFlightSpeed:           10.5,
      convergeMinDurSec:             0.95,
      convergeMaxDurSec:             2.6,
      convergeArcSpread:             1.15,
      convergeCameraClearanceMeters: 0.75,
      convergeHitDistance:           0.28,
      stairMergeBurstCount:          22
    }
  };

  window.JungleConfig = JUNGLE_CONFIG;
})();