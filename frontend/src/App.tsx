import { useEffect, useState } from "react";
import { Camera, Trash2 } from "lucide-react";
import LiveChallenge from "./LiveChallenge";
import { useAnalysis } from "./analysis/useAnalysis";
import type { Job } from "./analysis/types";
import { AnalysisPage } from "./pages/Analysis";
import { HistoryPage, type HistoryActions } from "./pages/History";
import { Workbench } from "./pages/Workbench";
import { AppShell, pageFromHash, pageNames, type Page } from "./ui/AppShell";
import { Button, Modal, Notice } from "./ui/Primitives";

export default function App() {
  const analysis = useAnalysis();
  const [page, setPage] = useState(pageFromHash);
  const [deleteJob, setDeleteJob] = useState<Job | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [liveDepth, setLiveDepth] = useState(false);
  const { busy, stopPlayback, refreshHistory } = analysis;

  useEffect(() => {
    const change = () => {
      const next = pageFromHash();
      if (busy && next === "live") {
        history.replaceState(null, "", "#analysis");
        setPage("analysis");
      } else {
        setPage(next);
      }
      stopPlayback();
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, [busy, stopPlayback]);

  function navigate(next: Page) {
    if (next === "live" && busy) return;
    if (next === page) return;
    stopPlayback();
    history.pushState(
      null,
      "",
      next === "home" ? location.pathname + location.search : "#" + next,
    );
    setPage(next);
    window.scrollTo(0, 0);
    if (next === "home" || next === "history") void refreshHistory();
  }

  function confirmDelete(job: Job) {
    setDeleteError(false);
    setDeleteJob(job);
  }
  async function remove() {
    if (!deleteJob || deleting) return;
    setDeleting(true);
    const deleted = await analysis.removeHistory(deleteJob);
    setDeleting(false);
    if (deleted) setDeleteJob(null);
    else setDeleteError(true);
  }

  const historyActions: HistoryActions = {
    busy,
    onOpen: async (job) => {
      if (await analysis.openHistory(job)) navigate("analysis");
    },
    onResume: (job) => {
      analysis.resume(job);
      navigate("analysis");
    },
    onDelete: confirmDelete,
  };
  const title =
    page === "analysis" && analysis.result ? "分析结果" : pageNames[page];
  return (
    <AppShell
      page={page}
      title={title}
      ready={analysis.ready}
      navigate={navigate}
      busy={busy}
    >
      {page === "home" && (
        <Workbench
          jobs={analysis.history}
          loading={analysis.historyLoading}
          error={analysis.historyError}
          navigate={navigate}
          {...historyActions}
        />
      )}
      {page === "analysis" && (
        <AnalysisPage
          state={analysis}
          onDelete={() => {
            if (analysis.job) confirmDelete(analysis.job);
          }}
        />
      )}
      {page === "live" && (
        <>
          <div className="page-heading live-heading">
            <div>
              <h1>实时跟练</h1>
              <p>跟着参考视频练习，边录制边查看姿态与表情相似度。</p>
            </div>
            <span className="badge badge-neutral">
              <Camera size={15} />
              使用本机摄像头
            </span>
          </div>
          {analysis.error && <Notice>{analysis.error}</Notice>}
          <LiveChallenge
            reference={analysis.reference}
            mode={analysis.mode}
            mirror={analysis.mirror}
            depthEnabled={liveDepth}
            onReference={(file) => analysis.changeFile("reference", file)}
            onMode={analysis.setMode}
            onMirror={analysis.setMirror}
            onDepth={setLiveDepth}
            onFinished={(file) => {
              navigate("analysis");
              void analysis.submit(file, liveDepth);
            }}
          />
        </>
      )}
      {page === "history" && (
        <HistoryPage
          jobs={analysis.history}
          loading={analysis.historyLoading}
          error={analysis.historyError}
          onRefresh={refreshHistory}
          onStart={() => {
            if (!busy) analysis.clearResult();
            navigate("analysis");
          }}
          {...historyActions}
        />
      )}
      <Modal
        open={!!deleteJob}
        onClose={() => {
          if (!deleting) setDeleteJob(null);
        }}
        title="清理这条记录？"
      >
        <p>此操作会删除本机保存的视频、分析结果和三维回放数据。</p>
        {deleteError && (
          <Notice>{analysis.historyError || "清理失败，请重试。"}</Notice>
        )}
        <div className="modal-actions">
          <Button disabled={deleting} onClick={() => setDeleteJob(null)}>
            取消
          </Button>
          <Button
            variant="danger"
            disabled={deleting}
            onClick={() => void remove()}
          >
            <Trash2 size={16} />
            {deleting ? "正在清理…" : "确认清理"}
          </Button>
        </div>
      </Modal>
    </AppShell>
  );
}
