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
import { OperationsConvertPage } from "./pages/OperationsConvertPage";
import { OperationsSystemPage } from "./pages/OperationsSystemPage";
import { OperationsWidgetPage } from "./pages/OperationsWidgetPage";
import { isOperationsPage, pageForPath } from "./navigation";
import { Button, Empty } from "./components/ui";

const LazyAgentPage = lazy(() => import("./pages/AgentPage").then((module) => ({ default: module.AgentPage })));
const OperationsPage = lazy(() => import("./pages/OriginalOperationsPage").then((module) => ({ default: module.OriginalOperationsPage })));

function AppInner() {
  const { current, reload, select } = usePersona();
  const location = useLocation();
  const navigate = useNavigate();
  const page = pageForPath(location.pathname);
  const setPage = (next: Page) => navigate(`/${next}`);
  const operationsPage = page ? isOperationsPage(page) : false;
  const publishingView = new URLSearchParams(location.search).get("view");
  const episodePreviewId = location.pathname.startsWith("/migration/episode/")
    ? decodeURIComponent(location.pathname.slice("/migration/episode/".length))
    : null;
  const boardPreview = location.pathname === "/migration/board";
  const trafficPreview = location.pathname === "/migration/traffic";
  const convertPreview = location.pathname === "/migration/convert";
  const systemPreview = location.pathname === "/migration/system";
  const widgetPreview = location.pathname === "/migration/widget";
  const nativeBoard = page === "board";
  const nativeSystem = page === "system";
  const nativeWidget = page === "widget";
  const nativeTraffic = page === "traffic";
  const nativeConvert = page === "convert";
  const shellPage = episodePreviewId
    ? "publishing"
    : boardPreview
      ? "board"
      : trafficPreview
        ? "traffic"
        : convertPreview
          ? "convert"
          : systemPreview
            ? "system"
            : widgetPreview
              ? "widget"
              : page;
  const nativePublishing = page === "publishing" && !publishingView;
  const nativeOperations =
    Boolean(episodePreviewId) ||
    boardPreview ||
    trafficPreview ||
    convertPreview ||
    systemPreview ||
    widgetPreview ||
    nativeSystem ||
    nativeWidget ||
    nativeBoard ||
    nativeTraffic ||
    nativeConvert ||
    nativePublishing ||
    page === "calendar";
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

  return (
    <>
      <AppShell
        page={shellPage ?? "board"}
        fullHeight={shellPage === "agent"}
        operations={
          operationsPage ||
          Boolean(episodePreviewId) ||
          boardPreview ||
          trafficPreview ||
          convertPreview ||
          systemPreview ||
          widgetPreview
        }
        health={health}
        onNewPersona={openNew}
        onOpenPersona={openEdit}
      >
        {page === "overview" ? <OverviewPage key={current?.id} health={health} onNavigate={setPage} /> : null}
        {page === "intel" ? <IntelPage key={current?.id} demo={health?.demo} /> : null}
        {page === "personas" ? <PersonasPage key={current?.id} onNavigate={setPage} /> : null}
        {page === "benchmarks" ? <BenchmarksPage key={current?.id} health={health} onNavigate={setPage} /> : null}
        {page === "library" ? <LibraryPage key={current?.id} onNavigate={setPage} /> : null}
        {page === "archive" ? <ArchivePage /> : null}
        {page === "tasks" ? <TasksPage key={current?.id} /> : null}
        {nativePublishing ? <OperationsArchivePage /> : null}
        {page === "calendar" ? <OperationsCalendarPage /> : null}
        {episodePreviewId ? (
          <OperationsEpisodePage id={episodePreviewId} />
        ) : null}
        {nativeBoard || boardPreview ? <OperationsBoardPage /> : null}
        {nativeTraffic || trafficPreview ? <OperationsTrafficPage /> : null}
        {nativeConvert || convertPreview ? <OperationsConvertPage /> : null}
        {nativeSystem || systemPreview ? <OperationsSystemPage /> : null}
        {nativeWidget || widgetPreview ? <OperationsWidgetPage /> : null}
        {page === "agent" ? <Suspense fallback={<Empty>正在加载 Agent…</Empty>}><LazyAgentPage /></Suspense> : null}
        {page && operationsPage && !nativeOperations ? <Suspense fallback={<div className="skeleton" />}><OperationsPage page={page} /></Suspense> : null}
        {!page && !episodePreviewId && !boardPreview && !trafficPreview && !convertPreview && !systemPreview && !widgetPreview ? <Empty>没有找到这个页面。<Button onClick={() => setPage("board")}>返回运营大屏</Button></Empty> : null}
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
    <HashRouter><PersonaProvider>
      <AppInner />
    </PersonaProvider></HashRouter>
  );
}
