import { test, expect } from "@playwright/test";
import { Matrix4, Quaternion, Vector3 } from "three";
import {
  OneEuroFilter,
  LiveVisualFilter,
  prepareVisualFrame,
  type VisualFrame,
} from "../src/visualFilters";
function frame(): VisualFrame {
  const world: Array<number[] | null> = Array.from({ length: 33 }, () => null);
  world[11] = [-0.2, 0, 0];
  world[12] = [0.2, 0, 0];
  world[13] = [-0.4, 0.4, -0.2];
  world[15] = [-0.4, 0.8, -0.2];
  const face_points: Array<number[] | null> = Array.from(
    { length: 478 },
    () => null,
  );
  face_points[234] = [0.3, 0.3, 0];
  face_points[454] = [0.7, 0.3, 0];
  face_points[1] = [0.5, 0.4, -0.1];
  return {
    world,
    face_points,
    expressions: [0.7],
    rotation: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  };
}
test("One Euro reduces stationary noise and adaptive cutoff follows fast motion", () => {
  const slow = new OneEuroFilter(1, 0),
    adaptive = new OneEuroFilter(1, 2);
  let raw = 0,
    filtered = 0;
  for (let i = 0; i < 80; i++) {
    const x = i % 2 ? 0.03 : -0.03;
    raw += x * x;
    filtered += adaptive.filter(x, i / 30) ** 2;
    slow.filter(x, i / 30);
  }
  expect(filtered).toBeLessThan(raw * 0.4);
  expect(adaptive.filter(1, 80 / 30)).toBeGreaterThan(slow.filter(1, 80 / 30));
});
test("timestamp reset, duplicates and long gaps do not create lag or nonfinite output", () => {
  const f = new OneEuroFilter();
  expect(f.filter(0, 1)).toBe(0);
  const v = f.filter(1, 1.1);
  expect(f.filter(7, 1.1)).toBe(v);
  expect(f.filter(4, 0.5)).toBe(4);
  expect(f.filter(9, 3)).toBe(9);
  expect(() => f.filter(NaN, 4)).toThrow();
});
test("coordinate conversion preserves relative depth, shoulder scale and camera head rotation", () => {
  const f = frame(),
    before = JSON.stringify(f);
  const d = prepareVisualFrame(f);
  expect(d.body[11]).toEqual([-0.5, 0, 0]);
  expect(d.body[13]![1]).toBeCloseTo(-1);
  expect(d.body[13]![2]).toBeCloseTo(0.5);
  expect(d.face[1]![1]).toBeCloseTo(-0.25);
  expect(d.face[1]![2]).toBeCloseTo(0.25);
  const r = new Matrix4().makeRotationY(0.4).elements;
  f.rotation = [
    [r[0], r[4], r[8]],
    [r[1], r[5], r[9]],
    [r[2], r[6], r[10]],
  ];
  expect(prepareVisualFrame(f).rotation).toEqual(f.rotation);
  f.rotation = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  expect(JSON.stringify(f)).toBe(before);
});
test("missing landmarks clear point histories and invalid anchors hide whole group", () => {
  const bank = new LiveVisualFilter(),
    f = frame();
  bank.update(f, 0);
  f.world[13] = [-0.8, 0.4, 0];
  bank.update(f, 0.1);
  f.world[13] = null;
  expect(bank.update(f, 0.2).body[13]).toBeNull();
  f.world[13] = [-1.2, 0.4, 0];
  expect(bank.update(f, 0.3).body[13]![0]).toBeCloseTo(-3);
  f.world[11] = null;
  expect(bank.update(f, 0.4).body).toEqual([]);
  f.face_points = [];
  expect(bank.update(f, 0.5).face).toEqual([]);
});
test("quaternion smoothing stays a proper rotation and never changes source values", () => {
  const f = frame(),
    bank = new LiveVisualFilter();
  bank.update(f, 0);
  const m = new Matrix4().makeRotationY(0.8),
    e = m.elements;
  f.rotation = [
    [e[0], e[4], e[8]],
    [e[1], e[5], e[9]],
    [e[2], e[6], e[10]],
  ];
  const before = JSON.stringify(f),
    output = bank.update(f, 0.1),
    r = output.rotation!;
  const mm = new Matrix4().set(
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
  expect(mm.determinant()).toBeCloseTo(1, 8);
  const q = new Quaternion().setFromRotationMatrix(mm);
  expect(q.angleTo(new Quaternion())).toBeGreaterThan(0);
  expect(q.angleTo(new Quaternion())).toBeLessThan(0.8);
  expect(new Vector3(1, 0, 0).applyMatrix4(mm).length()).toBeCloseTo(1, 8);
  expect(JSON.stringify(f)).toBe(before);
});
test("normalization rejects nonfinite points and collapsed anchors", () => {
  const f = frame();
  f.world[13] = [NaN, 0, 0];
  expect(prepareVisualFrame(f).body[13]).toBeNull();
  f.world[12] = f.world[11];
  expect(prepareVisualFrame(f).body).toEqual([]);
});

test("live banks reset on time rewind and long gaps, and people have independent history", () => {
  const a = new LiveVisualFilter(),
    b = new LiveVisualFilter(),
    f = frame();
  a.update(f, 0);
  b.update(f, 0);
  f.world[13] = [-0.9, 0.4, 0];
  const filtered = a.update(f, 0.1).body[13]![0];
  expect(filtered).not.toBeCloseTo(prepareVisualFrame(f).body[13]![0]);
  expect(b.update(frame(), 0.1).body[13]![0]).toBeCloseTo(-1);
  expect(a.update(f, 0).body).toEqual(prepareVisualFrame(f).body);
  f.world[13] = [-1.2, 0.4, 0];
  expect(a.update(f, 3).body).toEqual(prepareVisualFrame(f).body);
});

test("display filtering reduces deterministic 30 Hz jitter with production defaults", () => {
  const filter = new OneEuroFilter();
  let input = 0,
    output = 0;
  for (let i = 0; i < 180; i++) {
    const noise = 0.03 * Math.sin((i * 2 * Math.PI * 8) / 30);
    const result = filter.filter(noise, i / 30);
    if (i >= 30) {
      input += noise ** 2;
      output += result ** 2;
    }
  }
  const rawRms = Math.sqrt(input / 150),
    filteredRms = Math.sqrt(output / 150);
  expect(filteredRms).toBeLessThan(rawRms * 0.4);
  console.log(
    `Synthetic 8 Hz jitter at 30 samples/s: RMS ${rawRms.toFixed(5)} -> ${filteredRms.toFixed(5)} (normalized units)`,
  );
});
