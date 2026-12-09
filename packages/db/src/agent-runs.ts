import { asString, nowIso, parseJson, type DB, type Row } from "./helpers.js";

export interface AgentRun {
  id: string;
  personaId: string | null;
  goal: string;
  messages: unknown[];
  toolCalls: unknown[];
  result: string;
  status: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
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
    model: asString(row.model),
    promptTokens: Number(row.prompt_tokens ?? 0),
    completionTokens: Number(row.completion_tokens ?? 0),
    totalTokens: Number(row.total_tokens ?? 0),
    costUsd: Number(row.cost_usd ?? 0),
    createdAt: asString(row.created_at),
    finishedAt: row.finished_at == null ? null : asString(row.finished_at),
  };
}

export class AgentRunRepository {
  constructor(private readonly db: DB) {}

  start(input: {
    id: string;
    personaId?: string;
    goal: string;
    messages: unknown[];
    model?: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO agent_runs (id, persona_id, goal, messages_json, model, status, created_at)
         VALUES (?,?,?,?,?, 'running', ?)`,
      )
      .run(
        input.id,
        input.personaId ?? null,
        input.goal,
        JSON.stringify(input.messages),
        input.model ?? "",
        nowIso(),
      );
  }

  finish(
    id: string,
    patch: {
      result?: string;
      toolCalls?: unknown[];
      status?: string;
      model?: string;
      promptTokens?: number;
      completionTokens?: number;
      totalTokens?: number;
      costUsd?: number;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE agent_runs SET
          result=COALESCE(?,result),
          tool_calls_json=COALESCE(?,tool_calls_json),
          model=COALESCE(?,model),
          prompt_tokens=COALESCE(?,prompt_tokens),
          completion_tokens=COALESCE(?,completion_tokens),
          total_tokens=COALESCE(?,total_tokens),
          cost_usd=COALESCE(?,cost_usd),
          status=?,
          finished_at=?
         WHERE id=?`,
      )
      .run(
        patch.result ?? null,
        patch.toolCalls ? JSON.stringify(patch.toolCalls) : null,
        patch.model ?? null,
        patch.promptTokens ?? null,
        patch.completionTokens ?? null,
        patch.totalTokens ?? null,
        patch.costUsd ?? null,
        patch.status ?? "done",
        nowIso(),
        id,
      );
  }

  list(personaId: string, limit = 50): AgentRun[] {
    return (
      this.db
        .prepare("SELECT * FROM agent_runs WHERE persona_id=? ORDER BY created_at DESC LIMIT ?")
        .all(personaId, Math.min(Math.max(limit, 1), 200)) as Row[]
    ).map(mapRun);
  }
}
