import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { DuckOutfit, DuckPose, DuckAction } from './duckVisual';

export interface DuckSceneOptions {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export interface DuckSceneHandle {
  update(outfit: DuckOutfit, pose: DuckPose, action: DuckAction, playing: boolean, elapsed: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

const YELLOW = new THREE.Color('#ffdd44');
const YELLOW_SHADOW = new THREE.Color('#eebb22');
const ORANGE = new THREE.Color('#ff9933');
const ORANGE_DARK = new THREE.Color('#ee7722');
const WHITE = new THREE.Color('#ffffff');
const PINK = new THREE.Color('#ffaaaa');
const RED = new THREE.Color('#ee3344');
const SILVER = new THREE.Color('#dde4ee');
const BLUE_ACCENT = new THREE.Color('#55ccff');
const OUTLINE = new THREE.Color('#2a2020');

function createGradientMap(): THREE.DataTexture {
  const colors = new Uint8Array([80, 160, 255]);
  const tex = new THREE.DataTexture(colors, 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

let gradientMap: THREE.DataTexture | null = null;
function getGradientMap() {
  if (!gradientMap) gradientMap = createGradientMap();
  return gradientMap;
}

function toonMat(color: THREE.Color, opts?: Partial<THREE.MeshToonMaterialParameters>) {
  return new THREE.MeshToonMaterial({ color, gradientMap: getGradientMap(), ...opts });
}

function addOutline(mesh: THREE.Mesh, thickness = 0.03): THREE.Mesh {
  const outlineMat = new THREE.MeshBasicMaterial({ color: OUTLINE, side: THREE.BackSide });
  const outline = new THREE.Mesh(mesh.geometry, outlineMat);
  // Child of mesh: inherits its transform, so only the hull inflation is local.
  outline.scale.multiplyScalar(1 + thickness);
  outline.renderOrder = -1;
  mesh.add(outline);
  return outline;
}

function buildDuck() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // Body - round and chubby
  const bodyGeo = new THREE.SphereGeometry(1, 48, 32);
  bodyGeo.scale(1.0, 0.92, 0.88);
  const bodyMesh = new THREE.Mesh(bodyGeo, toonMat(YELLOW));
  bodyMesh.castShadow = true;
  body.add(bodyMesh);
  addOutline(bodyMesh, 0.035);

  // Belly - lighter patch
  const bellyGeo = new THREE.SphereGeometry(0.72, 32, 24);
  bellyGeo.scale(0.85, 0.65, 0.7);
  const bellyMesh = new THREE.Mesh(bellyGeo, toonMat(new THREE.Color('#fff4aa')));
  bellyMesh.position.set(0, -0.2, 0.22);
  body.add(bellyMesh);

  // Head - big relative to body (anime proportions)
  const head = new THREE.Group();
  head.position.set(0, 0.82, 0.48);
  body.add(head);

  const headGeo = new THREE.SphereGeometry(0.68, 48, 32);
  const headMesh = new THREE.Mesh(headGeo, toonMat(YELLOW));
  headMesh.castShadow = true;
  head.add(headMesh);
  addOutline(headMesh, 0.022);

  // Anime blush - two pink ellipses
  const blushGeo = new THREE.SphereGeometry(0.12, 16, 12);
  const blushMat = toonMat(PINK);
  const blushL = new THREE.Mesh(blushGeo, blushMat);
  blushL.position.set(-0.42, -0.15, 0.42);
  blushL.scale.set(1.3, 0.7, 0.4);
  head.add(blushL);
  const blushR = blushL.clone();
  blushR.position.x = 0.42;
  head.add(blushR);

  // BIG anime eyes
  const eyeL = new THREE.Group();
  eyeL.position.set(-0.26, 0.08, 0.52);
  head.add(eyeL);
  const eyeR = new THREE.Group();
  eyeR.position.set(0.26, 0.08, 0.52);
  head.add(eyeR);

  const eyeWhiteGeo = new THREE.SphereGeometry(0.19, 32, 24);
  const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: WHITE });
  const irisGeo = new THREE.SphereGeometry(0.14, 32, 24);
  const irisMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#2a1a0a') });
  const pupilGeo = new THREE.SphereGeometry(0.08, 24, 16);
  const pupilMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#0a0a0a') });

  for (const eye of [eyeL, eyeR]) {
    const white = new THREE.Mesh(eyeWhiteGeo, eyeWhiteMat);
    white.scale.set(1, 1.15, 0.6);
    eye.add(white);

    const iris = new THREE.Mesh(irisGeo, irisMat);
    iris.position.set(0, -0.01, 0.08);
    iris.scale.set(1, 1.1, 0.5);
    eye.add(iris);

    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(0, -0.02, 0.12);
    eye.add(pupil);

    // Big sparkle highlight (anime!)
    const hl1 = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), new THREE.MeshBasicMaterial({ color: WHITE }));
    hl1.position.set(0.05, 0.06, 0.16);
    eye.add(hl1);

