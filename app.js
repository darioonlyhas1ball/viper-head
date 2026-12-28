import * as THREE from 'three';
import { OrbitControls } from './vendor/addons/controls/OrbitControls.js';
import { GLTFLoader } from './vendor/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/addons/libs/meshopt_decoder.module.js';

const stage = document.querySelector('.stage');
const canvas = document.getElementById('view');
const status = document.getElementById('status');
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

const BG = new THREE.Color(0xe5e1e6);
const rgb = (r, g, b) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);

/* ---------- scene, lights: same positions and power as the Blender file ---------- */
const scene = new THREE.Scene();
scene.background = BG;
const camera = new THREE.PerspectiveCamera(20, 1, 0.02, 12);
const CENTER = new THREE.Vector3(0, 0.072, 0.012);

const LIGHTS = [
  // Blender position (x, y, z), watts, linear colour, radius
  [[0.4, -0.85, 0.54], 4.5, [1, 0.956, 0.956], 0.4], // key
  [[-0.65, -0.7, 0.22], 3.3, [1, 0.905, 0.871], 0.375], // fill
  [[0.85, -0.06, 0.26], 4.0, [1, 0.922, 0.888], 0.75], // side
  [[-0.35, 0.7, 0.55], 3.2, [1, 0.922, 0.871], 0.5], // rim
  [[0, 0.1, 0.95], 3.4, [1, 1, 1], 0.35], // top
];
const WORLD = new THREE.Color(0.8963, 0.7605, 0.7305);
const LEVEL = 0.87; // same brightness on the skin as the Blender render
for (const [p, watts, c] of LIGHTS) {
  const pos = new THREE.Vector3(p[0], p[2], -p[1]);
  const l = new THREE.DirectionalLight(new THREE.Color(...c), (LEVEL * watts) / (Math.PI * pos.distanceToSquared(CENTER)));
  l.position.copy(pos);
  l.target.position.copy(CENTER);
  scene.add(l, l.target);
}
scene.add(new THREE.AmbientLight(WORLD, 0.55 * Math.PI * LEVEL));

/* reflections: a plain room with the lamps as soft discs */
function reflections(renderer, lamps) {
  const room = new THREE.Scene();
  room.background = WORLD.clone().multiplyScalar(0.55);
  for (const [p, watts, c, radius] of lamps) {
    const area = Math.PI * radius * radius;
    const m = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 40),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(...c).multiplyScalar(watts / (Math.PI * area)), side: THREE.DoubleSide }),
    );
    m.position.set(p[0], p[2] - CENTER.y, -p[1]);
    m.lookAt(0, 0, 0);
    room.add(m);
  }
  const g = new THREE.PMREMGenerator(renderer);
  const t = g.fromScene(room, 0, 0.05, 5).texture;
  g.dispose();
  return t;
}

/* ---------- materials ---------- */
const loadTexture = new THREE.TextureLoader();
function texture(file, colour) {
  const t = loadTexture.load(`assets/${file}?v=2`, () => invalidate());
  t.flipY = false;
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}
/* Four shader changes.
   1. Soft shadows were computed in Blender and are stored in the vertex colour. The four numbers are the light that is
      left with hair and accessories, for the bare head, and both again with the mouth open and the eyes closed.
      Hair keeps its strand colour there and has the light in alpha.
   2. The lamps only give diffuse light and the env map, where they are discs of their real size, only gives reflections.
   3. Hair ribbons are single sided cards with their own shading normals, so those are always turned to the viewer.
   4. The eyes mirror one lamp of their own: a small bright spot with a faint ring of glow, as in the Blender file. */
const POSE = { uDressed: { value: 1 }, uLid: { value: new THREE.Vector2() }, uMouth: { value: 0 }, uSplit: { value: 0 } };
const swap = (code, from, to) => {
  if (!code.includes(from)) console.warn(`three.js changed, not found: ${from}`);
  return code.replace(from, to);
};
const MAPS_CHUNK = swap(THREE.ShaderChunk.lights_fragment_maps, 'irradiance += getIBLIrradiance( geometryNormal );', '');
const EYE_GLINT = `
      vec3 mirrored = reflect( - normalize( vViewPosition ), normal );
      float toLamp = dot( mirrored, normalize( ( viewMatrix * vec4( 0.40, 0.54, 0.85, 1.0 ) ).xyz + vViewPosition ) );
      reflectedLight.directSpecular = vec3( 0.13 * smoothstep( 0.936, 0.962, toLamp ) + 1.3 * smoothstep( 0.9895, 0.9945, toLamp ) );`;
