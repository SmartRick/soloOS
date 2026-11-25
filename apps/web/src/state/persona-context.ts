import { createContext } from "react";
import type { Persona } from "@maitian/shared";

export interface PersonaContextValue {
  personas: Persona[];
  current: Persona | null;
  loading: boolean;
  error: string | null;
  select: (id: string) => void;
  reload: () => Promise<void>;
}

// Keep context identity stable when the provider component is hot-reloaded.
export const PersonaContext = createContext<PersonaContextValue | null>(null);