    // Small secondary sparkle
    const hl2 = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 8), new THREE.MeshBasicMaterial({ color: WHITE }));
    hl2.position.set(-0.04, -0.04, 0.16);
    eye.add(hl2);

    // Tiny star sparkle
    const hl3 = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffcc') }));
    hl3.position.set(0.06, -0.02, 0.16);
    eye.add(hl3);
  }

  // Beak - cute small orange triangle
  const beakShape = new THREE.Shape();
  beakShape.moveTo(0, 0);
  beakShape.quadraticCurveTo(0.18, 0.05, 0.36, 0.0);
  beakShape.quadraticCurveTo(0.18, -0.06, 0, 0);
  const beakGeo = new THREE.ExtrudeGeometry(beakShape, { depth: 0.24, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 6 });
  beakGeo.center();
  const beakUpper = new THREE.Mesh(beakGeo, toonMat(ORANGE));
  beakUpper.position.set(0, -0.18, 0.66);
  beakUpper.rotation.x = -0.08;
  beakUpper.scale.set(1.3, 1.1, 1.2);
  beakUpper.castShadow = true;
  head.add(beakUpper);
  addOutline(beakUpper, 0.04);

  const beakLowerGeo = new THREE.ExtrudeGeometry(beakShape, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 4 });
  beakLowerGeo.center();
  const beakLower = new THREE.Mesh(beakLowerGeo, toonMat(ORANGE_DARK));
  beakLower.position.set(0, -0.26, 0.62);
  beakLower.rotation.x = 0.06;
  beakLower.scale.set(1.1, 0.7, 1.0);
  head.add(beakLower);

  // Head tuft - 3 cute feathers
  const tuftMat = toonMat(new THREE.Color('#ffee66'));
  for (let i = 0; i < 3; i++) {
    const tuftGeo = new THREE.ConeGeometry(0.045, 0.26, 8);
    const tuft = new THREE.Mesh(tuftGeo, tuftMat);
    tuft.position.set((i - 1) * 0.09, 0.66, -0.06);
    tuft.rotation.z = (i - 1) * 0.25;
    tuft.rotation.x = -0.35;
    head.add(tuft);
    addOutline(tuft, 0.06);
  }

  // Wings - little flipper arms pivoting at the shoulder so flaps read clearly
  const wingGeo = new THREE.SphereGeometry(0.42, 32, 24);
  wingGeo.scale(0.35, 0.65, 0.95);
  wingGeo.translate(0, -0.2, 0);
  const wingMat = toonMat(YELLOW_SHADOW);
  const wingL = new THREE.Mesh(wingGeo, wingMat);
  wingL.position.set(-0.82, 0.12, 0.25);
  wingL.rotation.z = 0.25;
  wingL.castShadow = true;
  body.add(wingL);
  addOutline(wingL, 0.035);
  const wingR = new THREE.Mesh(wingGeo, wingMat);
  wingR.position.set(0.82, 0.12, 0.25);
  wingR.rotation.z = -0.25;
  wingR.castShadow = true;
  body.add(wingR);
  addOutline(wingR, 0.035);

  // Tail - perky little triangle
  const tailGeo = new THREE.ConeGeometry(0.16, 0.45, 12);
  const tail = new THREE.Mesh(tailGeo, toonMat(new THREE.Color('#ffee66')));
  tail.position.set(0, 0.32, -0.88);
  tail.rotation.x = -0.75;
  tail.castShadow = true;
  body.add(tail);
  addOutline(tail, 0.04);

  // Legs - short and stubby (cute)
  const legMat = toonMat(ORANGE);
  const legGeo = new THREE.CylinderGeometry(0.055, 0.05, 0.4, 12);

  const legL = new THREE.Group();
  legL.position.set(-0.28, -0.72, 0.05);
  root.add(legL);
  const legLMesh = new THREE.Mesh(legGeo, legMat);
  legLMesh.position.y = -0.2;
  legLMesh.castShadow = true;
  legL.add(legLMesh);
  addOutline(legLMesh, 0.06);

  const legR = new THREE.Group();
  legR.position.set(0.28, -0.72, 0.05);
  root.add(legR);
  const legRMesh = new THREE.Mesh(legGeo, legMat);
  legRMesh.position.y = -0.2;
  legRMesh.castShadow = true;
  legR.add(legRMesh);
  addOutline(legRMesh, 0.06);

  // Feet - webbed
  const footShape = new THREE.Shape();
  footShape.moveTo(0, 0);
  footShape.lineTo(-0.16, 0.24);
  footShape.quadraticCurveTo(-0.07, 0.19, 0, 0.26);
  footShape.quadraticCurveTo(0.07, 0.19, 0.16, 0.24);
  footShape.lineTo(0, 0);
  const footGeo = new THREE.ExtrudeGeometry(footShape, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 3 });
  footGeo.center();
  const footMat = toonMat(ORANGE);

  const footL = new THREE.Group();
  footL.position.set(0, -0.4, 0.05);
  legL.add(footL);
  const footLMesh = new THREE.Mesh(footGeo, footMat);
  footLMesh.rotation.x = -Math.PI / 2;
  footLMesh.castShadow = true;
  footL.add(footLMesh);
  addOutline(footLMesh, 0.05);

  const footR = new THREE.Group();
  footR.position.set(0, -0.4, 0.05);
  legR.add(footR);
  const footRMesh = new THREE.Mesh(footGeo, footMat);
  footRMesh.rotation.x = -Math.PI / 2;
  footRMesh.castShadow = true;
  footR.add(footRMesh);
  addOutline(footRMesh, 0.05);

  return { root, body, head, wingL, wingR, legL, legR, footL, footR, tail, beakUpper, beakLower, eyeL, eyeR };
}

