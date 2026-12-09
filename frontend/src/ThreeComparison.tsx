import { useEffect, useRef, useState } from "react";
import { Box, Maximize2, Minimize2, RotateCcw, ScanFace } from "lucide-react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  LiveVisualFilter,
  prepareVisualFrame,
  type VisualFrame,
} from "./visualFilters";
import { Button } from "./ui/Primitives";
import { depthTone, type DepthJoint } from "./analysis/DepthReview";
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
  depthJoints,
  selectedJoint,
  onJoint,
}: {
  reference?: VisualFrame;
  attempt?: VisualFrame;
  live?: boolean;
  time?: number;
  depthJoints?: DepthJoint[];
  selectedJoint?: number;
  onJoint?: (id: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    render = useRef<() => void>(() => {}),
    camera = useRef<THREE.PerspectiveCamera | null>(null);
  const [face, setFace] = useState(false),
    [overlap, setOverlap] = useState(false),
    [error, setError] = useState(false),
    [view, setView] = useState("斜视");
  const [smoothing, setSmoothing] = useState(true);
  const [expanded, setExpanded] = useState(false);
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
  const frames = useRef({
    reference,
    attempt,
    face,
    overlap,
    depthJoints,
    selectedJoint,
    onJoint,
  });
  frames.current = {
    reference,
    attempt,
    face,
    overlap,
    depthJoints,
    selectedJoint,
    onJoint,
  };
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
    const canvasHost = host.current;
    const palette = () => {
      const css = getComputedStyle(canvasHost);
      return [
        "--stage-bg",
        "--stage-axis",
        "--stage-grid",
        "--reference",
        "--attempt",
      ].map((token) => css.getPropertyValue(token).trim());
    };
    const [background, gridAxis, gridLine, referenceColor, attemptColor] =
      palette();
    function axisPalette(): [THREE.Color, THREE.Color, THREE.Color] {
      const css = getComputedStyle(canvasHost);
      return [
        new THREE.Color(css.getPropertyValue("--axis-x").trim()),
        new THREE.Color(css.getPropertyValue("--axis-y").trim()),
        new THREE.Color(css.getPropertyValue("--axis-z").trim()),
      ];
    }
    let axisColors = axisPalette();
    const colors = [referenceColor, attemptColor];
    scene.background = new THREE.Color(background);
    const cam = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
    camera.current = cam;
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enablePan = false;
    controls.minDistance = 2;
    controls.maxDistance = 14;
    controls.target.set(0, -0.4, 0);
    let grid = new THREE.GridHelper(10, 20, gridAxis, gridLine);
    grid.position.y = -2;
    scene.add(grid);
    const axes = new THREE.AxesHelper(0.65);
    axes.setColors(...axisColors);
    axes.position.set(-2.6, -1.9, 0);
    scene.add(axes);
    const group = new THREE.Group();
    scene.add(group);
    const draw = () => {
      dispose(group);
      const f = frames.current;
      [f.reference, f.attempt].forEach((_, role) => {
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
            const joint = f.depthJoints?.find((point) => point.id === i);
            const tone = depthTone(joint?.error);
            const highlight = {
              small: "#36ceac",
              moderate: "#ffc05c",
              large: "#ff6a78",
              missing: "#a0adbd",
            };
            const mesh = new THREE.Mesh(
              new THREE.SphereGeometry(
                f.selectedJoint === i ? 0.079 : 0.045,
                12,
                8,
              ),
              new THREE.MeshBasicMaterial({
                color: joint ? highlight[tone] : colors[role],
              }),
            );
            mesh.userData.joint = i;
            mesh.position.copy(pts[i]!).x += offset;
            group.add(mesh);
          });
          if (prepared.rotation) {
            const headAxes = new THREE.AxesHelper(0.35);
            headAxes.setColors(...axisColors);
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
      const { clientWidth: w, clientHeight: h } = canvasHost;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.zoom = Math.min(1, w / 600);
      cam.updateProjectionMatrix();
      draw();
    };
    controls.addEventListener("change", () => renderer.render(scene, cam));
    const raycaster = new THREE.Raycaster();
    let down: [number, number] | undefined;
    const onDown = (event: PointerEvent) => {
      down = [event.clientX, event.clientY];
    };
    const onUp = (event: PointerEvent) => {
      const start = down;
      down = undefined;
      if (
        !frames.current.onJoint ||
        !start ||
        Math.hypot(start[0] - event.clientX, start[1] - event.clientY) > 5
      )
        return;
      const box = renderer.domElement.getBoundingClientRect();
      raycaster.setFromCamera(
        new THREE.Vector2(
          ((event.clientX - box.left) / box.width) * 2 - 1,
          1 - ((event.clientY - box.top) / box.height) * 2,
        ),
        cam,
      );
      const pick = raycaster.intersectObjects(
        group.children.filter((object) => object.userData.joint),
      )[0];
      if (pick) frames.current.onJoint(pick.object.userData.joint);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    const observer = new ResizeObserver(resize);
    observer.observe(canvasHost);
    const themeObserver = new MutationObserver(() => {
      const [background, axisColor, lineColor, referenceColor, attemptColor] =
        palette();
      scene.background = new THREE.Color(background);
      colors[0] = referenceColor;
      colors[1] = attemptColor;
      axisColors = axisPalette();
      axes.setColors(...axisColors);
      scene.remove(grid);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      grid = new THREE.GridHelper(10, 20, axisColor, lineColor);
      grid.position.y = -2;
      scene.add(grid);
      draw();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    cam.position.set(2, 1, 5);
    controls.update();
    resize();
    return () => {
      observer.disconnect();
      themeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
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
  }, [face, overlap, depthJoints, selectedJoint]);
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
    <section
      className="surface three-comparison"
      aria-label="三维姿态与表情对比"
      data-expanded={expanded}
    >
      <div className="section-head three-heading">
        <div>
          <h2>三维对比</h2>
          <p>
            {live
              ? smoothing
                ? "与实时检测同步 · 稳定显示已开启"
                : "原始显示 · 角度与系数保留原始值"
              : "与视频回放同步 · 单目关键点估计"}
          </p>
        </div>
        {!error && (
          <Button
            aria-pressed={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            {expanded ? "还原舞台" : "扩大舞台"}
          </Button>
        )}
      </div>
      <div className="three-toolbar">
        <div className="segmented" role="group" aria-label="三维展示内容">
          <button aria-pressed={!face} onClick={() => setFace(false)}>
            <Box size={15} />
            上肢骨架
          </button>
          <button aria-pressed={face} onClick={() => setFace(true)}>
            <ScanFace size={15} />
            面部点云
          </button>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={overlap}
            onChange={(event) => setOverlap(event.target.checked)}
          />
          重叠对比
        </label>
        {live && (
          <label className="check">
            <input
              type="checkbox"
              checked={smoothing}
              onChange={(event) => setSmoothing(event.target.checked)}
            />
            稳定显示
          </label>
        )}
        <label className="three-view">
          视角
          <select
            value={view}
            onChange={(event) => setView(event.target.value)}
          >
            {["正面", "侧面", "斜视"].map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        <Button
          variant="ghost"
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
          <RotateCcw size={15} />
          复位
        </Button>
      </div>
      {!error && <div className="three-canvas" ref={host} />}
      {error && (
        <p className="three-fallback" role="status">
          当前设备不支持 WebGL，仍可使用二维视频和骨架回放。
        </p>
      )}
      {!reference && !attempt && (
        <p className="three-fallback">
          {live
            ? "等待实时姿态数据。"
            : "此记录没有三维数据，可以重新分析或使用视频回放。"}
        </p>
      )}
      <div className="three-legend">
        <span>
          <i className="role-dot reference" />
          参考
        </span>
        <span>
          <i className="role-dot attempt" />
          模仿
        </span>
        <small>拖动旋转 · 滚轮缩放 · X 红 / Y 绿 / Z 蓝</small>
        {!face && depthJoints?.length ? (
          <small>关节误差 · 绿 小 / 黄 中 / 红 大 / 灰 缺失</small>
        ) : null}
      </div>
      {!face && (
        <div className="three-angles">
          {[
            [11, 13, 15],
            [12, 14, 16],
          ].map((ids, i) => {
            const a = elbow(reference, ids);
            const b = elbow(attempt, ids);
            return (
              <div key={i}>
                <strong>{i === 0 ? "左肘夹角" : "右肘夹角"}</strong>
                <span className="mono">
                  参考 {a == null ? "—" : a.toFixed(0) + "°"} / 模仿{" "}
                  {b == null ? "—" : b.toFixed(0) + "°"}
                  {" · 差 "}
                  {a == null || b == null
                    ? "—"
                    : Math.abs(a - b).toFixed(0) + "°"}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <div className="expression-section">
        <h3>表情系数对比</h3>
        <div className="expression-grid">
          {names.map((name, i) => (
            <div key={name}>
              <strong>{name}</strong>
              {[reference, attempt].map((frame, index) => {
                const label = index === 0 ? "参考" : "模仿";
                const value = frame?.expressions[i];
                return (
                  <label
                    key={label}
                    className={index === 0 ? "reference" : "attempt"}
                  >
                    {label}
                    {value == null ? (
                      <i className="missing-meter" aria-hidden="true" />
                    ) : (
                      <meter
                        min={0}
                        max={1}
                        value={value}
                        aria-label={name + label}
                      />
                    )}
                    <span className="mono">
                      {value == null ? "—" : value.toFixed(2)}
                    </span>
                  </label>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <details className="three-note">
        <summary>坐标与显示说明</summary>
        <p>
          {face
            ? "面部相对深度独立归一化。"
            : "上肢骨架展示肩、肘、腕，头部小坐标轴表示旋转。"}
          缺失点留空。三维深度由单目模型估计。
        </p>
        {live && (
          <p>
            {smoothing ? "稳定显示过滤三维几何抖动。" : "当前使用原始显示。"}
            角度、系数和分数使用原始值。
          </p>
        )}
      </details>
    </section>
  );
}
