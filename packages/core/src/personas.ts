import type { Persona, PersonaInput, PersonaUpdate } from "@maitian/shared";
import type {
  BenchmarkRepository,
  Insight,
  InsightRepository,
  OwnAccountRepository,
  PersonaRepository,
} from "@maitian/db";

export interface PersonaContext {
  persona: Persona;
  accounts: ReturnType<OwnAccountRepository["list"]>;
  benchmarks: ReturnType<BenchmarkRepository["list"]>;
  insights: Insight[];
}

export class PersonaService {
  constructor(
    private readonly personas: PersonaRepository,
    private readonly accounts: OwnAccountRepository,
    private readonly benchmarks: BenchmarkRepository,
    private readonly insights: InsightRepository,
  ) {}

  list(includeArchived = false): Persona[] {
    return this.personas.list(includeArchived);
  }

  get(id: string): Persona | null {
    return this.personas.get(id);
  }

  create(input: PersonaInput): Persona {
    return this.personas.create(input);
  }

  update(id: string, patch: PersonaUpdate): Persona {
    return this.personas.update(id, patch);
  }

  archive(id: string): void {
    this.personas.archive(id);
  }

  restore(id: string): Persona | null {
    return this.personas.restore(id);
  }

  context(id: string): PersonaContext | null {
    const persona = this.personas.get(id);
    if (!persona) return null;
    return {
      persona,
      accounts: this.accounts.list(id),
      benchmarks: this.benchmarks.list(id),
      insights: this.insights.list(id, 20),
    };
  }

  ensureDefault(): Persona {
    const existing = this.personas.list(true);
    if (existing.length > 0) return existing[0] as Persona;
    return this.personas.create({
      name: "默认画像",
      vertical: "",
      positioning: "",
      audience: "",
      goal: "",
      motivation: "",
      tone: "",
      taboos: [],
      formats: [],
      cadence: "",
      keywords: [],
    });
  }
}