function buildChristmasOutfit(): THREE.Group {
  const group = new THREE.Group();

  const hatGroup = new THREE.Group();
  hatGroup.position.set(0, 1.38, 0.48);
  hatGroup.rotation.z = 0.2;
  hatGroup.rotation.x = -0.12;

  const coneGeo = new THREE.ConeGeometry(0.3, 0.55, 24);
  const cone = new THREE.Mesh(coneGeo, toonMat(RED));
  cone.position.y = 0.28;
  cone.castShadow = true;
  hatGroup.add(cone);
  addOutline(cone, 0.03);

  const brimGeo = new THREE.TorusGeometry(0.28, 0.08, 12, 32);
  const brimMat = toonMat(WHITE);
  const brim = new THREE.Mesh(brimGeo, brimMat);
  brim.rotation.x = Math.PI / 2;
  hatGroup.add(brim);
  addOutline(brim, 0.04);

  const pomGeo = new THREE.SphereGeometry(0.1, 16, 12);
  const pom = new THREE.Mesh(pomGeo, brimMat);
  pom.position.set(0.06, 0.56, 0);
  pom.castShadow = true;
  hatGroup.add(pom);
  addOutline(pom, 0.04);

  group.add(hatGroup);

  // Scarf - rings the neck outside the body so it stays visible
  const scarfGeo = new THREE.TorusGeometry(0.8, 0.09, 12, 32);
  const scarfMat = toonMat(RED);
  const scarf = new THREE.Mesh(scarfGeo, scarfMat);
  scarf.position.set(0, 0.5, 0.1);
  scarf.rotation.x = Math.PI / 2 + 0.2;
  scarf.castShadow = true;
  group.add(scarf);
  addOutline(scarf, 0.035);

  const tailGeo = new THREE.BoxGeometry(0.13, 0.36, 0.055, 1, 4, 1);
  const scarfTail = new THREE.Mesh(tailGeo, scarfMat);
  scarfTail.position.set(0.3, 0.15, 0.75);
  scarfTail.rotation.z = -0.3;
  scarfTail.castShadow = true;
  group.add(scarfTail);
  addOutline(scarfTail, 0.05);

  const stripeMat = toonMat(WHITE);
  for (let i = 0; i < 3; i++) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.028, 0.06), stripeMat);
    stripe.position.set(0.3, 0.03 + i * 0.11, 0.75);
    stripe.rotation.z = -0.3;
    group.add(stripe);
  }

  return group;
}

