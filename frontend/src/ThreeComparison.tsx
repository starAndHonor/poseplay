import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  LiveVisualFilter,
  prepareVisualFrame,
  type VisualFrame,
} from "./visualFilters";
export type { VisualFrame } from "./visualFilters";
export type VisualSequence = {
  version: number;
  times: number[];
  frames: VisualFrame[];
  expression_names: string[];
};
export function sampleVisual(
  sequence: VisualSequence | undefined,
  time: number,
) {
  if (!sequence?.frames.length) return undefined;
  let i = 0;
  while (i + 1 < sequence.times.length && sequence.times[i + 1] <= time) i++;
  return sequence.frames[i];
}
const colors = ["#087f72", "#d66a23"];
const bones = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
];
const names = [
  "张嘴",
  "左嘴角微笑",
  "右嘴角微笑",
  "左眼眨眼",
  "右眼眨眼",
  "眉心抬起",
  "左眉抬起",
  "右眉抬起",
];
function dispose(root: THREE.Group) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const materials = m.material
      ? Array.isArray(m.material)
        ? m.material
        : [m.material]
      : [];
    materials.forEach((x) => x.dispose());
  });
  root.clear();
}
function elbow(frame: VisualFrame | undefined, ids: number[]) {
  const p = ids.map((i) => frame?.world[i]);
  if (p.some((x) => !x)) return null;
  const u = new THREE.Vector3(...(p[0] as [number, number, number])).sub(
    new THREE.Vector3(...(p[1] as [number, number, number])),
  );
  const v = new THREE.Vector3(...(p[2] as [number, number, number])).sub(
    new THREE.Vector3(...(p[1] as [number, number, number])),
  );
  return u.length() > 1e-6 && v.length() > 1e-6
    ? (u.angleTo(v) * 180) / Math.PI
    : null;
}
export default function ThreeComparison({
  reference,
  attempt,
  live = false,
  time,
}: {
  reference?: VisualFrame;
  attempt?: VisualFrame;
  live?: boolean;
  time?: number;
}) {
  const host = useRef<HTMLDivElement>(null),
    render = useRef<() => void>(() => {}),
    camera = useRef<THREE.PerspectiveCamera | null>(null);
  const [face, setFace] = useState(false),
    [overlap, setOverlap] = useState(false),
    [error, setError] = useState(false),
    [view, setView] = useState("斜视");
  const [smoothing, setSmoothing] = useState(true);
  const filters = useRef([new LiveVisualFilter(), new LiveVisualFilter()]);
  const displayed = useRef([
    prepareVisualFrame(reference),
    prepareVisualFrame(attempt),
  ]);
  const initialized = useRef(false);
  useEffect(() => {
    if (!initialized.current && (reference || attempt)) {
      const f = reference || attempt;
      if (!f?.world?.[11] && f?.face_points?.length) setFace(true);
      initialized.current = true;
    }
  }, [reference, attempt]);
  const frames = useRef({ reference, attempt, face, overlap });
  frames.current = { reference, attempt, face, overlap };
  useEffect(() => {
    if (!host.current) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError(true);
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.current.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#f4f7f3");
    const cam = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
    camera.current = cam;
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enablePan = false;
    controls.minDistance = 2;
    controls.maxDistance = 14;
    controls.target.set(0, -0.4, 0);
    const grid = new THREE.GridHelper(10, 20, 0xa4b5aa, 0xdce3dc);
    grid.position.y = -2;
    scene.add(grid);
    const axes = new THREE.AxesHelper(0.65);
    axes.position.set(-2.6, -1.9, 0);
    scene.add(axes);
    const group = new THREE.Group();
    scene.add(group);
    const draw = () => {
      dispose(group);
      const f = frames.current;
      [f.reference, f.attempt].forEach((frame, role) => {
        const prepared = displayed.current[role];
        const pts = (f.face ? prepared.face : prepared.body).map((p) =>
          p ? new THREE.Vector3(...p) : null,
        );
        const offset = f.overlap ? 0 : role === 0 ? -1.3 : 1.3;
        const addLine = (a: THREE.Vector3, b: THREE.Vector3, color: string) => {
          const geometry = new THREE.BufferGeometry().setFromPoints([a, b]);
          group.add(
            new THREE.Line(geometry, new THREE.LineBasicMaterial({ color })),
          );
        };
        if (f.face) {
          const arr = pts
            .filter((p): p is THREE.Vector3 => !!p)
            .flatMap((p) => [p.x + offset, p.y, p.z]);
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute(
            "position",
            new THREE.Float32BufferAttribute(arr, 3),
          );
          group.add(
            new THREE.Points(
              geometry,
              new THREE.PointsMaterial({ color: colors[role], size: 0.025 }),
            ),
          );
        } else {
          bones.forEach(([a, b]) => {
            if (pts[a] && pts[b])
              addLine(
                pts[a]!.clone().add(new THREE.Vector3(offset, 0, 0)),
                pts[b]!.clone().add(new THREE.Vector3(offset, 0, 0)),
                colors[role],
              );
          });
          [11, 12, 13, 14, 15, 16].forEach((i) => {
            if (!pts[i]) return;
            const mesh = new THREE.Mesh(
              new THREE.SphereGeometry(0.045, 12, 8),
              new THREE.MeshBasicMaterial({ color: colors[role] }),
            );
            mesh.position.copy(pts[i]!).x += offset;
            group.add(mesh);
          });
          if (prepared.rotation) {
            const headAxes = new THREE.AxesHelper(0.35);
            const r = prepared.rotation;
            headAxes.setRotationFromMatrix(
              new THREE.Matrix4().set(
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
              ),
            );
            headAxes.position.set(offset, 0.5, 0);
            group.add(headAxes);
          }
        }
      });
      renderer.render(scene, cam);
    };
    render.current = draw;
    const resize = () => {
      if (!host.current) return;
      const w = host.current.clientWidth;
      renderer.setSize(w, 360);
      cam.aspect = w / 360;
      cam.zoom = Math.min(1, w / 600);
      cam.updateProjectionMatrix();
      draw();
    };
    controls.addEventListener("change", () => renderer.render(scene, cam));
    const observer = new ResizeObserver(resize);
    observer.observe(host.current);
    cam.position.set(2, 1, 5);
    controls.update();
    resize();
    return () => {
      observer.disconnect();
      controls.dispose();
      dispose(group);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      axes.geometry.dispose();
      axes.material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      render.current = () => {};
      camera.current = null;
    };
  }, []);
  useEffect(() => {
    displayed.current = [reference, attempt].map((frame, i) => {
      if (!live || !smoothing) {
        filters.current[i].reset();
        return prepareVisualFrame(frame);
      }
      return filters.current[i].update(frame, frame?.timestamp ?? time ?? 0);
    });
    render.current();
  }, [reference, attempt, live, smoothing, time]);
  useEffect(() => {
    render.current();
  }, [face, overlap]);
  useEffect(() => {
    const c = camera.current;
    if (!c) return;
    const p =
      view === "正面" ? [0, 0, 7] : view === "侧面" ? [7, 0, 0] : [2, 1, 5];
    c.position.set(...(p as [number, number, number]));
    c.lookAt(0, -0.4, 0);
    render.current();
  }, [view]);
  return (
    <section className="three-comparison" aria-label="三维姿态与表情对比">
      <div className="three-toolbar">
        <strong>3D 对比舞台</strong>
        <div role="group" aria-label="三维展示内容">
          <button aria-pressed={!face} onClick={() => setFace(false)}>
            上肢骨架
          </button>
          <button aria-pressed={face} onClick={() => setFace(true)}>
            面部点云
          </button>
        </div>
        <label>
          <input
            type="checkbox"
            checked={overlap}
            onChange={(e) => setOverlap(e.target.checked)}
          />
          重叠对比
        </label>
        {live && (
          <label>
            <input
              type="checkbox"
              checked={smoothing}
              onChange={(e) => setSmoothing(e.target.checked)}
            />
            稳定显示
          </label>
        )}
        <label>
          视角{" "}
          <select value={view} onChange={(e) => setView(e.target.value)}>
            {["正面", "侧面", "斜视"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <button
          onClick={() => {
            setView("斜视");
            const c = camera.current;
            if (c) {
              c.position.set(2, 1, 5);
              c.lookAt(0, -0.4, 0);
              render.current();
            }
          }}
        >
          复位
        </button>
      </div>
      <p className="three-legend">
        <span>● 参考（青绿）</span>
        <span>● 玩家（橙色）</span>拖动旋转 · 滚轮缩放 · 坐标轴：X 红 / Y 绿 / Z
        蓝
      </p>
      {error ? (
        <p role="status">
          当前设备不支持 WebGL，请使用原有二维视频与骨架回放。
        </p>
      ) : (
        <div className="three-canvas" ref={host} />
      )}
      {!reference && !attempt && (
        <p>此记录没有三维数据，请重新分析。原有视频回放仍可使用。</p>
      )}
      <p className="three-note">
        {face
          ? "面部相对深度独立归一化；不与人体坐标直接拼接。"
          : "显示肩、肘、腕评分关节；缺失点不绘制。头部小坐标轴表示旋转。"}{" "}
        {live
          ? `实时暂定比较 · ${smoothing ? "稳定显示已开启" : "原始显示"}，角度与系数保留原始值`
          : "与视频同步回放"}{" "}
        · 单目估计，非实测深度。
      </p>
      {!face && (
        <div className="three-angles">
          {[
            [11, 13, 15],
            [12, 14, 16],
          ].map((ids, i) => {
            const a = elbow(reference, ids),
              b = elbow(attempt, ids);
            return (
              <span key={i}>
                {i === 0 ? "左肘" : "右肘"}：参考{" "}
                {a == null ? "—" : a.toFixed(0) + "°"} / 玩家{" "}
                {b == null ? "—" : b.toFixed(0) + "°"} · 差{" "}
                {a == null || b == null
                  ? "—"
                  : Math.abs(a - b).toFixed(0) + "°"}
              </span>
            );
          })}
        </div>
      )}
      <div className="expression-grid">
        {names.map((name, i) => (
          <div key={name}>
            <strong>{name}</strong>
            {[reference, attempt].map((f, j) => (
              <label key={j}>
                {j === 0 ? "参考" : "玩家"}
                <meter min={0} max={1} value={f?.expressions[i] ?? 0} />
                <span>
                  {f?.expressions[i] == null
                    ? "—"
                    : f.expressions[i]!.toFixed(2)}
                </span>
              </label>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
