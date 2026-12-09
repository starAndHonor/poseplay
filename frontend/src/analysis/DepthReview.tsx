import { Layers3 } from "lucide-react";
import type { VideoRole } from "./types";

export type DepthFrame = {
  timestamp: number;
  image: string | null;
  status: string;
  reason?: string;
};

export type DepthJoint = {
  id: number;
  reference: number | null;
  attempt: number | null;
  error: number | null;
  valid: boolean;
  reason: string | null;
  suggestion: string | null;
};

export type DepthPair = {
  score: number | null;
  joints: DepthJoint[];
  feedback: string[];
};

type Performance = {
  device?: string;
  frames: number;
  median_ms: number | null;
  p95_ms: number | null;
  elapsed_seconds: number;
};

export type DepthResult = {
  status: "available" | "unavailable";
  reason: string | null;
  body: number;
  score: number | null;
  fused: number;
  coverage: number;
  effective_weight: number;
  performance: Partial<Record<VideoRole, Performance>>;
  frames: Partial<Record<VideoRole, DepthFrame[]>>;
  pairs: Record<string, DepthPair>;
};

export const jointNames: Record<number, string> = {
  11: "左肩",
  12: "右肩",
  13: "左肘",
  14: "右肘",
  15: "左手腕",
  16: "右手腕",
};

export function depthTone(error: number | null | undefined) {
  if (error == null) return "missing";
  if (error >= 0.25) return "large";
  if (error >= 0.1) return "moderate";
  return "small";
}

export function sampleDepth(frames: DepthFrame[] | undefined, time: number) {
  if (!frames?.length) return undefined;
  let left = 0;
  let right = frames.length;
  while (left + 1 < right) {
    const middle = Math.floor((left + right) / 2);
    if (frames[middle].timestamp <= time) left = middle;
    else right = middle;
  }
  return { index: left, frame: frames[left] };
}

const number = (value: number | null | undefined, digits = 1) =>
  value == null ? "—" : value.toFixed(digits);

export function DepthReview({
  result,
  pair,
  selected,
  onSelect,
}: {
  result: DepthResult;
  pair?: DepthPair;
  selected: number;
  onSelect: (joint: number) => void;
}) {
  const current = pair?.joints.find((joint) => joint.id === selected);
  const metrics = [
    ["原始动作分", number(result.body)],
    ["深度相似度", number(result.score)],
    ["实验融合动作分", number(result.fused)],
    ["配对深度覆盖率", (result.coverage * 100).toFixed(0) + "%"],
    ["实际融合权重", (result.effective_weight * 100).toFixed(1) + "%"],
  ];
  return (
    <section className="surface depth-review" aria-label="深度分析">
      <div className="section-head">
        <div>
          <h2>深度分析</h2>
          <p>{result.reason ?? "Depth Anything V2 Small · 单目相对深度"}</p>
        </div>
        <span className="badge badge-neutral">
          <Layers3 size={15} />{" "}
          {result.status === "available" ? "可用" : "深度评分不可用"}
        </span>
      </div>
      <dl className="depth-metrics">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="mono">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="depth-performance">
        {(["reference", "attempt"] as const).map((role) => {
          const perf = result.performance[role];
          return perf?.median_ms == null ? null : (
            <span key={role}>
              {role === "reference" ? "参考" : "模仿"} ·{" "}
              {perf.device?.toUpperCase()} · 单帧中位数 {perf.median_ms} ms ·
              P95 {perf.p95_ms} ms
            </span>
          );
        })}
      </p>
      <div className="depth-detail">
        <h3>当前帧关节深度</h3>
        <div className="depth-joints" role="group" aria-label="选择深度关节">
          {Object.entries(jointNames).map(([key, name]) => {
            const id = Number(key);
            const joint = pair?.joints.find((item) => item.id === id);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={selected === id}
                data-tone={depthTone(joint?.error)}
                onClick={() => onSelect(id)}
              >
                <span>{name}</span>
                <strong className="mono">{number(joint?.error, 2)}</strong>
              </button>
            );
          })}
        </div>
        <dl
          className="depth-values"
          aria-label={jointNames[selected] + "深度详情"}
        >
          <div>
            <dt>参考相对深度</dt>
            <dd>{number(current?.reference, 3)}</dd>
          </div>
          <div>
            <dt>模仿相对深度</dt>
            <dd>{number(current?.attempt, 3)}</dd>
          </div>
          <div>
            <dt>绝对误差</dt>
            <dd>{number(current?.error, 3)}</dd>
          </div>
          <div>
            <dt>数据状态</dt>
            <dd>{current?.valid ? "有效" : "缺失"}</dd>
          </div>
        </dl>
        <p>
          {current?.suggestion ??
            current?.reason ??
            (current?.valid
              ? "这对关节暂无可靠的方向调整提示。"
              : "当前时刻缺少可配对的深度数据。")}
        </p>
        {pair?.feedback.length ? (
          <ul>
            {pair.feedback.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
