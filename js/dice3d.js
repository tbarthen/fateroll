// 3D dice table: three.js rendering + cannon-es physics.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/RoundedBoxGeometry.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { ConvexHull } from '../vendor/ConvexHull.js';
import * as CANNON from '../vendor/cannon-es.js';
import { COLOR_OF } from './rules.js';
import * as sfx from './audio.js';

const NUM_DICE = 5;
const DIE = 1; // die edge length in world units
// Local face normals -> value. Opposite faces sum to 7.
// Order matches BoxGeometry material groups: +x, -x, +y, -y, +z, -z
const FACE_VALUES = [3, 4, 1, 6, 2, 5];
const FACE_AXES = [
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
];
// A die counts as lying flat when its top face is within ~10° of level.
const FLAT = 0.985;
/**
 * Physics shape: a cube with chamfered (bevelled) edges and corners, like the rounded
 * visual dice. Sharp-cornered boxes prop up on edges far more often than real dice do.
 */
function chamferedCubeShape(size, r) {
  const h = size / 2;
  const pts = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    pts.push(new THREE.Vector3(sx * h, sy * h, sz * (h - r)));
    pts.push(new THREE.Vector3(sx * h, sy * (h - r), sz * h));
    pts.push(new THREE.Vector3(sx * (h - r), sy * h, sz * h));
  }
  const hull = new ConvexHull().setFromPoints(pts);
  const verts = [];
  const key = (v) => `${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)}`;
  const index = new Map();
  const idx = (v) => {
    const k = key(v);
    if (!index.has(k)) { index.set(k, verts.length); verts.push(new CANNON.Vec3(v.x, v.y, v.z)); }
    return index.get(k);
  };
  const faces = hull.faces.map((f) => {
    const loop = [];
    let e = f.edge;
    do { loop.push(idx(e.head().point)); e = e.next; } while (e !== f.edge);
    // cannon wants counter-clockwise winding seen from outside
    const [a, b, c] = loop.map((k) => verts[k]);
    const n = b.vsub(a).cross(c.vsub(a));
    const centroid = a.vadd(b).vadd(c);
    if (n.dot(centroid) < 0) loop.reverse();
    return loop;
  });
  return new CANNON.ConvexPolyhedron({ vertices: verts, faces });
}

const PIP_COLORS = { black: '#101010', red: '#a50d17', green: '#06602c' };

const PIP_LAYOUT = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
  5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
  6: [[0.27, 0.25], [0.73, 0.25], [0.27, 0.5], [0.73, 0.5], [0.27, 0.75], [0.73, 0.75]],
};

function faceCanvas(value, bump, colored = true) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  if (bump) {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, S, S);
  } else {
    const grad = g.createRadialGradient(S * 0.45, S * 0.4, S * 0.1, S / 2, S / 2, S * 0.75);
    grad.addColorStop(0, '#fbf8f0');
    grad.addColorStop(1, '#ebe5d6');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
  }
  const r = value === 1 ? S * 0.11 : S * 0.085;
  const col = colored ? PIP_COLORS[COLOR_OF[value]] : PIP_COLORS.black;
  for (const [x, y] of PIP_LAYOUT[value]) {
    const cx = x * S;
    const cy = y * S;
    if (bump) {
      const bg = g.createRadialGradient(cx, cy, 0, cx, cy, r * 1.15);
      bg.addColorStop(0, '#000');
      bg.addColorStop(0.75, '#222');
      bg.addColorStop(1, '#fff');
      g.fillStyle = bg;
      g.beginPath();
      g.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
      g.fill();
    } else {
      // Engraved pip: darker rim at top-left, lighter bottom-right
      g.fillStyle = col;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();
      const sh = g.createRadialGradient(cx + r * 0.3, cy + r * 0.3, r * 0.1, cx, cy, r);
      sh.addColorStop(0, 'rgba(255,255,255,0.18)');
      sh.addColorStop(0.6, 'rgba(255,255,255,0)');
      sh.addColorStop(1, 'rgba(0,0,0,0.35)');
      g.fillStyle = sh;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  return c;
}

function noiseCanvas(size, base, variance, fibers) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const n = (Math.random() - 0.5) * variance;
    img.data[i * 4] = Math.max(0, Math.min(255, base[0] + n));
    img.data[i * 4 + 1] = Math.max(0, Math.min(255, base[1] + n));
    img.data[i * 4 + 2] = Math.max(0, Math.min(255, base[2] + n));
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (fibers) {
    for (let i = 0; i < fibers.count; i++) {
      g.strokeStyle = fibers.color(i);
      g.lineWidth = fibers.width;
      g.beginPath();
      const y = Math.random() * size;
      g.moveTo(0, y);
      for (let x = 0; x <= size; x += 16) g.lineTo(x, y + Math.sin(x * 0.02 + i) * fibers.wave);
      g.stroke();
    }
  }
  return c;
}

