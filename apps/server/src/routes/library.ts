import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  libraryFolderInputSchema,
  libraryItemInputSchema,
  libraryProposalInputSchema,
  platformSchema,
  publishPlatformSchema,
  LIBRARY_PROPOSAL_STATUSES,
  LIBRARY_STATUSES,
} from "@maitian/shared";
import { LibraryRevisionConflictError } from "@maitian/db";
import { LibraryProposalError } from "@maitian/core";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const personaParams = z.object({ id: z.string().min(1) });
const itemParams = z.object({ id: z.coerce.number().int().positive() });
const folderParams = z.object({
  personaId: z.string().min(1),
  id: z.coerce.number().int().positive(),
});
const versionParams = z.object({
  personaId: z.string().min(1),
  id: z.coerce.number().int().positive(),
  versionId: z.coerce.number().int().positive(),
});
const proposalItemParams = z.object({
  personaId: z.string().min(1),
  id: z.coerce.number().int().positive(),
});
const proposalParams = z.object({
  personaId: z.string().min(1),
  proposalId: z.coerce.number().int().positive(),
});
const proposalQuery = z.object({
  status: z.enum(LIBRARY_PROPOSAL_STATUSES).optional(),
});

const insightInput = z.object({
  personaId: z.string().min(1),
  kind: z.string().max(40).default("note"),
  statement: z.string().trim().min(1).max(2000),
  evidence: z.record(z.string(), z.unknown()).default({}),
  confidence: z.number().min(0).max(1).optional(),
  source: z.string().max(80).default("manual"),
});

const libraryPatch = z.object({
  status: z.enum(LIBRARY_STATUSES).optional(),
  title: z.string().max(200).optional(),
  angle: z.string().max(1000).optional(),
  body: z.string().max(200000).optional(),
  notes: z.string().max(200000).optional(),
  tags: z.array(z.string().max(40)).max(30).optional(),
  targetPlatforms: z.array(publishPlatformSchema).max(12).optional(),
  episodeId: z.string().max(120).nullable().optional(),
  platform: platformSchema.nullable().optional(),
  folderId: z.number().int().positive().nullable().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
});

const folderPatch = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  color: z.string().trim().max(20).optional(),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(400, "invalid request", result.error.issues);
  return result.data;
}

function ownedItem(ctx: AppContext, personaId: string, id: number) {
  const item = ctx.core.library.get(id);
  if (!item || item.personaId !== personaId)
    throw new HttpError(404, "内容不存在或不属于当前画像");
  return item;
}

function ownedFolder(ctx: AppContext, personaId: string, id: number) {
  const folder = ctx.core.library.getFolder(id);
  if (!folder || folder.personaId !== personaId)
    throw new HttpError(404, "文件夹不存在或不属于当前画像");
  return folder;
}

function rethrowProposal(error: unknown): never {
  if (error instanceof LibraryProposalError) {
    if (error.code === "not_found") throw new HttpError(404, error.message);
    if (error.code === "invalid_state") throw new HttpError(409, error.message);
    throw new HttpError(400, error.message);
  }
  if (error instanceof LibraryRevisionConflictError)
    throw new HttpError(409, error.message);
  throw error;
}

