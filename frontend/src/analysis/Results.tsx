import { useState, type PointerEvent } from "react";
import {
  Activity,
  ArrowUpRight,
  Download,
  Eye,
  Layers,
  Pause,
  Play,
  RotateCcw,
  ScanFace,
  Target,
  Timer,
  Trash2,
} from "lucide-react";
import { Button } from "../ui/Primitives";
import {
  scoreLabels,
  timelineRowAt,
  type Result,
  type TimelinePoint,
} from "./types";

const scoreIcons: Record<string, typeof Activity> = {
  body: Activity,
  expression: ScanFace,
  head: Eye,
  timing: Timer,
};

export function ScoreSummary({
  result,
  id,
  onDelete,
}: {
  result: Result;
  id?: string;
  onDelete: () => void;
}) {
  const total = result.scores.total;
  const rank =
    total >= 90
      ? "S"
      : total >= 80
        ? "A"
        : total >= 70
          ? "B"
          : total >= 60
            ? "C"
            : "继续练习";
  return (
    <section className="surface score-summary" aria-labelledby="results-title">
      <div className="overall-score">
        <span>
          <Target size={17} />
          综合相似度
        </span>
        <h2 id="results-title">你的模仿成绩</h2>
        <div className="score-number mono">
          {total.toFixed(1)}
          <small> / 100</small>
        </div>
        <span className="score-rank">
          等级 <strong>{rank}</strong>
        </span>
        <meter min={0} max={100} value={total} aria-label="综合得分" />
      </div>
      <div className="score-breakdown">
        <div className="score-metrics">
          {Object.entries(result.scores)
            .filter(([key]) => key !== "total")
            .map(([key, value]) => {
              const Icon = scoreIcons[key] ?? Activity;
              return (
                <div className="score-metric" key={key}>
                  <span>
                    <Icon size={16} />
                    {scoreLabels[key] ?? key}
                  </span>
                  <strong className="mono">{value.toFixed(1)}</strong>
                  <meter
                    min={0}
                    max={100}
                    value={value}
                    aria-label={scoreLabels[key] ?? key}
                  />
                </div>
              );
            })}
        </div>
        <div className="coverage">
          <strong>有效检测覆盖率</strong>
          {Object.entries(result.quality).map(([key, value]) => (
            <span key={key}>
              {key === "body" ? "人体" : "面部"}
              <span className="mono">
                参考 {Math.round(value.reference * 100)}% / 模仿{" "}
                {Math.round(value.attempt * 100)}%
              </span>
            </span>
          ))}
        </div>
      </div>
      <div className="summary-actions">
        {id && (
          <a
            className="button button-outline"
            href={"/api/results/" + id}
            download="poseplay-result.json"
          >
            <Download size={16} />
            下载分析数据
          </a>
        )}
        <Button variant="ghost" onClick={onDelete}>
          <Trash2 size={16} />
          清理本次视频
        </Button>
      </div>
    </section>
  );
}

export function ReplayControls({
  playing,
  aligned,
  overlay,
  showOverlay = true,
  position,
  duration,
  onToggle,
  onAlignment,
  onOverlay,
  onSeek,
}: {
  playing: boolean;
  aligned: boolean;
  overlay: boolean;
  showOverlay?: boolean;
  position: number;
  duration: number;
  onToggle: () => void;
  onAlignment: (value: boolean) => void;
  onOverlay: (value: boolean) => void;
  onSeek: (time: number) => void;
}) {
  return (
    <div className="replay-controls">
      <div className="playback">
        <Button
          variant="primary"
          className="icon-button"
          aria-label={playing ? "暂停回放" : "播放回放"}
          onClick={onToggle}
        >
          {playing ? <Pause size={17} /> : <Play size={17} />}
        </Button>
        <Button
          variant="ghost"
          className="icon-button"
          aria-label="从头播放"
          onClick={() => onSeek(0)}
        >
          <RotateCcw size={17} />
        </Button>
        <input
          aria-label="回放进度"
          type="range"
          min={0}
          max={duration}
          step={0.01}
          value={Math.min(position, duration)}
          onChange={(event) => onSeek(Number(event.target.value))}
        />
        <span className="mono playback-time">
          {position.toFixed(1)} / {duration.toFixed(1)} 秒
        </span>
      </div>
      <div className="replay-options">
        <label className="check">
          <input
            type="checkbox"
            checked={aligned}
            onChange={(event) => onAlignment(event.target.checked)}
          />
          按动作对齐
        </label>
        {showOverlay && (
          <label className="check">
            <input
              type="checkbox"
              checked={overlay}
              onChange={(event) => onOverlay(event.target.checked)}
            />
            显示骨架叠加
          </label>
        )}
      </div>
    </div>
  );
}