function buildAstronautOutfit(): THREE.Group {
  const group = new THREE.Group();

  // Helmet - glass bubble
  const helmetGeo = new THREE.SphereGeometry(0.82, 48, 32);
  const helmetMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#e8f4ff'),
    roughness: 0.05,
    metalness: 0.0,
    transmission: 0.9,
    thickness: 0.2,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.45,
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide,
  });
  const helmet = new THREE.Mesh(helmetGeo, helmetMat);
  helmet.position.set(0, 0.82, 0.48);
  group.add(helmet);

  // Helmet rim
  const rimGeo = new THREE.TorusGeometry(0.65, 0.05, 12, 48);
  const rimMat = toonMat(SILVER);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.position.set(0, 0.42, 0.48);
  rim.rotation.x = Math.PI / 2;
  group.add(rim);
  addOutline(rim, 0.04);

  // Backpack
  const packGeo = new THREE.BoxGeometry(0.55, 0.65, 0.32, 2, 2, 2);
  const pack = new THREE.Mesh(packGeo, toonMat(SILVER));
  pack.position.set(0, 0.1, -0.92);
  pack.castShadow = true;
  group.add(pack);
  addOutline(pack, 0.025);

  const detailMat = toonMat(BLUE_ACCENT);
  const detail1 = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.04), detailMat);
  detail1.position.set(0, 0.2, -1.1);
  group.add(detail1);

  // Chest panel
  const panelGeo = new THREE.BoxGeometry(0.36, 0.24, 0.05);
  const panel = new THREE.Mesh(panelGeo, new THREE.MeshToonMaterial({ color: new THREE.Color('#1e293b'), gradientMap: getGradientMap() }));
  panel.position.set(0, -0.1, 0.82);
  group.add(panel);
  addOutline(panel, 0.04);

  const lightColors = ['#ffaa33', '#55ccff', '#44dd88'];
  lightColors.forEach((c, i) => {
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(c) }));
    light.position.set(-0.09 + i * 0.09, -0.06, 0.86);
    group.add(light);
  });

  // Belt
  const beltGeo = new THREE.TorusGeometry(0.88, 0.055, 12, 48);
  const belt = new THREE.Mesh(beltGeo, toonMat(BLUE_ACCENT));
  belt.position.set(0, -0.28, 0);
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1, 1, 0.85);
  group.add(belt);
  addOutline(belt, 0.035);

  return group;
}

function makeFlakeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.9)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildSnow(flakeTex: THREE.Texture) {
  const count = 140;
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (Math.random() - 0.5) * 8;
    positions[i * 3 + 1] = -1 + Math.random() * 6;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 6;
    speeds[i] = 0.6 + Math.random() * 0.9;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: WHITE, size: 0.12, map: flakeTex, transparent: true,
    opacity: 0.95, depthWrite: false, sizeAttenuation: true,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, positions, speeds };
}

