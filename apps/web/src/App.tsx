import { lazy, Suspense, useEffect, useState } from "react";
import { HashRouter, useLocation, useNavigate } from "react-router";
import type { Persona } from "@maitian/shared";
import { api, type Health } from "./api";
import { AppShell, type Page } from "./components/AppShell";
import { PersonaForm } from "./components/PersonaForm";
import { PersonaProvider, usePersona } from "./state/persona";
import { OverviewPage } from "./pages/OverviewPage";
import { PersonasPage } from "./pages/PersonasPage";
import { BenchmarksPage } from "./pages/BenchmarksPage";
import { LibraryPage } from "./pages/LibraryPage";
import { ArchivePage } from "./pages/ArchivePage";
import { IntelPage } from "./pages/IntelPage";
import { TasksPage } from "./pages/TasksPage";
import { OperationsArchivePage } from "./pages/OperationsArchivePage";
import { OperationsCalendarPage } from "./pages/OperationsCalendarPage";
import { OperationsEpisodePage } from "./pages/OperationsEpisodePage";
import { OperationsBoardPage } from "./pages/OperationsBoardPage";
import { OperationsTrafficPage } from "./pages/OperationsTrafficPage";
import { OperationsSystemPage } from "./pages/OperationsSystemPage";
import { OperationsWidgetPage } from "./pages/OperationsWidgetPage";
import { pageForPath } from "./navigation";
import { Button, Empty } from "./components/ui";

const LazyAgentPage = lazy(() =>
  import("./pages/AgentPage").then((module) => ({ default: module.AgentPage })),
);

function AppInner() {
  const { current, reload, select } = usePersona();
  const location = useLocation();
  const navigate = useNavigate();
  const page = pageForPath(location.pathname);
  const setPage = (next: Page) => navigate(`/${next}`);
  const searchParams = new URLSearchParams(location.search);
  const publishingView = searchParams.get("view");
  const episodeViewId = publishingView?.startsWith("#/ep/")
    ? decodeURIComponent(publishingView.slice("#/ep/".length))
    : null;
  const openCreateParam = searchParams.get("new") === "1";
  const initialScheduleParam = searchParams.get("date") ?? "";
  const [health, setHealth] = useState<Health | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formPersona, setFormPersona] = useState<Persona | null>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  const openNew = () => {
    setFormPersona(null);
    setFormOpen(true);
  };

  const openEdit = () => {
    if (!current) {
      openNew();
      return;
    }
    setFormPersona(current);
    setFormOpen(true);
  };

  const isAgent = page === "agent";
  const isViewportLocked = page === "board" || page === "calendar";

  return (
    <>
      <AppShell
        page={page ?? "board"}
        fullHeight={isAgent || isViewportLocked}
        lockDesktopOnly={isViewportLocked}
        noPadding={isAgent}
        health={health}
        onNewPersona={openNew}
        onOpenPersona={openEdit}
      >
        {page === "overview" ? (
          <OverviewPage
            key={current?.id}
            health={health}
            onNavigate={setPage}
          />
        ) : null}
        {page === "intel" ? (
          <IntelPage key={current?.id} demo={health?.demo} />
        ) : null}
        {page === "personas" ? (
          <PersonasPage key={current?.id} onNavigate={setPage} />
        ) : null}
        {page === "benchmarks" ? (
          <BenchmarksPage
            key={current?.id}
            health={health}
            onNavigate={setPage}
          />
        ) : null}
        {page === "library" ? (
          <LibraryPage key={current?.id} onNavigate={setPage} />
        ) : null}
        {page === "archive" ? <ArchivePage /> : null}
        {page === "tasks" ? <TasksPage key={current?.id} /> : null}
        {page === "publishing" && !episodeViewId ? (
          <OperationsArchivePage
            health={health}
            onNavigate={setPage}
            autoOpenCreate={openCreateParam}
            initialScheduleDate={initialScheduleParam}
          />
        ) : null}
        {page === "publishing" && episodeViewId ? (
          <OperationsEpisodePage id={episodeViewId} demo={health?.demo} />
        ) : null}
        {page === "calendar" ? (
          <OperationsCalendarPage onNavigate={setPage} />
        ) : null}
        {page === "board" ? (
          <OperationsBoardPage health={health} onNavigate={setPage} />
        ) : null}
        {page === "traffic" ? (
          <OperationsTrafficPage demo={health?.demo} onNavigate={setPage} />
        ) : null}
        {page === "system" ? (
          <OperationsSystemPage demo={health?.demo} onNavigate={setPage} />
        ) : null}
        {page === "widget" ? (
          <OperationsWidgetPage onNavigate={setPage} />
        ) : null}
        {page === "agent" ? (
          <Suspense fallback={<Empty>正在加载 Agent…</Empty>}>
            <LazyAgentPage />
          </Suspense>
        ) : null}
        {!page ? (
          <Empty>
            <div style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}>
              <span>没有找到这个页面。</span>
              <Button variant="primary" onClick={() => setPage("board")}>
                返回运营大屏
              </Button>
            </div>
          </Empty>
        ) : null}
      </AppShell>

      {formOpen ? (
        <PersonaForm
          persona={formPersona}
          onClose={() => setFormOpen(false)}
          onSaved={(saved) => {
            setFormOpen(false);
            void reload().then(() => select(saved.id));
          }}
        />
      ) : null}
    </>
  );
}

export default function App() {
  return (
    <HashRouter>
      <PersonaProvider>
        <AppInner />
      </PersonaProvider>
    </HashRouter>
  );
}
