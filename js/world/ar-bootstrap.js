window.frozenAnchor = {
  locked: false,
  position: new THREE.Vector3(),
  wallNormal: new THREE.Vector3(0, 0, 1),
  wallYawRadians: 0,
  meterScale: 1.0,
  floorY: 0
};

const startARExperience = async () => {
  try {
    const response = await fetch('./image-targets/StairTarget.json');
    const targetData = await response.json();

    if (!targetData.imagePath.startsWith('image-targets/') && !targetData.imagePath.startsWith('./image-targets/')) {
      targetData.imagePath = './image-targets/' + targetData.imagePath;
    }

    targetData.name = 'StairTarget';

    // Configure BOTH imageTargetData and enableWorldPoints BEFORE xrweb starts
    XR8.XrController.configure({
      imageTargetData: [targetData],
      enableWorldPoints: true
    });
    console.log('1. Image Target + World Points configured:', targetData.name);

    const sceneEl = document.querySelector('a-scene');
    const enableXRWeb = () => {
      sceneEl.setAttribute('xrconfig', 'cameraDirection: back; allowedDevices: any;');
      sceneEl.setAttribute('xrweb', 'disableWorldTracking: false;');
      console.log('2. SLAM World Tracking + Camera started!');
    };

    if (sceneEl.hasLoaded) {
      enableXRWeb();
    } else {
      sceneEl.addEventListener('loaded', enableXRWeb);
    }
  } catch (error) {
    console.error('Initialization error:', error);
  }
};

window.XR8 ? startARExperience() : window.addEventListener('xrloaded', startARExperience);