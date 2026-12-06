/** Display-only coordinates and causal filtering. No scoring data is modified.
 * One Euro formula: Casiez, Roussel & Vogel, CHI 2012.
 * Reference implementation: https://github.com/casiez/OneEuroFilter
 * See THIRD_PARTY_NOTICES.md for attribution and implementation scope.
 */
import { Matrix4, Quaternion } from "three";
export type Point = [number, number, number];
export type VisualFrame = {
  world: (number[] | null)[];
  face_points: (number[] | null)[];
  expressions: (number | null)[];
  rotation: number[][] | null;
  timestamp?: number;
};
export type DisplayFrame = {
  body: (Point | null)[];
  face: (Point | null)[];
  rotation: number[][] | null;
};
const MAX_GAP = 0.75;
const alpha = (cutoff: number, dt: number) =>
  1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
export class OneEuroFilter {
  private time?: number;
  private raw = 0;
  private value = 0;
  private velocity = 0;
  constructor(
    private minCutoff = 1.5,
    private beta = 0.35,
    private derivativeCutoff = 1,
  ) {
    if (
      ![minCutoff, derivativeCutoff].every(
        (x) => Number.isFinite(x) && x > 0,
      ) ||
      !Number.isFinite(beta) ||
      beta < 0
    )
      throw new Error("Invalid filter parameters");
  }
  filter(value: number, time: number): number {
    if (!Number.isFinite(value) || !Number.isFinite(time))
      throw new Error("Nonfinite filter input");
    if (this.time === time) return this.value;
    const dt = this.time == null ? 0 : time - this.time;
    if (this.time == null || dt < 0 || dt > MAX_GAP) {
      this.time = time;
      this.raw = this.value = value;
      this.velocity = 0;
      return value;
    }
    const a = alpha(this.derivativeCutoff, dt);
    this.velocity += a * ((value - this.raw) / dt - this.velocity);
    this.value +=
      alpha(this.minCutoff + this.beta * Math.abs(this.velocity), dt) *
      (value - this.value);
    this.raw = value;
    this.time = time;
    return this.value;
  }
}
function point(p: number[] | null | undefined): p is Point {
  return !!p && p.length === 3 && p.every(Number.isFinite);
}
function anchors(points: (number[] | null)[] | undefined, face: boolean) {
  const a = points?.[face ? 234 : 11],
    b = points?.[face ? 454 : 12];
  if (!point(a) || !point(b)) return null;
  const scale = Math.hypot(...a.map((v, i) => v - b[i]));
  if (scale < 1e-6) return null;
  return { center: a.map((v, i) => (v + b[i]) / 2), scale };
}
/** Input body/face landmark axes: x right, y down, z farther from camera.
 * Face y was already converted by the backend from image-height to image-width units.
 * Output: x right, y up, z toward the viewer (D = diag(1,-1,-1)).
 * Face Geometry rotation matrices ALREADY use a right-handed camera space; keep them.
 */
function normalize(
  points: (number[] | null)[] | undefined,
  face: boolean,
  scaleOverride?: number,
): (Point | null)[] {
  const a = anchors(points, face);
  if (!a || !points) return [];
  const scale = scaleOverride ?? a.scale;
  return points.map((p) =>
    point(p)
      ? (p.map((v, i) => {
          const x = ((v - a.center[i]) / scale) * (i === 0 ? 1 : -1);
          return x === 0 ? 0 : x;
        }) as Point)
      : null,
  );
}
function validRotation(r: number[][] | null | undefined): number[][] | null {
  return r?.length === 3 &&
    r.every((row) => row.length === 3 && row.every(Number.isFinite))
    ? r.map((row) => [...row])
    : null;
}
export function prepareVisualFrame(
  frame: VisualFrame | undefined,
): DisplayFrame {
  return {
    body: normalize(frame?.world, false),
    face: normalize(frame?.face_points, true),
    rotation: validRotation(frame?.rotation),
  };
}
function rotationMatrix(r: number[][]) {
  return new Matrix4().set(
    r[0][0],
    r[0][1],
    r[0][2],
    0,
    r[1][0],
    r[1][1],
    r[1][2],
    0,
    r[2][0],
    r[2][1],
    r[2][2],
    0,
    0,
    0,
    0,
    1,
  );
}
/** Separate state for each person. Missing points immediately invalidate their filters. */
export class LiveVisualFilter {
  private time?: number;
  private cache?: DisplayFrame;
  private filters = new Map<string, OneEuroFilter>();
  private rawRotation?: Quaternion;
  private rotation?: Quaternion;
  private angularVelocity?: OneEuroFilter;
  reset() {
    this.time = undefined;
    this.cache = undefined;
    this.filters.clear();
    this.rawRotation = this.rotation = undefined;
    this.angularVelocity = undefined;
  }
  private scalar(
    key: string,
    value: number,
    time: number,
    min = 1.5,
    beta = 0.35,
  ) {
    if (!this.filters.has(key))
      this.filters.set(key, new OneEuroFilter(min, beta));
    return this.filters.get(key)!.filter(value, time);
  }
  private clearGroup(prefix: string) {
    for (const key of this.filters.keys())
      if (key.startsWith(prefix)) this.filters.delete(key);
  }
  private points(frame: VisualFrame, face: boolean, time: number) {
    const prefix = face ? "face." : "body.",
      points = face ? frame.face_points : frame.world;
    const a = anchors(points, face);
    if (!a) {
      this.clearGroup(prefix);
      return [];
    }
    // Filtering scale avoids whole-body/face "breathing" from noisy anchor width.
    const scale = this.scalar(prefix + "scale", a.scale, time, 1, 0.1);
    return normalize(points, face, scale).map((p, i) => {
      if (!p) {
        this.clearGroup(prefix + i + ".");
        return null;
      }
      return p.map((x, j) =>
        this.scalar(prefix + i + "." + j, x, time),
      ) as Point;
    });
  }
  update(frame: VisualFrame | undefined, time: number): DisplayFrame {
    if (!frame || !Number.isFinite(time)) {
      this.reset();
      return prepareVisualFrame(undefined);
    }
    if (this.time === time && this.cache) return this.cache;
    if (this.time != null && (time < this.time || time - this.time > MAX_GAP))
      this.reset();
    const out: DisplayFrame = {
      body: this.points(frame, false, time),
      face: this.points(frame, true, time),
      rotation: null,
    };
    const r = validRotation(frame.rotation);
    if (r) {
      const current = new Quaternion()
        .setFromRotationMatrix(rotationMatrix(r))
        .normalize();
      if (this.rotation && this.rawRotation && this.time != null) {
        const dt = time - this.time;
        this.angularVelocity ??= new OneEuroFilter(1, 0);
        const speed = this.angularVelocity.filter(
          this.rawRotation.angleTo(current) / dt,
          time,
        );
        this.rotation.slerp(current, alpha(1.5 + 0.35 * speed, dt)).normalize();
      } else {
        this.rotation = current.clone();
        this.angularVelocity = undefined;
      }
      this.rawRotation = current;
      const e = new Matrix4().makeRotationFromQuaternion(
        this.rotation,
      ).elements;
      out.rotation = [
        [e[0], e[4], e[8]],
        [e[1], e[5], e[9]],
        [e[2], e[6], e[10]],
      ];
    } else {
      this.rotation = this.rawRotation = undefined;
      this.angularVelocity = undefined;
    }
    this.time = time;
    this.cache = out;
    return out;
  }
}
