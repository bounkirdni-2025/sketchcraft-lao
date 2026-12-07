// Play mode (#413): the person walking. Position, turning, gravity, jumping, climbing steps, flying. No three.js and no
// DOM here, so it runs the same under a test as in the view.
//
// The shape of it (yaw and pitch, walk 5 and run 10 m/s, fly 35 and 120 m/s, a little easing so starts and stops are
// not abrupt, F to toggle fly, pitch kept just short of straight up) is from Openworld's src/player.ts (Jason's own
// project), moved to the model's Z-up axes and given gravity, a jump and steps.
import { EYE, HEIGHT, PlayWorld, STEP } from "./world";

export type PlayMode = "walk" | "fly";

export interface PlayInput {
  /** -1 back .. 1 forward */
  fwd: number;
  /** -1 left .. 1 right */
  side: number;
  /** fly: 1 up, -1 down */
  up: number;
  run: boolean;
  /** walk: a jump (held, it jumps again on landing) */
  jump: boolean;
}

export const WALK = 4.5;
export const RUN = 9;
export const FLY = 30;
export const FLY_FAST = 100;
const GRAVITY = 18;
const JUMP = 6.2;
/** the least we move in one go, so a thin wall can't be crossed between two steps */
const SUBSTEP = 0.15;

export class PlayBody {
  /** where the feet are */
  x = 0;
  y = 0;
  z = 0;
  /** turned from red toward green (radians) */
  yaw = 0;
  /** looking up (+) or down (-) */
  pitch = 0;
  mode: PlayMode = "walk";
  grounded = false;
  speed = 0;
  private vx = 0;
  private vy = 0;
  private vz = 0;

  /** put the feet somewhere, standing still */
  place(x: number, y: number, z: number, yaw = this.yaw) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = yaw;
    this.vx = this.vy = this.vz = 0;
    this.grounded = false;
  }

  get eye(): [number, number, number] {
    return [this.x, this.y, this.z + EYE];
  }

  /** the way the eye looks, a unit vector */
  get look(): [number, number, number] {
    const c = Math.cos(this.pitch);
    return [Math.cos(this.yaw) * c, Math.sin(this.yaw) * c, Math.sin(this.pitch)];
  }

  turn(dx: number, dy: number) {
    this.yaw -= dx * 0.0022;
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * 0.0022));
  }

  setMode(mode: PlayMode) {
    this.mode = mode;
    this.vz = 0;
    this.grounded = false;
  }
  toggle() {
    this.setMode(this.mode === "walk" ? "fly" : "walk");
  }

  /**
   * Move for `dt` seconds. `world` is what blocks (null: nothing), `ground` the height of the ground plane under
   * everything, where you land when nothing else holds you.
   */
  step(inp: PlayInput, dt: number, world: PlayWorld | null, ground: number) {
    dt = Math.min(dt, 0.1);
    const flying = this.mode === "fly";
    const top = flying ? (inp.run ? FLY_FAST : FLY) : inp.run ? RUN : WALK;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let wx: number, wy: number, wz = 0;
    if (flying) {
      const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
      wx = cy * cp * inp.fwd + sy * inp.side;
      wy = sy * cp * inp.fwd - cy * inp.side;
      wz = sp * inp.fwd + inp.up;
    } else {
      wx = cy * inp.fwd + sy * inp.side;
      wy = sy * inp.fwd - cy * inp.side;
    }
    const l = Math.hypot(wx, wy, wz);
    if (l > 1) {
      wx /= l;
      wy /= l;
      wz /= l;
    }
    // a little easing so starts and stops are not abrupt
    const k = 1 - Math.exp(-dt * (flying || this.grounded ? 12 : 3));
    this.vx += (wx * top - this.vx) * k;
    this.vy += (wy * top - this.vy) * k;
    if (flying) this.vz += (wz * top - this.vz) * k;
    else {
      if (inp.jump && this.grounded) {
        this.vz = JUMP;
        this.grounded = false;
      }
      if (!this.grounded) this.vz -= GRAVITY * dt;
    }
    this.speed = Math.hypot(this.vx, this.vy);
    // in pieces, so a wall is never stepped over
    const dist = Math.hypot(this.vx, this.vy, this.vz) * dt;
    const n = Math.max(1, Math.ceil(dist / SUBSTEP));
    for (let i = 0; i < n; i++) this.move((this.vx * dt) / n, (this.vy * dt) / n, (this.vz * dt) / n, world, ground, flying);
  }

  private move(dx: number, dy: number, dz: number, world: PlayWorld | null, ground: number, flying: boolean) {
    if (flying) {
      // flying goes through everything but the ground
      this.x += dx;
      this.y += dy;
      this.z = Math.max(ground + 0.05, this.z + dz);
      return;
    }
    const fromX = this.x, fromY = this.y;
    let nx = this.x + dx, ny = this.y + dy;
    if (world && (dx || dy)) [nx, ny] = world.pushOut(nx, ny, this.z);
    // the floor under the new place: what a step or a slope lifts us to, or the fall to the ground
    let feet = this.z + dz;
    const reach = this.grounded ? this.z + STEP : Math.max(this.z, feet) + 0.02;
    let floor = world ? world.floorAt(nx, ny, reach) : -Infinity;
    if (floor < ground) floor = ground;
    if (world) {
      // no room for a head under what is over that floor (a low ceiling, the underside of stairs): stay where we were
      if (world.ceilingAbove(nx, ny, floor) - floor < HEIGHT - 0.05) {
        nx = fromX;
        ny = fromY;
        floor = Math.max(ground, world.floorAt(nx, ny, reach));
      }
      // jumping up into a ceiling
      if (dz > 0) {
        const c = world.ceilingAbove(nx, ny, this.z + 0.5);
        if (isFinite(c) && feet + HEIGHT > c) {
          feet = c - HEIGHT;
          this.vz = Math.min(0, this.vz);
        }
      }
    }
    this.x = nx;
    this.y = ny;
    if (this.grounded && dz <= 0) {
      // on the floor: follow it up and down (stairs, ramps) unless it has dropped away
      if (floor >= this.z - STEP - 1e-6) {
        this.z = floor;
        this.vz = 0;
      } else {
        this.grounded = false;
        this.z = feet;
      }
    } else {
      this.z = feet;
      if (this.z <= floor + 1e-6 && this.vz <= 0) {
        this.z = floor;
        this.vz = 0;
        this.grounded = true;
      } else this.grounded = false;
    }
  }
}
