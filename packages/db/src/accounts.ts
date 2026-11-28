import type { OwnAccount, OwnAccountInput } from "@maitian/shared";
import {
  asBoolean,
  asNumber,
  asString,
  nowIso,
  type DB,
  type Row,
} from "./helpers.js";

function mapAccount(row: Row): OwnAccount {
  return {
    id: asString(row.id),
    personaId: asString(row.persona_id),
    platform: asString(row.platform) as OwnAccount["platform"],
    displayName: asString(row.display_name),
    uid: asString(row.uid),
    chromePort: asNumber(row.chrome_port),
    chromeProfile:
      row.chrome_profile == null ? null : asString(row.chrome_profile),
    avatarUrl: asString(row.avatar_url),
    enabled: asBoolean(row.enabled),
    createdAt: asString(row.created_at),
  };
}

export class OwnAccountRepository {
  constructor(private readonly db: DB) {}

  list(personaId: string): OwnAccount[] {
    return this.db
      .prepare(
        "SELECT * FROM own_accounts WHERE persona_id = ? ORDER BY created_at",
      )
      .all(personaId)
      .map((row) => mapAccount(row as Row));
  }

  get(id: string): OwnAccount | null {
    const row = this.db
      .prepare("SELECT * FROM own_accounts WHERE id = ?")
      .get(id) as Row | undefined;
    return row ? mapAccount(row) : null;
  }

  add(personaId: string, input: OwnAccountInput): OwnAccount {
    let key = input.accountKey?.trim() || input.platform;
    const exists = this.db
      .prepare("SELECT 1 FROM own_accounts WHERE id = ?")
      .get(key);
    if (exists) {
      let suffix = 2;
      while (
        this.db
          .prepare("SELECT 1 FROM own_accounts WHERE id = ?")
          .get(`${input.platform}@${suffix}`)
      ) {
        suffix += 1;
      }
      key = `${input.platform}@${suffix}`;
    }
    this.db
      .prepare(
        `INSERT INTO own_accounts
        (id, persona_id, platform, display_name, uid, chrome_port, chrome_profile, enabled, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        key,
        personaId,
        input.platform,
        input.displayName,
        input.uid,
        input.chromePort ?? null,
        input.chromeProfile ?? null,
        input.enabled ? 1 : 0,
        nowIso(),
      );
    return this.get(key) as OwnAccount;
  }

  remove(id: string): void {
    this.db.prepare("DELETE FROM own_accounts WHERE id = ?").run(id);
  }

  update(
    id: string,
    patch: Partial<
      Pick<
        OwnAccount,
        "displayName" | "uid" | "chromePort" | "chromeProfile" | "enabled"
      >
    >,
  ): OwnAccount | null {
    const existing = this.get(id);
    if (!existing) return null;
    const next = { ...existing, ...patch };
    this.db
      .prepare(
        "UPDATE own_accounts SET display_name=?,uid=?,chrome_port=?,chrome_profile=?,enabled=? WHERE id=?",
      )
      .run(
        next.displayName,
        next.uid,
        next.chromePort,
        next.chromeProfile,
        Number(next.enabled),
        id,
      );
    return this.get(id);
  }
}
