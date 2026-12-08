import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Camera,
  Check,
  ChevronRight,
  CircleHelp,
  History,
  LayoutGrid,
  Menu,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ScanLine,
  Settings2,
  ShieldCheck,
  Sun,
  Video,
} from "lucide-react";
import { Button, Modal } from "./Primitives";

export const pageNames = {
  home: "工作台",
  analysis: "双视频分析",
  live: "实时跟练",
  history: "历史记录",
};
export type Page = keyof typeof pageNames;
type Theme = "light" | "dark" | "system";

const pages = [
  { id: "home", icon: LayoutGrid },
  { id: "analysis", icon: Video },
  { id: "live", icon: Camera },
  { id: "history", icon: History },
] as const;
const themes = [
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
  { id: "system", label: "跟随系统", icon: Monitor },
] as const;

export function pageFromHash(): Page {
  const hash = location.hash.slice(1);
  return hash === "analysis" || hash === "live" || hash === "history"
    ? hash
    : "home";
}

function useAppearance() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("poseplay-theme");
    return saved === "dark" || saved === "system" ? saved : "light";
  });
  const [systemDark, setSystemDark] = useState(
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const change = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  const dark = theme === "dark" || (theme === "system" && systemDark);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("poseplay-theme", theme);
  }, [dark, theme]);
  return { theme, dark, setTheme };
}

