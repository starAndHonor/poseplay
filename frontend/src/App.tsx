import { useState, useRef, useEffect, type RefObject } from "react";
import {
  Activity,
  ArrowUpRight,
  Upload,
  Check,
  Play,
  Pause,
  RotateCcw,
  Download,
  AlertCircle,
  ChevronRight,
  ScanFace,
  Layers,
  Trash2,
  Camera,
  Video,
  History,
  HelpCircle,
  ShieldCheck,
  Target,
  ArrowRight,
} from "lucide-react";

import LiveChallenge from "./LiveChallenge";
import ThreeComparison, {
  sampleVisual,
  type VisualSequence,
} from "./ThreeComparison";

type Mode = "body" | "face" | "combined";
type Point = number[] | null;
type Result = {
  visualization?: Record<string, VisualSequence>;
  scores: Record<string, number>;
  timeline: { reference_time: number; attempt_time: number; score: number }[];
  feedback: { time: number; message: string }[];
  quality: Record<string, { reference: number; attempt: number }>;
  notes: string[];
  elapsed_seconds: number;
  videos: Record<string, string>;
  landmarks: Record<string, { times: number[]; image: Point[][] }>;
  scoring_version: string;
};
type Job = {
  id: string;
  status: string;
  stage: string;
  progress: number;
  error?: string;
  created_at?: number;
  mode?: Mode;
  kind?: string;
};
const modes: {
  id: Mode;
  label: string;
  hint: string;
  icon: typeof Activity;
}[] = [
  {
    id: "combined",
    label: "动作 + 表情",
    hint: "上半身与面部同时清晰",
    icon: Layers,
  },
  { id: "body", label: "动作挑战", hint: "比较上半身三维姿态", icon: Activity },
  { id: "face", label: "表情挑战", hint: "微笑、张嘴、抬眉", icon: ScanFace },
];
const bones = [
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 12],
];
async function api(path: string, opts?: RequestInit) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    let message = "请求失败，请重试。";
    try {
      const j = await r.json();
      message =
        typeof j.detail === "string" ? j.detail : "请检查文件和分析模式。";
    } catch {}
    throw new Error(message);
  }
  return r.json();
}

function VideoPanel({
  label,
  step,
  file,
  onFile,
  source,
  busy,
  videoRef,
  landmarks,
  color,
  onEnded,
}: {
  label: string;
  step: string;
  file: File | null;
  onFile: (f: File | null) => void;
  source?: string;
  busy: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  landmarks?: Result["landmarks"][string];
  color: string;
  onEnded: () => void;
}) {
  const [local, setLocal] = useState("");
  const [time, setTime] = useState(0);
  const [loaded, setLoaded] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!file) {
      setLocal("");
      return;
    }
    const u = URL.createObjectURL(file);
    setLocal(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  useEffect(() => {
    const el = canvas.current;
    const video = videoRef.current;
    if (!el || !video || !landmarks) return;
    const ctx = el.getContext("2d")!;
    el.width = video.videoWidth || 960;
    el.height = video.videoHeight || 540;
    ctx.clearRect(0, 0, el.width, el.height);
    let i = 0;
    while (i < landmarks.times.length - 1 && landmarks.times[i + 1] <= time)
      i++;
    const points = landmarks.image[i];
    if (!points) return;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 4;
    for (const [a, b] of bones) {
      if (points[a] && points[b]) {
        ctx.beginPath();
        ctx.moveTo(points[a]![0] * el.width, points[a]![1] * el.height);
        ctx.lineTo(points[b]![0] * el.width, points[b]![1] * el.height);
        ctx.stroke();
      }
    }
    for (const j of [11, 12, 13, 14, 15, 16]) {
      const p = points[j];
      if (p) {
        ctx.beginPath();
        ctx.arc(p[0] * el.width, p[1] * el.height, 5, 0, 7);
        ctx.fill();
      }
    }
  }, [time, landmarks, color, videoRef, loaded]);
  return (
    <article className="video-panel">
      <div className="panel-head">
        <span>
          <i style={{ background: color }} />
          {label}
        </span>
        <span className="mono">{step}</span>
      </div>
      <div
        className={"viewport " + (local || source ? "has-video" : "")}
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy && e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
        }}
      >
        {local || source ? (
          <>
            <video
              ref={videoRef}
              src={source || local}
              controls={!landmarks}
              onEnded={onEnded}
              onLoadedMetadata={() => setLoaded((v) => v + 1)}
              playsInline
              onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            />
            <canvas ref={canvas} aria-hidden="true" />
          </>
        ) : (
          <label
            className="empty-video upload-preview"
            htmlFor={`upload-${step.replace(/[^a-zA-Z0-9]/g, "")}`}
          >
            <span className="upload-symbol">
              <Video size={30} strokeWidth={1.4} />
              <Upload size={15} />
            </span>
            <strong>拖入{label}，或点击上传</strong>
            <span>MP4 / WebM / MOV · 3–15 秒</span>
          </label>
        )}
      </div>
      <div className="file-row">
        <div>
          <strong>
            {file?.name || (source ? "已保存视频" : "尚未选择视频")}
          </strong>
          <span>
            {file
              ? `${(file.size / 1024 / 1024).toFixed(1)} MB`
              : "单个文件不超过 100 MB"}
          </span>
        </div>
        <label className={"file-button " + (busy ? "disabled" : "")}>
          <input
            id={`upload-${step.replace(/[^a-zA-Z0-9]/g, "")}`}
            aria-label={`上传${label}`}
            type="file"
            accept="video/*"
            disabled={busy}
            onChange={(e) => onFile(e.target.files?.[0] || null)}
          />
          {file ? "更换视频" : "选择视频"}
          <ArrowUpRight size={15} />
        </label>
      </div>
    </article>
  );
}