export class DiceTable {
  constructor(container, { onSettled, onDieTap }) {
    this.container = container;
    this.onSettled = onSettled;
    this.onDieTap = onDieTap;
    this.held = new Array(NUM_DICE).fill(false);
    this.active = NUM_DICE; // how many dice are in play (Shut the Box uses 1-2)
    this.values = new Array(NUM_DICE).fill(0);
    this.rolling = false;
    this.anims = [];
    this.slides = [];
    this.dirty = true;

    this._initRenderer();
    this._initScene();
    this._initPhysics();
    this._createDice();
    this._layoutArena();
    this.placeDiceInRow();

    this._onResize = () => this._layoutArena();
    window.addEventListener('resize', this._onResize);
    new ResizeObserver(this._onResize).observe(container);
    this.renderer.domElement.addEventListener('pointerdown', (e) => this._onPointer(e));

    this._last = performance.now();
    this._acc = 0;
    this.renderer.setAnimationLoop(() => this._tick());
  }

  _initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(r.domElement);
    r.domElement.addEventListener('webglcontextlost', (e) => e.preventDefault());
    r.domElement.addEventListener('webglcontextrestored', () => location.reload());
    this.renderer = r;
  }

  _initScene() {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b1a12');
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.55;

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);

    scene.add(new THREE.HemisphereLight('#fff6e6', '#1d3325', 0.5));
    const key = new THREE.DirectionalLight('#fff3dd', 2.1);
    key.position.set(-4, 12, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    this.key = key;
    scene.add(key);
    const fill = new THREE.PointLight('#ffe2b8', 18, 30, 2);
    fill.position.set(5, 6, -3);
    scene.add(fill);

    // Felt
    const feltTex = new THREE.CanvasTexture(noiseCanvas(256, [22, 92, 56], 26));
    feltTex.wrapS = feltTex.wrapT = THREE.RepeatWrapping;
    feltTex.repeat.set(6, 6);
    feltTex.colorSpace = THREE.SRGBColorSpace;
    const feltBump = new THREE.CanvasTexture(noiseCanvas(256, [128, 128, 128], 120));
    feltBump.wrapS = feltBump.wrapT = THREE.RepeatWrapping;
    feltBump.repeat.set(6, 6);
    this.felt = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshStandardMaterial({ map: feltTex, bumpMap: feltBump, bumpScale: 0.6, roughness: 0.97, metalness: 0 }),
    );
    this.felt.rotation.x = -Math.PI / 2;
    this.felt.receiveShadow = true;
    scene.add(this.felt);

    // Wood rails
    const woodTex = new THREE.CanvasTexture(
      noiseCanvas(256, [92, 52, 26], 18, {
        count: 60, width: 2, wave: 3,
        color: () => `rgba(${40 + Math.random() * 30},${18 + Math.random() * 14},6,${0.25 + Math.random() * 0.3})`,
      }),
    );
    woodTex.colorSpace = THREE.SRGBColorSpace;
    woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
    this.woodMat = new THREE.MeshPhysicalMaterial({ map: woodTex, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.3 });
    this.rails = new THREE.Group();
    scene.add(this.rails);

    // Hold glow ring
    const hc = document.createElement('canvas');
    hc.width = hc.height = 128;
    const hg = hc.getContext('2d');
    hg.shadowColor = '#ffcf4d';
    hg.shadowBlur = 14;
    hg.strokeStyle = '#ffd860';
    hg.lineWidth = 7;
    hg.beginPath();
    hg.roundRect(18, 18, 92, 92, 18);
    hg.stroke();
    const htex = new THREE.CanvasTexture(hc);
    htex.colorSpace = THREE.SRGBColorSpace;
    this.ringGeo = new THREE.PlaneGeometry(1.42, 1.42);
    this.ringMat = new THREE.MeshBasicMaterial({ map: htex, transparent: true, depthWrite: false });

    this.scene = scene;
  }

  _initPhysics() {
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -48, 0) });
    world.allowSleep = true;
    world.broadphase = new CANNON.SAPBroadphase(world);
    world.solver.iterations = 14;
    this.diceMat = new CANNON.Material('dice');
    this.floorMat = new CANNON.Material('floor');
    this.wallMat = new CANNON.Material('wall');
    world.addContactMaterial(new CANNON.ContactMaterial(this.floorMat, this.diceMat, { friction: 0.22, restitution: 0.32 }));
    world.addContactMaterial(new CANNON.ContactMaterial(this.wallMat, this.diceMat, { friction: 0.02, restitution: 0.55 }));
    world.addContactMaterial(new CANNON.ContactMaterial(this.diceMat, this.diceMat, { friction: 0.04, restitution: 0.5 }));

    const floor = new CANNON.Body({ mass: 0, material: this.floorMat });
    floor.addShape(new CANNON.Plane());
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    floor.userData = { kind: 'floor' };
    world.addBody(floor);
    this.world = world;
    this.wallBodies = [];
  }

  _createDice() {
    const DIE_SHAPE = chamferedCubeShape(DIE, 0.12);
    const geo = new RoundedBoxGeometry(DIE, DIE, DIE, 5, 0.13);
    this.dice = [];
    for (let i = 0; i < NUM_DICE; i++) {
      const mats = FACE_VALUES.map((v) => {
        const map = new THREE.CanvasTexture(faceCanvas(v, false));
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 4;
        const bumpMap = new THREE.CanvasTexture(faceCanvas(v, true));
        return new THREE.MeshPhysicalMaterial({
          map, bumpMap, bumpScale: 1.2,
          roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.12,
          sheen: 0.2, sheenColor: new THREE.Color('#fffaf0'),
        });
      });
      const mesh = new THREE.Mesh(geo, mats);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.index = i;
      this.scene.add(mesh);

      const ring = new THREE.Mesh(this.ringGeo, this.ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      this.scene.add(ring);

      const body = new CANNON.Body({
        mass: 1,
        material: this.diceMat,
        shape: DIE_SHAPE,
        sleepSpeedLimit: 0.15,
        sleepTimeLimit: 0.25,
        linearDamping: 0.08,
        angularDamping: 0.12,
      });
      body.userData = { kind: 'die', index: i };
      body.addEventListener('collide', (e) => this._onCollide(body, e));
      this.world.addBody(body);
      this.dice.push({ mesh, body, ring });
    }
  }

  _onCollide(body, e) {
    if (!this.rolling) return;
    const other = e.body === body ? e.target : e.body;
    const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
    const kind = other.userData?.kind;
    if (v > 4) sfx.buzz(v);
    if (kind === 'die') {
      // Each die-die contact fires on both bodies; only sound it once.
      if (body.userData.index < other.userData.index) sfx.dieOnDie(v / 9);
    } else if (kind === 'wall') sfx.dieOnWall(v / 12);
    else sfx.dieOnTable(v / 10);
  }

  _layoutArena() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    const aspect = w / h;
    this.camera.aspect = aspect;

    // Arena half-extents fitted to screen shape.
    let hx, hz;
    if (aspect < 1) {
      hx = 3.0;
      hz = Math.min(5.5, Math.max(3.0, (hx / aspect) * 0.8));
    } else {
      hz = 3.0;
      hx = Math.min(7, Math.max(3.0, hz * aspect * 0.85));
    }
    this.hx = hx;
    this.hz = hz;

    // Camera: tilted ~22° from vertical, fitted to arena.
    const tilt = THREE.MathUtils.degToRad(22);
    const vf = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const hf = Math.atan(Math.tan(vf) * aspect);
    const dist = Math.max((hz + 0.75) / Math.tan(vf), (hx + 0.75) / Math.tan(hf)) + 0.4;
    this.camera.position.set(0, Math.cos(tilt) * dist, Math.sin(tilt) * dist);
    this.camera.lookAt(0, 0, 0.35);
    this.camera.updateProjectionMatrix();

    const ext = Math.max(hx, hz) + 3;
    this.key.shadow.camera.left = -ext;
    this.key.shadow.camera.right = ext;
    this.key.shadow.camera.top = ext;
    this.key.shadow.camera.bottom = -ext;
    this.key.shadow.camera.updateProjectionMatrix();

    this.felt.scale.set(hx * 2 + 0.4, hz * 2 + 0.4, 1);

    // Rebuild rails & walls
    this.rails.clear();
    for (const b of this.wallBodies) this.world.removeBody(b);
    this.wallBodies = [];
    const railW = 0.6;
    const railH = 1.0;
    const addRail = (x, z, sx, sz) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(sx, railH, sz, 3, 0.12), this.woodMat);
      m.position.set(x, railH / 2, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.rails.add(m);
    };
    addRail(0, -hz - railW / 2, hx * 2 + railW * 2, railW);
    addRail(0, hz + railW / 2, hx * 2 + railW * 2, railW);
    addRail(-hx - railW / 2, 0, railW, hz * 2);
    addRail(hx + railW / 2, 0, railW, hz * 2);

    const addWall = (pos, euler) => {
      const b = new CANNON.Body({ mass: 0, material: this.wallMat });
      b.addShape(new CANNON.Plane());
      b.position.set(...pos);
      b.quaternion.setFromEuler(...euler);
      b.userData = { kind: 'wall' };
      this.world.addBody(b);
      this.wallBodies.push(b);
    };
    addWall([0, 0, -hz], [0, 0, 0]);
    addWall([0, 0, hz], [0, Math.PI, 0]);
    addWall([-hx, 0, 0], [0, Math.PI / 2, 0]);
    addWall([hx, 0, 0], [0, -Math.PI / 2, 0]);
    addWall([0, 9, 0], [Math.PI / 2, 0, 0]); // ceiling

    // Keep held dice in their hold slots after a resize.
    this.dice.forEach((d, i) => {
      if (i >= this.active) return;
      if (this.held[i]) {
        const p = this._holdSlot(i);
        d.body.position.set(p.x, DIE / 2, p.z);
      } else if (Math.abs(d.body.position.x) > hx - 0.5 || Math.abs(d.body.position.z) > hz - 0.5) {
        d.body.position.x = THREE.MathUtils.clamp(d.body.position.x, -hx + 0.6, hx - 0.6);
        d.body.position.z = THREE.MathUtils.clamp(d.body.position.z, -hz + 0.6, hz - 2);
      }
      d.body.wakeUp();
    });
    this.dirty = true;
  }

  _holdSlot(i) {
    const spacing = Math.min(1.4, (this.hx * 2 - 0.4) / NUM_DICE);
    return new THREE.Vector3((i - (NUM_DICE - 1) / 2) * spacing, DIE / 2, this.hz - 0.75);
  }

  /** Colored pips (Kismet) or all-black pips (Classic). */
  setColored(colored) {
    if (this.colored === colored) return;
    this.colored = colored;
    for (const d of this.dice) {
      d.mesh.material.forEach((m, k) => {
        m.map.image = faceCanvas(FACE_VALUES[k], false, colored);
        m.map.needsUpdate = true;
      });
    }
    this.dirty = true;
  }

  /** Take a die out of play (hidden, parked away from the table). */
  _park(i) {
    const d = this.dice[i];
    d.mesh.visible = false;
    d.ring.visible = false;
    this.held[i] = false;
    d.body.type = CANNON.Body.STATIC;
    d.body.collisionResponse = false;
    d.body.position.set(30 + i * 3, -20, 0);
    d.body.velocity.setZero();
    d.body.angularVelocity.setZero();
  }

  /** Number of dice in play (1-5). */
  setActiveCount(n) {
    if (this.rolling) return;
    const prev = this.active;
    this.active = Math.max(1, Math.min(NUM_DICE, n));
    if (prev !== this.active) {
      // Newly added dice appear in a free spot; removed ones are parked.
      this.dice.forEach((d, i) => {
        if (i >= this.active) this._park(i);
        else if (i >= prev) {
          const spot = this._freeSpot(i, (i - 1) * 1.3, -0.4);
          d.body.type = CANNON.Body.STATIC;
          d.body.collisionResponse = true;
          d.body.position.set(spot.x, DIE / 2, spot.z);
          d.mesh.visible = true;
        }
      });
    }
    this.dirty = true;
  }

  /** Lay dice in a neat row (start of game). */
  placeDiceInRow() {
    this._finishAnims();
    this.dice.forEach((d, i) => {
      if (i >= this.active) return this._park(i);
      d.mesh.visible = true;
      d.body.type = CANNON.Body.STATIC;
      d.body.collisionResponse = true;
      const x = (i - (this.active - 1) / 2) * 1.35;
      d.body.position.set(x, DIE / 2, -0.4);
      // Show a variety of faces
      const q = new CANNON.Quaternion();
      q.setFromEuler((i * Math.PI) / 2, (i * 0.37) % 1, 0);
      d.body.quaternion.copy(q);
      d.body.velocity.setZero();
      d.body.angularVelocity.setZero();
      d.ring.visible = false;
    });
    this.held.fill(false);
    this.dirty = true;
  }

  readValue(i) {
    const bq = this.dice[i].body.quaternion;
    const q = new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w);
    let best = -2;
    let val = 1;
    const v = new THREE.Vector3();
    FACE_AXES.forEach((a, k) => {
      v.copy(a).applyQuaternion(q);
      if (v.y > best) {
        best = v.y;
        val = FACE_VALUES[k];
      }
    });
    return { val, tilt: best };
  }

  setHeld(i, held) {
    if (this.rolling) return;
    this.held[i] = held;
    const d = this.dice[i];
    if (held) {
      const target = this._holdSlot(i);
      // Snap orientation to the face currently up, with a straight yaw
      const { val } = this.readValue(i);
      const q = this._uprightQuat(val);
      this._animateTo(i, target, q);
    } else {
      // Move it back out onto the table so it's obvious it will be rolled again.
      d.ring.visible = false;
      const p = d.body.position;
      const spot = this._freeSpot(i, p.x, this.hz - 2.1);
      const { val } = this.readValue(i);
      const q = this._uprightQuat(val).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 0.6));
      this._animateTo(i, new THREE.Vector3(spot.x, DIE / 2, spot.z), q);
    }
  }

  _uprightQuat(val) {
    const k = FACE_VALUES.indexOf(val);
    const from = FACE_AXES[k];
    const q = new THREE.Quaternion().setFromUnitVectors(from, new THREE.Vector3(0, 1, 0));
    return q;
  }

  _animateTo(i, pos, quat) {
    const d = this.dice[i];
    d.body.type = CANNON.Body.KINEMATIC;
    this.anims = this.anims.filter((a) => a.i !== i);
    this.anims.push({
      i,
      t: 0,
      dur: 0.28,
      p0: new THREE.Vector3().copy(d.body.position),
      p1: pos,
      q0: new THREE.Quaternion().copy(d.body.quaternion),
      q1: quat,
    });
  }

  _finishAnims() {
    for (const a of this.anims) {
      const b = this.dice[a.i].body;
      b.position.set(a.p1.x, a.p1.y, a.p1.z);
      b.quaternion.set(a.q1.x, a.q1.y, a.q1.z, a.q1.w);
      b.type = CANNON.Body.STATIC;
      this.dice[a.i].ring.visible = this.held[a.i];
    }
    this.anims = [];
  }

  /** Show specific values laid out on the table (used when resuming a saved game). */
  showValues(values, held = []) {
    this._finishAnims();
    this.dice.forEach((d, i) => {
      if (i >= this.active || values[i] == null) return this._park(i);
      d.body.collisionResponse = true;
      const isHeld = !!held[i];
      this.held[i] = isHeld;
      const p = isHeld ? this._holdSlot(i) : new THREE.Vector3((i - (this.active - 1) / 2) * 1.3, DIE / 2, -0.6 + (i % 2) * 0.5);
      const q = this._uprightQuat(values[i]);
      if (!isHeld) q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 0.8));
      d.body.type = CANNON.Body.STATIC;
      d.body.position.set(p.x, DIE / 2, p.z);
      d.body.quaternion.set(q.x, q.y, q.z, q.w);
      d.body.velocity.setZero();
      d.body.angularVelocity.setZero();
      d.mesh.visible = true;
      d.ring.visible = isHeld;
    });
    this.values = values.slice(0, this.active);
    this.dirty = true;
  }

  /** Roll all un-held dice. Resolves via onSettled(values). */
  roll() {
    if (this.rolling) return false;
    const toRoll = this.dice.map((_, i) => i).filter((i) => i < this.active && !this.held[i]);
    if (!toRoll.length) return false;
    this._finishAnims();
    this.rolling = true;
    this._rollStart = 0;
    this._simTime = 0;
    sfx.rattle(toRoll.length);

    // Held dice become static obstacles in the hold row
    this.dice.forEach((d, i) => {
      if (i >= this.active) return;
      if (this.held[i]) {
        d.body.type = CANNON.Body.STATIC;
        d.body.velocity.setZero();
        d.body.angularVelocity.setZero();
      } else {
        // lift dice off the table while "shaking"
        d.mesh.visible = false;
        d.ring.visible = false;
        d.body.type = CANNON.Body.STATIC;
        d.body.position.set(0, -10 - i * 2, 0);
      }
    });

    setTimeout(() => this._throw(toRoll), 520);
    return true;
  }

  _throw(toRoll) {
    const fromRight = Math.random() < 0.5;
    const side = fromRight ? 1 : -1;
    toRoll.forEach((i, k) => {
      const d = this.dice[i];
      const b = d.body;
      b.type = CANNON.Body.DYNAMIC;
      b.mass = 1;
      b.updateMassProperties();
      const zSpan = Math.min(this.hz - 1.6, 2.2);
      b.position.set(
        side * (this.hx - 0.75 - (k % 2) * 0.9),
        2.2 + k * 0.6,
        -zSpan + (k / Math.max(1, toRoll.length - 1)) * zSpan * 1.6 + (Math.random() - 0.5) * 0.4,
      );
      const q = new CANNON.Quaternion();
      q.setFromEuler(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      b.quaternion.copy(q);
      const speed = 10 + Math.random() * 6 + this.hx * 0.8;
      b.velocity.set(-side * speed, -2 - Math.random() * 3, (Math.random() - 0.5) * 6);
      b.angularVelocity.set((Math.random() - 0.5) * 40, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 40);
      b.wakeUp();
      d.mesh.visible = true;
    });
    this._rollStart = performance.now();
    this._simTime = 0;
    this._calm = 0;
    this._nudges = 0;
  }

  _checkSettled() {
    if (this.slides.length) {
      this._calm = 0;
      return;
    }
    const moving = this.dice.some((d, i) => {
      if (this.held[i] || i >= this.active) return false;
      const b = d.body;
      return b.velocity.lengthSquared() > 0.004 || b.angularVelocity.lengthSquared() > 0.01;
    });
    const elapsed = this._simTime * 1000; // simulated ms, pauses with the app
    if (moving && elapsed < 7000) {
      this._calm = 0;
      return;
    }
    if (++this._calm < 8 && elapsed < 7000) return;

    // Detect dice that aren't lying flat on the felt: tipped on an edge, stacked on
    // another die, or escaped the table. Nudge them, then lay them flat as a last resort.
    const cocked = [];
    this.dice.forEach((d, i) => {
      if (this.held[i] || i >= this.active) return;
      const p = d.body.position;
      const tipped = this.readValue(i).tilt < FLAT;
      const stacked = p.y > DIE / 2 + 0.06; // leaning on, or sitting on, another die
      const escaped = Math.abs(p.x) > this.hx || Math.abs(p.z) > this.hz || p.y < 0;
      if (tipped || stacked || escaped) cocked.push(i);
    });
    // Stuck dice are toppled continuously by _topple(); give that a moment before
    // falling back to laying them flat.
    if (cocked.length && elapsed < 4500) {
      this._calm = 0;
      return;
    }

    for (const i of cocked) {
      const b = this.dice[i].body;
      const { val } = this.readValue(i);
      const q = this._uprightQuat(val).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 6.28));
      const spot = this._freeSpot(i, b.position.x, b.position.z);
      b.position.set(spot.x, DIE / 2, spot.z);
      b.quaternion.set(q.x, q.y, q.z, q.w);
    }

    this.rolling = false;
    this.values = this.dice.slice(0, this.active).map((_, i) => this.readValue(i).val);
    this.dice.forEach((d, i) => {
      if (!this.held[i]) {
        d.body.velocity.setZero();
        d.body.angularVelocity.setZero();
      }
    });
    this.onSettled?.(this.values.slice());
  }

  /**
   * Runs every frame during a roll. When a die comes to rest propped on an edge or
   * sitting on another die, let it fall over the way gravity would: it pivots on its
   * bottom edge and drops flat, accelerating as it goes. No impulses, no hopping.
   */
  _topple() {
    const now = this._simTime;
    this.dice.forEach((d, i) => {
      if (this.held[i] || !d.mesh.visible) return;
      if (this.slides.some((sl) => sl.i === i)) return;
      const b = d.body;
      const q = new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      const ups = FACE_AXES.map((a) => a.clone().applyQuaternion(q));
      const best = Math.max(...ups.map((u) => u.y));
      const below = this._dieBelow(i);
      const propped = best < FLAT && !below;
      if (!propped && !below) {
        d._track = null;
        return; // lying flat (or settling to flat) on the felt: leave it alone
      }
      // Leave rocking/rolling dice to physics. Only step in once the die is barely
      // moving and has stopped getting any flatter.
      const calm = b.velocity.lengthSquared() < 0.8 * 0.8 && b.angularVelocity.lengthSquared() < 1.5 * 1.5;
      if (!calm) {
        d._track = null;
        return;
      }
      const score = best - Math.max(0, b.position.y - DIE / 2);
      if (!d._track || now < d._track.t) d._track = { t: now, score };
      if (score > d._track.score + 0.01) {
        d._track = { t: now, score }; // still settling on its own
        return;
      }
      // Clearly propped (> ~20°) or stacked: act quickly. Slight tilt: give it longer.
      const wait = below || best < 0.94 ? 0.08 : 0.25;
      if (now - d._track.t < wait) return;
      if (below) this._fallOffDie(i, q);
      else this._fallFlat(i, q, ups);
      d._track = null;
    });
  }

  /** The die that die i is resting on, if any. */
  _dieBelow(i) {
    const p = this.dice[i].body.position;
    if (p.y < DIE / 2 + 0.25) return null; // too low to be on top of anything
    let below = null;
    this.dice.forEach((o, j) => {
      if (j === i || !o.mesh.visible) return;
      const op = o.body.position;
      const hd = Math.hypot(op.x - p.x, op.z - p.z);
      if (op.y < p.y - 0.35 && hd < 1.05 && (!below || hd < below.hd)) below = { p: op, hd };
    });
    return below;
  }

  /** Corners of die i in world space. */
  _corners(i, q) {
    const p = this.dice[i].body.position;
    const out = [];
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5])
      out.push(new THREE.Vector3(x, y, z).multiplyScalar(DIE).applyQuaternion(q).add(new THREE.Vector3(p.x, p.y, p.z)));
    return out;
  }

  /** Smallest shift of a flat die's centre (x, z) that keeps it off the rails and other dice. */
  _nudgeClear(i, x, z) {
    const lim = (v, h) => Math.max(-h + 0.5, Math.min(h - 0.5, v));
    for (let pass = 0; pass < 4; pass++) {
      x = lim(x, this.hx);
      z = lim(z, this.hz);
      for (let j = 0; j < this.dice.length; j++) {
        const o = this.dice[j];
        if (j === i || !o.mesh.visible) continue;
        const dx = x - o.body.position.x;
        const dz = z - o.body.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 1.0) {
          const k = (1.0 - dist) / (dist || 1);
          x += (dist ? dx : 1) * k;
          z += (dist ? dz : 0) * k;
        }
      }
    }
    return { x: lim(x, this.hx), z: lim(z, this.hz) };
  }

  _spotClear(i, x, z) {
    if (Math.abs(x) > this.hx - 0.45 || Math.abs(z) > this.hz - 0.45) return false;
    // Dice may end up touching (centres ~1 apart); only a real overlap blocks the landing.
    return this.dice.every((o, j) => j === i || !o.mesh.visible || Math.hypot(o.body.position.x - x, o.body.position.z - z) > 0.92);
  }

  /** Die propped on an edge: pivot it about its lowest edge onto the nearest clear face. */
  _fallFlat(i, q, ups) {
    const b = this.dice[i].body;
    const c0 = new THREE.Vector3(b.position.x, b.position.y, b.position.z);
    const corners = this._corners(i, q);
    const upV = new THREE.Vector3(0, 1, 0);
    // Candidate faces to land on, most-upright first
    const cands = ups.map((u, k) => ({ u, k })).filter((c) => c.u.y > 0.05).sort((a, b2) => b2.u.y - a.u.y);
    let plan = null;
    for (const { u } of cands) {
      // Pivot: the two lowest corners of the face that will end up on the bottom (-u).
      const bottom = corners.filter((c) => c.clone().sub(c0).dot(u) < 0).sort((a, b2) => a.y - b2.y).slice(0, 2);
      const P = bottom[0].clone().add(bottom[1]).multiplyScalar(0.5);
      P.y = Math.max(0, P.y);
      const axis = new THREE.Vector3().crossVectors(u, upV);
      if (axis.lengthSq() < 1e-8) continue;
      axis.normalize();
      const angle = Math.acos(Math.min(1, u.y));
      const c1 = c0.clone().sub(P).applyAxisAngle(axis, angle).add(P);
      // If that lands in a rail or another die, the die slips: its base slides away from
      // the obstacle while it falls (like a ladder sliding down a wall).
      const end = this._nudgeClear(i, c1.x, c1.z);
      const offset = new THREE.Vector3(end.x - c1.x, 0, end.z - c1.z);
      const option = { P, axis, angle, c1, offset };
      if (offset.length() < 0.9) { plan = option; break; }
    }
    if (!plan) return; // no clear side yet; physics may still free it, else the late fallback
    b.type = CANNON.Body.KINEMATIC;
    b.collisionResponse = false; // pass through neighbours instead of shoving them
    b.velocity.setZero();
    b.angularVelocity.setZero();
    // Time to fall under gravity grows with how far it has to rotate
    const dur = 0.1 + 0.22 * Math.sqrt(plan.angle / (Math.PI / 4));
    this.slides.push({ kind: 'pivot', i, t: 0, dur, c0, q0: q.clone(), ...plan });
  }

  /** Die sitting on another die: tip over the lower die's edge and drop to the felt. */
  _fallOffDie(i, q) {
    const b = this.dice[i].body;
    let below = null;
    this.dice.forEach((o, j) => {
      if (j === i) return;
      const p = o.body.position;
      const hd = Math.hypot(p.x - b.position.x, p.z - b.position.z);
      if (p.y < b.position.y - 0.3 && hd < 1.3 && (!below || hd < below.hd)) below = { p, hd };
    });
    // Fall toward the side it overhangs, or the most open side.
    let dirs = [];
    if (below && below.hd > 0.05) dirs.push(Math.atan2(b.position.z - below.p.z, b.position.x - below.p.x));
    for (let k = 0; k < 8; k++) dirs.push((k / 8) * Math.PI * 2);
    let ux = 1;
    let uz = 0;
    let spot = null;
    for (const a of dirs) {
      const x = b.position.x + Math.cos(a) * 1.1;
      const z = b.position.z + Math.sin(a) * 1.1;
      if (this._spotClear(i, x, z)) { ux = Math.cos(a); uz = Math.sin(a); spot = { x, z }; break; }
    }
    if (!spot) {
      spot = this._freeSpot(i, b.position.x + 1.1, b.position.z);
      const l = Math.hypot(spot.x - b.position.x, spot.z - b.position.z) || 1;
      ux = (spot.x - b.position.x) / l;
      uz = (spot.z - b.position.z) / l;
    }
    const axis = new THREE.Vector3(uz, 0, -ux).normalize();
    const q1 = new THREE.Quaternion().setFromAxisAngle(axis, Math.PI / 2).multiply(q);
    b.type = CANNON.Body.KINEMATIC;
    b.collisionResponse = false; // pass through neighbours instead of shoving them
    b.velocity.setZero();
    b.angularVelocity.setZero();
    const c0 = new THREE.Vector3(b.position.x, b.position.y, b.position.z);
    this.slides.push({ kind: 'off', i, t: 0, dur: 0.34, c0, c1: new THREE.Vector3(spot.x, DIE / 2, spot.z), q0: q.clone(), q1 });
  }

  _stepSlides(dt) {
    this.slides = this.slides.filter((sl) => {
      sl.t += dt;
      const k = Math.min(1, sl.t / sl.dur);
      const e = k * k; // accelerating, like falling
      const b = this.dice[sl.i].body;
      let pos;
      let q;
      if (sl.kind === 'pivot') {
        const a = sl.angle * e;
        pos = sl.c0.clone().sub(sl.P).applyAxisAngle(sl.axis, a).add(sl.P);
        if (sl.offset) pos.addScaledVector(sl.offset, e);
        q = new THREE.Quaternion().setFromAxisAngle(sl.axis, a).multiply(sl.q0);
      } else {
        // Over the edge first (horizontal), then the drop catches up
        const h = Math.min(1, k * 1.6);
        pos = new THREE.Vector3(
          sl.c0.x + (sl.c1.x - sl.c0.x) * (1 - (1 - h) * (1 - h)),
          sl.c0.y + (sl.c1.y - sl.c0.y) * e,
          sl.c0.z + (sl.c1.z - sl.c0.z) * (1 - (1 - h) * (1 - h)),
        );
        q = new THREE.Quaternion().slerpQuaternions(sl.q0, sl.q1, e);
      }
      b.position.set(pos.x, Math.max(DIE / 2, pos.y), pos.z);
      b.quaternion.set(q.x, q.y, q.z, q.w);
      if (k >= 1) {
        // Land square on the felt and stay put (tiny correction so it's exactly flat).
        let upAxis = null;
        for (const ax of FACE_AXES) {
          const w = ax.clone().applyQuaternion(q);
          if (!upAxis || w.y > upAxis.y) upAxis = w;
        }
        const fq = new THREE.Quaternion().setFromUnitVectors(upAxis.normalize(), new THREE.Vector3(0, 1, 0)).multiply(q);
        b.quaternion.set(fq.x, fq.y, fq.z, fq.w);
        b.position.y = DIE / 2;
        b.type = CANNON.Body.DYNAMIC;
        b.collisionResponse = true;
        b.mass = 1;
        b.updateMassProperties();
        b.velocity.setZero();
        b.angularVelocity.setZero();
        b.wakeUp();
        sfx.dieOnTable(sl.kind === 'off' ? 0.45 : 0.2 + (sl.angle || 0) * 0.3);
        return false;
      }
      return true;
    });
  }

  /** Nearest open spot on the felt (not overlapping another die), searching outward. */
  _freeSpot(i, x0, z0) {
    const minX = -this.hx + 0.7, maxX = this.hx - 0.7, minZ = -this.hz + 0.7, maxZ = this.hz - 1.8;
    const clear = (x, z) => this.dice.every((d, j) => j === i || Math.hypot(d.body.position.x - x, d.body.position.z - z) > 1.25);
    for (let r = 0; r <= 8; r += 0.35) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = THREE.MathUtils.clamp(x0 + Math.cos(a) * r, minX, maxX);
        const z = THREE.MathUtils.clamp(z0 + Math.sin(a) * r, minZ, maxZ);
        if (clear(x, z)) return { x, z };
        if (r === 0) break;
      }
    }
    return { x: THREE.MathUtils.clamp(x0, minX, maxX), z: THREE.MathUtils.clamp(z0, minZ, maxZ) };
  }

  _onPointer(e) {
    if (!e.isPrimary) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    // Pick the die whose center is closest to the tap ray. This is more forgiving than
    // hitting the mesh exactly, and never grabs a neighbour when dice sit side by side.
    let best = -1;
    let bd = 0.9;
    const c = new THREE.Vector3();
    this.dice.forEach((d, i) => {
      if (!d.mesh.visible) return;
      const b = d.body.position;
      c.set(b.x, b.y, b.z);
      const dist = ray.ray.distanceToPoint(c);
      if (dist < bd) {
        bd = dist;
        best = i;
      }
    });
    if (best >= 0) this.onDieTap?.(best);
  }

  _tick() {
    const now = performance.now();
    let dt = Math.min(0.05, (now - this._last) / 1000);
    this._last = now;

    // Hold animations
    if (this.anims.length) {
      this.anims = this.anims.filter((a) => {
        a.t += dt;
        const k = Math.min(1, a.t / a.dur);
        const e = 1 - Math.pow(1 - k, 3);
        const b = this.dice[a.i].body;
        const p = new THREE.Vector3().lerpVectors(a.p0, a.p1, e);
        p.y += Math.sin(k * Math.PI) * 0.6;
        b.position.set(p.x, p.y, p.z);
        const q = new THREE.Quaternion().slerpQuaternions(a.q0, a.q1, e);
        b.quaternion.set(q.x, q.y, q.z, q.w);
        if (k >= 1) {
          b.type = CANNON.Body.STATIC;
          this.dice[a.i].ring.visible = this.held[a.i];
          return false;
        }
        return true;
      });
      this.dirty = true;
    }

    if (this.rolling) {
      this._acc += dt;
      const step = 1 / 120;
      let n = 0;
      while (this._acc >= step && n < 8) {
        this.world.step(step);
        this._acc -= step;
        if (this._rollStart) this._simTime += step;
        n++;
      }
      if (this._rollStart) {
        if (this.slides.length) this._stepSlides(dt);
        this._topple();
        this._checkSettled();
      }
      this.dirty = true;
    }

    if (!this.dirty) return;
    for (const d of this.dice) {
      d.mesh.position.copy(d.body.position);
      d.mesh.quaternion.copy(d.body.quaternion);
      d.ring.position.set(d.body.position.x, 0.012, d.body.position.z);
    }
    this.renderer.render(this.scene, this.camera);
    this.dirty = this.rolling || this.anims.length > 0;
  }
}