export function AppShell({
  page,
  title,
  ready,
  busy,
  navigate,
  children,
}: {
  page: Page;
  title: string;
  ready: boolean | null;
  busy: boolean;
  navigate: (page: Page) => void;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("poseplay-sidebar") === "compact",
  );
  const [mobile, setMobile] = useState(false);
  const [help, setHelp] = useState(false);
  const [appearance, setAppearance] = useState(false);
  const { theme, dark, setTheme } = useAppearance();
  useEffect(() => {
    localStorage.setItem(
      "poseplay-sidebar",
      collapsed ? "compact" : "expanded",
    );
  }, [collapsed]);
  useEffect(() => {
    const query = matchMedia("(min-width: 801px)");
    const close = () => {
      if (query.matches) setMobile(false);
    };
    query.addEventListener("change", close);
    return () => query.removeEventListener("change", close);
  }, []);

  function go(next: Page) {
    setMobile(false);
    navigate(next);
  }

  const navigation = (compact: boolean) => (
    <>
      <button
        className="studio-brand"
        aria-label="PosePlay 首页"
        onClick={() => go("home")}
      >
        <span className="brand-icon">
          <ScanLine size={21} />
        </span>
        <span className="brand-copy">
          <strong>PosePlay</strong>
          <small>动作捕捉工作台</small>
        </span>
      </button>
      <nav className="studio-navigation" aria-label="主导航">
        <small className="nav-caption">工作区</small>
        {pages.map(({ id, icon: Icon }) => (
          <button
            key={id}
            className="nav-item"
            aria-label={pageNames[id]}
            aria-current={page === id ? "page" : undefined}
            disabled={id === "live" && busy}
            onClick={() => go(id)}
          >
            <Icon size={18} />
            <span>{pageNames[id]}</span>
            {compact && (
              <span className="nav-tooltip" aria-hidden="true">
                {pageNames[id]}
              </span>
            )}
          </button>
        ))}
        <small className="nav-caption support-caption">支持</small>
        <button
          className="nav-item"
          aria-label="使用帮助"
          onClick={() => {
            setMobile(false);
            setHelp(true);
          }}
        >
          <CircleHelp size={18} />
          <span>使用帮助</span>
          {compact && (
            <span className="nav-tooltip" aria-hidden="true">
              使用帮助
            </span>
          )}
        </button>
        <button
          className="nav-item"
          aria-label="外观设置"
          onClick={() => {
            setMobile(false);
            setAppearance(true);
          }}
        >
          <Settings2 size={18} />
          <span>外观设置</span>
          {compact && (
            <span className="nav-tooltip" aria-hidden="true">
              外观设置
            </span>
          )}
        </button>
      </nav>
      <div className="sidebar-footer">
        <ShieldCheck size={17} />
        <span>视频仅在本机处理</span>
      </div>
    </>
  );
  return (
    <div className="studio-shell" data-collapsed={collapsed}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        跳到主要内容
      </a>
      <aside className="studio-sidebar">{navigation(collapsed)}</aside>
      <div className="studio-body">
        <header className="studio-header">
          <Button
            variant="ghost"
            className="icon-button desktop-sidebar-toggle"
            aria-label={collapsed ? "展开侧边栏" : "折叠侧边栏"}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? (
              <PanelLeftOpen size={19} />
            ) : (
              <PanelLeftClose size={19} />
            )}
          </Button>
          <Button
            variant="ghost"
            className="icon-button mobile-sidebar-toggle"
            aria-label="打开导航"
            aria-expanded={mobile}
            onClick={() => setMobile(true)}
          >
            <Menu size={20} />
          </Button>
          <nav className="breadcrumb" aria-label="面包屑">
            <button onClick={() => go("home")}>PosePlay</button>
            <ChevronRight size={14} aria-hidden="true" />
            <span aria-current="page">{title}</span>
          </nav>
          <div className="header-actions">
            <span className={"model-status " + (ready ? "model-ready" : "")}>
              <i />
              {ready === null
                ? "正在检查模型"
                : ready
                  ? "本地模型已就绪"
                  : "本地模型未就绪"}
            </span>
            <Button
              variant="ghost"
              className="header-guide"
              onClick={() => setHelp(true)}
            >
              <CircleHelp size={16} />
              拍摄指南
            </Button>
            <Button
              variant="ghost"
              className="icon-button theme-toggle"
              title={dark ? "切换到浅色主题" : "切换到深色主题"}
              aria-label={dark ? "切换到浅色主题" : "切换到深色主题"}
              onClick={() => setTheme(dark ? "light" : "dark")}
            >
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </Button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>
          <div className="page-content" key={page}>
            {children}
          </div>
        </main>
      </div>
      <Modal
        open={mobile}
        onClose={() => setMobile(false)}
        title="导航"
        className="navigation-sheet"
      >
        {navigation(false)}
      </Modal>
      <Modal
        open={appearance}
        onClose={() => setAppearance(false)}
        title="外观设置"
      >
        <p>选择工作台主题。设置会保存在此浏览器。</p>
        <div className="theme-options">
          {themes.map(({ id, label, icon: Icon }) => (
            <Button
              key={id}
              aria-pressed={theme === id}
              onClick={() => setTheme(id)}
            >
              <Icon size={18} />
              {label}
              {theme === id && <Check size={15} />}
            </Button>
          ))}
        </div>
      </Modal>
      <Modal
        open={help}
        onClose={() => setHelp(false)}
        title="拍摄指南"
        closeLabel="关闭拍摄指南"
      >
        <p>拍清楚，才能评得准。</p>
        <ol className="guide-list">
          <li>
            <strong>单人、正面、固定机位</strong>
            <span>参考和模仿尽量使用相近的拍摄角度。</span>
          </li>
          <li>
            <strong>留出上半身活动空间</strong>
            <span>双肩、双肘和双腕完整入镜。综合模式还要拍清面部。</span>
          </li>
          <li>
            <strong>面向光源</strong>
            <span>避免背光，也别让头发、衣物或其他物体遮挡脸部和手臂。</span>
          </li>
          <li>
            <strong>准备 3–15 秒的视频</strong>
            <span>每段最多 100 MB。优先使用 H.264 MP4。</span>
          </li>
        </ol>
        <div className="modal-actions">
          <Button variant="primary" onClick={() => setHelp(false)}>
            开始练习
            <ArrowUpRight size={16} />
          </Button>
        </div>
      </Modal>
    </div>
  );
}