function buildStars() {
  const count = 220;
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const sizes = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const theta = Math.random() * Math.PI * 2;
    // Keep the dome inside the band of sky the default camera actually sees.
    const y = -0.24 + Math.random() * 0.34;
    const r = Math.sqrt(1 - y * y);
    positions[i * 3] = Math.cos(theta) * r * 26;
    positions[i * 3 + 1] = y * 26;
    positions[i * 3 + 2] = Math.sin(theta) * r * 26;
    phases[i] = Math.random() * Math.PI * 2;
    sizes[i] = 1.6 + Math.random() * 2.0;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float aPhase;
      attribute float aSize;
      uniform float uTime;
      varying float vAlpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float tw = 0.5 + 0.5 * sin(uTime * 2.0 + aPhase);
        vAlpha = 0.25 + 0.75 * tw;
        gl_PointSize = aSize * (0.6 + 0.6 * tw) * (40.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float mask = smoothstep(0.5, 0.1, d);
        gl_FragColor = vec4(vec3(1.0, 1.0, 0.95), vAlpha * mask);
      }
    `,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, mat };
}

function buildFlowers() {
  const group = new THREE.Group();
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const palette = ['#ff6688', '#ff4444', '#bb66ff', '#ffffff', '#ff9933', '#66aaff', '#ff88dd'];
  const stemMat = toonMat(new THREE.Color('#55aa44'));
  const centerMat = toonMat(new THREE.Color('#ffcc22'));
  for (let f = 0; f < 22; f += 1) {
    const angle = rnd() * Math.PI * 2;
    const radius = 1.4 + rnd() * 3.0;
    const flower = new THREE.Group();
    flower.position.set(Math.cos(angle) * radius, -1.15, Math.sin(angle) * radius);
    const height = 0.26 + rnd() * 0.14;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, height, 8), stemMat);
    stem.position.y = height / 2;
    flower.add(stem);
    const head = new THREE.Group();
    head.position.y = height;
    head.rotation.x = -0.6 + rnd() * 0.3;
    head.rotation.y = rnd() * Math.PI * 2;
    const petalMat = toonMat(new THREE.Color(palette[f % palette.length]));
    const petalGeo = new THREE.SphereGeometry(0.07, 16, 12);
    for (let p = 0; p < 6; p += 1) {
      const a = (p / 6) * Math.PI * 2;
      const petal = new THREE.Mesh(petalGeo, petalMat);
      petal.position.set(Math.cos(a) * 0.095, 0, Math.sin(a) * 0.095);
      petal.scale.set(1, 0.5, 1);
      head.add(petal);
      addOutline(petal, 0.06);
    }
    const center = new THREE.Mesh(new THREE.SphereGeometry(0.065, 16, 12), centerMat);
    center.scale.set(1, 0.6, 1);
    head.add(center);
    addOutline(center, 0.06);
    flower.add(head);
    group.add(flower);
  }
  return group;
}

export function createDuckScene(options: DuckSceneOptions): DuckSceneHandle {
  const { canvas, width, height } = options;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();

  // Anime sky gradient background
  const bgCanvas = document.createElement('canvas');
  bgCanvas.width = 2;
  bgCanvas.height = 256;
  const bgCtx = bgCanvas.getContext('2d')!;
  const grad = bgCtx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#87ceeb');
  grad.addColorStop(0.5, '#b8e4f8');
  grad.addColorStop(1, '#e8f8ff');
  bgCtx.fillStyle = grad;
  bgCtx.fillRect(0, 0, 2, 256);
  const bgTex = new THREE.CanvasTexture(bgCanvas);
  bgTex.colorSpace = THREE.SRGBColorSpace;
  scene.background = bgTex;

  // Camera - front-left-upper looking down (anime establishing shot).
  // Distance is fitted to a bounding sphere so the whole duck stays centered
  // and uncropped at any canvas aspect ratio.
  // Default view = the framing the user settled on: front-right, ~11° above
  // eye level, zoomed in. Stored as spherical angles + a tuned fit radius.
  const CAM_DIR = new THREE.Vector3().setFromSpherical(new THREE.Spherical(1, 1.3736759821625137, -1.8250635944250468));
  const LOOK_AT = new THREE.Vector3(-0.1, 0.45, 0);
  const FIT_RADIUS = 1.4;
  const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 100);
  let camDistance = 8;
  function fitCamera() {
    const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
    const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
    const half = Math.min(halfV, halfH);
    camDistance = (FIT_RADIUS / Math.sin(half)) * 1.12;
    camera.position.copy(LOOK_AT).addScaledVector(CAM_DIR, camDistance);
    camera.lookAt(LOOK_AT);
  }
  fitCamera();

  // Mouse / touch orbit: drag to change angle, wheel or pinch to change distance.
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(LOOK_AT);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.8;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  let userAdjusted = false;
  controls.addEventListener('start', () => { userAdjusted = true; });
  function applyDistanceLimits() {
    controls.minDistance = camDistance * 0.5;
    controls.maxDistance = camDistance * 2.2;
  }
  applyDistanceLimits();
  controls.update();

  // The user's chosen view is persisted and restored as the default next load.
  const STORAGE_KEY = 'duckdaw.duckCamera.v1';
  function saveView() {
    try {
      const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ radius: sph.radius, phi: sph.phi, theta: sph.theta }));
    } catch {}
  }
  function loadSavedView(): boolean {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const s = JSON.parse(raw) as { radius?: number; phi?: number; theta?: number };
      if (![s.radius, s.phi, s.theta].every(v => typeof v === 'number' && Number.isFinite(v))) return false;
      const sph = new THREE.Spherical(
        THREE.MathUtils.clamp(s.radius!, controls.minDistance, controls.maxDistance),
        THREE.MathUtils.clamp(s.phi!, controls.minPolarAngle, controls.maxPolarAngle),
        s.theta!,
      );
      camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
      controls.update();
      return true;
    } catch {
      return false;
    }
  }
  if (loadSavedView()) userAdjusted = true;
  // Damping keeps moving after pointer-up, so persist once the view settles.
  let viewDirty = false;
  let lastSave = 0;
  controls.addEventListener('change', () => { viewDirty = true; });
  const resetView = () => {
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    userAdjusted = false;
    fitCamera();
    applyDistanceLimits();
    controls.update();
  };
  renderer.domElement.addEventListener('dblclick', resetView);

  // Bright anime lighting
  const keyLight = new THREE.DirectionalLight('#ffffff', 2.2);
  keyLight.position.set(-3, 6, 4);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 20;
  keyLight.shadow.camera.left = -4;
  keyLight.shadow.camera.right = 4;
  keyLight.shadow.camera.top = 4;
  keyLight.shadow.camera.bottom = -4;
  keyLight.shadow.bias = -0.0015;
  keyLight.shadow.normalBias = 0.03;
  keyLight.shadow.radius = 3;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight('#aaddff', 0.9);
  fillLight.position.set(3, 2, -2);
  scene.add(fillLight);

  const ambient = new THREE.AmbientLight('#ffffff', 0.7);
  scene.add(ambient);

  // Rim from behind-right so the silhouette pops against dark backgrounds
  const rimLight = new THREE.DirectionalLight('#ffffff', 0.9);
  rimLight.position.set(4, 3.5, 2);
  scene.add(rimLight);

  // Ground - soft green grass circle
  const groundGeo = new THREE.CircleGeometry(5, 64);
  const groundMat = new THREE.MeshToonMaterial({ color: new THREE.Color('#88cc66'), gradientMap: getGradientMap() });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1.15;
  ground.receiveShadow = true;
  scene.add(ground);

  // Per-outfit ambient effects: snow (christmas), twinkling stars (astronaut),
  // toon flowers on the grass (normal).
  const flakeTex = makeFlakeTexture();
  const snow = buildSnow(flakeTex);
  const stars = buildStars();
  const flowers = buildFlowers();
  snow.points.visible = false;
  stars.points.visible = false;
  flowers.visible = false;
  scene.add(snow.points, stars.points, flowers);
  let lastElapsed = 0;

  // Duck
  const duck = buildDuck();
  duck.root.rotation.y = -Math.PI / 2;
  scene.add(duck.root);

  // Outfits
  const christmasOutfit = buildChristmasOutfit();
  const astronautOutfit = buildAstronautOutfit();
  christmasOutfit.visible = false;
  astronautOutfit.visible = false;
  duck.body.add(christmasOutfit);
  duck.body.add(astronautOutfit);

  // Astronaut boots
  const bootGeo = new THREE.BoxGeometry(0.2, 0.12, 0.28, 2, 2, 2);
  const bootMat = toonMat(SILVER);
  const bootL = new THREE.Mesh(bootGeo, bootMat);
  bootL.position.set(0, -0.03, 0.03);
  bootL.visible = false;
  duck.footL.add(bootL);
  addOutline(bootL, 0.05);
  const bootR = new THREE.Mesh(bootGeo, bootMat);
  bootR.position.set(0, -0.03, 0.03);
  bootR.visible = false;
  duck.footR.add(bootR);
  addOutline(bootR, 0.05);

  let currentOutfit: DuckOutfit | null = null;
  let disposed = false;

  function applyOutfit(outfit: DuckOutfit) {
    if (outfit === currentOutfit) return;
    currentOutfit = outfit;
    christmasOutfit.visible = outfit === 'christmas';
    astronautOutfit.visible = outfit === 'astronaut';
    snow.points.visible = outfit === 'christmas';
    stars.points.visible = outfit === 'astronaut';
    flowers.visible = outfit === 'normal';
    bootL.visible = outfit === 'astronaut';
    bootR.visible = outfit === 'astronaut';

    duck.footL.children.forEach(child => {
      if (child !== bootL) child.visible = outfit !== 'astronaut';
    });
    duck.footR.children.forEach(child => {
      if (child !== bootR) child.visible = outfit !== 'astronaut';
    });

    const bodyMesh = duck.body.children[0] as THREE.Mesh;
    const mat = bodyMesh.material as THREE.MeshToonMaterial;
    if (outfit === 'astronaut') {
      mat.color.set('#eef2f8');
    } else {
      mat.color.copy(YELLOW);
    }

    if (outfit === 'christmas') {
      scene.background = new THREE.Color('#1a2244');
      groundMat.color.set('#334466');
      keyLight.color.set('#dfe8ff');
      keyLight.intensity = 1.7;
      fillLight.color.set('#5566aa');
      fillLight.intensity = 0.5;
      ambient.intensity = 0.45;
      rimLight.color.set('#ffcf99');
      rimLight.intensity = 1.0;
    } else if (outfit === 'astronaut') {
      scene.background = new THREE.Color('#0a0a1e');
      groundMat.color.set('#222244');
      keyLight.color.set('#ffffff');
      keyLight.intensity = 2.8;
      fillLight.color.set('#334477');
      fillLight.intensity = 0.35;
      ambient.intensity = 0.28;
      rimLight.color.set('#99ccff');
      rimLight.intensity = 1.3;
    } else {
      scene.background = bgTex;
      groundMat.color.set('#88cc66');
      keyLight.color.set('#ffffff');
      keyLight.intensity = 2.2;
      fillLight.color.set('#aaddff');
      fillLight.intensity = 0.9;
      ambient.intensity = 0.7;
      rimLight.color.set('#ffffff');
      rimLight.intensity = 0.9;
    }
  }

  function update(outfit: DuckOutfit, pose: DuckPose, action: DuckAction, playing: boolean, elapsed: number) {
    if (disposed) return;
    applyOutfit(outfit);

    const dt = Math.min(0.05, Math.max(0, elapsed - lastElapsed));
    lastElapsed = elapsed;
    stars.mat.uniforms.uTime.value = elapsed;
    if (snow.points.visible) {
      const pos = snow.positions;
      for (let i = 0; i < snow.speeds.length; i += 1) {
        pos[i * 3 + 1] -= snow.speeds[i] * dt;
        pos[i * 3] += Math.sin(elapsed * 1.3 + i) * 0.15 * dt;
        if (pos[i * 3 + 1] < -1.2) {
          pos[i * 3 + 1] = 4.8;
          pos[i * 3] = (Math.random() - 0.5) * 8;
          pos[i * 3 + 2] = (Math.random() - 0.5) * 6;
        }
      }
      snow.points.geometry.attributes.position.needsUpdate = true;
    }

    const walkAmp = playing ? 1.0 : 0.3;
    const walkWave = Math.sin(pose.walkPhase);
    const nearStride = walkWave * walkAmp;
    const farStride = -nearStride;

    // Walking legs
    const legSwingL = nearStride * 0.6 + pose.footLiftLeft * 0.7;
    const legSwingR = farStride * 0.6 + pose.footLiftRight * 0.7;
    duck.legL.rotation.x = legSwingL;
    duck.legR.rotation.x = legSwingR;

    const liftL = Math.max(0, nearStride) * 0.18 + pose.footLiftLeft * 0.2;
    const liftR = Math.max(0, farStride) * 0.18 + pose.footLiftRight * 0.2;
    duck.footL.position.y = -0.4 + liftL;
    duck.footR.position.y = -0.4 + liftR;
    duck.footL.rotation.x = -liftL * 1.5;
    duck.footR.rotation.x = -liftR * 1.5;

    // Beat phase drives anticipation crouch and landing squash so hops have weight.
    const beatPhase = playing ? (((pose.walkPhase / Math.PI) % 1) + 1) % 1 : 0;
    const landing = playing ? Math.pow(Math.max(0, 1 - beatPhase * 5), 2) : 0;
    const anticipation = playing ? Math.pow(Math.max(0, (beatPhase - 0.86) / 0.14), 2) : 0;
    const hopAction = action === 'bounce' || action === 'flap';
    const squash = hopAction ? landing * 0.09 + anticipation * 0.05 : landing * 0.04;

    // Idle acting: slow look-around, held curious head tilts, and an excited double-hop.
    const idleLook = playing ? 0 : Math.sin(elapsed * 0.23) * 0.22 + Math.sin(elapsed * 0.11 + 1.7) * 0.12;
    const idleTilt = playing ? 0 : Math.pow(Math.max(0, Math.sin(elapsed * 0.45)), 3) * 0.16 * Math.sign(Math.sin(elapsed * 0.225) || 1);
    const hopCycle = elapsed % 7;
    const idleHop = playing ? 0 : Math.max(
      hopCycle < 0.35 ? Math.sin(Math.PI * hopCycle / 0.35) : 0,
      hopCycle > 0.45 && hopCycle < 0.8 ? Math.sin(Math.PI * (hopCycle - 0.45) / 0.35) : 0,
    );
    const idleLand = playing ? 0 : Math.max(
      hopCycle >= 0.35 && hopCycle < 0.6 ? Math.pow(1 - (hopCycle - 0.35) / 0.25, 2) : 0,
      hopCycle >= 0.8 && hopCycle < 1.05 ? Math.pow(1 - (hopCycle - 0.8) / 0.25, 2) : 0,
    );
    const stretchU = ((elapsed % 11) - 8) / 1.6;
    const idleStretch = playing || stretchU < 0 || stretchU > 1 ? 0 : Math.sin(Math.PI * stretchU);

    // Body bob and waddle roll
    const walkBob = -Math.abs(Math.sin(pose.walkPhase)) * (playing ? 0.06 : 0.02);
    duck.body.position.y = walkBob + pose.bounce * 0.04 + idleHop * 0.14;
    duck.body.position.x = pose.sway * 0.03;
    duck.body.rotation.z = pose.tilt * 0.3 + walkWave * (playing ? 0.06 : 0.012) + idleTilt * 0.3;
    duck.body.rotation.y = Math.sin(pose.walkPhase * 0.5) * (playing ? 0.08 : 0.05) + idleLook * 0.3;

    // Head: counter-tilt against the waddle, nod on the beat, lift while quacking
    const headBob = Math.sin(pose.walkPhase * 2 + 0.8) * (playing ? 0.03 : 0.012);
    const quack = playing ? Math.pow(pose.pulse, 1.5) : 0;
    duck.head.position.y = 0.82 + headBob + idleHop * 0.05;
    duck.head.rotation.z = pose.headTilt * 0.5 - walkWave * (playing ? 0.03 : 0.025) + idleTilt;
    duck.head.rotation.x = Math.sin(pose.walkPhase * 2) * 0.02 + pose.pulse * 0.1 - quack * 0.18;
    duck.head.rotation.y = idleLook + Math.sin(pose.walkPhase * 0.5) * 0.04;

    // Wings: flutter shimmer while flapping, stretch and hop-flutter while idle
    const wingBase = 0.25;
    const flapAngle = pose.wingAngle - idleHop * 0.5 - idleStretch * 0.9;
    const flutter = playing && action === 'flap' ? Math.sin(elapsed * 26) * 0.05 : 0;
    duck.wingL.rotation.z = wingBase + flapAngle * 1.1 + flutter;
    duck.wingR.rotation.z = -wingBase - flapAngle * 1.1 - flutter;
    duck.wingL.rotation.x = flapAngle * 0.2;
    duck.wingR.rotation.x = flapAngle * 0.2;

    // Tail wag
    duck.tail.rotation.x = -0.75 + Math.sin(pose.walkPhase * 2 + 0.5) * (playing ? 0.16 : 0.1);
    duck.tail.rotation.z = Math.sin(pose.walkPhase * (playing ? 3 : 2)) * (playing ? 0.16 : 0.06) + idleHop * 0.1;

    // Beak quack on the beat
    const beakOpen = quack * 0.12;
    duck.beakLower.position.y = -0.26 - beakOpen;
    duck.beakLower.rotation.x = 0.06 + beakOpen * 2.5;

    // Smooth blink instead of a hard snap
    const blinkCycle = ((elapsed % 4.2) + 4.2) % 4.2;
    const blinkT = (blinkCycle - 4.06) / 0.14;
    const openness = blinkT > 0 && blinkT < 1 ? 1 - Math.sin(Math.PI * blinkT) : 1;
    const blinkScale = Math.max(0.06, openness);
    duck.eyeL.scale.y = blinkScale;
    duck.eyeR.scale.y = blinkScale;

    // Squash/stretch with landing and idle-hop weight
    duck.root.scale.set(
      pose.scaleX * (1 + squash + idleLand * 0.07),
      pose.scaleY * (1 - squash - idleLand * 0.08) * (1 + idleHop * 0.06),
      1,
    );

    // Idle breathing
    if (!playing) {
      const breath = Math.sin(elapsed * 1.5) * 0.008;
      duck.body.scale.set(1 + breath, 1 - breath * 0.5, 1 + breath * 0.5);
    } else {
      duck.body.scale.set(1, 1, 1);
    }

    // OrbitControls owns the camera (damping needs a per-frame update).
    controls.update();
    if (userAdjusted && viewDirty && elapsed * 1000 - lastSave > 250) {
      saveView();
      viewDirty = false;
      lastSave = elapsed * 1000;
    }

    renderer.render(scene, camera);
  }

  function resize(w: number, h: number) {
    if (disposed) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // Re-fit the default framing only until the user takes over the camera.
    if (!userAdjusted) {
      fitCamera();
      applyDistanceLimits();
      controls.update();
    }
  }

  function dispose() {
    disposed = true;
    renderer.domElement.removeEventListener('dblclick', resetView);
    controls.dispose();
    renderer.dispose();
    scene.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach(m => m.dispose());
      } else if (obj instanceof THREE.Points) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
    bgTex.dispose();
    flakeTex.dispose();
    if (gradientMap) { gradientMap.dispose(); gradientMap = null; }
  }

  applyOutfit('normal');
  renderer.render(scene, camera);

  return { update, resize, dispose };
}