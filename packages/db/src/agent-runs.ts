import { asString, nowIso, parseJson, type DB, type Row } from "./helpers.js";

export interface AgentRun {
  id: string;
  personaId: string | null;
  goal: string;
  messages: unknown[];
  toolCalls: unknown[];
  result: string;
  status: string;
  createdAt: string;
  finishedAt: string | null;
}

function mapRun(row: Row): AgentRun {
  return {
    id: asString(row.id),
    personaId: row.persona_id == null ? null : asString(row.persona_id),
    goal: asString(row.goal),
    messages: parseJson<unknown[]>(row.messages_json, []),
    toolCalls: parseJson<unknown[]>(row.tool_calls_json, []),
    result: asString(row.result),
    status: asString(row.status, "running"),
    createdAt: asString(row.created_at),
    finishedAt: row.finished_at == null ? null : asString(row.finished_at),
  };
}

export class AgentRunRepository {
  constructor(private readonly db: DB) {}

  start(input: { id: string; personaId?: string; goal: string; messages: unknown[] }): void {
    this.db
      .prepare(
        `INSERT INTO agent_runs (id, persona_id, goal, messages_json, status, created_at)
         VALUES (?,?,?,?, 'running', ?)`,
      )
      .run(input.id, input.personaId ?? null, input.goal, JSON.stringify(input.messages), nowIso());
  }

  finish(id: string, patch: { result?: string; toolCalls?: unknown[]; status?: string }): void {
    this.db
      .prepare("UPDATE agent_runs SET result=COALESCE(?,result), tool_calls_json=COALESCE(?,tool_calls_json), status=?, finished_at=? WHERE id=?")
      .run(
        patch.result ?? null,
        patch.toolCalls ? JSON.stringify(patch.toolCalls) : null,
        patch.status ?? "done",
        nowIso(),
        id,
      );
  }

  list(personaId: string, limit = 20): AgentRun[] {
    return (
      this.db
        .prepare("SELECT * FROM agent_runs WHERE persona_id=? ORDER BY created_at DESC LIMIT ?")
        .all(personaId, limit) as Row[]
    ).map(mapRun);
  }
}
