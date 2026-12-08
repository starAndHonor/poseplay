import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  LoaderCircle,
  X,
} from "lucide-react";

export function Button({
  variant = "outline",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "outline" | "ghost" | "danger";
}) {
  return (
    <button
      type="button"
      className={"button button-" + variant + " " + className}
      {...props}
    />
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="notice" role="alert">
      <AlertCircle size={18} />
      <div>{children}</div>
    </div>
  );
}

const statuses: Record<string, { label: string; tone: string }> = {
  completed: { label: "分析完成", tone: "success" },
  ready: { label: "参考已就绪", tone: "success" },
  queued: { label: "等待分析", tone: "neutral" },
  processing: { label: "正在分析", tone: "active" },
  rejected: { label: "视频需调整", tone: "warning" },
  failed: { label: "分析失败", tone: "danger" },
  interrupted: { label: "已中断", tone: "warning" },
  cancelled: { label: "已取消", tone: "neutral" },
};

export function statusLabel(status: string) {
  return statuses[status]?.label ?? status;
}

export function StatusBadge({ status }: { status: string }) {
  const tone = statuses[status]?.tone ?? "neutral";
  const Icon =
    tone === "success"
      ? CheckCircle2
      : tone === "active"
        ? LoaderCircle
        : Clock3;
  return (
    <span className={"badge badge-" + tone}>
      <Icon size={13} />
      {statusLabel(status)}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  className = "",
  closeLabel = "关闭弹窗",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
  closeLabel?: string;
}) {
  const element = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = element.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={element}
      className={"modal " + className}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-content">
        <div className="modal-heading">
          <h2 id={titleId}>{title}</h2>
          <Button
            variant="ghost"
            className="icon-button"
            aria-label={closeLabel}
            onClick={onClose}
          >
            <X size={18} />
          </Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
