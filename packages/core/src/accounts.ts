import type { OwnAccount, OwnAccountInput } from "@maitian/shared";
import type { OwnAccountRepository, PersonaRepository } from "@maitian/db";

export class AccountService {
  constructor(
    private readonly personas: PersonaRepository,
    private readonly accounts: OwnAccountRepository,
  ) {}

  list(personaId: string): OwnAccount[] {
    return this.accounts.list(personaId);
  }

  add(personaId: string, input: OwnAccountInput): OwnAccount {
    if (!this.personas.get(personaId)) throw new Error(`persona not found: ${personaId}`);
    return this.accounts.add(personaId, input);
  }

  remove(id: string): void {
    this.accounts.remove(id);
  }
}
