import { useCallback, useEffect, useRef, useState } from "react";
import {
  timelineRowAt,
  type Job,
  type Mode,
  type Result,
  type VideoRole,
} from "./types";

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(
      typeof body?.detail === "string" ? body.detail : "请求失败，请重试。",
    );
  }
  return response.json() as Promise<T>;
}

export function useAnalysis() {
  const [reference, setReference] = useState<File | null>(null);
  const [attempt, setAttempt] = useState<File | null>(null);
  const [mode, setMode] = useState<Mode>("combined");
  const [mirror, setMirror] = useState(false);
  const [depthEnabled, setDepthEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState<boolean | null>(null);
  const [history, setHistory] = useState<Job[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [aligned, setAligned] = useState(true);
  const [position, setPosition] = useState(0);
  const refVideo = useRef<HTMLVideoElement>(null);
  const userVideo = useRef<HTMLVideoElement>(null);
  const timer = useRef<number | undefined>(undefined);

  const refreshHistory = useCallback(async () => {
    try {
      setHistory(await api<Job[]>("/api/jobs"));
      setHistoryError("");
    } catch (cause) {
      setHistoryError((cause as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshHistory();
    api<{ models_ready: boolean }>("/api/health")
      .then((health) => setReady(health.models_ready))
      .catch(() => setReady(false));
    return () => window.clearTimeout(timer.current);
  }, [refreshHistory]);

  const stopPlayback = useCallback(() => {
    refVideo.current?.pause();
    userVideo.current?.pause();
    setPlaying(false);
  }, []);

  useEffect(() => {
    if (!playing || !result) return;
    const interval = window.setInterval(() => {
      const reference = refVideo.current;
      const attempt = userVideo.current;
      if (!reference || !attempt) return;
      const current = reference.currentTime;
      setPosition(current);
      const target = aligned
        ? (timelineRowAt(result.timeline, current)?.attempt_time ?? current)
        : current;
      if (Math.abs(attempt.currentTime - target) > (aligned ? 0.12 : 0.15)) {
        attempt.currentTime = target;
      }
      if (reference.ended) stopPlayback();
    }, 80);
    return () => window.clearInterval(interval);
  }, [playing, result, aligned, stopPlayback]);

  function clearResult() {
    stopPlayback();
    setResult(null);
    setJob(null);
    setError("");
    setPosition(0);
  }

  function changeFile(role: VideoRole, file: File | null) {
    if (file && file.size > 100 * 1024 * 1024) {
      setError("每段视频不能超过 100 MB。");
      return;
    }
    (role === "reference" ? setReference : setAttempt)(file);
    clearResult();
  }

  async function pollJob(id: string) {
    try {
      const next = await api<Job>("/api/jobs/" + id);
      setJob(next);
      if (next.status === "completed") {
        setResult(await api<Result>("/api/results/" + id));
        setBusy(false);
        setPosition(0);
        void refreshHistory();
      } else if (
        ["failed", "rejected", "interrupted", "cancelled"].includes(next.status)
      ) {
        setError(next.error || "分析未完成。");
        setBusy(false);
        void refreshHistory();
      } else {
        timer.current = window.setTimeout(() => void pollJob(id), 900);
      }
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  async function submit(recorded?: File, analyzeDepth = depthEnabled) {
    const player = recorded ?? attempt;
    if (busy || !reference || !player) return;
    clearResult();
    setBusy(true);
    if (recorded) setAttempt(recorded);
    try {
      const form = new FormData();
      form.append("reference", reference);
      form.append("attempt", player);
      form.append("mode", mode);
      form.append("mirror", String(mirror));
      if (analyzeDepth && mode !== "face") form.append("depth", "true");
      const { id } = await api<{ id: string }>("/api/compare", {
        method: "POST",
        body: form,
      });
      setJob({
        id,
        mode,
        status: "queued",
        stage: "上传完成，等待分析",
        progress: 0,
      });
      await pollJob(id);
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  async function openHistory(item: Job) {
    if (busy) return false;
    try {
      const restored = await api<Result>("/api/results/" + item.id);
      clearResult();
      setReference(null);
      setAttempt(null);
      if (item.mode) setMode(item.mode);
      setResult(restored);
      setJob(item);
      return true;
    } catch (cause) {
      setHistoryError((cause as Error).message);
      return false;
    }
  }

  function resume(item: Job) {
    if (busy) return;
    clearResult();
    setReference(null);
    setAttempt(null);
    if (item.mode) setMode(item.mode);
    setJob(item);
    setBusy(true);
    void pollJob(item.id);
  }

  async function removeHistory(item: Job) {
    try {
      await api("/api/jobs/" + item.id, { method: "DELETE" });
      if (job?.id === item.id) {
        clearResult();
        setReference(null);
        setAttempt(null);
      }
      await refreshHistory();
      return true;
    } catch (cause) {
      const message = (cause as Error).message;
      setHistoryError(message);
      setError(message);
      return false;
    }
  }

  function seek(time: number, useAlignment = aligned) {
    setPosition(time);
    if (refVideo.current) refVideo.current.currentTime = time;
    if (userVideo.current) {
      const row =
        useAlignment && result
          ? timelineRowAt(result.timeline, time)
          : undefined;
      userVideo.current.currentTime = row?.attempt_time ?? time;
    }
  }

  function setAlignment(value: boolean) {
    setAligned(value);
    seek(position, value);
  }

  async function togglePlayback() {
    if (playing) {
      stopPlayback();
      seek(refVideo.current?.currentTime ?? position);
    } else {
      try {
        if (refVideo.current?.ended) seek(0);
        await Promise.all([
          refVideo.current?.play(),
          userVideo.current?.play(),
        ]);
        setPlaying(true);
      } catch {
        stopPlayback();
        setError(
          "视频格式无法在浏览器回放，请转换为 H.264 MP4。分析数据仍可下载。",
        );
      }
    }
  }

  return {
    reference,
    attempt,
    mode,
    setMode,
    mirror,
    setMirror,
    depthEnabled,
    setDepthEnabled,
    busy,
    job,
    result,
    error,
    ready,
    history,
    historyError,
    historyLoading,
    refreshHistory,
    playing,
    aligned,
    setAlignment,
    position,
    refVideo,
    userVideo,
    changeFile,
    submit,
    openHistory,
    resume,
    removeHistory,
    clearResult,
    stopPlayback,
    seek,
    togglePlayback,
  };
}
