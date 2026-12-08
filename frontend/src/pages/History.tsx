import { useState } from "react";
import {
  ArrowDownUp,
  ArrowUpRight,
  Camera,
  FolderClock,
  Search,
  Trash2,
  Video,
} from "lucide-react";
import { jobMode, jobTime, modes, type Job } from "../analysis/types";
import {
  Button,
  Modal,
  Notice,
  StatusBadge,
  statusLabel,
} from "../ui/Primitives";

export type HistoryActions = {
  busy: boolean;
  onOpen: (job: Job) => void;
  onResume: (job: Job) => void;
  onDelete: (job: Job) => void;
};

function JobIdentity({ job }: { job: Job }) {
  const live = job.kind === "live_reference";
  return (
    <span className="job-identity">
      <span className="job-icon">
        {live ? <Camera size={17} /> : <Video size={17} />}
      </span>
      <span>
        <strong>{live ? "实时参考" : "模仿分析"}</strong>
        <small className="mono">{job.id.slice(0, 8)}</small>
      </span>
    </span>
  );
}

export function HistoryTable({
  jobs,
  busy,
  onOpen,
  onResume,
  onDelete,
  compact = false,
}: HistoryActions & {
  jobs: Job[];
  compact?: boolean;
}) {
  const [detail, setDetail] = useState<Job | null>(null);
  return (
    <>
      <table className={"history-table" + (compact ? " compact-history" : "")}>
        <thead>
          <tr>
            <th scope="col">任务</th>
            <th scope="col">模式</th>
            <th scope="col">状态</th>
            <th scope="col">分析时间</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => {
            const active =
              job.status === "queued" || job.status === "processing";
            return (
              <tr key={job.id}>
                <td>
                  <JobIdentity job={job} />
                </td>
                <td data-label="模式">{jobMode(job)}</td>
                <td data-label="状态">
                  <StatusBadge status={job.status} />
                </td>
                <td className="history-time mono" data-label="分析时间">
                  {jobTime(job)}
                </td>
                <td>
                  <div className="row-actions">
                    {job.status === "completed" ? (
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => onOpen(job)}
                      >
                        查看结果
                        <ArrowUpRight size={14} />
                      </Button>
                    ) : active && job.kind !== "live_reference" ? (
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => onResume(job)}
                      >
                        恢复进度
                        <ArrowUpRight size={14} />
                      </Button>
                    ) : (
                      <Button variant="ghost" onClick={() => setDetail(job)}>
                        查看详情
                      </Button>
                    )}
                    {!active && !compact && (
                      <Button
                        variant="ghost"
                        className="icon-button row-delete"
                        aria-label="清理记录"
                        title="清理记录"
                        disabled={busy}
                        onClick={() => onDelete(job)}
                      >
                        <Trash2 size={16} />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Modal open={!!detail} onClose={() => setDetail(null)} title="任务详情">
        {detail && (
          <div className="job-details">
            <StatusBadge status={detail.status} />
            <p>{detail.error || detail.stage || "此任务未生成分析结果。"}</p>
            <dl>
              <dt>分析模式</dt>
              <dd>{jobMode(detail)}</dd>
              <dt>分析时间</dt>
              <dd>{jobTime(detail)}</dd>
              <dt>任务编号</dt>
              <dd className="mono">{detail.id}</dd>
            </dl>
          </div>
        )}
      </Modal>
    </>
  );
}

export function HistoryEmpty({
  filtered = false,
  children,
}: {
  filtered?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="history-empty">
      <div className="empty-icon">
        <FolderClock size={22} />
      </div>
      <strong>{filtered ? "没有符合条件的记录" : "还没有练习记录"}</strong>
      <span>
        {filtered
          ? "试试其他关键词或挑战模式。"
          : "完成分析后，可在这里恢复结果和同步回放。"}
      </span>
      {children}
    </div>
  );
}

export function HistoryPage({
  jobs,
  loading,
  error,
  onRefresh,
  onStart,
  ...actions
}: HistoryActions & {
  jobs: Job[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onStart: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [ascending, setAscending] = useState(false);
  const query = search.trim().toLowerCase();
  const filtered = jobs
    .filter(
      (job) =>
        (!filter || job.mode === filter) &&
        [
          job.id,
          jobMode(job),
          statusLabel(job.status),
          jobTime(job),
          job.kind === "live_reference" ? "实时参考" : "模仿分析",
        ]
          .join(" ")
          .toLowerCase()
          .includes(query),
    )
    .sort(
      (left, right) =>
        ((left.created_at ?? 0) - (right.created_at ?? 0)) *
        (ascending ? 1 : -1),
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>历史记录</h1>
          <p>恢复分析结果、回放视频，或清理本机保存的练习。</p>
        </div>
        <Button variant="primary" onClick={onStart}>
          <Video size={17} />
          新建分析
        </Button>
      </div>
      {error && (
        <Notice>
          <p>{error}</p>
          <Button onClick={onRefresh}>刷新记录</Button>
        </Notice>
      )}
      <section className="surface table-panel" aria-label="本机分析记录">
        <div className="section-head">
          <div>
            <h2>本机分析记录</h2>
            <p>{loading ? "正在读取本机记录" : "共 " + jobs.length + " 条"}</p>
          </div>
        </div>
        <div className="table-tools">
          <label className="search-field">
            <Search size={17} />
            <input
              type="search"
              aria-label="搜索历史记录"
              placeholder="按任务编号、状态或时间搜索"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <select
            aria-label="筛选分析模式"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="">全部模式</option>
            {modes.map((mode) => (
              <option key={mode.id} value={mode.id}>
                {mode.label}
              </option>
            ))}
          </select>
          <Button
            aria-label="切换记录排序"
            onClick={() => setAscending(!ascending)}
          >
            <ArrowDownUp size={16} />
            {ascending ? "最早优先" : "最新优先"}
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
            <i />
          </div>
        ) : filtered.length ? (
          <HistoryTable jobs={filtered} {...actions} />
        ) : (
          <HistoryEmpty filtered={!!(query || filter)}>
            {query || filter ? (
              <Button
                onClick={() => {
                  setSearch("");
                  setFilter("");
                }}
              >
                清除筛选
              </Button>
            ) : (
              <Button onClick={onStart}>
                开始一次练习
                <ArrowUpRight size={15} />
              </Button>
            )}
          </HistoryEmpty>
        )}
      </section>
    </>
  );
}
