import { useState } from "react";
import {
  ArrowRight,
  Check,
  CircleHelp,
  LoaderCircle,
  Layers3,
  RotateCcw,
  ScanLine,
} from "lucide-react";
import type { useAnalysis } from "../analysis/useAnalysis";
import { jobMode, modes, timelineRowAt } from "../analysis/types";
import { VideoPanel } from "../analysis/VideoPanel";
import { DepthReview, sampleDepth } from "../analysis/DepthReview";
import {
  ReplayControls,
  ReviewInsights,
  ScoreSummary,
} from "../analysis/Results";
import ThreeComparison, { sampleVisual } from "../ThreeComparison";
import { Button, Notice, StatusBadge } from "../ui/Primitives";

export function AnalysisPage({
  state,
  onDelete,
}: {
  state: ReturnType<typeof useAnalysis>;
  onDelete: () => void;
}) {
  const [overlay, setOverlay] = useState(true);
  const [depthViewId, setDepthViewId] = useState<string>();
  const [joint, setJoint] = useState(15);
  const {
    reference,
    attempt,
    mode,
    mirror,
    busy,
    job,
    result,
    error,
    ready,
    position,
  } = state;
  const attemptTime =
    result && state.aligned
      ? (timelineRowAt(result.timeline, position)?.attempt_time ?? position)
      : position;
  const duration = result?.timeline.at(-1)?.reference_time ?? 0;
  const depth = result?.depth;
  const depthView = !!depth && !!job?.id && depthViewId === job.id;
  const depthReference = sampleDepth(depth?.frames.reference, position);
  const depthAttempt = sampleDepth(depth?.frames.attempt, attemptTime);
  const pair =
    depthReference && depthAttempt
      ? depth?.pairs[`${depthReference.index}:${depthAttempt.index}`]
      : undefined;
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{result ? "分析结果" : "双视频分析"}</h1>
          <p>
            {result
              ? "同步查看原始视频、三维姿态与逐帧相似度。"
              : "上传参考与模仿片段，比较动作、表情和节奏。"}
          </p>
        </div>
        {result ? (
          <div className="page-actions">
            {job && <span className="badge badge-neutral">{jobMode(job)}</span>}
            <Button onClick={state.clearResult}>
              <RotateCcw size={16} />
              重新设置挑战
            </Button>
          </div>
        ) : (
          job && <StatusBadge status={job.status} />
        )}
      </div>
      {result && (
        <ScoreSummary result={result} id={job?.id} onDelete={onDelete} />
      )}
      <div
        className={result ? "analysis-layout result-layout" : "analysis-layout"}
      >
        <section
          className="media-workspace"
          aria-label={result ? "同步视频回放" : "视频输入"}
        >
          {result && (
            <div className="section-title">
              <h2>同步视频回放</h2>
              {depth && (
                <Button
                  variant={depthView ? "primary" : "outline"}
                  aria-pressed={depthView}
                  onClick={() =>
                    setDepthViewId(depthView ? undefined : job?.id)
                  }
                >
                  <Layers3 size={16} /> 深度图
                </Button>
              )}
            </div>
          )}
          <div className="video-grid">
            <VideoPanel
              role="reference"
              file={reference}
              source={result?.videos.reference}
              busy={busy}
              videoRef={state.refVideo}
              onFile={(file) => state.changeFile("reference", file)}
              replay={!!result}
              landmarks={overlay ? result?.landmarks.reference : undefined}
              time={position}
              onEnded={state.stopPlayback}
              depth={depthView}
              depthFrame={depthReference?.frame}
            />
            <VideoPanel
              role="attempt"
              file={attempt}
              source={result?.videos.attempt}
              busy={busy}
              videoRef={state.userVideo}
              onFile={(file) => state.changeFile("attempt", file)}
              replay={!!result}
              landmarks={overlay ? result?.landmarks.attempt : undefined}
              time={attemptTime}
              onEnded={state.stopPlayback}
              depth={depthView}
              depthFrame={depthAttempt?.frame}
            />
          </div>
          {depthView && (
            <div className="depth-legend">
              <span>
                远 <i aria-hidden="true" /> 近
              </span>
              <small>单目相对深度 · 同一张图内的颜色表示远近</small>
            </div>
          )}
          {result && (
            <ReplayControls
              playing={state.playing}
              aligned={state.aligned}
              overlay={overlay}
              showOverlay={!depthView}
              position={position}
              duration={duration}
              onToggle={state.togglePlayback}
              onAlignment={state.setAlignment}
              onOverlay={setOverlay}
              onSeek={state.seek}
            />
          )}
          {busy && (
            <div
              className="surface analysis-progress"
              role="status"
              aria-live="polite"
            >
              <div>
                <LoaderCircle className="spinner" size={18} />
                <strong>{job?.stage ?? "正在上传两段视频…"}</strong>
                {job?.progress != null && (
                  <span className="mono">
                    {Math.round(job.progress * 100)}%
                  </span>
                )}
              </div>
              <progress
                aria-label="视频分析进度"
                max={1}
                value={job?.progress}
              />
            </div>
          )}
          {error && (
            <Notice>
              <strong>暂时无法完成分析</strong>
              <p>{error}</p>
            </Notice>
          )}
        </section>
        {!result && (
          <aside className="surface analysis-settings" aria-label="分析设置">
            <div className="section-head">
              <div>
                <h2>分析设置</h2>
                <p>选择要比较的内容</p>
              </div>
              <ScanLine size={20} />
            </div>
            <div className="mode-list" role="group" aria-label="分析模式">
              {modes.map(({ id, label, hint, icon: Icon }) => (
                <button
                  key={id}
                  className="mode"
                  aria-pressed={mode === id}
                  disabled={busy}
                  onClick={() => state.setMode(id)}
                >
                  <Icon size={19} />
                  <span>
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </span>
                  <i>{mode === id && <Check size={13} />}</i>
                </button>
              ))}
            </div>
            <label className="check mirror">
              <input
                type="checkbox"
                checked={mirror}
                disabled={busy}
                onChange={(event) => state.setMirror(event.target.checked)}
              />
              <span>
                <strong>镜像跟练</strong>
                <small>交换左右后比较</small>
              </span>
            </label>
            {mode !== "face" && (
              <label className="check mirror">
                <input
                  type="checkbox"
                  checked={state.depthEnabled}
                  disabled={busy}
                  onChange={(event) =>
                    state.setDepthEnabled(event.target.checked)
                  }
                />
                <span>
                  <strong>启用深度辅助</strong>
                  <small>对比相对远近并生成实验动作分</small>
                </span>
              </label>
            )}
            <div className="analysis-submit">
              <Button
                variant="primary"
                disabled={busy || !reference || !attempt || ready !== true}
                onClick={() => void state.submit()}
              >
                {busy ? "正在分析…" : "开始模仿评分"}
                <ArrowRight size={17} />
              </Button>
              <small>
                {!reference || !attempt
                  ? "选择两段视频后开始"
                  : ready === false
                    ? "模型未就绪，请先准备模型"
                    : null}
              </small>
            </div>
            <details className="capture-tips">
              <summary>
                <CircleHelp size={16} />
                拍摄要求
              </summary>
              <p>
                单人、正面、固定机位。动作模式请拍清双肩、双肘与双腕，综合模式还要拍清脸部。
              </p>
            </details>
          </aside>
        )}
      </div>
      {result && (
        <>
          <ThreeComparison
            reference={sampleVisual(result.visualization?.reference, position)}
            attempt={sampleVisual(result.visualization?.attempt, attemptTime)}
            depthJoints={pair?.joints}
            selectedJoint={depth ? joint : undefined}
            onJoint={depth ? setJoint : undefined}
          />
          {depth && (
            <DepthReview
              result={depth}
              pair={pair}
              selected={joint}
              onSelect={setJoint}
            />
          )}
          <ReviewInsights
            result={result}
            position={position}
            onSeek={state.seek}
          />
        </>
      )}
    </>
  );
}
