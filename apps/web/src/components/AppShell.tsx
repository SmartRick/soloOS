import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Health } from "../api";
import { usePersona } from "../state/persona";
import { Button } from "./ui";

export type Page = "overview" | "intel" | "personas" | "benchmarks" | "library" | "archive" | "agent";

const NAV: Array<{ id: Page; icon: string; label: string }> = [
  { id: "overview", icon: "◉", label: "总览" },
  { id: "intel", icon: "✧", label: "每日情报" },
  { id: "personas", icon: "◍", label: "画像与账号" },
  { id: "benchmarks", icon: "◎", label: "对标账号" },
  { id: "library", icon: "◇", label: "灵感 / 选题" },
  { id: "archive", icon: "▤", label: "数据存档" },
  { id: "agent", icon: "✦", label: "Agent 情报台" },
];

const PAGE_TITLES: Record<Page, string> = {
  overview: "总览",
  intel: "每日情报",
  personas: "画像与账号",
  benchmarks: "对标账号",
  library: "灵感 / 选题",
  archive: "数据存档",
  agent: "Agent 情报台",
};

function PersonaSwitcher({ onNew }: { onNew: () => void }) {
  const { personas, current, select } = usePersona();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", handler);
    return () => document.removeEventListener("pointerdown", handler);
  }, [open]);

  return (
    <div className="persona-switcher" ref={ref}>
      <button className="persona-trigger" onClick={() => setOpen((value) => !value)}>
        <span className="avatar">{current?.name.slice(0, 1) ?? "?"}</span>
        <span style={{ minWidth: 0, textAlign: "left" }}>
          <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {current?.name ?? "未选择画像"}
          </div>
          <div style={{ fontSize: 11, color: "var(--t3)" }}>
            {current?.vertical || (current ? "未设置赛道" : "先创建一个画像")}
          </div>
        </span>
        <span style={{ marginLeft: "auto", color: "var(--t3)" }}>⌄</span>
      </button>
      {open ? (
        <div className="persona-menu">
          {personas.map((persona) => (
            <button
              key={persona.id}
              className={persona.id === current?.id ? "on" : ""}
              onClick={() => {
                select(persona.id);
                setOpen(false);
              }}
            >
              <span className="avatar">{persona.name.slice(0, 1)}</span>
              <span style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 550 }}>{persona.name}</div>
                <div style={{ fontSize: 11, color: "var(--t3)" }}>{persona.vertical || "未设置赛道"}</div>
              </span>
              <span className="meta">{persona.keywords.length} 词</span>
            </button>
          ))}
          {personas.length === 0 ? (
            <div style={{ padding: "10px 12px", color: "var(--t3)", fontSize: 12 }}>还没有画像</div>
          ) : null}
          <button
            onClick={() => {
              setOpen(false);
              onNew();
            }}
            style={{ color: "var(--accent)", fontWeight: 600 }}
          >
            <span className="avatar" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
              +
            </span>
            新建画像
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({
  page,
  onNavigate,
  health,
  onNewPersona,
  onOpenPersona,
  children,
}: {
  page: Page;
  onNavigate: (page: Page) => void;
  health: Health | null;
  onNewPersona: () => void;
  onOpenPersona: () => void;
  children: ReactNode;
}) {
  const { current } = usePersona();
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" />
          <div>
            <div className="brand-name">麦田</div>
            <div className="brand-sub">CREATOR INTEL</div>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${page === item.id ? "on" : ""}`}
              onClick={() => onNavigate(item.id)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          当前画像：{current?.name ?? "未选择"}
          <br />
          DataXAPI {health?.dataxConfigured ? "已连接" : "未配置"}
          <br />
          Agent {health?.agentConfigured ? "已就绪" : "未配置"}
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <div className="topbar-title">{PAGE_TITLES[page]}</div>
            <div className="topbar-sub">
              {current ? `${current.name} · ${current.vertical || "未设置赛道"}` : "先创建一个创作画像"}
            </div>
          </div>
          <div className="topbar-right">
            <span className="badge">
              <span className={`dot ${health?.dataxConfigured ? "ok" : "warn"}`} />
              DataXAPI
            </span>
            <span className="badge">
              <span className={`dot ${health?.agentConfigured ? "ok" : "warn"}`} />
              Agent
            </span>
            <Button size="sm" variant="ghost" onClick={onOpenPersona}>
              编辑画像
            </Button>
            <PersonaSwitcher onNew={onNewPersona} />
          </div>
        </header>
        <div className="content">{children}</div>
      </main>
    </div>
  );
}
