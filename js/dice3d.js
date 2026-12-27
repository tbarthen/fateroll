// 3D dice table: three.js rendering, playing back throws worked out by roll-sim.js.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/RoundedBoxGeometry.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { RollSimulator, DIE, STEP, STRIDE } from './roll-sim.js';
import { COLOR_OF } from './rules.js';
import * as sfx from './audio.js';

const MAX_DICE = 6; // Blow uses all six
const START_DICE = 5;
const RAIL_W = 0.6;
const RAIL_H = 1;
const TILT = (22 * Math.PI) / 180; // camera angle from straight down
const FILL = 0.985; // how much of the view the table takes up
const SHAKE_MS = 520; // dice are shaken out of sight this long before a throw
// Local face normals -> value. Opposite faces sum to 7.
// Order matches BoxGeometry material groups: +x, -x, +y, -y, +z, -z
const FACE_VALUES = [3, 4, 1, 6, 2, 5];
const FACE_AXES = [
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
];
const UP = new THREE.Vector3(0, 1, 0);
const PIP_COLORS = { black: '#101010', red: '#a50d17', green: '#06602c' };

const PIP_LAYOUT = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
  5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
  6: [[0.27, 0.25], [0.73, 0.25], [0.27, 0.5], [0.73, 0.5], [0.27, 0.75], [0.73, 0.75]],
};

const pipRadius = (value, size) => size * (value === 1 ? 0.11 : 0.085);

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
  const r = pipRadius(value, S);
  const col = colored ? PIP_COLORS[COLOR_OF[value]] : '#050505';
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
      sh.addColorStop(0, `rgba(255,255,255,${colored ? 0.18 : 0.05})`);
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

/**
 * Where a face reflects light: everywhere, except the pips of all-black dice. The gloss on
 * the die would otherwise turn black pips gray. Transparent = no reflection.
 */
