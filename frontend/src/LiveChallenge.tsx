import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Play,
  Square,
  Upload,
  Film,
  Radio,
  Activity,
  ScanFace,
} from "lucide-react";

import ThreeComparison, { type VisualFrame } from "./ThreeComparison";

import { modes, type Mode } from "./analysis/types";
import { Button, Notice } from "./ui/Primitives";
type LiveScore = {
  visualization?: { reference: VisualFrame; attempt: VisualFrame };
  scores: Record<string, number | null>;
  messages: string[];
  reference_time: number;
  inference_ms: number;
  landmarks: (number[] | null)[];
  depth?: {
    status: "available" | "pending" | "unavailable" | "low_quality";
    reason?: string;
    score?: number | null;
    source_time?: number;
    expires_in_ms?: number;
    inference_ms?: number;
  };
};
type Props = {
  reference: File | null;
  mode: Mode;
  mirror: boolean;
  depthEnabled: boolean;
  onReference: (file: File | null) => void;
  onMode: (mode: Mode) => void;
  onMirror: (value: boolean) => void;
  onDepth: (value: boolean) => void;
  onFinished: (file: File) => void;
};
async function request(path: string, options?: RequestInit) {
  const r = await fetch(path, options);
  if (!r.ok) {
    let text = "请求失败，请重试。";
    try {
      const j = await r.json();
      if (typeof j.detail === "string") text = j.detail;
    } catch {}
    throw new Error(text);
  }
  return r.json();
}