export function registerLibraryRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.patch("/api/personas/:personaId/library/:id", async (request) => {
    const { personaId, id } = z
      .object({
        personaId: z.string().min(1),
        id: z.coerce.number().int().positive(),
      })
      .parse(request.params);
    const item = ownedItem(ctx, personaId, id);
    const { expectedRevision, ...patch } = parse(libraryPatch, request.body);
    if (
      item.postId &&
      patch.platform !== undefined &&
      patch.platform !== item.platform
    )
      throw new HttpError(400, "来源平台不可修改");
    try {
      return ctx.core.library.update(id, patch, {
        expectedRevision,
        source: "user",
      });
    } catch (error) {
      if (error instanceof LibraryRevisionConflictError)
        throw new HttpError(409, error.message);
      throw error;
    }
  });

  app.get("/api/personas/:personaId/library/:id", async (request) => {
    const { personaId, id } = z
      .object({
        personaId: z.string().min(1),
        id: z.coerce.number().int().positive(),
      })
      .parse(request.params);
    return ownedItem(ctx, personaId, id);
  });

  app.delete(
    "/api/personas/:personaId/library/:id",
    async (request, reply) => {
      const { personaId, id } = z
        .object({
          personaId: z.string().min(1),
          id: z.coerce.number().int().positive(),
        })
        .parse(request.params);
      ownedItem(ctx, personaId, id);
      ctx.core.library.delete(id);
      return reply.status(204).send();
    },
  );

  app.get("/api/personas/:personaId/library/:id/versions", async (request) => {
    const { personaId, id } = z
      .object({
        personaId: z.string().min(1),
        id: z.coerce.number().int().positive(),
      })
      .parse(request.params);
    ownedItem(ctx, personaId, id);
    return { items: ctx.core.library.listVersions(id) };
  });

  app.post(
    "/api/personas/:personaId/library/:id/versions/:versionId/restore",
    async (request) => {
      const { personaId, id, versionId } = parse(
        versionParams,
        request.params,
      );
      const item = ownedItem(ctx, personaId, id);
      const version = ctx.core.library.version(id, versionId);
      if (!version)
        throw new HttpError(404, "版本不存在");
      try {
        return ctx.core.library.update(
          id,
          {
            title: version.title,
            angle: version.angle,
            body: version.body,
            notes: version.notes,
            status: version.status,
            tags: version.tags,
            folderId: version.folderId,
          },
          { expectedRevision: item.revision, source: "restore" },
        );
      } catch (error) {
        if (error instanceof LibraryRevisionConflictError)
          throw new HttpError(409, error.message);
        throw error;
      }
    },
  );

  app.get(
    "/api/personas/:personaId/library/:id/proposals",
    async (request) => {
      const { personaId, id } = parse(proposalItemParams, request.params);
      ownedItem(ctx, personaId, id);
      const { status } = parse(proposalQuery, request.query);
      return {
        items: ctx.core.libraryProposals.list(personaId, {
          itemId: id,
          status: status ?? "pending",
        }),
      };
    },
  );

  app.get("/api/personas/:personaId/library-proposals", async (request) => {
    const { personaId } = parse(
      z.object({ personaId: z.string().min(1) }),
      request.params,
    );
    if (!ctx.core.personas.get(personaId))
      notFound(`persona not found: ${personaId}`);
    const { status } = parse(proposalQuery, request.query);
    return {
      items: ctx.core.libraryProposals.list(personaId, {
        status: status ?? "pending",
      }),
    };
  });

  app.post(
    "/api/personas/:personaId/library/:id/proposals",
    async (request, reply) => {
      const { personaId, id } = parse(proposalItemParams, request.params);
      ownedItem(ctx, personaId, id);
      const input = parse(libraryProposalInputSchema, request.body);
      try {
        const proposal = ctx.core.libraryProposals.create({
          personaId,
          itemId: id,
          baseRevision: input.baseRevision,
          summary: input.summary,
          patch: input.patch,
        });
        return reply.status(201).send(proposal);
      } catch (error) {
        rethrowProposal(error);
      }
    },
  );

  app.post(
    "/api/personas/:personaId/library-proposals/:proposalId/apply",
    async (request) => {
      const { personaId, proposalId } = parse(proposalParams, request.params);
      const { force } = parse(
        z.object({ force: z.boolean().optional() }),
        request.body ?? {},
      );
      try {
        return ctx.core.libraryProposals.apply(personaId, proposalId, {
          force,
        });
      } catch (error) {
        rethrowProposal(error);
      }
    },
  );

  app.post(
    "/api/personas/:personaId/library-proposals/:proposalId/discard",
    async (request) => {
      const { personaId, proposalId } = parse(proposalParams, request.params);
      try {
        return {
          proposal: ctx.core.libraryProposals.discard(personaId, proposalId),
        };
      } catch (error) {
        rethrowProposal(error);
      }
    },
  );

  app.get("/api/personas/:id/library", async (request) => {
    const { id } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const query = request.query as { status?: string; kind?: string };
    return { items: ctx.core.library.list(id, query.status, query.kind) };
  });

  app.post("/api/library", async (request, reply) => {
    const input = parse(libraryItemInputSchema, request.body);
    if (!ctx.core.personas.get(input.personaId))
      notFound(`persona not found: ${input.personaId}`);
    return reply.status(201).send(ctx.core.library.create(input));
  });

  app.patch("/api/library/:id", async (request) => {
    const { id } = parse(itemParams, request.params);
    const { expectedRevision, ...patch } = parse(libraryPatch, request.body);
    const existing = ctx.core.library.get(id);
    if (
      existing?.postId &&
      patch.platform !== undefined &&
      patch.platform !== existing.platform
    )
      throw new HttpError(400, "来源平台不可修改");
    try {
      const item = ctx.core.library.update(id, patch, {
        expectedRevision,
        source: "user",
      });
      if (!item) notFound(`library item not found: ${id}`);
      return item;
    } catch (error) {
      if (error instanceof LibraryRevisionConflictError)
        throw new HttpError(409, error.message);
      throw error;
    }
  });

  app.get("/api/personas/:id/library-folders", async (request) => {
    const { id } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    return { items: ctx.core.library.listFolders(id) };
  });

  app.post("/api/personas/:id/library-folders", async (request, reply) => {
    const { id } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const input = parse(libraryFolderInputSchema, {
      ...(request.body as object),
      personaId: id,
    });
    if (ctx.core.library.findFolderByName(id, input.name))
      throw new HttpError(409, "同名文件夹已存在");
    try {
      return reply
        .status(201)
        .send(ctx.core.library.createFolder(id, input.name, input.color));
    } catch (error) {
      if (/UNIQUE|constraint/i.test(String(error)))
        throw new HttpError(409, "同名文件夹已存在");
      throw error;
    }
  });

  app.patch(
    "/api/personas/:personaId/library-folders/:id",
    async (request) => {
      const { personaId, id } = parse(folderParams, request.params);
      ownedFolder(ctx, personaId, id);
      const patch = parse(folderPatch, request.body);
      const existing = patch.name
        ? ctx.core.library.findFolderByName(personaId, patch.name)
        : null;
      if (existing && existing.id !== id)
        throw new HttpError(409, "同名文件夹已存在");
      return ctx.core.library.updateFolder(id, patch);
    },
  );

  app.delete(
    "/api/personas/:personaId/library-folders/:id",
    async (request, reply) => {
      const { personaId, id } = parse(folderParams, request.params);
      ownedFolder(ctx, personaId, id);
      ctx.core.library.deleteFolder(id);
      return reply.status(204).send();
    },
  );

  app.get("/api/personas/:id/insights", async (request) => {
    const { id } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const query = request.query as { q?: string; limit?: string };
    const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
    return {
      items: query.q
        ? ctx.core.insights.search(id, query.q, limit)
        : ctx.core.insights.list(id, limit),
    };
  });

  app.post("/api/insights", async (request, reply) => {
    const input = parse(insightInput, request.body);
    if (!ctx.core.personas.get(input.personaId))
      notFound(`persona not found: ${input.personaId}`);
    return reply.status(201).send(
      ctx.core.insights.create({
        personaId: input.personaId,
        kind: input.kind,
        statement: input.statement,
        evidence: input.evidence,
        confidence: input.confidence,
        source: input.source,
      }),
    );
  });

  app.patch("/api/personas/:personaId/insights/:id", async (request) => {
    const { personaId, id } = parse(folderParams, request.params);
    const existing = ctx.core.insights.get(id);
    if (!existing || existing.personaId !== personaId)
      throw new HttpError(404, "洞察不存在或不属于当前画像");
    const patch = parse(
      z.object({
        kind: z.string().trim().min(1).max(40).optional(),
        statement: z.string().trim().min(1).max(2000).optional(),
        confidence: z.number().min(0).max(1).nullable().optional(),
        evidence: z.record(z.string(), z.unknown()).optional(),
      }),
      request.body ?? {},
    );
    return ctx.core.insights.update(id, patch);
  });

  app.delete(
    "/api/personas/:personaId/insights/:id",
    async (request, reply) => {
      const { personaId, id } = parse(folderParams, request.params);
      const existing = ctx.core.insights.get(id);
      if (!existing || existing.personaId !== personaId)
        throw new HttpError(404, "洞察不存在或不属于当前画像");
      ctx.core.insights.delete(id);
      return reply.status(204).send();
    },
  );

  app.get("/api/personas/:id/runs", async (request) => {
    const { id } = parse(personaParams, request.params);
    if (!ctx.core.personas.get(id)) notFound(`persona not found: ${id}`);
    const limit = Math.min(
      Math.max(Number((request.query as { limit?: string })?.limit ?? 50) || 50, 1),
      200,
    );
    return { items: ctx.core.agentRuns.list(id, limit) };
  });
}