export default function App() {
  const [reference, setReference] = useState<File | null>(null),
    [attempt, setAttempt] = useState<File | null>(null);
  const [mode, setMode] = useState<Mode>("combined"),
    [mirror, setMirror] = useState(false),
    [busy, setBusy] = useState(false),
    [job, setJob] = useState<Job | null>(null),
    [result, setResult] = useState<Result | null>(null),
    [error, setError] = useState(""),
    [ready, setReady] = useState<boolean | null>(null);
  const [experience, setExperience] = useState<"upload" | "live">("upload");
  const [showAllHistory, setShowAllHistory] = useState(false);
  const helpRef = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState<Job[]>([]);
  const [playing, setPlaying] = useState(false),
    [aligned, setAligned] = useState(true),
    [position, setPosition] = useState(0);
  const refVideo = useRef<HTMLVideoElement>(null),
    userVideo = useRef<HTMLVideoElement>(null),
    timer = useRef<number | undefined>(undefined);
  async function refreshHistory() {
    try {
      setHistory(await api("/api/jobs"));
    } catch {}
  }
  useEffect(() => {
    refreshHistory();
    api("/api/health")
      .then((j) => setReady(j.models_ready))
      .catch(() => setReady(false));
    return () => clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (!playing || !result) return;
    const tick = () => {
      const r = refVideo.current,
        a = userVideo.current;
      if (r && a) {
        setPosition(r.currentTime);
        if (aligned) {
          let row = result.timeline[0];
          for (const v of result.timeline) {
            if (v.reference_time > r.currentTime) break;
            row = v;
          }
          if (Math.abs(a.currentTime - row.attempt_time) > 0.12)
            a.currentTime = row.attempt_time;
        } else if (Math.abs(a.currentTime - r.currentTime) > 0.15)
          a.currentTime = r.currentTime;
        if (r.ended) {
          a.pause();
          setPlaying(false);
        }
      }
    };
    const id = setInterval(tick, 80);
    return () => clearInterval(id);
  }, [playing, result, aligned]);
  function changed(setter: (f: File | null) => void, f: File | null) {
    if (f && f.size > 100 * 1024 * 1024) {
      setError("每段视频不能超过 100 MB。");
      return;
    }
    setter(f);
    setResult(null);
    setJob(null);
    setError("");
    setPlaying(false);
  }
  async function submit(recorded?: File) {
    const player = recorded || attempt;
    if (!reference || !player) return;
    refVideo.current?.pause();
    userVideo.current?.pause();
    setPlaying(false);
    setBusy(true);
    setError("");
    setResult(null);
    setJob(null);
    try {
      const form = new FormData();
      form.append("reference", reference);
      form.append("attempt", player);
      form.append("mode", mode);
      form.append("mirror", String(mirror));
      const j = await api("/api/compare", { method: "POST", body: form });
      setJob({
        id: j.id,
        status: "queued",
        stage: "上传完成，等待分析",
        progress: 0,
      });
      const poll = async () => {
        try {
          const s: Job = await api("/api/jobs/" + j.id);
          setJob(s);
          if (s.status === "completed") {
            setResult(await api("/api/results/" + j.id));
            setBusy(false);
            setPosition(0);
            refreshHistory();
          } else if (
            ["failed", "rejected", "interrupted", "cancelled"].includes(
              s.status,
            )
          ) {
            setError(s.error || "分析未完成。");
            setBusy(false);
            refreshHistory();
          } else timer.current = window.setTimeout(poll, 900);
        } catch (e) {
          setError((e as Error).message);
          setBusy(false);
        }
      };
      await poll();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  function seek(t: number) {
    setPosition(t);
    if (refVideo.current) refVideo.current.currentTime = t;
    if (userVideo.current) {
      const row = result?.timeline.reduce((best, v) =>
        v.reference_time <= t ? v : best,
      );
      userVideo.current.currentTime = aligned && row ? row.attempt_time : t;
    }
  }
  async function toggle() {
    if (playing) {
      refVideo.current?.pause();
      userVideo.current?.pause();
      setPlaying(false);
    } else {
      try {
        await Promise.all([
          refVideo.current?.play(),
          userVideo.current?.play(),
        ]);
        setPlaying(true);
      } catch {
        setError(
          "视频格式无法在浏览器回放，请转换为 H.264 MP4；分析数据仍可下载。",
        );
      }
    }
  }
  async function clear() {
    if (!job) return;
    try {
      await api("/api/jobs/" + job.id, { method: "DELETE" });
      stopPlayback();
      setJob(null);
      setResult(null);
      setReference(null);
      setAttempt(null);
      setError("");
      refreshHistory();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function stopPlayback() {
    refVideo.current?.pause();
    userVideo.current?.pause();
    setPlaying(false);
  }
  async function openHistory(j: Job) {
    if (busy) return;
    try {
      stopPlayback();
      setReference(null);
      setAttempt(null);
      setResult(await api("/api/results/" + j.id));
      setExperience("upload");
      setJob(j);
      setPosition(0);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function removeHistory(j: Job) {
    if (busy) return;
    try {
      await api("/api/jobs/" + j.id, { method: "DELETE" });
      if (job?.id === j.id) {
        stopPlayback();
        setJob(null);
        setResult(null);
        setReference(null);
        setAttempt(null);
        setError("");
      }
      refreshHistory();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const total = result?.scores.total || 0;
  const labels: Record<string, string> = {
    total: "综合得分",
    body: "动作姿态",
    expression: "表情相似",
    head: "头部朝向",
    timing: "节奏表现",
  };
  return (
    <>
      <a className="skip-link" href="#workbench">
        跳到工作台
      </a>
      <aside className="app-nav" aria-label="主导航">
        <a className="nav-emblem" href="/" aria-label="PosePlay 首页">
          <Activity size={29} />
        </a>
        <span className="rail-divider" />
        <button
          aria-label="进入视频分析"
          aria-pressed={experience === "upload"}
          disabled={busy}
          onClick={() => {
            stopPlayback();
            setExperience("upload");
            refreshHistory();
          }}
        >
          <Video size={22} />
          <span>分析</span>
        </button>
        <button
          aria-label="进入实时跟练"
          aria-pressed={experience === "live"}
          disabled={busy}
          onClick={() => {
            stopPlayback();
            setExperience("live");
          }}
        >
          <Camera size={22} />
          <span>跟练</span>
        </button>
        <a className="rail-history" href="#history">
          <History size={22} />
          <span>记录</span>
        </a>
        <button
          className="rail-help"
          aria-label="打开拍摄指南"
          onClick={() => helpRef.current?.showModal()}
        >
          <HelpCircle size={22} />
          <span>指南</span>
        </button>
        <span className="rail-bottom">
          LOCAL
          <br />
          STUDIO
        </span>
      </aside>
      <header>
        <a href="/" className="brand">
          <Activity size={25} />
          <span>
            PosePlay<span className="brand-dot">.</span>
          </span>
        </a>
        <span className="header-label">你的动作与表情练习室</span>
        <span className="model-status">
          <i className={ready ? "online" : ""} />
          {ready === null
            ? "检查模型"
            : ready
              ? "本地模型已就绪"
              : "模型未就绪"}
        </span>
      </header>
      <main id="workbench">
        <div className="page-breadcrumb">
          <span>练习工作台</span>
          <ChevronRight size={13} />
          <strong>
            {result && experience === "upload"
              ? "挑战结果"
              : experience === "live"
                ? "实时跟练"
                : "视频分析"}
          </strong>
          <button onClick={() => helpRef.current?.showModal()}>
            <HelpCircle size={15} />
            拍摄指南
          </button>
        </div>
        <div className="title-row">
          <div>
            <div className="eyebrow">POSEPLAY PRACTICE STUDIO</div>
            <h1>
              {result && experience === "upload"
                ? "看看这次，模仿得有多像。"
                : experience === "live"
                  ? "跟上动作，捕捉每个表情。"
                  : "动作与表情，一起练到位。"}
            </h1>
            <p>
              {experience === "live"
                ? "上传参考视频，开启摄像头，边模仿边看评分。"
                : "上传参考与模仿视频，比较动作、表情和节奏。"}
            </p>
          </div>
          <div className="privacy-badge">
            <ShieldCheck size={18} />
            <span>
              仅在本机处理<small>视频不上传云端</small>
            </span>
          </div>
        </div>
        <div className="steps" aria-label="分析步骤">
          {(experience === "live"
            ? ["上传参考视频", "摄像头实时跟练", "查看最终评分"]
            : ["选择两段视频", "提取动作与表情", "查看模仿评分"]
          ).map((s, i) => (
            <div
              key={s}
              className={result || i === 0 || (busy && i === 1) ? "active" : ""}
            >
              <span>
                {result || (busy && i === 0) ? (
                  <Check size={14} />
                ) : (
                  String(i + 1).padStart(2, "0")
                )}
              </span>
              {s}
              {i < 2 && <ChevronRight size={15} />}
            </div>
          ))}
        </div>
        <div className="experience-tabs" role="group" aria-label="挑战方式">
          <button
            disabled={busy}
            aria-pressed={experience === "upload"}
            onClick={() => {
              stopPlayback();
              setExperience("upload");
              refreshHistory();
            }}
          >
            <Video size={17} />
            上传两段视频
          </button>
          <button
            disabled={busy}
            aria-pressed={experience === "live"}
            onClick={() => {
              stopPlayback();
              setExperience("live");
            }}
          >
            <Camera size={17} />
            摄像头实时跟练
          </button>
        </div>
        {experience === "live" && (
          <LiveChallenge
            reference={reference}
            mode={mode}
            mirror={mirror}
            onReference={(f) => changed(setReference, f)}
            onMode={setMode}
            onMirror={setMirror}
            onFinished={(file) => {
              setAttempt(file);
              setExperience("upload");
              submit(file);
            }}
          />
        )}
        {experience === "upload" && (
          <div className="workspace">
            <section className="videos" aria-label="视频输入">
              <div className="video-grid">
                <VideoPanel
                  label="参考视频"
                  step="REFERENCE / 01"
                  file={reference}
                  onFile={(f) => changed(setReference, f)}
                  source={result?.videos.reference}
                  busy={busy}
                  videoRef={refVideo}
                  onEnded={stopPlayback}
                  landmarks={result?.landmarks.reference}
                  color="#6b8fda"
                />
                <VideoPanel
                  label="模仿视频"
                  step="YOUR TAKE / 02"
                  file={attempt}
                  onFile={(f) => changed(setAttempt, f)}
                  source={result?.videos.attempt}
                  busy={busy}
                  videoRef={userVideo}
                  onEnded={stopPlayback}
                  landmarks={result?.landmarks.attempt}
                  color="#bfdb67"
                />
              </div>
              <div className="capture-note">
                <AlertCircle size={16} />
                <span>
                  单人、固定正面机位。综合模式请确保上半身、双手与面部清晰入镜。
                </span>
              </div>
              {result && (
                <section className="replay">
                  <div className="section-heading">
                    <h2>对照回放</h2>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={aligned}
                        onChange={(e) => setAligned(e.target.checked)}
                      />
                      按动作对齐
                    </label>
                  </div>
                  <div className="playback">
                    <button
                      aria-label={playing ? "暂停回放" : "播放回放"}
                      className="icon-button"
                      onClick={toggle}
                    >
                      {playing ? <Pause size={18} /> : <Play size={18} />}
                    </button>
                    <button
                      aria-label="从头播放"
                      className="icon-button"
                      onClick={() => seek(0)}
                    >
                      <RotateCcw size={17} />
                    </button>
                    <input
                      aria-label="回放进度"
                      type="range"
                      min="0"
                      max={result.timeline.at(-1)?.reference_time || 1}
                      step=".05"
                      value={position}
                      onChange={(e) => seek(Number(e.target.value))}
                    />
                    <span className="mono">{position.toFixed(1)} s</span>
                  </div>
                  <ThreeComparison
                    reference={sampleVisual(
                      result.visualization?.reference,
                      position,
                    )}
                    attempt={sampleVisual(
                      result.visualization?.attempt,
                      aligned
                        ? (result.timeline.reduce(
                            (best, v) =>
                              v.reference_time <= position ? v : best,
                            result.timeline[0],
                          )?.attempt_time ?? position)
                        : position,
                    )}
                  />
                  <div className="heatmap" aria-label="逐时段姿态相似度">
                    {result.timeline.map((v, i) => (
                      <button
                        key={i}
                        style={{
                          background: `hsl(${v.score},45%,${25 + v.score * 0.15}%)`,
                        }}
                        title={`${v.reference_time}s · ${v.score}分`}
                        aria-label={`跳到 ${v.reference_time} 秒，${v.score} 分`}
                        onClick={() => seek(v.reference_time)}
                      />
                    ))}
                  </div>
                  <small>
                    时间线为对齐后的姿态与表情相似度，不含节奏和完成度扣分。
                  </small>
                </section>
              )}
              {error && (
                <div className="error" role="alert">
                  <AlertCircle size={19} />
                  <div>
                    <strong>暂时无法完成分析</strong>
                    <p>{error}</p>
                  </div>
                </div>
              )}
              {busy && (
                <div className="progress-area" role="status" aria-live="polite">
                  <div>
                    <span>{job?.stage || "正在上传两段视频…"}</span>
                    <span className="mono">
                      {Math.round((job?.progress || 0) * 100)}%
                    </span>
                  </div>
                  <progress
                    aria-label="视频分析进度"
                    max="1"
                    value={job?.progress || 0}
                  />
                  <small>在本地使用预训练模型分析，请保留当前页面。</small>
                </div>
              )}
              {result && (
                <section className="feedback">
                  <div className="section-heading">
                    <h2>下一次，试着这样调整</h2>
                    <span>{result.elapsed_seconds.toFixed(1)} 秒完成分析</span>
                  </div>
                  {result.feedback.map((f, i) => (
                    <button
                      className="feedback-row"
                      key={i}
                      onClick={() => seek(f.time)}
                    >
                      <span className="mono">{f.time.toFixed(1)}s</span>
                      <span>{f.message}</span>
                      <ArrowUpRight size={17} />
                    </button>
                  ))}
                  <div className="notes">
                    {result.notes.map((n) => (
                      <p key={n}>{n}</p>
                    ))}
                  </div>
                </section>
              )}
            </section>
            <aside className="settings">
              <div className="aside-head">
                <h2>{result ? "你的模仿成绩" : "设置挑战"}</h2>
                <span className="mono">{result ? "RESULT" : "CONFIG"}</span>
              </div>
              {result ? (
                <>
                  <div className="total-score">
                    <div
                      className="score-ring"
                      style={{
                        background: `conic-gradient(var(--accent) ${total * 3.6}deg, var(--line) 0deg)`,
                      }}
                    >
                      <div>
                        <span>{total.toFixed(1)}</span>
                        <small>综合评分 / 100</small>
                      </div>
                    </div>
                    <div className="rank-badge">
                      <Target size={14} />
                      {total >= 90
                        ? "S"
                        : total >= 80
                          ? "A"
                          : total >= 70
                            ? "B"
                            : total >= 60
                              ? "C"
                              : "继续练习"}
                    </div>
                  </div>
                  <div className="score-list">
                    {Object.entries(result.scores)
                      .filter(([k]) => k !== "total")
                      .map(([k, v]) => (
                        <div key={k}>
                          <span>{labels[k]}</span>
                          <strong className="mono">{v.toFixed(1)}</strong>
                          <meter
                            aria-label={`${labels[k]} ${v.toFixed(1)} 分`}
                            min="0"
                            max="100"
                            value={v}
                          />
                        </div>
                      ))}
                  </div>
                  <div className="quality">
                    <h3>有效检测覆盖率</h3>
                    {Object.entries(result.quality).map(([k, v]) => (
                      <p key={k}>
                        <span>{k === "body" ? "人体" : "面部"}</span>
                        <span>
                          参考 {Math.round(v.reference * 100)}% / 模仿{" "}
                          {Math.round(v.attempt * 100)}%
                        </span>
                      </p>
                    ))}
                  </div>
                  <a
                    className="secondary-button"
                    href={"/api/results/" + job?.id}
                    download="poseplay-result.json"
                  >
                    <Download size={16} />
                    下载分析数据
                  </a>
                  <button className="secondary-button" onClick={clear}>
                    <Trash2 size={16} />
                    清理本次视频
                  </button>
                </>
              ) : (
                <>
                  <label className="field-label">分析模式</label>
                  <div className="mode-list">
                    {modes.map((m) => (
                      <button
                        key={m.id}
                        disabled={busy}
                        className={"mode " + (mode === m.id ? "selected" : "")}
                        aria-pressed={mode === m.id}
                        onClick={() => setMode(m.id)}
                      >
                        <m.icon size={20} />
                        <span>
                          <strong>{m.label}</strong>
                          <small>{m.hint}</small>
                        </span>
                        <i>{mode === m.id && <Check size={12} />}</i>
                      </button>
                    ))}
                  </div>
                  <label className="check mirror">
                    <input
                      disabled={busy}
                      type="checkbox"
                      checked={mirror}
                      onChange={(e) => setMirror(e.target.checked)}
                    />
                    <span>
                      镜像跟练<small>左右互换后比较，整段视频规则一致</small>
                    </span>
                  </label>
                  <div className="aside-tip">
                    <span className="local-tip-title">
                      <ShieldCheck size={17} />
                      本地分析，放心练习
                    </span>
                    <p>
                      视频只在本机处理。模型估计三维骨架与表情参数，无需 RGBD
                      相机。
                    </p>
                  </div>
                  <button
                    className="primary-button"
                    disabled={busy || !reference || !attempt || ready !== true}
                    onClick={() => submit()}
                  >
                    {busy ? "正在分析…" : "开始模仿评分"}
                    <ArrowUpRight size={18} />
                  </button>
                  <small className="submit-hint">
                    {!reference || !attempt
                      ? "选择两段视频后开始"
                      : ready
                        ? "准备就绪，可以开始分析"
                        : "模型未就绪，请先运行模型准备脚本"}
                  </small>
                </>
              )}
              {result && (
                <button
                  className="primary-button"
                  onClick={() => {
                    setResult(null);
                    setPlaying(false);
                    refVideo.current?.pause();
                    userVideo.current?.pause();
                  }}
                >
                  重新设置挑战
                  <ArrowUpRight size={18} />
                </button>
              )}
            </aside>
          </div>
        )}
        {
          <section className="history" id="history">
            <div className="section-heading">
              <h2>本机分析记录</h2>
              <span>共 {history.length} 条 · 仅保存在本机</span>
            </div>
            {history.length === 0 && (
              <div className="history-empty">
                <History size={27} />
                <strong>还没有练习记录</strong>
                <span>完成一次挑战后，就能在这里回看成绩。</span>
                <a href="#workbench">
                  开始一次练习
                  <ArrowRight size={14} />
                </a>
              </div>
            )}
            {(showAllHistory ? history : history.slice(0, 5)).map((j) => (
              <div className="history-row" key={j.id}>
                <span className="history-icon">
                  {j.kind === "live_reference" ? (
                    <Camera size={18} />
                  ) : (
                    <Video size={18} />
                  )}
                </span>
                <span className="history-name">
                  {j.kind === "live_reference" ? "实时参考" : "模仿挑战"}
                  <small>
                    {j.mode === "body"
                      ? "动作模式"
                      : j.mode === "face"
                        ? "表情模式"
                        : "动作与表情"}
                    {j.created_at
                      ? " · " +
                        new Date(j.created_at * 1000).toLocaleString("zh-CN", {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : ""}
                  </small>
                </span>
                <span className={"history-status status-" + j.status}>
                  {(
                    {
                      completed: "分析完成",
                      rejected: "视频需调整",
                      failed: "分析失败",
                      interrupted: "已中断",
                      processing: "正在分析",
                      ready: "实时参考已准备",
                      queued: "等待分析",
                    } as Record<string, string>
                  )[j.status] || j.status}
                </span>
                <div>
                  {j.status === "completed" && (
                    <button disabled={busy} onClick={() => openHistory(j)}>
                      查看结果
                    </button>
                  )}
                  {!["queued", "processing"].includes(j.status) && (
                    <button disabled={busy} onClick={() => removeHistory(j)}>
                      清理记录
                    </button>
                  )}
                </div>
              </div>
            ))}
            {history.length > 5 && (
              <button
                className="history-more"
                onClick={() => setShowAllHistory((v) => !v)}
              >
                {showAllHistory
                  ? "收起记录"
                  : `查看全部 ${history.length} 条记录`}
                <ChevronRight size={15} />
              </button>
            )}
          </section>
        }
        <dialog
          ref={helpRef}
          className="shooting-guide"
          aria-labelledby="guide-title"
        >
          <button
            className="guide-close"
            onClick={() => helpRef.current?.close()}
            aria-label="关闭拍摄指南"
          >
            ×
          </button>
          <span className="guide-icon">
            <Camera size={28} />
          </span>
          <h2 id="guide-title">拍清楚，才能评得准。</h2>
          <p>开始之前，花几秒调整你的画面。</p>
          <ol>
            <li>
              <strong>保持单人、正面和固定机位</strong>
              <span>参考与模仿尽量使用相近的拍摄角度。</span>
            </li>
            <li>
              <strong>给动作留出空间</strong>
              <span>双肩、肘和手腕完整入镜；综合模式同时拍清面部。</span>
            </li>
            <li>
              <strong>面向光源，避免遮挡</strong>
              <span>不要背光，镜头与面部之间不要有遮挡。</span>
            </li>
            <li>
              <strong>使用 3–15 秒的短片段</strong>
              <span>实时分是即时相似度，结束后再计算最终成绩。</span>
            </li>
          </ol>
          <button
            className="primary-button"
            onClick={() => helpRef.current?.close()}
          >
            准备好了，开始练习
            <ArrowRight size={17} />
          </button>
        </dialog>
        <footer>
          <span>PosePlay / 3D Computer Vision Project</span>
          <span>MediaPipe 预训练模型 · 本地推理</span>
        </footer>
      </main>
    </>
  );
}
