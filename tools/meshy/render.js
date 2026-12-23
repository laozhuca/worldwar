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
  if (!R.props.vickers && window.WITH_PROPS !== false) {
    await R.loadProp('vickers', 'vickers.glb', 1.1, { flip: true });                  // a Vickers is 1.1 m long
    const ts = await R.loadProp('tripod', 'tripod.glb', 0.9, { sy: 0.5 }); R.tripodH = ts.size[1]; // the low Mk IV tripod
  }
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
// props: the Vickers gun and its tripod (Meshy models), and a shell (made here), carried or set up
R.props = {};
R.loadProp = async (key, url, len, { flip = false, sy = 1 } = {}) => {
  const r = (await load(url)).scene; r.traverse((o) => { if (o.isMesh) { o.castShadow = true; if (o.material) o.material.metalness = 0; } });
  const b = new THREE.Box3().setFromObject(r), sz = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
  const inner = new THREE.Group(); inner.add(r); r.position.sub(c); if (flip) inner.rotation.y = Math.PI;
  const k = len / Math.max(sz.x, sz.z); inner.scale.set(k, k * sy, k);
  const g = new THREE.Group(); g.add(inner); g.matrixAutoUpdate = false; g.visible = false; scene.add(g); R.props[key] = g;
  return { size: [sz.x * k, sz.y * k * sy, sz.z * k] };
};
{ // an 18-pounder shell: brass case, steel body, copper band (along +X)
  const brass = new THREE.MeshStandardMaterial({ color: 0xb48a3c, metalness: 0.5, roughness: 0.4 }), steel = new THREE.MeshStandardMaterial({ color: 0x5f5d58, metalness: 0.4, roughness: 0.5 });
  const g = new THREE.Group(), cas = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.28, 12), brass), body = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.2, 12), steel), nose = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.12, 12), steel);
  for (const [m, x] of [[cas, -0.16], [body, 0.08], [nose, 0.24]]) { m.rotation.z = -Math.PI / 2; m.position.x = x; m.castShadow = true; g.add(m); }
  g.matrixAutoUpdate = false; g.visible = false; scene.add(g); R.props.shell = g;
}
{ // the Christmas Truce's gifts (held in both hands before the chest): parcels in red and green paper tied with gold ribbon and a
  // bow; a little fir tree with baubles and a candle; a string of glass baubles hung between the hands
  const M = (c, r = 0.7, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const gold = M(0xc9a23c, 0.35, 0.6), mesh = (geo, mat, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; return o; };
  for (const [key, paper] of [['gift-r', 0x9a1f1a], ['gift-g', 0x1f5a2c]]) {
    const g = new THREE.Group(), W = 0.24, H = 0.15, D = 0.19;
    g.add(mesh(new THREE.BoxGeometry(W, H, D), M(paper, 0.6)));
    g.add(mesh(new THREE.BoxGeometry(W + 0.006, H + 0.006, 0.03), gold)); g.add(mesh(new THREE.BoxGeometry(0.03, H + 0.006, D + 0.006), gold)); // (the ribbon, both ways round)
    for (const sd of [-1, 1]) { const loop = mesh(new THREE.TorusGeometry(0.03, 0.009, 6, 12), gold, sd * 0.028, H / 2 + 0.02, 0); loop.rotation.y = Math.PI / 2; loop.rotation.x = sd * 0.5; g.add(loop); } // (the bow)
    g.matrixAutoUpdate = false; g.visible = false; scene.add(g); R.props[key] = g;
  }
  { const g = new THREE.Group(), fir = M(0x1d4d2a, 0.8);
    g.add(mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.16, 8), M(0x5a3a22, 0.9), 0, 0.02, 0)); // (the trunk he holds it by)
    [[0.17, 0.2, 0.14], [0.13, 0.17, 0.27], [0.085, 0.14, 0.38]].forEach(([r, h, y]) => g.add(mesh(new THREE.ConeGeometry(r, h, 10), fir, 0, y, 0)));
    const bc = [0xb01818, 0xd9b03c, 0xc8ccd4, 0xb01818, 0xd9b03c, 0x2a54a8];
    [[0.13, 0.12, 0.03], [-0.1, 0.15, 0.06], [0.03, 0.24, 0.1], [-0.07, 0.28, -0.04], [0.06, 0.34, -0.03], [-0.03, 0.2, -0.11]].forEach(([x, y, z], i) => g.add(mesh(new THREE.SphereGeometry(0.022, 10, 8), M(bc[i], 0.25, 0.5), x, y, z)));
    g.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.05, 6), M(0xf2ecd8, 0.6), 0, 0.47, 0)); g.add(mesh(new THREE.SphereGeometry(0.01, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffd36a }), 0, 0.505, 0)); // (the candle, lit)
    g.matrixAutoUpdate = false; g.visible = false; scene.add(g); R.props['gift-t'] = g; }
  { const g = new THREE.Group(), bc = [0xb01818, 0xd9b03c, 0xc8ccd4, 0x2a7a3c, 0xb01818, 0xd9b03c, 0x2a54a8, 0xc8ccd4];
    for (let i = 0; i < bc.length; i++) g.add(mesh(new THREE.SphereGeometry(0.028, 10, 8), M(bc[i], 0.22, 0.55)));
    g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.5, -0.1, 0), new THREE.Vector3(1, 0, 0)]), 16, 0.003, 4), gold)); // (its cord: placed by placeProps)
    g.matrixAutoUpdate = true; g.visible = false; scene.add(g); R.props['gift-o'] = g; }
}
const basis = (g, x, at) => { const ref = Math.abs(x.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), z = new THREE.Vector3().crossVectors(x, ref).normalize(), y = new THREE.Vector3().crossVectors(z, x); g.matrix.makeBasis(x, y, z).setPosition(at); g.matrixWorldNeedsUpdate = true; };
R.placeProps = (carry) => {
  for (const g of Object.values(R.props)) g.visible = false;
  if (!carry) return;
  const a = R.holder.rotation.y, fwd = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), up = new THREE.Vector3(0, 1, 0);
  if (carry === 'mgset' || carry === 'mgguide') { // the gun set up on its tripod: the tripod on the ground, the gun on its crosshead,
    // pointing ahead, at scale gs (the size the game draws it beside the men); 'mgguide' places it for the gunner only, unseen
    const t = R.props.tripod, v = R.props.vickers, gs = R.gunScale || 1; t.visible = v.visible = carry === 'mgset';
    basis(t, fwd.clone(), new THREE.Vector3(0, (R.tripodH / 2) * gs, 0)); basis(v, fwd.clone(), new THREE.Vector3(0, (R.tripodH - 0.03) * gs, 0).addScaledVector(fwd, 0.1 * gs));
    for (const g of [t, v]) { g.matrix.scale(new THREE.Vector3(gs, gs, gs)); g.matrixWorldNeedsUpdate = true; }
    return;
  }
  const w = (n) => wp(R.bones[n]), sh = w('RightShoulder'), arm = w('RightArm'), rh = w('RightHand'), lh = w('LeftHand');
  if (carry === 'vickers' || carry === 'tripod') { // on the right shoulder, pointing on and a little up, the hand up steadying it
    const g = R.props[carry]; g.visible = true;
    const top = arm.clone().lerp(sh, 0.3).add(new THREE.Vector3(0, carry === 'vickers' ? 0.1 : 0.12, 0));
    basis(g, fwd.clone().multiplyScalar(0.96).addScaledVector(up, carry === 'vickers' ? 0.28 : 0.5).normalize(), top.addScaledVector(fwd, carry === 'vickers' ? 0.12 : 0.02));
  }
  if (carry === 'gift-r' || carry === 'gift-g') { // a parcel held between the hands, a little before them, square to him
    const g = R.props[carry]; g.visible = true; basis(g, new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), rh.clone().lerp(lh, 0.5).addScaledVector(fwd, 0.08));
  }
  if (carry === 'gift-t') { // the little tree held up by its trunk, upright
    const g = R.props['gift-t']; g.visible = true; g.matrix.makeRotationY(a).setPosition(rh.clone().lerp(lh, 0.5).addScaledVector(fwd, 0.06).add(new THREE.Vector3(0, -0.04, 0))); g.matrixWorldNeedsUpdate = true;
  }
  if (carry === 'gift-o') { // the string of baubles hung between the hands (from one hand when they are close together)
    const g = R.props['gift-o']; g.visible = true; g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); g.updateMatrix();
    let p0 = lh.clone(), p1 = rh.clone(); if (p0.distanceTo(p1) < 0.2) p1 = p0.clone().addScaledVector(fwd, 0.08).add(new THREE.Vector3(0, -0.32, 0));
    const sag = Math.max(0.06, 0.4 - p0.distanceTo(p1) * 0.5), at = (t) => p0.clone().lerp(p1, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0));
    const balls = g.children.filter((o) => o.geometry.type === 'SphereGeometry'), n = balls.length;
    balls.forEach((o, i) => o.position.copy(at((i + 0.5) / n)).add(new THREE.Vector3(0, -0.025, 0)));
    const cord = g.children.find((o) => o.geometry.type === 'TubeGeometry'); cord.geometry.dispose();
    cord.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([0, 0.25, 0.5, 0.75, 1].map(at)), 16, 0.003, 4);
  }
  if (carry === 'shell') { // in both hands: along the line of the hands when they hold it apart, else pointing ahead
    const g = R.props.shell; g.visible = true; const gap = lh.clone().sub(rh);
    basis(g, gap.length() > 0.2 ? fwd.clone().addScaledVector(gap.normalize(), 0.25).normalize() : fwd.clone(), rh.clone().lerp(lh, 0.5).addScaledVector(fwd, 0.05));
  }
};
// the field gun (a Meshy 18-pounder): one mesh, its two wheels split off (the triangles out at the sides, within the
// wheel's radius of its hub) so they can turn on the axle; muzzle along +Z, the axle at the origin's height above ground
R.loadGun = async (url, k = 6.2) => { // (k: model units to metres - the wheels 0.74 m in radius, as the old gun's)
  const src = (await load(url)).scene; let mesh = null; src.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
  const geo = mesh.geometry, pos = geo.attributes.position, n = pos.count;
  const idx = geo.index ? geo.index.array : Array.from({ length: n }, (_, i) => i);
  // the wheels: vertices beyond 75% of the half-width; their hub, the centre of those
  let maxZ = 0; for (let i = 0; i < n; i++) maxZ = Math.max(maxZ, Math.abs(pos.getZ(i)));
  const hub = (side) => { let x = 0, y = 0, c = 0; for (let i = 0; i < n; i++) if (pos.getZ(i) * side > 0.75 * maxZ) { x += pos.getX(i); y += pos.getY(i); c++; } return [x / c, y / c]; };
  const H = { [-1]: hub(-1), [1]: hub(1) };
  let R0 = 0; for (let i = 0; i < n; i++) { const sd = Math.sign(pos.getZ(i)); if (pos.getZ(i) * sd > 0.75 * maxZ) R0 = Math.max(R0, Math.hypot(pos.getX(i) - H[sd][0], pos.getY(i) - H[sd][1])); }
  const onWheel = (i, side) => pos.getZ(i) * side > 0.7 * maxZ && Math.hypot(pos.getX(i) - H[side][0], pos.getY(i) - H[side][1]) < R0 * 1.04;
  const parts = { body: [], trail: [], [-1]: [], [1]: [] };
  // the trail: everything behind the breech (the model's +X, beyond the axle by trailFrom), low and narrow, to the spade
  // from its root just behind the axle, and only what lies low there (the trail runs back low; the breech above is not trail)
  const axX = (hub(-1)[0] + hub(1)[0]) / 2, axY = (hub(-1)[1] + hub(1)[1]) / 2, trailX = axX + 0.03;
  const low = (i) => pos.getX(i) > trailX && (pos.getY(i) < axY + 0.01 || pos.getX(i) > axX + 0.2);
  for (let t = 0; t < idx.length; t += 3) { const a = idx[t], b = idx[t + 1], c = idx[t + 2]; let put = 'body'; for (const sd of [-1, 1]) if (onWheel(a, sd) && onWheel(b, sd) && onWheel(c, sd)) put = sd;
    if (put === 'body' && low(a) && low(b) && low(c)) put = 'trail'; parts[put].push(a, b, c); }
  const part = (list) => { const g = new THREE.BufferGeometry(); for (const [k2, v] of Object.entries(geo.attributes)) g.setAttribute(k2, v); g.setIndex(list); const m = new THREE.Mesh(g, mesh.material); m.castShadow = true; return m; };
  if (mesh.material) mesh.material.metalness = 0;
  let minY = Infinity; for (let i = 0; i < n; i++) minY = Math.min(minY, pos.getY(i));
  const ay = (H[-1][1] + H[1][1]) / 2, ax = (H[-1][0] + H[1][0]) / 2; // the axle
  const model = new THREE.Group(); // model units, axle at the origin
  const body = part(parts.body); body.position.set(-ax, -ay, 0); model.add(body);
  // split trail: two legs from the one, each hinged at the trail's root behind the breech, opened into a V when the gun is laid
  const legs = [-1, 1].map((sd) => { const g2 = new THREE.Group(), m = part(parts.trail); m.position.set(-trailX, -ay, 0); g2.add(m); g2.position.set(trailX - ax, 0, sd * 0.012); g2.userData.side = sd; model.add(g2); return g2; });
  const wheels = [-1, 1].map((sd) => { const w = new THREE.Group(), m = part(parts[sd]); m.position.set(-H[sd][0], -H[sd][1], 0); w.add(m); w.position.set(H[sd][0] - ax, H[sd][1] - ay, 0); model.add(w); return w; });
  const tilt = new THREE.Group(); tilt.add(model); model.rotation.y = Math.PI / 2; // (its muzzle along -X: turned to +Z)
  tilt.scale.setScalar(k); tilt.position.y = (ay - minY) * k; // the axle at its height above the ground
  const g = new THREE.Group(); g.add(tilt); g.visible = false; scene.add(g);
  R.gun = { g, tilt, wheels, legs, R0: R0 * k, counts: { body: parts.body.length / 3, trail: parts.trail.length / 3, wheels: [parts[-1].length / 3, parts[1].length / 3] } };
  return R.gun.counts;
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
  // where each hand grips: the palm, some 7.5 cm on from the wrist joint (the hand bone's +Y, toward the fingers) - the
  // rig has no finger bones, so a rifle through the wrists left the open hands standing off it
  const palm = (b, d = 0.075) => { const q = new THREE.Quaternion(); b.getWorldQuaternion(q); return wp(b).add(new THREE.Vector3(0, 1, 0).applyQuaternion(q).multiplyScalar(d)); }; // (world units: metres)
  const RH = bone(/^RightHand$|RightHand$/), LH = bone(/^LeftHand$|LeftHand$/);
  const rh = palm(RH), lh = palm(LH);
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
  else if (mode === 'lying') { dir = ahead.clone(); at = new THREE.Vector3(0, 0.035, 0).addScaledVector(ahead, -0.25); } // dropped flat on the ground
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
// a sprite: clip at time t, seen facing view 'a' (+x) or 'b' (-y) (or a diagonal: c, d, e), in a w x h image with the ground origin at (ax, ay)
R.gunFrame = ({ dir = 0, frame = 0, travel = false, w, h, ax, ay, scale = 6, spokes = 14 }) => {
  R.man.visible = false; if (R.rifle) R.rifle.visible = false; for (const p of Object.values(R.props)) p.visible = false;
  const G = R.gun; G.g.visible = true;
  G.g.rotation.y = Math.PI - dir * Math.PI / 4; // as the men: heading dir x 45 degrees in map space
  for (const wh of G.wheels) wh.rotation.z = (frame / 8) * (Math.PI * 2 / spokes); // a spoke-pass over the 8 frames
  G.tilt.rotation.x = travel ? 0.22 : 0; // on the march the trail is lifted off the ground, the carriage tipped about its axle
  for (const l of G.legs) l.rotation.y = travel ? 0 : -l.userData.side * 0.3; // the trail split from its root, its legs opened ~17 degrees out to each side when laid; closed on the march
  const SS = 3, PPM = scale * 45.2548 * 0.195; renderer.setSize(w * SS, h * SS, false);
  Object.assign(cam, { left: -ax / PPM, right: (w - ax) / PPM, top: ay / PPM, bottom: -(h - ay) / PPM }); cam.updateProjectionMatrix();
  renderer.render(scene, cam);
  const c2 = document.createElement('canvas'); c2.width = w; c2.height = h; const g2 = c2.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(renderer.domElement, 0, 0, w, h);
  G.g.visible = false; R.man.visible = true;
  return c2.toDataURL('image/png');
};
R.frame = ({ clip, t = 0, view = 'a', w = 192, h = 161, ax = 93, ay = 96, rifle = 'hands', flip = false, grip, inPlace = true, rot = 0, scale = 4, bayonet = false, pit = 0, snap = false, ground, fwd = 0, carry = null, noman = false, gunner = false, gunScale = 1, legsOut = false, hide = [], only = [], center = null, waterline = false }) => {
  R.gunScale = gunScale;
  const PPM = (window.PPMX || 1) * scale * 45.2548 * 0.195; // sprite pixels per metre at this render scale
  if (R.action) R.action.stop();
  if (clip != null) { const c = typeof clip === 'number' ? R.clips[clip] : R.clips.find((a) => a.name === clip); if (!c) throw new Error('no clip ' + clip); R.action = R.mixer.clipAction(c); R.action.reset().play(); R.mixer.setTime(t); }
  if (legsOut) for (const n of ['LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot']) if (R.bones[n]) R.bones[n].quaternion.identity(); // knees straightened: sat on the ground, legs out before him
  // a limb torn off: its bone shrunk to nothing (the mesh it moves collapses into the joint); a piece thrown by a shell:
  // the whole man shrunk to nothing at the hips but that limb, scaled back up (the rig has no other way to part him)
  const scaled = [];
  const sc = (n, k) => { const bn = R.bones[n]; if (bn) { bn.scale.setScalar(k); scaled.push(bn); } };
  for (const n of hide) sc(n, 1e-3);
  if (only.length) { sc('Hips', 1e-3); for (const n of only) sc(n, 1e3); }
  R.holder.rotation.y = Math.PI - { a: 0, b: -Math.PI / 2, c: -Math.PI / 4, d: Math.PI / 4, e: -3 * Math.PI / 4 }[view] + rot; // (his heading on the map: a +x, toward the lower right of the screen; b -y, the upper right; and the diagonals, for 8 ways with the mirrored ones: c +x-y, to the right; d +x+y, toward the camera; e -x-y, away)
  R.man.updateMatrixWorld(true);
  if (inPlace) { const hip = bone(/^Hips$|Hips$/); const p = center ? wp(R.bones[center[0]]).add(wp(R.bones[center[1]])).multiplyScalar(0.5) : wp(hip); R.holder.position.x -= p.x; R.holder.position.z -= p.z; R.holder.updateMatrixWorld(true); } // (centred on the hips, or on a lone limb's middle)
  R.holder.position.y = 0; floor.visible = ground ?? !pit; // (the ground to cast his shadow on: not while he is down in a trench)
  if (snap) { R.holder.updateMatrixWorld(true); let lo = Infinity; for (const [n, b] of Object.entries(R.bones)) if (!/head_end|headfront/.test(n)) lo = Math.min(lo, wp(b).y); R.holder.position.y -= lo - 0.05; } // (his lowest joint just above the ground)
  R.holder.position.y -= pit;
  if (fwd) { const a = R.holder.rotation.y; R.holder.position.x += Math.sin(a) * fwd; R.holder.position.z += Math.cos(a) * fwd; } // (moved on, the way he faces)
  if (gunner) { // at the gun: his hands (their midpoint) on the Vickers' grips, at the back of the gun, the gun at the origin
    R.holder.updateMatrixWorld(true); const a = R.holder.rotation.y, f = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const mid = wp(R.bones.LeftHand).add(wp(R.bones.RightHand)).multiplyScalar(0.5), grip = f.clone().multiplyScalar((0.1 - 0.5) * gunScale);
    R.holder.position.x += grip.x - mid.x; R.holder.position.z += grip.z - mid.z;
  } // (in a trench: his feet on the fire step, the parapet at ground level; no ground to cast on)
  R.man.updateMatrixWorld(true); R.holder.updateMatrixWorld(true);
  // afloat: nothing of him drawn below the water's surface (the ground's height)
  const mats = []; if (waterline) { renderer.localClippingEnabled = true; R.man.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) { m.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)]; mats.push(m); } }); }
  R.placeRifle(noman ? 'none' : rifle, { flip, grip, bayonet }); R.placeProps(carry); R.man.visible = !noman;
  const SS = 3; renderer.setSize(w * SS, h * SS, false);
  Object.assign(cam, { left: -ax / PPM, right: (w - ax) / PPM, top: ay / PPM, bottom: -(h - ay) / PPM }); cam.updateProjectionMatrix();
  renderer.render(scene, cam);
  const c2 = document.createElement('canvas'); c2.width = w; c2.height = h; const g2 = c2.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(renderer.domElement, 0, 0, w, h);
  const url = c2.toDataURL('image/png'); // (rendered at 3x and scaled down, like the game's other sprites)
  R.holder.position.set(0, 0, 0); floor.visible = true; R.man.visible = true;
  for (const bn of scaled) bn.scale.setScalar(1);
  for (const m of mats) m.clippingPlanes = null;
  return url;
};
R.exportClips = async (url, names) => { const g = await load(url); return g.animations.map((a, i) => { a.name = names[i] || a.name; return THREE.AnimationClip.toJSON(a); }); };
window.R = R; window.THREE = THREE; window.ready = true;
