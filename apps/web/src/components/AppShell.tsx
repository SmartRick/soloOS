import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Health } from "../api";
import { usePersona } from "../state/persona";
import { Button } from "./ui";
import {
  ListIcon,
  CaretUpIcon,
  PencilSimpleIcon,
} from "@phosphor-icons/react";
import { Link, useLocation, useNavigate } from "react-router";
import { NAV_GROUPS, NAV_ITEMS, type Page } from "../navigation";
import { Clock } from "./Clock";

export type { Page } from "../navigation";

function PersonaSwitcher({ onNew }: { onNew: () => void }) {
  const { personas, current, select } = usePersona();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node))
        setOpen(false);
    };
    document.addEventListener("pointerdown", handler);
    return () => document.removeEventListener("pointerdown", handler);
  }, [open]);

  return (
    <div className="persona-switcher" ref={ref}>
      <button
        className="persona-trigger"
        aria-expanded={open}
        aria-label="切换创作画像"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar">{current?.name.slice(0, 1) ?? "?"}</span>
        <span style={{ minWidth: 0, textAlign: "left" }}>
          <div
            style={{
              fontWeight: 600,
              fontSize: 13,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {current?.name ?? "未选择画像"}
          </div>
          <div style={{ fontSize: 11, color: "var(--t3)" }}>
            {current?.vertical || (current ? "未设置赛道" : "先创建一个画像")}
          </div>
        </span>
        <CaretUpIcon size={14} className="persona-caret" aria-hidden="true" />
      </button>
      {open ? (
        <div className="persona-menu">
          {personas.map((persona) => (
            <button
              key={persona.id}
              className={persona.id === current?.id ? "on" : ""}
              onClick={() => {
                if (
                  persona.id !== current?.id &&
                  location.pathname === "/agent"
                )
                  navigate("/agent", { replace: true });
                select(persona.id);
                setOpen(false);
              }}
            >
              <span className="avatar">{persona.name.slice(0, 1)}</span>
              <span style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 550 }}>
                  {persona.name}
                </div>
                <div style={{ fontSize: 11, color: "var(--t3)" }}>
                  {persona.vertical || "未设置赛道"}
                </div>
              </span>
              <span className="meta">{persona.keywords.length} 词</span>
            </button>
          ))}
          {personas.length === 0 ? (
            <div
              style={{ padding: "10px 12px", color: "var(--t3)", fontSize: 12 }}
            >
              还没有画像
            </div>
          ) : null}
          <button
            onClick={() => {
              setOpen(false);
              onNew();
            }}
            style={{ color: "var(--accent)", fontWeight: 600 }}
          >
            <span
              className="avatar"
              style={{
                background: "var(--accent-soft)",
                color: "var(--accent)",
              }}
            >
              +
            </span>
            新建画像
          </button>
        </div>
      ) : null}
    </div>
  );
}

function GlobalDataTip() {
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tip = tipRef.current;
    if (!tip) return;
    const onMove = (event: MouseEvent) => {
      const target = (event.target as Element | null)?.closest?.(
        "[data-tip]",
      ) as HTMLElement | SVGElement | null;
      const text = target?.getAttribute("data-tip") ?? "";
      if (!target || !text) {
        tip.style.display = "none";
        return;
      }
      tip.textContent = text;
      tip.style.display = "block";
      const rect = tip.getBoundingClientRect();
      const left = Math.max(
        8,
        Math.min(window.innerWidth - rect.width - 8, event.clientX + 14),
      );
      const top =
        event.clientY - rect.height - 14 >= 8
          ? event.clientY - rect.height - 14
          : Math.min(window.innerHeight - rect.height - 8, event.clientY + 18);
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    };
    const onLeave = () => {
      tip.style.display = "none";
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseleave", onLeave);
    window.addEventListener("scroll", onLeave, true);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("scroll", onLeave, true);
    };
  }, []);

  return <div ref={tipRef} className="ops-tooltip" role="tooltip" />;
}

export function AppShell({
  page,
  fullHeight = false,
  lockDesktopOnly = false,
  noPadding = false,
  health,
  onNewPersona,
  onOpenPersona,
  children,
}: {
  page: Page;
  fullHeight?: boolean;
  lockDesktopOnly?: boolean;
  noPadding?: boolean;
  health: Health | null;
  onNewPersona: () => void;
  onOpenPersona: () => void;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem("maitian.sidebar.collapsed");
      return saved === null
        ? window.matchMedia("(max-width: 1100px)").matches
        : saved === "true";
    } catch {
      return false;
    }
  });

  const toggleNavigation = () => {
    if (window.matchMedia("(max-width: 760px)").matches) {
      setMenuOpen((open) => !open);
    } else {
      setCollapsed((value) => {
        try {
          localStorage.setItem("maitian.sidebar.collapsed", String(!value));
        } catch {
          /* Storage may be unavailable. */
        }
        return !value;
      });
    }
  };

  const shellClasses = [
    "app",
    "app-intelligence",
    "app-unified",
    fullHeight ? "app-full-height" : "",
    lockDesktopOnly ? "app-lock-desktop" : "",
    noPadding ? "app-no-padding" : "",
    collapsed ? "sidebar-is-collapsed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={shellClasses}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        跳到内容
      </a>
      {menuOpen ? (
        <button
          className="nav-scrim"
          aria-label="关闭菜单"
          onClick={() => setMenuOpen(false)}
        />
      ) : null}
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <img
            className="brand-mark"
            src="/brand/maitian.png"
            alt="麦田 Logo"
            width="36"
            height="36"
          />
          <div>
            <div className="brand-name">麦田</div>
            <div className="brand-sub">内容 · 发布 · 情报</div>
          </div>
        </div>
        <nav className="nav" aria-label="工作台导航">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => (
                <Link
                  key={item.id}
                  to={`/${item.id}`}
                  className={`nav-item ${page === item.id ? "on" : ""}`}
                  aria-label={item.label}
                  title={item.label}
                  aria-current={page === item.id ? "page" : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  <item.icon
                    size={19}
                    weight={page === item.id ? "duotone" : "regular"}
                    className="nav-icon"
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-persona">
          <PersonaSwitcher onNew={onNewPersona} />
          <Button
            size="sm"
            variant="ghost"
            onClick={onOpenPersona}
            aria-label="编辑画像"
            title="编辑画像"
          >
            <PencilSimpleIcon size={17} />
          </Button>
        </div>
      </aside>

      <main className="main" id="main-content" tabIndex={-1}>
        <header className="topbar">
          <button
            className="sidebar-toggle ui-icon-button"
            aria-label="切换导航栏"
            title="展开或收起导航"
            onClick={toggleNavigation}
          >
            <ListIcon size={21} />
          </button>
          <div>
            <h1 className="topbar-title">
              {NAV_ITEMS.find((item) => item.id === page)?.label}
              {health?.demo ? (
                <span className="demo-label">演示模式</span>
              ) : null}
            </h1>
          </div>
          <div className="topbar-right">
            <Clock />
          </div>
        </header>
        <div className="content">{children}</div>
      </main>
      <GlobalDataTip />
    </div>
  );
}