function TimelineChart({
  timeline,
  position,
  onSeek,
}: {
  timeline: TimelinePoint[];
  position: number;
  onSeek: (time: number) => void;
}) {
  const [hovered, setHovered] = useState<TimelinePoint>();
  const end = timeline.at(-1)?.reference_time ?? 0;
  const active = timelineRowAt(timeline, position);
  const current = hovered ?? active;
  if (!end || !current) return null;
  const coordinates = (point: TimelinePoint) => [
    (100 * point.reference_time) / end,
    100 - point.score,
  ];
  const series = timeline
    .map((point) => coordinates(point).join(","))
    .join(" ");
  const [x, y] = coordinates(current);
  function inspect(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return timelineRowAt(
      timeline,
      Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * end,
    );
  }
  return (
    <section className="surface timeline-card" aria-label="相似度曲线">
      <div className="section-head">
        <div>
          <h2>相似度曲线</h2>
          <p>选择曲线上的时刻，跳到对应视频帧。</p>
        </div>
        <span className="chart-legend">
          <i />
          逐帧相似度
        </span>
      </div>
      <div className="chart-area">
        <div className="chart-axis mono" aria-hidden="true">
          {[100, 75, 50, 25, 0].map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <div
          className="chart-plot"
          onPointerMove={(event) => setHovered(inspect(event))}
          onPointerLeave={() => setHovered(undefined)}
          onPointerUp={(event) => {
            const point = inspect(event);
            if (point) onSeek(point.reference_time);
          }}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {[0, 25, 50, 75, 100].map((axis) => (
              <line
                key={axis}
                x1={0}
                x2={100}
                y1={axis}
                y2={axis}
                className="chart-gridline"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <polygon
              points={"0,100 " + series + " 100,100"}
              className="chart-fill"
            />
            <polyline
              points={series}
              className="chart-line"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={x}
              x2={x}
              y1={0}
              y2={100}
              className="chart-cursor"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span
            className="chart-dot"
            aria-hidden="true"
            style={{ left: x + "%", top: y + "%" }}
          />
          {hovered && (
            <span
              className="chart-tooltip mono"
              aria-hidden="true"
              style={{ left: Math.min(80, Math.max(18, x)) + "%" }}
            >
              {hovered.reference_time.toFixed(1)} 秒 ·{" "}
              {hovered.score.toFixed(1)} 分
            </span>
          )}
        </div>
        <div className="chart-ticks mono" aria-hidden="true">
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
            <span key={fraction}>{(fraction * end).toFixed(1)} 秒</span>
          ))}
        </div>
      </div>
      <div className="chart-caption">
        <span>
          当前 {current.reference_time.toFixed(1)} 秒 ·{" "}
          {current.score.toFixed(1)} 分
        </span>
        <span>不含节奏与完成度扣分</span>
      </div>
    </section>
  );
}

export function ReviewInsights({
  result,
  position,
  onSeek,
}: {
  result: Result;
  position: number;
  onSeek: (time: number) => void;
}) {
  return (
    <>
      <div className="insight-grid">
        <TimelineChart
          timeline={result.timeline}
          position={position}
          onSeek={onSeek}
        />
        <section className="surface highlight-card">
          <div className="section-head">
            <div>
              <h2>关键片段</h2>
              <p>点击回看片段与动作差异</p>
            </div>
            <Layers size={19} />
          </div>
          {result.feedback.map((item) => (
            <button
              className="feedback-row"
              key={item.time}
              onClick={() => onSeek(item.time)}
            >
              <span className="mono">{item.time.toFixed(1)} 秒</span>
              <span>{item.message}</span>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </section>
      </div>
      <details className="surface result-notes">
        <summary>
          评分说明{" "}
          <span className="mono">
            {result.elapsed_seconds.toFixed(1)} 秒完成分析
          </span>
        </summary>
        {result.notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </details>
    </>
  );
}
