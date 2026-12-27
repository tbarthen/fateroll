// Roll simulator: works out a whole throw before it is shown.
//
// Throws are simulated with plain cannon-es physics and only a clean one is accepted:
// every die comes to rest by itself, flat on the felt, promptly. A throw with an
// uncommon ending (a die leaning, stacked, teetering, creeping or sliding off another
// die) is discarded unseen and another is tried. Nothing ever has to nudge, tip or
// straighten a die on screen, because the table only plays back a clean recording.
// A clean throw must also look like a roll, not a die that lands flat and skids: see rollRule.
//
// Fairness: starting orientations are uniformly random and nothing here looks at which
// number a face carries, only at whether the die turned, so discarding a throw cannot
// favour any number.
import * as CANNON from '../vendor/cannon-es.js';

export const DIE = 1; // die edge length in world units
export const STEP = 1 / 120; // simulated seconds per recorded frame
export const STRIDE = 7; // numbers per die per frame: position xyz, quaternion xyzw

const HALF = DIE / 2;
// Visible speed = linear speed + SPIN * angular speed (roughly how fast a corner moves).
const SPIN = 0.7;
const REST_SPEED = 0.12; // below this a die looks motionless
const REST_S = 0.1; // ...and must stay so this long to count as at rest
const LIVELY_SPEED = 2; // a die goes from this speed...
const MAX_TAIL_S = 0.2; // ...to rest within this long, so no throw ends in a crawl
const SLOW_SPEED = 1.5; // a die off its face may not dawdle below this speed...
const MAX_TEETER_S = 0.1; // ...for longer than this
const MAX_PERCH_S = 0.15; // longest a die may ride on top of another
const FLAT_COS = Math.cos((2 * Math.PI) / 180); // flat to within 2° (the rest is eased out)
const FLAT_Y = 0.04; // and this close to resting height
const MAX_ROLL_S = 2.6; // a throw still moving after this is discarded
const EASE_FRAMES = 18; // the last sub-visible tilt is removed over these frames

/**
 * What counts as rolling: after touching down, a die turns over at least `turns` times and
 * stops on a different face from the one it landed with. One or two dice are watched closely.
 * More of them knock the spin out of each other, and good throws get too rare to find in time,
 * so less is asked and with five or six a few may be `lazy`.
 */
export function rollRule(count) {
  return { turns: count <= 2 ? 2 : 1, lazy: Math.max(0, count - 4) };
}

/** How upright a die is: 1 when a face points straight up. */
function flatness({ x, y, z, w }) {
  return Math.max(Math.abs(2 * (x * y + z * w)), Math.abs(1 - 2 * (x * x + z * z)), Math.abs(2 * (y * z - x * w)));
}

/** Which of the die's six faces is most nearly up (0-5; not the number on it). */
function topFace({ x, y, z, w }) {
  const ups = [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)];
  let k = 0;
  for (const i of [1, 2]) if (Math.abs(ups[i]) > Math.abs(ups[k])) k = i;
  return k * 2 + (ups[k] < 0 ? 1 : 0);
}

/** Uniformly random orientation (Shoemake). */
function randomQuat(q, rnd) {
  const u = rnd(), a = rnd() * 2 * Math.PI, b = rnd() * 2 * Math.PI;
  const r = Math.sqrt(1 - u), s = Math.sqrt(u);
  q.set(r * Math.sin(a), r * Math.cos(a), s * Math.sin(b), s * Math.cos(b));
}

/** The orientation nearest to q that has a face exactly up. */
function flattened(q) {
  let up = null;
  for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    const v = q.vmult(new CANNON.Vec3(...axis));
    if (!up || Math.abs(v.y) > Math.abs(up.y)) up = v;
  }
  if (up.y < 0) up.negate(up);
  const fix = new CANNON.Quaternion();
  fix.setFromVectors(up, new CANNON.Vec3(0, 1, 0));
  return fix.mult(q);
}

