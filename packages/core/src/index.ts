import type { DB } from "@maitian/db";
import {
  AgentRunRepository,
  AuthorRepository,
  BenchmarkRepository,
  DataXArchiveRepository,
  InsightRepository,
  LibraryRepository,
  OwnAccountRepository,
  PersonaRepository,
  PostRepository,
  RecommendationRepository,
} from "@maitian/db";
import type { DataXClient } from "@maitian/datax";
import { AccountService } from "./accounts.js";
import { PersonaService } from "./personas.js";
import { BenchmarkService } from "./benchmarks.js";
import { ArchiveService } from "./archive.js";
import { DiscoveryService } from "./discovery.js";

export * from "./accounts.js";
export * from "./personas.js";
export * from "./benchmarks.js";
export * from "./archive.js";
export * from "./discovery.js";

export interface CoreServices {
  personas: PersonaService;
  accounts: AccountService;
  benchmarks: BenchmarkService;
  archive: ArchiveService;
  discovery: DiscoveryService;
  recommendations: RecommendationRepository;
  library: LibraryRepository;
  insights: InsightRepository;
  posts: PostRepository;
  agentRuns: AgentRunRepository;
  repositories: {
    personas: PersonaRepository;
    accounts: OwnAccountRepository;
    benchmarks: BenchmarkRepository;
    authors: AuthorRepository;
    posts: PostRepository;
    archive: DataXArchiveRepository;
    library: LibraryRepository;
    insights: InsightRepository;
    agentRuns: AgentRunRepository;
    recommendations: RecommendationRepository;
  };
}

export function createCoreServices(db: DB, datax: DataXClient): CoreServices {
  const personaRepo = new PersonaRepository(db);
  const accountRepo = new OwnAccountRepository(db);
  const benchmarkRepo = new BenchmarkRepository(db);
  const authorRepo = new AuthorRepository(db);
  const postRepo = new PostRepository(db);
  const archiveRepo = new DataXArchiveRepository(db);
  const libraryRepo = new LibraryRepository(db);
  const insightRepo = new InsightRepository(db);
  const agentRunRepo = new AgentRunRepository(db);
  const recommendationRepo = new RecommendationRepository(db);

  return {
    personas: new PersonaService(personaRepo, accountRepo, benchmarkRepo, insightRepo),
    accounts: new AccountService(personaRepo, accountRepo),
    benchmarks: new BenchmarkService(personaRepo, benchmarkRepo, authorRepo, postRepo, datax),
    archive: new ArchiveService(archiveRepo),
    discovery: new DiscoveryService(personaRepo, benchmarkRepo, authorRepo, postRepo, recommendationRepo, datax),
    recommendations: recommendationRepo,
    library: libraryRepo,
    insights: insightRepo,
    posts: postRepo,
    agentRuns: agentRunRepo,
    repositories: {
      personas: personaRepo,
      accounts: accountRepo,
      benchmarks: benchmarkRepo,
      authors: authorRepo,
      posts: postRepo,
      archive: archiveRepo,
      library: libraryRepo,
      insights: insightRepo,
      agentRuns: agentRunRepo,
      recommendations: recommendationRepo,
    },
  };
}