function glossCanvas(value, colored) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, S, S);
  if (colored) return c;
  g.globalCompositeOperation = 'destination-out';
  for (const [x, y] of PIP_LAYOUT[value]) {
    g.beginPath();
    g.arc(x * S, y * S, pipRadius(value, S), 0, Math.PI * 2);
    g.fill();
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
    this.held = new Array(MAX_DICE).fill(false);
    this.active = START_DICE; // how many dice are in play (Shut the Box uses 1-2, Blow 6)
    this.values = new Array(MAX_DICE).fill(0);
    this.rolling = false;
    this.anims = [];
    this.dirty = true;

    this._initRenderer();
    this._initScene();
    this._createDice();
    this._layoutArena();
    this.placeDiceInRow();

    this._onResize = () => this._layoutArena();
    window.addEventListener('resize', this._onResize);
    new ResizeObserver(this._onResize).observe(container);
    this.renderer.domElement.addEventListener('pointerdown', (e) => this._onPointer(e));

    this._last = performance.now();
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

  _createDice() {
    const geo = new RoundedBoxGeometry(DIE, DIE, DIE, 5, 0.13);
    this.dice = [];
    for (let i = 0; i < MAX_DICE; i++) {
      const mats = FACE_VALUES.map((v) => {
        const map = new THREE.CanvasTexture(faceCanvas(v, false));
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 4;
        const bumpMap = new THREE.CanvasTexture(faceCanvas(v, true));
        const gloss = new THREE.CanvasTexture(glossCanvas(v, true));
        return new THREE.MeshPhysicalMaterial({
          clearcoatMap: gloss, sheenColorMap: gloss, specularIntensityMap: gloss,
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

      // pos and quat are where the die is; the mesh is synced to them each frame.
      this.dice.push({ mesh, ring, pos: new THREE.Vector3(), quat: new THREE.Quaternion() });
    }
  }

  _playHit({ kind, speed }) {
    if (speed > 4) sfx.buzz(speed);
    if (kind === 'die') sfx.dieOnDie(speed / 9);
    else if (kind === 'wall') sfx.dieOnWall(speed / 12);
    else sfx.dieOnTable(speed / 10);
  }

  _layoutArena() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    // window resize and the ResizeObserver both fire for one change; rebuild once.
    // Six dice need a wider table, so that they all fit side by side when held.
    const minHx = this.active > 5 ? 3.5 : 3.0;
    if (w === this._w && h === this._h && minHx === this._minHx) return;
    this._w = w;
    this._h = h;
    this._minHx = minHx;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    const aspect = w / h;
    this.camera.aspect = aspect;

    // Arena half-extents fitted to screen shape: wider on a wide screen, and on a tall one
    // as deep as it takes to fill the height, so there is no empty band around the table.
    let hz = 3.0;
    const hx = Math.min(7, Math.max(minHx, hz * aspect * 0.85));
    while (hz < 6 && this._framing(hx, hz + 0.1).fitsWidth) hz += 0.1;
    this.hx = hx;
    this.hz = hz;

    // The table fills the view and sits right on its bottom edge.
    const { dist, bottom } = this._framing(hx, hz);
    this.camera.position.set(0, Math.cos(TILT) * dist, Math.sin(TILT) * dist);
    this.camera.lookAt(0, 0, 0);
    this.camera.setViewOffset(w, h, 0, ((-FILL - bottom) * h) / 2, w, h); // also updates the projection

    const ext = Math.max(hx, hz) + 3;
    this.key.shadow.camera.left = -ext;
    this.key.shadow.camera.right = ext;
    this.key.shadow.camera.top = ext;
    this.key.shadow.camera.bottom = -ext;
    this.key.shadow.camera.updateProjectionMatrix();

    this.felt.scale.set(hx * 2 + 0.4, hz * 2 + 0.4, 1);

    // Rebuild rails
    for (const m of this.rails.children) m.geometry.dispose(); // free the old rails' GPU buffers
    this.rails.clear();
    const addRail = (x, z, sx, sz) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(sx, RAIL_H, sz, 3, 0.12), this.woodMat);
      m.position.set(x, RAIL_H / 2, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.rails.add(m);
    };
    addRail(0, -hz - RAIL_W / 2, hx * 2 + RAIL_W * 2, RAIL_W);
    addRail(0, hz + RAIL_W / 2, hx * 2 + RAIL_W * 2, RAIL_W);
    addRail(-hx - RAIL_W / 2, 0, RAIL_W, hz * 2);
    addRail(hx + RAIL_W / 2, 0, RAIL_W, hz * 2);

    // A throw not yet shown is worked out again for the new table; one being shown
    // finishes first and is fitted afterwards.
    if (this._sim) this._sim = this._newSim();
    if (this._throw) this._throw.refit = true;
    else this._fitDice();
    this.dirty = true;
  }

  /**
   * How close the camera can be with the whole table, rails included, in view.
   * fitsWidth: the width is what limits it, so there is height to spare.
   * bottom: where the table's front edge then falls (-1 is the bottom of the view).
   */
  _framing(hx, hz) {
    const vf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const [sin, cos] = [Math.sin(TILT), Math.cos(TILT)];
    const extent = (dist) => {
      let x = 0, top = -Infinity, bottom = Infinity;
      for (const y of [0, RAIL_H]) {
        for (const z of [-hz - RAIL_W, hz + RAIL_W]) {
          const depth = (dist - y * cos - z * sin) * vf;
          x = Math.max(x, (hx + RAIL_W) / (depth * this.camera.aspect));
          top = Math.max(top, (y * sin - z * cos) / depth);
          bottom = Math.min(bottom, (y * sin - z * cos) / depth);
        }
      }
      return { x, height: (top - bottom) / 2, bottom };
    };
    const closest = (size) => {
      let near = (hz + RAIL_W) * sin + RAIL_H * cos + 0.1, far = 200;
      for (let n = 0; n < 30; n++) {
        const mid = (near + far) / 2;
        if (size(extent(mid)) > FILL) near = mid;
        else far = mid;
      }
      return far;
    };
    const forWidth = closest((e) => e.x);
    const forHeight = closest((e) => e.height);
    const dist = Math.max(forWidth, forHeight);
    return { dist, fitsWidth: forWidth >= forHeight, bottom: extent(dist).bottom };
  }

  /** After a resize: held dice back in their slots, and any die off the felt back onto it. */
  _fitDice() {
    if (this._inRow) return this.placeDiceInRow(); // not rolled yet
    this._finishAnims();
    for (let i = 0; i < this.active; i++) {
      const { pos } = this.dice[i];
      if (this.held[i]) pos.copy(this._holdSlot(i));
      else if (Math.abs(pos.x) > this.hx - 0.5 || Math.abs(pos.z) > this.hz - 0.5) {
        const spot = this._freeSpot(i, pos.x, pos.z);
        pos.set(spot.x, DIE / 2, spot.z);
      }
    }
  }

  _holdSlot(i) {
    const slots = Math.max(5, this.active);
    const spacing = Math.min(1.4, (this.hx * 2 - 0.4) / slots);
    return new THREE.Vector3((i - (slots - 1) / 2) * spacing, DIE / 2, this.hz - 0.75);
  }

  /** Colored pips (Kismet) or all-black pips (Classic). */
  setColored(colored) {
    if (this.colored === colored) return;
    this.colored = colored;
    for (const d of this.dice) {
      d.mesh.material.forEach((m, k) => {
        m.map.image = faceCanvas(FACE_VALUES[k], false, colored);
        m.map.needsUpdate = true;
        m.clearcoatMap.image = glossCanvas(FACE_VALUES[k], colored); // shared by all three gloss maps
        m.clearcoatMap.needsUpdate = true;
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
    d.pos.set(30 + i * 3, -20, 0);
  }

  /** Number of dice in play (1-6). */
  setActiveCount(n) {
    if (this.rolling) return;
    const prev = this.active;
    this.active = Math.max(1, Math.min(MAX_DICE, n));
    if (prev !== this.active) {
      // Newly added dice appear in a free spot; removed ones are parked.
      this.dice.forEach((d, i) => {
        if (i >= this.active) this._park(i);
        else if (i >= prev) {
          const spot = this._freeSpot(i, (i - 1) * 1.3, -0.4);
          d.pos.set(spot.x, DIE / 2, spot.z);
          d.mesh.visible = true;
        }
      });
      this._layoutArena();
    }
    this.dirty = true;
  }

  /** Where die i is laid out: one row for up to five dice, two rows of three for six. */
  _laidOut(i, spacing, z) {
    if (this.active > 5) return new THREE.Vector3(((i % 3) - 1) * 1.5, DIE / 2, i < 3 ? -1.4 : 0.1);
    const mid = (this.active - 1) / 2;
    return new THREE.Vector3((i - mid) * Math.min(spacing, (this.hx - 0.55) / Math.max(1, mid)), DIE / 2, z);
  }

  /** Lay dice out neatly (start of game). */
  placeDiceInRow() {
    this._finishAnims();
    this.dice.forEach((d, i) => {
      if (i >= this.active) return this._park(i);
      d.mesh.visible = true;
      d.pos.copy(this._laidOut(i, 1.35, -0.4));
      // Show a variety of faces
      // Each die flat on the felt, with a slight natural twist about the vertical
      const yaw = [0.06, -0.1, 0.12, -0.05, 0.09][i % 5];
      d.quat.setFromAxisAngle(UP, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (i * Math.PI) / 2));
      d.ring.visible = false;
    });
    this.held.fill(false);
    this._inRow = true;
    this.dirty = true;
  }

  /** The value on the face pointing up. */
  readValue(i) {
    let best = -2;
    let val = 1;
    const v = new THREE.Vector3();
    FACE_AXES.forEach((a, k) => {
      v.copy(a).applyQuaternion(this.dice[i].quat);
      if (v.y > best) {
        best = v.y;
        val = FACE_VALUES[k];
      }
    });
    return val;
  }

  setHeld(i, held) {
    if (this.rolling) return;
    this.held[i] = held;
    const d = this.dice[i];
    if (held) {
      const target = this._holdSlot(i);
      // Snap orientation to the face currently up, with a straight yaw
      const val = this.readValue(i);
      const q = this._uprightQuat(val);
      this._animateTo(i, target, q);
      // A die that came to rest where this one is headed makes room for it.
      this.dice.forEach((o, j) => {
        if (j === i || j >= this.active || this.held[j] || this._dest(j).distanceTo(target) > DIE * 1.2) return;
        const spot = this._freeSpot(j, o.pos.x, this.hz - 2.1);
        this._animateTo(j, new THREE.Vector3(spot.x, DIE / 2, spot.z), o.quat.clone());
      });
    } else {
      // Move it back out onto the table so it's obvious it will be rolled again.
      d.ring.visible = false;
      const p = d.pos;
      const spot = this._freeSpot(i, p.x, this.hz - 2.1);
      const val = this.readValue(i);
      const q = this._uprightQuat(val).premultiply(new THREE.Quaternion().setFromAxisAngle(UP, (Math.random() - 0.5) * 0.6));
      this._animateTo(i, new THREE.Vector3(spot.x, DIE / 2, spot.z), q);
    }
  }

  _uprightQuat(val) {
    const k = FACE_VALUES.indexOf(val);
    const from = FACE_AXES[k];
    const q = new THREE.Quaternion().setFromUnitVectors(from, UP);
    return q;
  }

  _animateTo(i, pos, quat) {
    const d = this.dice[i];
    this.anims = this.anims.filter((a) => a.i !== i);
    this.anims.push({ i, t: 0, dur: 0.28, hop: 0.6, p0: d.pos.clone(), p1: pos, q0: d.quat.clone(), q1: quat });
  }

  _finishAnims() {
    for (const a of this.anims) {
      this.dice[a.i].pos.copy(a.p1);
      this.dice[a.i].quat.copy(a.q1);
      this.dice[a.i].ring.visible = this.held[a.i];
    }
    this.anims = [];
  }

  /** Show specific values laid out on the table (used when resuming a saved game). */
  showValues(values, held = []) {
    this._finishAnims();
    this._inRow = false;
    this.dice.forEach((d, i) => {
      if (i >= this.active || values[i] == null) return this._park(i);
      const isHeld = !!held[i];
      this.held[i] = isHeld;
      const p = isHeld ? this._holdSlot(i) : this._laidOut(i, 1.3, -0.6 + (i % 2) * 0.5);
      const q = this._uprightQuat(values[i]);
      if (!isHeld) q.premultiply(new THREE.Quaternion().setFromAxisAngle(UP, (Math.random() - 0.5) * 0.8));
      d.pos.set(p.x, DIE / 2, p.z);
      d.quat.copy(q);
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
    this._inRow = false;
    this.rolling = true;
    this._rolled = toRoll;
    this._thrownAt = performance.now() + SHAKE_MS;
    this._sim = this._newSim();
    sfx.rattle(toRoll.length);

    // Out of sight (in the hand) until thrown
    for (const i of toRoll) {
      const d = this.dice[i];
      d.mesh.visible = false;
      d.ring.visible = false;
      d.pos.set(0, -10 - i * 2, 0);
    }
    this.dirty = true;
    return true;
  }

  /** A simulator for the dice being rolled, with the held dice in the way. */
  _newSim() {
    const held = this.held.flatMap((h, i) => (h && i < this.active ? [this._holdSlot(i)] : []));
    return new RollSimulator({ hx: this.hx, hz: this.hz, count: this._rolled.length, held });
  }

  /** Move a roll on by dt seconds: first shaking (while a clean throw is found), then the throw. */
  _advanceRoll(dt) {
    if (this._sim) {
      const shaking = performance.now() < this._thrownAt;
      // A few ms per frame is plenty; once the shake is over, work harder so nobody waits.
      const result = this._sim.run(shaking ? 6 : 24);
      if (!result || shaking) return;
      this._sim = null;
      this._throw = { ...result, t: 0, hit: 0 };
      for (const i of this._rolled) this.dice[i].mesh.visible = true;
      dt = 0;
    }

    const { frames, hits } = this._throw;
    this._throw.t += dt;
    const at = Math.min(this._throw.t / STEP, frames.length - 1);
    const f = Math.floor(at);
    const a = frames[f];
    const b = frames[Math.min(f + 1, frames.length - 1)];
    const q = new THREE.Quaternion();
    this._rolled.forEach((i, k) => {
      const { pos, quat } = this.dice[i];
      const o = k * STRIDE;
      pos.fromArray(a, o).lerp(new THREE.Vector3().fromArray(b, o), at - f);
      quat.fromArray(a, o + 3).slerp(q.fromArray(b, o + 3), at - f);
    });
    while (this._throw.hit < hits.length && hits[this._throw.hit].frame <= at) this._playHit(hits[this._throw.hit++]);
    if (at < frames.length - 1) return;

    // The last die has just stopped: the roll counts at once.
    const { refit } = this._throw;
    this._throw = null;
    this.rolling = false;
    if (refit) this._fitDice();
    this.values = this.dice.slice(0, this.active).map((_, i) => this.readValue(i));
    this.onSettled?.(this.values.slice());
  }

  /** Where a die is, or is on its way to. */
  _dest(i) {
    return this.anims.find((a) => a.i === i)?.p1 ?? this.dice[i].pos;
  }

  /** Nearest open spot on the felt (not overlapping another die), searching outward. */
  _freeSpot(i, x0, z0) {
    const minX = -this.hx + 0.7, maxX = this.hx - 0.7, minZ = -this.hz + 0.7, maxZ = this.hz - 1.8;
    const clear = (x, z) => this.dice.every((_, j) => j === i || Math.hypot(this._dest(j).x - x, this._dest(j).z - z) > 1.25);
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
      const b = d.pos;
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
    const dt = Math.min(0.05, (now - this._last) / 1000);
    this._last = now;

    // Hold animations
    if (this.anims.length) {
      this.anims = this.anims.filter((a) => {
        a.t += dt;
        const k = Math.min(1, a.t / a.dur);
        const e = 1 - Math.pow(1 - k, 3);
        const d = this.dice[a.i];
        d.pos.lerpVectors(a.p0, a.p1, e);
        d.pos.y += Math.sin(k * Math.PI) * a.hop;
        d.quat.slerpQuaternions(a.q0, a.q1, e);
        if (k >= 1) {
          d.ring.visible = this.held[a.i];
          return false;
        }
        return true;
      });
      this.dirty = true;
    }

    if (this.rolling) {
      this._advanceRoll(dt);
      this.dirty = true;
    }

    if (!this.dirty) return;
    for (const d of this.dice) {
      d.mesh.position.copy(d.pos);
      d.mesh.quaternion.copy(d.quat);
      d.ring.position.set(d.pos.x, 0.012, d.pos.z);
    }
    this.renderer.render(this.scene, this.camera);
    this.dirty = this.rolling || this.anims.length > 0;
  }
}
