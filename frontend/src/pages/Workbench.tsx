import { useEffect, useRef } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Camera,
  CircleAlert,
  CircleCheck,
  History,
  ScanLine,
  Video,
} from "lucide-react";
import { modes, type Job } from "../analysis/types";
import type { Page } from "../ui/AppShell";
import { Button, Notice } from "../ui/Primitives";
import { HistoryEmpty, HistoryTable, type HistoryActions } from "./History";

function PoseIllustration() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    function draw() {
      const style = getComputedStyle(element!);
      const color = (token: string) => style.getPropertyValue(token).trim();
      const ctx = context!;
      const width = 480;
      const height = 226;
      ctx.clearRect(0, 0, width, height);
      function line(x: number, y: number, endX: number, endY: number) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(endX, endY);
        ctx.stroke();
      }
      ctx.strokeStyle = color("--diagram-line");
      ctx.lineWidth = 0.8;
      for (let x = -220; x <= 700; x += 64)
        line(240 + (x - 240) * 0.32, 124, x, 226);
      for (const y of [126, 139, 157, 181, 213]) line(0, y, 480, y);
      ctx.setLineDash([4, 6]);
      line(240, 14, 240, 216);
      ctx.setLineDash([]);
      const figures = [
        {
          x: 126,
          color: "--reference",
          arms: [
            [-35, 90],
            [-63, 111],
            [-75, 80],
            [35, 90],
            [61, 111],
            [76, 75],
          ],
        },
        {
          x: 354,
          color: "--attempt",
          arms: [
            [-35, 90],
            [-62, 109],
            [-74, 77],
            [35, 90],
            [60, 107],
            [77, 81],
          ],
        },
      ];
      for (const figure of figures) {
        ctx.save();
        ctx.translate(figure.x, 0);
        ctx.strokeStyle = color("--diagram-line");
        ctx.fillStyle = color("--diagram-fill");
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(0, 188, 76, 21, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        line(0, 68, 0, 182);
        ctx.strokeStyle = color(figure.color);
        ctx.lineWidth = 2.4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(0, 61, 19, 0, Math.PI * 2);
        ctx.stroke();
        for (const [a, b] of [
          [0, 1],
          [1, 2],
          [0, 3],
          [3, 4],
          [4, 5],
        ]) {
          line(
            ...(figure.arms[a] as [number, number]),
            ...(figure.arms[b] as [number, number]),
          );
        }
        for (const [x, y] of figure.arms) {
          ctx.beginPath();
          ctx.arc(x, y, 4.3, 0, Math.PI * 2);
          ctx.fillStyle = color("--diagram-bg");
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    draw();
    const observer = new MutationObserver(draw);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return (
    <figure className="pose-illustration">
      <canvas ref={canvas} width={480} height={226} aria-hidden="true" />
      <figcaption>
        <span>
          <i className="role-dot reference" />
          参考
        </span>
        <span>
          <i className="role-dot attempt" />
          模仿
        </span>
        <span>姿态对比示意</span>
      </figcaption>
    </figure>
  );
}

export function Workbench({
  jobs,
  loading,
  error,
  navigate,
  ...actions
}: HistoryActions & {
  jobs: Job[];
  loading: boolean;
  error: string;
  navigate: (page: Page) => void;
}) {
  const stats = [
    { label: "本地记录", value: jobs.length, icon: History },
    {
      label: "已完成分析",
      value: jobs.filter((job) => job.status === "completed").length,
      icon: CircleCheck,
    },
    {
      label: "视频需调整",
      value: jobs.filter((job) => job.status === "rejected").length,
      icon: CircleAlert,
    },
  ];
  return (
    <>
      <section className="surface studio-intro">
        <div className="intro-content">
          <span className="intro-kicker">
            <ScanLine size={16} />
            三维视觉工作台
          </span>
          <h1>动作与表情分析</h1>
          <div className="intro-actions">
            <Button variant="primary" onClick={() => navigate("analysis")}>
              <Video size={17} />
              双视频分析
              <ArrowUpRight size={16} />
            </Button>
            <Button disabled={actions.busy} onClick={() => navigate("live")}>
              <Camera size={17} />
              实时跟练
            </Button>
          </div>
        </div>
        <PoseIllustration />
      </section>
      <section className="surface studio-overview" aria-label="分析概览">
        {stats.map(({ label, value, icon: Icon }) => (
          <div className="overview-stat" key={label}>
            <span className="overview-icon">
              <Icon size={19} />
            </span>
            <div>
              <span>{label}</span>
              <strong className="mono">
                {loading || (error && !jobs.length) ? "—" : value}
              </strong>
            </div>
          </div>
        ))}
      </section>
      <div className="home-columns">
        <section className="surface table-panel recent-panel">
          <div className="section-head">
            <h2>最近分析</h2>
            <Button variant="ghost" onClick={() => navigate("history")}>
              全部记录
              <ArrowRight size={16} />
            </Button>
          </div>
          {loading ? (
            <div
              className="table-skeleton"
              role="status"
              aria-label="正在加载记录"
            >
              <i />
              <i />
            </div>
          ) : jobs.length ? (
            <HistoryTable jobs={jobs.slice(0, 4)} compact {...actions} />
          ) : error ? (
            <Notice>{error}</Notice>
          ) : (
            <HistoryEmpty />
          )}
        </section>
        <section className="surface mode-guide">
          <div className="section-head">
            <h2>挑战模式</h2>
          </div>
          <ul>
            {modes.map(({ id, icon: Icon, label, hint }) => (
              <li key={id}>
                <span className="mode-icon">
                  <Icon size={19} />
                </span>
                <span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
