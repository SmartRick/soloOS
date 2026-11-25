import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Persona } from "@maitian/shared";
import { api } from "../api";

interface PersonaContextValue {
  personas: Persona[];
  current: Persona | null;
  loading: boolean;
  error: string | null;
  select: (id: string) => void;
  reload: () => Promise<void>;
}

const Ctx = createContext<PersonaContextValue | null>(null);
const STORAGE_KEY = "maitian.currentPersona";

export function PersonaProvider({ children }: { children: ReactNode }) {
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.personas();
      setPersonas(result.items);
      setError(null);
      const next =
        result.items.find((persona) => persona.id === currentId) ??
        result.items.find((persona) => persona.id === localStorage.getItem(STORAGE_KEY)) ??
        result.items[0] ??
        null;
      if (next) {
        setCurrentId(next.id);
        localStorage.setItem(STORAGE_KEY, next.id);
      } else {
        setCurrentId(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [currentId]);

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const select = useCallback((id: string) => {
    setCurrentId(id);
    localStorage.setItem(STORAGE_KEY, id);
  }, []);

  const current = useMemo(() => personas.find((persona) => persona.id === currentId) ?? null, [personas, currentId]);

  return (
    <Ctx.Provider value={{ personas, current, loading, error, select, reload }}>{children}</Ctx.Provider>
  );
}

export function usePersona(): PersonaContextValue {
  const value = useContext(Ctx);
  if (!value) throw new Error("usePersona must be used inside PersonaProvider");
  return value;
}