function tuned(m, reflect = 1, kind = '') {
  const hair = kind === 'hair';
  m.envMapIntensity = reflect;
  if (hair) m.side = THREE.DoubleSide;
  m.customProgramCacheKey = () => `viper-${kind}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, POSE);
    const v = swap(s.vertexShader, '#include <common>', `#include <common>
      attribute vec4 kept;
      uniform vec2 uLid;
      uniform float uDressed, uMouth, uSplit;
      varying float vLight;`);
    s.vertexShader = swap(v, '#include <begin_vertex>', `#include <begin_vertex>
      ${hair ? 'vLight = 0.97 * kept.a;' : `vec3 rest = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
      float lid = mix( uLid.y, uLid.x, smoothstep( - 0.004, 0.004, rest.x ) );
      vec2 k = mix( kept.xy, kept.zw, mix( uMouth, lid, smoothstep( uSplit - 0.006, uSplit + 0.006, rest.y ) ) );
      vLight = 1.15 * mix( k.y, k.x, uDressed );`}`);
    let f = swap(s.fragmentShader, '#include <common>', `#include <common>
      varying float vLight;`);
    f = swap(f, '#include <lights_fragment_maps>', MAPS_CHUNK);
    f = swap(f, '#include <aomap_fragment>', `
      float shine = min( 1.0, vLight );
      reflectedLight.directDiffuse *= vLight;
      reflectedLight.indirectDiffuse *= vLight;
      reflectedLight.directSpecular = vec3( 0.0 );
      reflectedLight.indirectSpecular *= shine;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect = vec3( 0.0 );
        clearcoatSpecularIndirect *= shine;
      #endif${kind === 'eye' ? EYE_GLINT : ''}`);
    if (hair) f = swap(f, '#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      normal = normalize( vNormal );
      if ( dot( normal, normalize( vViewPosition ) ) < 0.0 ) normal = - normal;
      nonPerturbedNormal = normal;`);
    s.fragmentShader = f;
  };
  return m;
}
const phys = (c, roughness, spec, o = {}, reflect = 1, kind = '') => tuned(new THREE.MeshPhysicalMaterial({ color: c, roughness, specularIntensity: Math.min(1, spec * 2), ...o }), reflect, kind);
const glow = (r, g, b, k) => ({ emissive: rgb(r, g, b), emissiveIntensity: k });
const BOTH = { side: THREE.DoubleSide }; // open sheets such as the collar are seen from either side, as in Blender

function materials() {
  const streak = texture('streak.webp', false);
  streak.wrapS = streak.wrapT = THREE.RepeatWrapping;
  const skin = texture('skin.webp', true);
  const eye = texture('eye.webp', true);
  return {
    Skin: phys(0xffffff, 1, 0.38, { map: skin, roughnessMap: texture('rough.webp', false) }),
    MouthInner: phys(rgb(150, 56, 58), 0.55, 0.2, { ...glow(150, 56, 58, 0.1), ...BOTH }, 0.2),
    Eye: phys(0xffffff, 0.14, 0.25, { map: eye, clearcoat: 0.9, clearcoatRoughness: 0.11, emissive: 0xffffff, emissiveMap: eye, emissiveIntensity: 0.1 }, 0.12, 'eye'),
    Teeth: phys(rgb(238, 224, 229), 0.16, 0.5, { clearcoat: 0.3, ...glow(238, 224, 229, 0.04) }, 0.35),
    Gum: phys(rgb(190, 92, 94), 0.4, 0.25, glow(190, 92, 94, 0.05)),
    Tongue: phys(rgb(186, 70, 76), 0.42, 0.25, glow(186, 70, 76, 0.1)),
    Lash: phys(rgb(40, 23, 23), 0.6, 0.2, BOTH),
    LashLower: phys(rgb(136, 66, 68), 0.6, 0.2, BOTH),
    Brow: phys(rgb(158, 118, 111), 0.75, 0.1, BOTH),
    Hair: tuned(new THREE.MeshPhysicalMaterial({ map: streak, vertexColors: true, roughness: 0.33, specularIntensity: 1 }), 0.7, 'hair'),
    HairCap: phys(rgb(160, 126, 118), 0.8, 0.1),
    Headband_Black: phys(rgb(66, 61, 65), 0.55, 0.35, BOTH),
    Horn_Pink: phys(rgb(214, 40, 128), 0.22, 0.5, { clearcoat: 0.9, clearcoatRoughness: 0.05, ...BOTH }, 0.8),
    Pin_Pink: phys(rgb(238, 92, 152), 0.22, 0.5, { clearcoat: 0.9, clearcoatRoughness: 0.05, ...BOTH }, 0.8),
    Metal: phys(rgb(190, 186, 190), 0.3, 0.5, { metalness: 0.85, ...BOTH }, 0.6),
    Strap_Silver: phys(rgb(158, 154, 157), 0.36, 0.5, { metalness: 0.45, ...BOTH }, 0.5),
    Cloth_White: phys(rgb(240, 234, 245), 0.62, 0.35, BOTH, 0.6),
    Heart_Pink: phys(rgb(222, 24, 116), 0.08, 0.6, { clearcoat: 1, clearcoatRoughness: 0.05, emissive: rgb(222, 24, 116), emissiveIntensity: 0.05, ...BOTH }),
    Gem: phys(rgb(236, 236, 240), 0.04, 1, { metalness: 0.6, clearcoat: 1, ...BOTH }, 0.7),
    Seam: phys(rgb(176, 164, 172), 0.7, 0.2, BOTH),
  };
}
const clay = phys(rgb(206, 198, 200), 0.62, 0.3, BOTH, 0.5);
const clayHair = tuned(new THREE.MeshPhysicalMaterial({ color: rgb(196, 186, 188), roughness: 0.6, specularIntensity: 0.4 }), 0.5, 'hair');

/* ---------- renderer, drawn only when something changes ---------- */
let renderer, controls, queued = false, tween = null;
function invalidate() {
  if (!queued && renderer) { queued = true; requestAnimationFrame(frame); }
}
function frame(now) {
  queued = false;
  if (tween) tween(now);
  const moving = controls.update();
  renderer.render(scene, camera);
  if (moving || tween) invalidate();
}

/* ---------- views ---------- */
const VIEWS = { front: [0.0108, 0.0373, 0.9992], oblique: [0.4766, -0.0086, 0.8791], side: [1, 0, 0], back: [0, 0.06, -1] };
const viewButtons = [...document.querySelectorAll('#views button')];
function fitDistance() {
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  return Math.max(0.158 / t, 0.146 / (t * camera.aspect)) + 0.03;
}
function markView(name) { for (const b of viewButtons) b.setAttribute('aria-pressed', String(b.dataset.view === name)); }
function goTo(name, instant) {
  const to = new THREE.Spherical().setFromVector3(new THREE.Vector3(...VIEWS[name]));
  const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  const d = fitDistance(), pan = controls.target.clone();
  let turn = to.theta - from.theta;
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  const place = (k) => {
    const s = new THREE.Spherical(THREE.MathUtils.lerp(from.radius, d, k), THREE.MathUtils.lerp(from.phi, to.phi, k), from.theta + turn * k);
    controls.target.lerpVectors(pan, CENTER, k);
    camera.position.setFromSpherical(s).add(controls.target);
  };
  markView(name);
  if (instant || calm) { tween = null; place(1); return invalidate(); }
  const t0 = performance.now();
  tween = (now) => { const k = Math.min(1, Math.max(0, now - t0) / 520); place(1 - (1 - k) ** 3); if (k === 1) tween = null; };
  invalidate();
}
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  const before = fitDistance();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  camera.position.sub(controls.target).multiplyScalar(fitDistance() / before).add(controls.target);
  invalidate();
}

/* ---------- expressions ---------- */
const meshes = [];
const sliders = [...document.querySelectorAll('input[data-key]')];
function applyExpression() {
  const v = Object.fromEntries(sliders.map((s) => [s.dataset.key, s.value / 100]));
  const target = {
    Smile_Target: v.smile, Smile_Closed: v.closed, Mouth_Open: v.open, Eye_Closed_L: v.eyeL, Eye_Closed_R: v.eyeR,
    Blink_Arc_L: 4 * v.eyeL * (1 - v.eyeL), Blink_Arc_R: 4 * v.eyeR * (1 - v.eyeR), // keeps the lid on the eyeball half way
  };
  for (const m of meshes) if (m.morphTargetDictionary) for (const [k, i] of Object.entries(m.morphTargetDictionary)) m.morphTargetInfluences[i] = target[k] ?? 0;
  POSE.uLid.value.set(v.eyeL, v.eyeR);
  POSE.uMouth.value = Math.min(1, v.open + 0.6 * v.smile);
  for (const s of sliders) { s.style.setProperty('--v', `${s.value}%`); s.nextElementSibling.value = s.value; }
  invalidate();
}

/* ---------- start ---------- */
// the loader invents names such as mesh_0; only userData.name comes from the file
const ownerName = (o) => { while (o && !o.userData.name) o = o.parent; return o ? o.userData.name : ''; };
const FACE = /^(Head$|Eye|Caruncle|Lashes|Brows|Teeth|Gum|Tongue)/;

async function start() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !calm;
  controls.dampingFactor = 0.09;
  controls.minDistance = 0.22;
  controls.maxDistance = 3;
  controls.maxPolarAngle = Math.PI * 0.66;
  controls.target.copy(CENTER);
  controls.keyRotateSpeed = 4;
  camera.position.set(0, 0.1, 1);

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync('assets/head.glb?v=2', (e) => {
    if (e.total) status.textContent = `载入模型 ${Math.min(99, Math.round((e.loaded / e.total) * 100))}%`;
  });
  const M = materials(), env = reflections(renderer, LIGHTS);
  for (const m of [...Object.values(M), clay, clayHair]) m.envMap = env; // not scene.environment: that would ignore each material's own reflection strength
  M.Eye.envMap = reflections(renderer, []); // the eyes show only their own lamp
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const name = ownerName(o), kind = o.material.name;
    o.userData = { name, color: M[kind] ?? clay, clay: kind === 'Hair' ? clayHair : clay };
    o.material = o.userData.color;
    o.geometry.setAttribute('kept', o.geometry.attributes.color);
    o.frustumCulled = false;
    meshes.push(o);
  });
  scene.add(gltf.scene);
  scene.updateMatrixWorld(true);
  const height = (name) => new THREE.Box3().setFromObject(scene.getObjectByName(name)).getCenter(new THREE.Vector3()).y;
  POSE.uSplit.value = (height('Eye_L') + height('Teeth_Upper')) / 2; // shadows above follow the lids, below the mouth

  controls.addEventListener('change', () => invalidate());
  controls.addEventListener('start', () => { tween = null; markView(''); });
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key];
    if (!step) return;
    e.preventDefault();
    tween = null;
    markView('');
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    s.theta += step[0];
    s.phi = THREE.MathUtils.clamp(s.phi + step[1], 0.05, controls.maxPolarAngle);
    camera.position.setFromSpherical(s).add(controls.target);
    invalidate();
  });
  for (const b of viewButtons) b.addEventListener('click', () => goTo(b.dataset.view));
  for (const s of sliders) s.addEventListener('input', applyExpression);
  document.getElementById('reset').addEventListener('click', () => { for (const s of sliders) s.value = 0; applyExpression(); });
  const dressed = document.getElementById('dressed');
  const show = () => {
    for (const m of meshes) m.visible = dressed.checked || FACE.test(m.userData.name);
    POSE.uDressed.value = dressed.checked ? 1 : 0;
    invalidate();
  };
  dressed.addEventListener('change', show);
  for (const b of document.querySelectorAll('#look button')) b.addEventListener('click', () => {
    for (const q of document.querySelectorAll('#look button')) q.setAttribute('aria-pressed', String(q === b));
    for (const m of meshes) m.material = m.userData[b.dataset.look];
    invalidate();
  });

  new ResizeObserver(resize).observe(stage);
  resize();
  goTo('front', true);
  show();
  applyExpression();
  stage.classList.add('ready');
}

start().catch((e) => {
  console.error(e);
  status.textContent = '3D 模型没有载入成功，可以刷新再试。下面有渲染图。';
});
