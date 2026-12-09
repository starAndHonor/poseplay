import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Film, Upload } from "lucide-react";
import type { Landmarks, VideoRole } from "./types";
import type { DepthFrame } from "./DepthReview";

const bones = [
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 12],
];

export function VideoPanel({
  role,
  file,
  onFile,
  source,
  busy,
  videoRef,
  landmarks,
  replay,
  time,
  onEnded,
  depth,
  depthFrame,
}: {
  role: VideoRole;
  file: File | null;
  onFile: (file: File) => void;
  source?: string;
  busy: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  landmarks?: Landmarks;
  replay: boolean;
  time?: number;
  onEnded: () => void;
  depth?: boolean;
  depthFrame?: DepthFrame;
}) {
  const label = role === "reference" ? "参考视频" : "模仿视频";
  const id = useId();
  const [local, setLocal] = useState("");
  const [videoTime, setVideoTime] = useState(0);
  const [metadata, setMetadata] = useState(0);
  const [dragging, setDragging] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!file) {
      setLocal("");
      return;
    }
    const url = URL.createObjectURL(file);
    setLocal(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const element = canvas.current;
    const video = videoRef.current;
    const context = element?.getContext("2d");
    if (!element || !video || !context || !landmarks) return;
    element.width = video.videoWidth || 960;
    element.height = video.videoHeight || 540;
    context.clearRect(0, 0, element.width, element.height);
    let index = 0;
    while (
      index + 1 < landmarks.times.length &&
      landmarks.times[index + 1] <= videoTime
    )
      index++;
    const points = landmarks.image[index];
    if (!points) return;
    context.strokeStyle = context.fillStyle =
      role === "reference" ? "#46dbc5" : "#ff9c60";
    context.lineWidth = Math.max(3, element.width / 220);
    for (const [first, second] of bones) {
      const left = points[first];
      const right = points[second];
      if (!left || !right) continue;
      context.beginPath();
      context.moveTo(left[0] * element.width, left[1] * element.height);
      context.lineTo(right[0] * element.width, right[1] * element.height);
      context.stroke();
    }
    for (const index of [11, 12, 13, 14, 15, 16]) {
      const point = points[index];
      if (!point) continue;
      context.beginPath();
      context.arc(
        point[0] * element.width,
        point[1] * element.height,
        context.lineWidth * 1.4,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
  }, [landmarks, metadata, role, videoRef, videoTime]);

  const url = source || local;
  return (
    <article className="video-panel">
      <div className="panel-head">
        <span>
          <i className={"role-dot " + role} />
          {label}
        </span>
        <Film size={16} />
      </div>
      <div
        className={
          "viewport " +
          (url ? "has-video " : "") +
          (dragging ? "is-dragging" : "")
        }
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = busy ? "none" : "copy";
          if (!busy && event.dataTransfer.types.includes("Files"))
            setDragging(true);
        }}
        onDragLeave={(event) => {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          )
            setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!busy && event.dataTransfer.files[0])
            onFile(event.dataTransfer.files[0]);
        }}
      >
        {url ? (
          <>
            <video
              ref={videoRef}
              src={url}
              controls={!replay}
              onEnded={onEnded}
              playsInline
              className={depth ? "video-under-depth" : undefined}
              aria-hidden={depth || undefined}
              onLoadedMetadata={(event) => {
                setMetadata((value) => value + 1);
                if (replay && time) event.currentTarget.currentTime = time;
              }}
              onTimeUpdate={(event) =>
                setVideoTime(event.currentTarget.currentTime)
              }
            />
            {landmarks && !depth && <canvas ref={canvas} aria-hidden="true" />}
            {depth && (
              <DepthPreview
                key={depthFrame?.image ?? depthFrame?.timestamp}
                frame={depthFrame}
                label={label}
              />
            )}
          </>
        ) : (
          <label className="empty-video upload-preview" htmlFor={id}>
            <span className="upload-symbol">
              <Upload size={22} />
            </span>
            <strong>{dragging ? "松开即可上传" : "拖入" + label}</strong>
            <span>或点击选择文件</span>
            <small>MP4 / WebM / MOV</small>
          </label>
        )}
      </div>
      <div className="file-row">
        <div>
          <strong title={file?.name}>
            {file?.name ?? (source ? "已保存视频" : "尚未选择视频")}
          </strong>
          <span>
            {file
              ? (file.size / 1024 / 1024).toFixed(1) + " MB"
              : source
                ? "本机记录"
                : "3–15 秒 · 最多 100 MB"}
          </span>
        </div>
        <label className={"file-button " + (busy ? "disabled" : "")}>
          <input
            id={id}
            aria-label={"上传" + label}
            type="file"
            accept="video/*"
            disabled={busy}
            onClick={(event) => {
              event.currentTarget.value = "";
            }}
            onChange={(event) => {
              const selected = event.target.files?.[0];
              if (selected) onFile(selected);
            }}
          />
          {file || source ? "更换视频" : "选择视频"}
        </label>
      </div>
    </article>
  );
}

function DepthPreview({ frame, label }: { frame?: DepthFrame; label: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="depth-preview" data-timestamp={frame?.timestamp}>
      {frame?.image && !failed ? (
        <img
          src={frame.image}
          alt={label + "相对深度图"}
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{frame?.reason ?? "此帧深度图不可用"}</span>
      )}
      {frame && <small className="mono">{frame.timestamp.toFixed(3)} 秒</small>}
    </div>
  );
}
