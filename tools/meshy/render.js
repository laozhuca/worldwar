// Renders a rigged, animated Meshy character to game sprites through WorldWar's isometric camera.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
window.PPMX = +(new URLSearchParams(location.search).get('ppm') || 1);
const PPM = (window.PPMX || 1) * 4 * 45.2548 * 0.195;
const T = (x, y, z) => new THREE.Vector3(x, z, -y); // game world (Z up) -> three (Y up)
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const sunDir = new THREE.Vector3(-0.379, 0.689, 0.619).normalize(); // the game's sun (upper left of the screen), for this camera
const sun = new THREE.DirectionalLight(0xfff7ee, 4.6); sun.position.copy(sunDir.clone().multiplyScalar(10)); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.1, far: 30 }); sun.shadow.radius = 3; sun.shadow.bias = -0.0005;
scene.add(sun, sun.target, new THREE.HemisphereLight(0xc4cee0, 0x7a7060, 3.0));
const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.ShadowMaterial({ opacity: 0.38 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
cam.position.copy(T(0.61237, 0.61237, 0.5).multiplyScalar(20)); cam.up.copy(T(-0.35355, -0.35355, 0.86603)); cam.lookAt(0, 0, 0);
const loader = new GLTFLoader();
const R = { clips: [], man: null, mixer: null, rifle: null };
const load = (u) => new Promise((res, rej) => loader.load(u, res, undefined, rej));
R.load = async (manUrl, rifleUrl, height = 1.75, clipsUrl = null) => {
  const g = await load(manUrl);
  const man = g.scene; man.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; if (o.material) o.material.metalness = 0; } });
  const box = new THREE.Box3().setFromObject(man), s = height / (box.max.y - box.min.y);
  const holder = new THREE.Group(); holder.add(man); man.scale.setScalar(s); man.position.y = -box.min.y * s; scene.add(holder);
  R.man = man; R.holder = holder; R.mixer = new THREE.AnimationMixer(man); R.clips = g.animations; R.bones = {};
  if (clipsUrl) R.clips = (await (await fetch(clipsUrl)).json()).map((c) => THREE.AnimationClip.parse(c)); // (the motions, kept apart from the model)
  man.traverse((o) => { if (o.isBone) R.bones[o.name] = o; });
  if (rifleUrl) {
    const r = (await load(rifleUrl)).scene; r.traverse((o) => { if (o.isMesh) { o.castShadow = true; if (o.material) o.material.metalness = 0; } });
    const b = new THREE.Box3().setFromObject(r), sz = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
    const ax = sz.x >= sz.y && sz.x >= sz.z ? 'x' : sz.y >= sz.z ? 'y' : 'z', L = sz[ax], k = 1.13 / L; // an SMLE is 1.13 m long
    const inner = new THREE.Group(); inner.add(r); r.position.sub(c); // centred
    // turn the rifle so its length runs along +X
    inner.rotation.y = Math.PI; // (the model's muzzle is at -X: turn it to +X, the way the rifle points)
    const rifle = new THREE.Group(); rifle.add(inner); inner.scale.setScalar(k); scene.add(rifle);
    R.rifle = rifle; R.rifleInner = inner; R.rifleAxis = ax; R.rifleBox = { sz, c, k };
    // a Pattern 1907 bayonet fixed at the muzzle (17 in. blade), shown when the job asks for it
    const steel = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, metalness: 0.6, roughness: 0.35 });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.022, 0.006), steel); blade.position.set(1.13 / 2 + 0.16, -0.02, 0); blade.castShadow = true;
    rifle.add(blade); R.bayonet = blade;
    // an entrenching spade (GS shovel): ash shaft with a D-grip, steel blade; placed along the line of the hands
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a6a44, roughness: 0.8 }), iron = new THREE.MeshStandardMaterial({ color: 0x6d6a64, metalness: 0.5, roughness: 0.5 });
    const spade = new THREE.Group(), shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.95, 8), wood), plate = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.012), iron);
    shaft.rotation.z = -Math.PI / 2; shaft.position.x = 0.475; plate.position.x = 0.95 + 0.13; plate.rotation.z = -Math.PI / 2;
    for (const m of [shaft, plate]) { m.castShadow = true; spade.add(m); }
    spade.matrixAutoUpdate = false; spade.visible = false; scene.add(spade); R.spade = spade;
  }
  return { clips: R.clips.map((a) => [a.name, a.duration]), bones: Object.keys(R.bones), size: [box.min.toArray(), box.max.toArray()] };
};
const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const bone = (re) => Object.values(R.bones).find((b) => re.test(b.name));
// the rifle: held in both hands (from the right hand toward the left) when they are close enough, else slung on the right shoulder
R.placeSpade = (on) => {
  R.spade.visible = on; if (!on) return;
  const rh = wp(bone(/RightHand$/)), lh = wp(bone(/LeftHand$/)), [hi, lo] = rh.y > lh.y ? [rh, lh] : [lh, rh];
  const x = lo.clone().sub(hi).normalize(), ref = Math.abs(x.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const z = new THREE.Vector3().crossVectors(x, ref).normalize(), y = new THREE.Vector3().crossVectors(z, x);
  R.spade.matrix.makeBasis(x, y, z).setPosition(hi.clone().addScaledVector(x, -0.05)); R.spade.matrixWorldNeedsUpdate = true;
};
R.placeRifle = (mode, opt = {}) => {
  if (!R.rifle) return; R.rifle.visible = mode !== 'none' && mode !== 'spade'; R.placeSpade(mode === 'spade'); if (mode === 'spade') return; if (R.bayonet) R.bayonet.visible = !!opt.bayonet; if (mode === 'none') return;
  const rh = wp(bone(/^RightHand$|RightHand$/)), lh = wp(bone(/^LeftHand$|LeftHand$/));
  const flip = opt.flip ? -1 : 1, grip = opt.grip ?? 0.22; // grip: how far along from the centre to the butt the right hand sits (fraction of length)
  let dir, at;
  const a1 = R.holder.rotation.y, ahead = new THREE.Vector3(Math.sin(a1), 0, Math.cos(a1));
  if (mode === 'hands') { // in both hands: from the hand further back (at the small of the butt, the stock behind it) to the one further forward,
    // whichever shoulder the motion aims from
    const [rear, front] = rh.dot(ahead) <= lh.dot(ahead) ? [rh, lh] : [lh, rh];
    dir = front.clone().sub(rear).normalize(); at = rear.clone().addScaledVector(dir, grip * 1.13 * flip);
  }
  else if (mode === 'port') { // at the port: across the chest, from the lower hand (at the small of the butt) up to the higher (muzzle up)
    const [lo, hi] = rh.y <= lh.y ? [rh, lh] : [lh, rh];
    dir = hi.clone().sub(lo).normalize(); at = lo.clone().addScaledVector(dir, grip * 1.13 * flip);
  }
  else if (mode === 'order' || mode === 'orderL') { // grounded: upright, butt on the ground by his foot, that hand round the muzzle end
    const h = mode === 'orderL' ? lh : rh; dir = new THREE.Vector3(0, 1, 0); at = new THREE.Vector3(h.x, 0.565 + 0.02, h.z).addScaledVector(ahead, 0.05);
    if (h.y > 1.2) at.y += h.y - 1.2; // (a hand held higher lifts it off the ground rather than leaving the hand off it)
  }
  else if (mode === 'upright') { dir = new THREE.Vector3(0, 1, 0); at = lh.clone().addScaledVector(ahead, 0.1).add(new THREE.Vector3(0, 0.12, 0)); } // held up before him in the left hand
  else if (mode === 'forward') {
    const a0 = R.holder.rotation.y, fwd = new THREE.Vector3(Math.sin(a0), 0, Math.cos(a0));
    dir = fwd.clone().addScaledVector(lh.clone().sub(rh).normalize(), 0.35).add(new THREE.Vector3(0, -0.12, 0)).normalize();
    at = rh.clone().addScaledVector(dir, grip * 1.13);
  }
  else { // slung on the right shoulder: muzzle up, a little back, behind the shoulder
    const sh = wp(bone(/RightShoulder$/)), hip = wp(bone(/^Hips$|Hips$/)), a = R.holder.rotation.y, fwd = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const up = sh.clone().sub(hip).normalize(); dir = up.clone().multiplyScalar(0.95).addScaledVector(fwd, -0.3).normalize();
    at = sh.clone().addScaledVector(fwd, -0.1).addScaledVector(dir, -0.2);
  }
  const x = dir.clone().multiplyScalar(flip), a2 = R.holder.rotation.y, fw = new THREE.Vector3(Math.sin(a2), 0, Math.cos(a2));
  const up0 = Math.abs(x.y) > 0.8 ? fw : new THREE.Vector3(0, 1, 0); // (a reference for the rifle's roll that is never along it)
  const z = new THREE.Vector3().crossVectors(x, up0).normalize(), y = new THREE.Vector3().crossVectors(z, x);
  R.rifle.matrix.makeBasis(x, y, z).setPosition(at); R.rifle.matrixAutoUpdate = false; R.rifle.matrixWorldNeedsUpdate = true;
};
// a sprite: clip at time t, seen facing view 'a' (+x) or 'b' (-y), in a w x h image with the ground origin at (ax, ay)
R.frame = ({ clip, t = 0, view = 'a', w = 192, h = 161, ax = 93, ay = 96, rifle = 'hands', flip = false, grip, inPlace = true, rot = 0, scale = 4, bayonet = false, pit = 0, snap = false, ground, fwd = 0 }) => {
  const PPM = (window.PPMX || 1) * scale * 45.2548 * 0.195; // sprite pixels per metre at this render scale
  if (R.action) R.action.stop();
  if (clip != null) { const c = typeof clip === 'number' ? R.clips[clip] : R.clips.find((a) => a.name === clip); if (!c) throw new Error('no clip ' + clip); R.action = R.mixer.clipAction(c); R.action.reset().play(); R.mixer.setTime(t); }
  R.holder.rotation.y = (view === 'a' ? Math.PI : -Math.PI / 2) + rot; // a: toward the lower right of the screen (+x), b: the upper right (-y)
  R.man.updateMatrixWorld(true);
  if (inPlace) { const hip = bone(/^Hips$|Hips$/); const p = wp(hip); R.holder.position.x -= p.x; R.holder.position.z -= p.z; R.holder.updateMatrixWorld(true); }
  R.holder.position.y = 0; floor.visible = ground ?? !pit; // (the ground to cast his shadow on: not while he is down in a trench)
  if (snap) { R.holder.updateMatrixWorld(true); let lo = Infinity; for (const [n, b] of Object.entries(R.bones)) if (!/head_end|headfront/.test(n)) lo = Math.min(lo, wp(b).y); R.holder.position.y -= lo - 0.05; } // (his lowest joint just above the ground)
  R.holder.position.y -= pit;
  if (fwd) { const a = R.holder.rotation.y; R.holder.position.x += Math.sin(a) * fwd; R.holder.position.z += Math.cos(a) * fwd; } // (moved on, the way he faces) // (in a trench: his feet on the fire step, the parapet at ground level; no ground to cast on)
  R.man.updateMatrixWorld(true); R.holder.updateMatrixWorld(true);
  R.placeRifle(rifle, { flip, grip, bayonet });
  const SS = 3; renderer.setSize(w * SS, h * SS, false);
  Object.assign(cam, { left: -ax / PPM, right: (w - ax) / PPM, top: ay / PPM, bottom: -(h - ay) / PPM }); cam.updateProjectionMatrix();
  renderer.render(scene, cam);
  const c2 = document.createElement('canvas'); c2.width = w; c2.height = h; const g2 = c2.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(renderer.domElement, 0, 0, w, h);
  const url = c2.toDataURL('image/png'); // (rendered at 3x and scaled down, like the game's other sprites)
  R.holder.position.set(0, 0, 0); floor.visible = true;
  return url;
};
R.exportClips = async (url, names) => { const g = await load(url); return g.animations.map((a, i) => { a.name = names[i] || a.name; return THREE.AnimationClip.toJSON(a); }); };
window.R = R; window.THREE = THREE; window.ready = true;