export default function LiveChallenge({
  reference,
  mode,
  mirror,
  depthEnabled,
  onReference,
  onMode,
  onMirror,
  onDepth,
  onFinished,
}: Props) {
  const [refJob, setRefJob] = useState<{ id: string; duration: number } | null>(
      null,
    ),
    [preparing, setPreparing] = useState(false),
    [progress, setProgress] = useState(0),
    [error, setError] = useState(""),
    [camera, setCamera] = useState(false),
    [cameraPending, setCameraPending] = useState(false),
    [phase, setPhase] = useState("idle"),
    [countdown, setCountdown] = useState(0),
    [score, setScore] = useState<LiveScore | null>(null),
    [localUrl, setLocalUrl] = useState(""),
    [elapsed, setElapsed] = useState(0),
    [samples, setSamples] = useState(0);
  const [freshDepth, setFreshDepth] = useState<LiveScore["depth"]>();
  const wantsDepth = depthEnabled && mode !== "face";
  useEffect(() => {
    const depth = score?.depth;
    setFreshDepth(depth);
    if (depth?.expires_in_ms == null) return;
    const timer = window.setTimeout(
      () => setFreshDepth(undefined),
      depth.expires_in_ms,
    );
    return () => window.clearTimeout(timer);
  }, [score]);
  const refVideo = useRef<HTMLVideoElement>(null),
    camVideo = useRef<HTMLVideoElement>(null),
    overlay = useRef<HTMLCanvasElement>(null),
    stream = useRef<MediaStream | null>(null),
    socket = useRef<WebSocket | null>(null),
    recorder = useRef<MediaRecorder | null>(null),
    chunks = useRef<Blob[]>([]),
    timer = useRef<number | undefined>(undefined),
    watchdog = useRef<number | undefined>(undefined),
    generation = useRef(0),
    mounted = useRef(true),
    phaseRef = useRef("idle"),
    cameraRequest = useRef(false);
  const active = phase !== "idle";
  function setState(value: string) {
    phaseRef.current = value;
    setPhase(value);
  }
  function teardown() {
    generation.current++;
    cameraRequest.current = false;
    phaseRef.current = "idle";
    window.clearInterval(timer.current);
    window.clearTimeout(watchdog.current);
    const ws = socket.current;
    socket.current = null;
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      ws.close();
    }
    const rec = recorder.current;
    recorder.current = null;
    if (rec) {
      rec.onstop = null;
      rec.onerror = null;
      rec.ondataavailable = null;
      if (rec.state !== "inactive") rec.stop();
    }
    refVideo.current?.pause();
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (camVideo.current) camVideo.current.srcObject = null;
  }
  function abort(message = "挑战已中止，可重新开启摄像头再试。") {
    teardown();
    if (mounted.current) {
      setPhase("idle");
      setCamera(false);
      setCameraPending(false);
      setCountdown(0);
      setScore(null);
      setError(message);
    }
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      teardown();
    };
  }, []);
  useEffect(() => {
    const handler = () => {
      if (document.hidden && stream.current)
        abort("页面已切到后台，摄像头和挑战已停止。");
    };
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  }, []);
  useEffect(() => {
    teardown();
    setPhase("idle");
    setCamera(false);
    setCameraPending(false);
    setScore(null);
    setRefJob(null);
    setError("");
    setElapsed(0);
    setSamples(0);
    if (!reference) {
      setLocalUrl("");
      setPreparing(false);
      return;
    }
    const url = URL.createObjectURL(reference);
    setLocalUrl(url);
    const controller = new AbortController();
    let cancelled = false;
    let id = "";
    let poll: number | undefined;
    setPreparing(true);
    setProgress(0);
    const remove = () => {
      if (id)
        fetch("/api/live/references/" + id, { method: "DELETE" }).catch(
          () => {},
        );
    };
    (async () => {
      try {
        if (reference.size > 100 * 1024 * 1024)
          throw new Error("参考视频不能超过 100 MB。");
        const form = new FormData();
        form.append("reference", reference);
        form.append("mode", mode);
        form.append("mirror", String(mirror));
        if (wantsDepth) form.append("depth", "true");
        const j = await request("/api/live/references", {
          method: "POST",
          body: form,
        });
        id = j.id;
        if (cancelled) {
          remove();
          return;
        }
        const check = async () => {
          try {
            const status = await request("/api/jobs/" + id, {
              signal: controller.signal,
            });
            if (cancelled) {
              remove();
              return;
            }
            setProgress(status.progress || 0);
            if (status.status === "ready") {
              setRefJob({ id, duration: status.duration });
              setPreparing(false);
            } else if (
              ["failed", "rejected", "interrupted"].includes(status.status)
            ) {
              setPreparing(false);
              setError(status.error || "参考分析失败。");
            } else poll = window.setTimeout(check, 600);
          } catch (e) {
            if (!cancelled) {
              setPreparing(false);
              setError((e as Error).message);
            }
          }
        };
        await check();
      } catch (e) {
        if (!cancelled) {
          setPreparing(false);
          setError((e as Error).message);
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(poll);
      URL.revokeObjectURL(url);
      remove();
      teardown();
    };
  }, [reference, mode, mirror, wantsDepth]);
  useEffect(() => {
    const canvas = overlay.current,
      video = camVideo.current;
    if (!canvas || !video) return;
    const ctx = canvas.getContext("2d")!;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!score) return;
    ctx.strokeStyle = "#ff9c60";
    ctx.lineWidth = 3;
    for (const [a, b] of [
      [11, 13],
      [13, 15],
      [12, 14],
      [14, 16],
      [11, 12],
    ]) {
      const x = score.landmarks[a],
        y = score.landmarks[b];
      if (x && y) {
        ctx.beginPath();
        ctx.moveTo(x[0] * canvas.width, x[1] * canvas.height);
        ctx.lineTo(y[0] * canvas.width, y[1] * canvas.height);
        ctx.stroke();
      }
    }
  }, [score]);
  async function enableCamera() {
    if (cameraRequest.current || stream.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        "当前浏览器不支持摄像头，请在 localhost 或 HTTPS 中使用 Chrome/Edge。",
      );
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setError("当前浏览器不支持视频录制，请使用 Chrome/Edge。");
      return;
    }
    cameraRequest.current = true;
    setCameraPending(true);
    setError("");
    const token = ++generation.current;
    let media: MediaStream | null = null;
    try {
      media = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 24, max: 30 },
        },
        audio: false,
      });
      if (!mounted.current || token !== generation.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = media;
      if (camVideo.current) {
        camVideo.current.srcObject = media;
        await camVideo.current.play();
      }
      if (!mounted.current || token !== generation.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      media
        .getVideoTracks()
        .forEach((t) =>
          t.addEventListener(
            "ended",
            () => abort("摄像头已断开，请重新连接。"),
            { once: true },
          ),
        );
      setCamera(true);
    } catch (e) {
      media?.getTracks().forEach((t) => t.stop());
      if (!mounted.current || token !== generation.current) return;
      if (stream.current === media) stream.current = null;
      const name = (e as DOMException).name;
      setError(
        name === "NotAllowedError"
          ? "摄像头权限被拒绝，请在浏览器地址栏允许访问后重试。"
          : name === "NotFoundError"
            ? "未找到摄像头，请连接设备后重试。"
            : "摄像头无法开启，可能被其他程序占用。",
      );
      setCamera(false);
    } finally {
      if (mounted.current && token === generation.current) {
        cameraRequest.current = false;
        setCameraPending(false);
      }
    }
  }
  function finish() {
    if (phaseRef.current !== "running") return;
    setState("finishing");
    window.clearInterval(timer.current);
    window.clearTimeout(watchdog.current);
    const ws = socket.current;
    socket.current = null;
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      ws.close();
    }
    const rec = recorder.current;
    if (!rec) {
      abort("录制未启动，请重新挑战。");
      return;
    }
    rec.onstop = () => {
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
      setCamera(false);
      recorder.current = null;
      if (!mounted.current) return;
      const blob = new Blob(chunks.current, { type: rec.mimeType });
      if (blob.size < 1000) {
        abort("没有录到有效视频，请重新挑战。");
        return;
      }
      const suffix = rec.mimeType.includes("mp4") ? "mp4" : "webm";
      onFinished(
        new File([blob], `camera-attempt.${suffix}`, { type: rec.mimeType }),
      );
    };
    if (rec.state !== "inactive") rec.stop();
    else abort("录制意外停止，请重新挑战。");
  }
  async function start() {
    if (!refJob || !stream.current || !refVideo.current) return;
    const token = ++generation.current;
    setError("");
    setScore(null);
    setSamples(0);
    setState("connecting");
    try {
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(
        `${protocol}//${location.host}/api/live/${refJob.id}`,
      );
      socket.current = ws;
      ws.binaryType = "arraybuffer";
      let awaiting = false,
        lastSent = -1;
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(
          () => reject(new Error("实时模型连接超时，请重试。")),
          15000,
        );
        ws.onmessage = (e) => {
          const data = JSON.parse(e.data);
          if (data.type === "ready") {
            clearTimeout(timeout);
            resolve();
          } else if (data.type === "error") {
            clearTimeout(timeout);
            reject(new Error(data.message));
          }
        };
        ws.onerror = () => {
          clearTimeout(timeout);
          reject(new Error("无法连接实时推理服务。"));
        };
        ws.onclose = () => {
          clearTimeout(timeout);
          reject(new Error("实时连接已关闭，请重试。"));
        };
      });
      if (token !== generation.current || !mounted.current) return;
      ws.onmessage = (e) => {
        if (socket.current !== ws) return;
        const data = JSON.parse(e.data);
        if (data.type === "error") {
          abort(data.message);
          return;
        }
        if (data.type === "score") {
          awaiting = false;
          setScore(data);
          setSamples((n) => n + 1);
        }
      };
      ws.onclose = () => {
        if (socket.current === ws)
          abort("实时连接中断，挑战已停止，请重新开始。");
      };
      ws.onerror = () => {
        if (socket.current === ws) abort("实时连接发生错误，请重试。");
      };
      setState("countdown");
      for (let n = 3; n >= 1; n--) {
        setCountdown(n);
        await new Promise((r) => setTimeout(r, 1000));
        if (token !== generation.current || !mounted.current) return;
      }
      setCountdown(0);
      const mime = ["video/webm;codecs=vp8", "video/webm", "video/mp4"].find(
        (t) => MediaRecorder.isTypeSupported(t),
      );
      if (!mime) throw new Error("浏览器没有可用的视频录制格式。");
      const rec = new MediaRecorder(stream.current, {
        mimeType: mime,
        videoBitsPerSecond: 1_500_000,
      });
      recorder.current = rec;
      chunks.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.current.push(e.data);
      };
      rec.onerror = () => abort("摄像头录制失败，请重新开始。");
      const referenceEl = refVideo.current;
      referenceEl.currentTime = 0;
      await referenceEl.play();
      if (token !== generation.current) {
        referenceEl.pause();
        return;
      }
      rec.start(250);
      setState("running");
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      const capture = () => {
        const video = camVideo.current,
          ref = refVideo.current;
        if (!video || !ref || phaseRef.current !== "running") return;
        setElapsed(ref.currentTime);
        if (
          awaiting ||
          ws.readyState !== WebSocket.OPEN ||
          video.readyState < 2 ||
          ref.paused ||
          ref.currentTime <= lastSent
        )
          return;
        const t = ref.currentTime,
          ratio = Math.min(
            1,
            640 / Math.max(video.videoWidth, video.videoHeight),
          );
        canvas.width = Math.round(video.videoWidth * ratio);
        canvas.height = Math.round(video.videoHeight * ratio);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        awaiting = true;
        canvas.toBlob(
          async (blob) => {
            if (
              token !== generation.current ||
              socket.current !== ws ||
              phaseRef.current !== "running"
            )
              return;
            if (!blob || blob.size > 249000) {
              awaiting = false;
              return;
            }
            const buffer = await blob.arrayBuffer();
            if (
              token !== generation.current ||
              ws.readyState !== WebSocket.OPEN
            )
              return;
            const packet = new Uint8Array(8 + buffer.byteLength);
            new DataView(packet.buffer).setFloat64(0, t, false);
            packet.set(new Uint8Array(buffer), 8);
            lastSent = t;
            ws.send(packet);
          },
          "image/jpeg",
          0.8,
        );
      };
      capture();
      timer.current = window.setInterval(capture, 100);
      watchdog.current = window.setTimeout(
        () => {
          if (phaseRef.current === "running")
            abort("参考播放超时，请检查视频格式后重试。");
        },
        (refJob.duration + 5) * 1000,
      );
    } catch (e) {
      if (token === generation.current && mounted.current)
        abort((e as Error).message);
    }
  }
  const display = (key: string) =>
    score?.scores[key] == null ? "—" : score.scores[key]!.toFixed(0);
  const status =
    phase === "connecting"
      ? "正在初始化实时模型"
      : phase === "countdown"
        ? "准备开始"
        : phase === "running"
          ? "正在跟练"
          : phase === "finishing"
            ? "正在提交最终评分"
            : cameraPending
              ? "正在请求摄像头权限"
              : camera
                ? "摄像头已就绪"
                : refJob
                  ? "参考已就绪，请开启摄像头"
                  : preparing
                    ? "正在分析参考视频"
                    : "等待参考视频";
  const referenceInput = "live-reference-file";
  return (
    <section className="live-workbench" aria-label="摄像头实时挑战">
      <div className="live-layout">
        <section className="live-media">
          <div className="section-title">
            <h2>摄像头跟练</h2>
            {phase === "running" && (
              <span className="badge badge-danger">
                <i className="recording-dot" />
                录制中
              </span>
            )}
          </div>
          <div className="video-grid">
            <article className="video-panel">
              <div className="panel-head">
                <span>
                  <i className="role-dot reference" />
                  参考视频
                </span>
                <Film size={16} />
              </div>
              <div
                className={"viewport " + (reference ? "has-video" : "")}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = active ? "none" : "copy";
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!active && event.dataTransfer.files[0])
                    onReference(event.dataTransfer.files[0]);
                }}
              >
                {reference ? (
                  <video
                    ref={refVideo}
                    src={
                      refJob
                        ? "/api/media/" + refJob.id + "/reference"
                        : localUrl
                    }
                    preload="auto"
                    playsInline
                    muted
                    controls={false}
                    onEnded={finish}
                    onError={() => {
                      if (active)
                        abort("参考视频无法播放，请转换为 H.264 MP4。");
                    }}
                  />
                ) : (
                  <label
                    className="empty-video upload-preview"
                    htmlFor={referenceInput}
                  >
                    <span className="upload-symbol">
                      <Upload size={22} />
                    </span>
                    <strong>拖入参考视频</strong>
                    <span>或点击选择文件</span>
                    <small>3–15 秒 · 固定正面机位</small>
                  </label>
                )}
                {countdown > 0 && (
                  <div className="countdown" role="status">
                    <strong key={countdown}>{countdown}</strong>
                    <span>准备开始</span>
                  </div>
                )}
              </div>
              <div className="file-row">
                <div>
                  <strong title={reference?.name}>
                    {reference?.name || "尚未选择参考视频"}
                  </strong>
                  <span>
                    {preparing
                      ? "分析参考中 " + Math.round(progress * 100) + "%"
                      : refJob
                        ? "参考已准备就绪"
                        : "最多 100 MB"}
                  </span>
                </div>
                <label className="file-button">
                  <input
                    id={referenceInput}
                    aria-label="上传实时参考视频"
                    type="file"
                    accept="video/*"
                    disabled={active}
                    onClick={(event) => {
                      event.currentTarget.value = "";
                    }}
                    onChange={(event) => {
                      const selected = event.target.files?.[0];
                      if (selected) onReference(selected);
                    }}
                  />
                  {reference ? "更换视频" : "选择视频"}
                </label>
              </div>
              {preparing && (
                <progress
                  className="reference-progress"
                  aria-label="参考视频分析进度"
                  max={1}
                  value={progress}
                />
              )}
            </article>
            <article className="video-panel">
              <div className="panel-head">
                <span>
                  <i className="role-dot attempt" />
                  摄像头画面
                </span>
                <span className="camera-state">
                  {phase === "running"
                    ? "录制中"
                    : camera
                      ? "预览已开启"
                      : "未开启"}
                </span>
              </div>
              <div
                className={
                  "viewport camera-viewport " + (camera ? "has-video" : "")
                }
              >
                <video
                  ref={camVideo}
                  muted
                  playsInline
                  autoPlay
                  className="camera-mirrored"
                  aria-label="摄像头预览"
                />
                <canvas
                  ref={overlay}
                  className="camera-mirrored"
                  aria-hidden="true"
                />
                {!camera && (
                  <div className="empty-video camera-placeholder">
                    <span className="upload-symbol">
                      <Camera size={22} />
                    </span>
                    <strong>等待开启摄像头</strong>
                    <span>只采集画面，无需麦克风</span>
                  </div>
                )}
              </div>
              <div className="file-row camera-footer">
                <span>
                  {camera
                    ? "预览已镜像，评分使用原始画面"
                    : "需要浏览器摄像头权限"}
                </span>
                {camera && !active && (
                  <Button
                    variant="ghost"
                    onClick={() => abort("摄像头已关闭。")}
                  >
                    关闭摄像头
                  </Button>
                )}
              </div>
            </article>
          </div>
          <div className="surface live-controls">
            {refJob && (
              <div className="live-transport">
                <progress
                  aria-label="跟练进度"
                  max={refJob.duration}
                  value={elapsed}
                />
                <span className="mono">
                  {elapsed.toFixed(1)} / {refJob.duration.toFixed(1)} 秒
                </span>
              </div>
            )}
            <div className="live-actions">
              <span>
                {phase === "running"
                  ? "参考播完后自动提交录制。"
                  : "完成录制后，计算整段视频的最终成绩。"}
              </span>
              {!camera ? (
                <Button
                  variant="primary"
                  disabled={!refJob || preparing || active || cameraPending}
                  onClick={enableCamera}
                >
                  <Camera size={17} />
                  开启摄像头
                </Button>
              ) : !active ? (
                <Button variant="primary" onClick={start}>
                  <Play size={17} />
                  开始实时跟练
                </Button>
              ) : (
                <Button
                  disabled={phase === "finishing"}
                  onClick={() => abort()}
                >
                  <Square size={16} />
                  中止挑战
                </Button>
              )}
            </div>
          </div>
          {error && <Notice>{error}</Notice>}
        </section>
        <aside className="surface live-dashboard">
          <div className="section-head">
            <div>
              <h2>实时评分</h2>
              <p>按当前参考帧计算</p>
            </div>
            <Radio size={19} />
          </div>
          <div className="live-overall">
            <span>即时相似度</span>
            <div className="score-number mono" data-testid="live-total">
              {display("total")}
              <small> / 100</small>
            </div>
            {score?.scores.total != null && (
              <meter
                min={0}
                max={100}
                value={score.scores.total}
                aria-label="即时相似度"
              />
            )}
            <small className="live-score-note">即时分不含节奏与完成度</small>
          </div>
          <div className="live-metrics">
            <div>
              <span>
                <Activity size={16} />
                动作评分
              </span>
              <strong className="mono" data-testid="live-body">
                {mode === "face" ? "不适用" : display("body")}
              </strong>
            </div>
            <div>
              <span>
                <ScanFace size={16} />
                表情评分
              </span>
              <strong className="mono" data-testid="live-expression">
                {mode === "body" ? "不适用" : display("expression")}
              </strong>
            </div>
          </div>
          {wantsDepth && (
            <div className="live-status" aria-label="实验性即时深度">
              <strong>实验性即时深度</strong>
              <span data-testid="live-depth">
                {freshDepth?.score != null
                  ? freshDepth.score.toFixed(1) +
                    " 分 · " +
                    freshDepth.source_time?.toFixed(2) +
                    " 秒"
                  : (freshDepth?.reason ??
                    (freshDepth?.status === "low_quality"
                      ? "该帧深度质量不足"
                      : "等待有效深度帧"))}
              </span>
            </div>
          )}
          <div
            className="live-status"
            role="status"
            aria-live={phase === "running" ? "off" : "polite"}
          >
            <strong>
              <i className={"status-dot " + (camera ? "ok" : "")} />
              {status}
            </strong>
            <span>
              {score
                ? score.messages.join(" ") || "当前评分所需的关键点已检测到。"
                : mode === "face"
                  ? "请面向镜头并保持面部清晰。"
                  : "请让双肩、双肘和双腕清晰入镜。"}
            </span>
            {score && (
              <small className="mono">
                已更新 {samples} 次 · 最近推理 {score.inference_ms} ms
              </small>
            )}
          </div>
          <div className="live-options">
            <label>
              分析模式
              <select
                aria-label="实时分析模式"
                disabled={active}
                value={mode}
                onChange={(event) => onMode(event.target.value as Mode)}
              >
                {modes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={mirror}
                disabled={active}
                onChange={(event) => onMirror(event.target.checked)}
              />
              镜像跟练
            </label>
            {mode !== "face" && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={depthEnabled}
                  disabled={active}
                  onChange={(event) => onDepth(event.target.checked)}
                />
                实验性深度辅助
              </label>
            )}
          </div>
        </aside>
      </div>
      {phase === "running" && (
        <ThreeComparison
          reference={score?.visualization?.reference}
          attempt={score?.visualization?.attempt}
          time={score?.reference_time}
          live
        />
      )}
    </section>
  );
}
