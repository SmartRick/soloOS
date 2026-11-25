import { useEffect, useState } from "react";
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
import { AgentPage } from "./pages/AgentPage";
import { IntelPage } from "./pages/IntelPage";

function AppInner() {
  const { current, reload, select } = usePersona();
  const [page, setPage] = useState<Page>("overview");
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
        page={page}
        onNavigate={setPage}
        health={health}
        onNewPersona={openNew}
        onOpenPersona={openEdit}
      >
        {page === "overview" ? <OverviewPage health={health} onNavigate={setPage} /> : null}
        {page === "intel" ? <IntelPage /> : null}
        {page === "personas" ? <PersonasPage onNavigate={setPage} /> : null}
        {page === "benchmarks" ? <BenchmarksPage health={health} onNavigate={setPage} /> : null}
        {page === "library" ? <LibraryPage onNavigate={setPage} /> : null}
        {page === "archive" ? <ArchivePage /> : null}
        {page === "agent" ? <AgentPage /> : null}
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
    <PersonaProvider>
      <AppInner />
    </PersonaProvider>
  );
}
