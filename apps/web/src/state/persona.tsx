import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Persona } from "@maitian/shared";
import { api, PERSONAS_INVALIDATED } from "../api";
import { selectAvailablePersona } from "./persona-selection";
import { PersonaContext, type PersonaContextValue } from "./persona-context";
const STORAGE_KEY = "maitian.currentPersona";

export function PersonaProvider({ children }: { children: ReactNode }) {
  const [personas, setPersonas] = useState<Persona[]>([]);
  const personasRef = useRef<Persona[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const currentRef = useRef<string | null>(null);
  const storageRef = useRef(STORAGE_KEY);
  const pending = useRef<Promise<void> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    if (pending.current) return pending.current;
    setLoading(true);
    pending.current = (async () => { try {
      const [result, health] = await Promise.all([api.personas(), api.health()]);
      const key = `${STORAGE_KEY}.${health.demo ? "demo" : "live"}`;
      const stored = localStorage.getItem(key) ?? localStorage.getItem(STORAGE_KEY);
      personasRef.current = result.items;
      setPersonas(result.items);
      setError(null);
      const next = selectAvailablePersona(result.items, currentRef.current, stored);
      if (next) {
        setCurrentId(next.id);
        currentRef.current = next.id;
        localStorage.setItem(key, next.id);
      } else {
        setCurrentId(null);
        currentRef.current = null;
        localStorage.removeItem(key);
      }
      storageRef.current = key;
      localStorage.removeItem(STORAGE_KEY);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
      pending.current = null;
    } })();
    return pending.current;
  }, []);

  useEffect(() => {
    void reload();
    const recover = (event: Event) => {
      const id = (event as CustomEvent<{ personaId?: string }>).detail?.personaId;
      if (id && id !== currentRef.current) return;
      setPersonas([]); void reload();
    };
    const focus = () => { void reload(); };
    window.addEventListener(PERSONAS_INVALIDATED, recover);
    window.addEventListener("focus", focus);
    return () => { window.removeEventListener(PERSONAS_INVALIDATED, recover); window.removeEventListener("focus", focus); };
  }, [reload]);

  const select = useCallback((id: string) => {
    if (!personasRef.current.some((item) => item.id === id)) { void reload(); return; }
    currentRef.current = id;
    setCurrentId(id);
    localStorage.setItem(storageRef.current, id);
  }, [reload]);

  const current = useMemo(() => personas.find((persona) => persona.id === currentId) ?? null, [personas, currentId]);

  return (
    <PersonaContext.Provider value={{ personas, current, loading, error, select, reload }}>{children}</PersonaContext.Provider>
  );
}

export function usePersona(): PersonaContextValue {
  const value = useContext(PersonaContext);
  if (!value) throw new Error("usePersona must be used inside PersonaProvider");
  return value;
}