export class RollSimulator {
  /**
   * @param {{ hx: number, hz: number, count: number, held?: {x: number, z: number}[], rnd?: () => number }} opts
   * hx, hz: half-extents of the table; count: dice to throw; held: dice lying in the way.
   */
  constructor({ hx, hz, count, held = [], rnd = Math.random }) {
    Object.assign(this, { hx, hz, count, rnd });
    this.rule = rollRule(count);
    this.attempts = 0;
    this.rejects = {};
    this.result = null;

    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -48, 0) });
    world.allowSleep = false;
    world.solver.iterations = 20;
    const dice = new CANNON.Material('dice');
    const floorMat = new CANNON.Material('floor');
    const wallMat = new CANNON.Material('wall');
    world.addContactMaterial(new CANNON.ContactMaterial(floorMat, dice, { friction: 0.22, restitution: 0.32 }));
    world.addContactMaterial(new CANNON.ContactMaterial(wallMat, dice, { friction: 0.02, restitution: 0.55 }));
    world.addContactMaterial(new CANNON.ContactMaterial(dice, dice, { friction: 0.04, restitution: 0.5 }));

    const plane = (kind, material, pos, euler) => {
      const b = new CANNON.Body({ mass: 0, material, shape: new CANNON.Plane() });
      b.position.set(...pos);
      b.quaternion.setFromEuler(...euler);
      b.kind = kind;
      world.addBody(b);
    };
    plane('floor', floorMat, [0, 0, 0], [-Math.PI / 2, 0, 0]);
    plane('wall', wallMat, [0, 0, -hz], [0, 0, 0]);
    plane('wall', wallMat, [0, 0, hz], [0, Math.PI, 0]);
    plane('wall', wallMat, [-hx, 0, 0], [0, Math.PI / 2, 0]);
    plane('wall', wallMat, [hx, 0, 0], [0, -Math.PI / 2, 0]);
    plane('wall', wallMat, [0, 9, 0], [Math.PI / 2, 0, 0]); // ceiling

    const shape = new CANNON.Box(new CANNON.Vec3(HALF, HALF, HALF));
    this.heldBodies = held.map(({ x, z }) => {
      const b = new CANNON.Body({ mass: 0, material: dice, shape });
      b.position.set(x, HALF, z);
      b.kind = 'die';
      world.addBody(b);
      return b;
    });
    this.bodies = Array.from({ length: count }, (_, k) => {
      const b = new CANNON.Body({ mass: 1, material: dice, shape, linearDamping: 0.05, angularDamping: 0.08 });
      b.kind = 'die';
      b.k = k;
      b.addEventListener('collide', (e) => {
        const other = e.body;
        if (other.kind === 'floor') b.track.down = true;
        // A contact between two thrown dice fires on both; record it once.
        if (other.kind === 'die' && other.k < k) return;
        this.hits.push({ frame: this.frame, kind: other.kind, speed: Math.abs(e.contact.getImpactVelocityAlongNormal()) });
      });
      world.addBody(b);
      return b;
    });
    this.world = world;
    this._start();
  }

  /** Begin a new throw from one side of the table. */
  _start() {
    const { hx, hz, count, rnd } = this;
    this.attempts++;
    this.frame = 0;
    this.hits = [];
    this.frames = [];
    const side = rnd() < 0.5 ? 1 : -1;
    const zSpan = Math.min(hz - 1.6, 2.2);
    this.bodies.forEach((b, k) => {
      b.position.set(
        side * (hx - 0.75 - (k % 2) * 0.9),
        1.3 + (k % 3) * 0.35 + rnd() * 0.3,
        -zSpan + (k / Math.max(1, count - 1)) * zSpan * 1.6 + (rnd() - 0.5) * 0.4,
      );
      randomQuat(b.quaternion, rnd);
      const speed = 5 + rnd() * 6 + hx * 0.5;
      b.velocity.set(-side * speed, -1 - rnd() * 2, (rnd() - 0.5) * 6);
      // Tumbling forward, the way it is thrown, with some random twist
      b.angularVelocity.set((rnd() - 0.5) * 20, (rnd() - 0.5) * 16, side * (12 + rnd() * 12));
      b.force.setZero();
      b.torque.setZero();
      b.aabbNeedsUpdate = true;
      b.track = { lively: 0, restFrom: -1, teeter: 0, perch: 0, down: false, landed: -1, top: -1, turns: 0 };
    });
    this._record();
  }

  _record() {
    const f = new Float32Array(this.count * STRIDE);
    this.bodies.forEach(({ position: p, quaternion: q }, k) => f.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], k * STRIDE));
    this.frames.push(f);
  }

  /** Is this die riding on top of another one? */
  _perched(b) {
    if (b.position.y < DIE * 1.1) return false;
    const on = (o) => o !== b && b.position.y - o.position.y > DIE * 0.6 && b.position.y - o.position.y < DIE * 1.35
      && Math.hypot(b.position.x - o.position.x, b.position.z - o.position.z) < DIE * 0.95;
    return this.bodies.some(on) || this.heldBodies.some(on);
  }

  /** Why the current throw is no good, 'clean' once it is finished and good, or null to go on. */
  _judge() {
    const t = this.frame;
    let resting = true;
    for (const b of this.bodies) {
      const s = b.track;
      const speed = b.velocity.length() + SPIN * b.angularVelocity.length();
      const p = b.position;
      const flat = flatness(b.quaternion) > FLAT_COS && Math.abs(p.y - HALF) < FLAT_Y;
      if (s.down) {
        const top = topFace(b.quaternion);
        if (s.landed < 0) s.landed = top;
        else if (top !== s.top) s.turns++;
        s.top = top;
      }
      if (speed > LIVELY_SPEED) s.lively = t;
      if (speed > REST_SPEED) s.restFrom = -1;
      else if (s.restFrom < 0) s.restFrom = t;

      s.teeter = !flat && speed < SLOW_SPEED ? s.teeter + 1 : 0;
      if (s.teeter * STEP > MAX_TEETER_S) return 'teeter';
      s.perch = this._perched(b) ? s.perch + 1 : 0;
      if (s.perch * STEP > MAX_PERCH_S) return 'perch';
      if (((s.restFrom < 0 ? t : s.restFrom) - s.lively) * STEP > MAX_TAIL_S) return 'crawl';
      if (Math.abs(p.x) > this.hx || Math.abs(p.z) > this.hz || p.y < 0) return 'escaped';
      if (!flat || s.restFrom < 0 || (t - s.restFrom) * STEP < REST_S) resting = false;
    }
    if (resting) {
      const lazy = this.bodies.filter(({ track: s }) => s.turns < this.rule.turns || s.top === s.landed).length;
      return lazy <= this.rule.lazy ? 'clean' : 'no roll';
    }
    return t * STEP > MAX_ROLL_S ? 'long' : null;
  }

  /** Simulate for up to `ms` milliseconds. Returns the finished throw, or null if it needs more time. */
  run(ms = Infinity) {
    const until = performance.now() + ms;
    while (!this.result) {
      this.frame++;
      this.world.step(STEP);
      this._record();
      const verdict = this._judge();
      if (verdict === 'clean') this.result = this._finish();
      else if (verdict) {
        this.rejects[verdict] = (this.rejects[verdict] || 0) + 1;
        this._start();
      }
      if (performance.now() >= until) break;
    }
    return this.result;
  }

  /** Trim the recording to when the last die stops, and take out each die's last trace of tilt. */
  _finish() {
    const last = Math.max(...this.bodies.map((b) => b.track.restFrom));
    const frames = this.frames.slice(0, last + 1);
    this.bodies.forEach((b, k) => {
      const at = k * STRIDE;
      const stop = b.track.restFrom;
      const f = frames[stop];
      const end = flattened(new CANNON.Quaternion(f[at + 3], f[at + 4], f[at + 5], f[at + 6]));
      const pose = [f[at], HALF, f[at + 2], end.x, end.y, end.z, end.w];
      const from = Math.max(0, stop - EASE_FRAMES);
      const off = pose.map((v, n) => v - f[at + n]);
      for (let i = from; i < frames.length; i++) {
        if (i >= stop) frames[i].set(pose, at);
        else {
          const e = (i - from) / EASE_FRAMES;
          for (let n = 0; n < STRIDE; n++) frames[i][at + n] += off[n] * e;
        }
      }
    });
    return { frames, hits: this.hits.filter((h) => h.frame <= last), duration: last * STEP, attempts: this.attempts };
  }
}
