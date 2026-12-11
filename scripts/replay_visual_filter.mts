import { readFileSync } from "node:fs";
import {
  LiveVisualFilter,
  prepareVisualFrame,
  type VisualFrame,
} from "../frontend/src/visualFilters.ts";

type TimedFrame = VisualFrame & { timestamp: number };
const clips: Record<string, TimedFrame[]> = JSON.parse(readFileSync(0, "utf8"));
const display = Object.fromEntries(
  Object.entries(clips).map(([clip, frames]) => {
    const filter = new LiveVisualFilter();
    return [
      clip,
      frames.map((frame) => ({
        raw: prepareVisualFrame(frame).body,
        filtered: filter.update(frame, frame.timestamp).body,
      })),
    ];
  }),
);

process.stdout.write(JSON.stringify({ node_version: process.version, display }));
