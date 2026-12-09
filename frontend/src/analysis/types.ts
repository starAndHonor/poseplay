import { Activity, Layers, ScanFace } from "lucide-react";
import type { VisualSequence } from "../ThreeComparison";
import type { DepthResult } from "./DepthReview";

export type Mode = "body" | "face" | "combined";
export type VideoRole = "reference" | "attempt";
export type Landmarks = { times: number[]; image: (number[] | null)[][] };
export type TimelinePoint = {
  reference_time: number;
  attempt_time: number;
  score: number;
};
export type Result = {
  depth?: DepthResult;
  visualization?: Record<VideoRole, VisualSequence>;
  scores: Record<string, number>;
  timeline: TimelinePoint[];
  feedback: { time: number; message: string }[];
  quality: Record<string, Record<VideoRole, number>>;
  notes: string[];
  elapsed_seconds: number;
  videos: Record<VideoRole, string>;
  landmarks: Record<VideoRole, Landmarks>;
  scoring_version: string;
};
export type Job = {
  id: string;
  status: string;
  stage?: string;
  progress?: number;
  error?: string;
  created_at?: number;
  mode?: Mode;
  kind?: string;
  depth?: boolean;
};

export const modes = [
  {
    id: "combined",
    label: "动作 + 表情",
    hint: "上半身与面部都要清晰入镜",
    icon: Layers,
  },
  {
    id: "body",
    label: "动作挑战",
    hint: "比较肩、肘和手腕的三维姿态",
    icon: Activity,
  },
  {
    id: "face",
    label: "表情挑战",
    hint: "比较微笑、张嘴、眨眼和抬眉",
    icon: ScanFace,
  },
] as const;

export const scoreLabels: Record<string, string> = {
  body: "动作姿态",
  expression: "表情相似",
  head: "头部朝向",
  timing: "节奏表现",
};

export function jobMode(job: Job) {
  return modes.find((mode) => mode.id === job.mode)?.label ?? "—";
}

export function jobTime(job: Job) {
  return job.created_at
    ? new Date(job.created_at * 1000).toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "—";
}

export function timelineRowAt(timeline: TimelinePoint[], time: number) {
  let row = timeline[0];
  for (const item of timeline) {
    if (item.reference_time > time) break;
    row = item;
  }
  return row;
}
