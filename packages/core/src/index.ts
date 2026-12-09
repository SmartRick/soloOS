import type { DB } from "@maitian/db";
import {
  AgentRunRepository,
  ChatAttachmentRepository,
  ContentAnalysisRepository,
  AuthorRepository,
  BenchmarkRepository,
  DataXArchiveRepository,
  InsightRepository,
  JobRepository,
  LibraryProposalRepository,
  LibraryRepository,
  OwnAccountRepository,
  PersonaRepository,
  PostRepository,
  PublishRepository,
  RecommendationRepository,
  ReviewRepository,
  ScheduleRepository,
} from "@maitian/db";
import { MediaArchive, type DataXClient } from "@maitian/datax";
import { AccountService } from "./accounts.js";
import { PersonaService } from "./personas.js";
import { BenchmarkService } from "./benchmarks.js";
import { ArchiveService } from "./archive.js";
import { DiscoveryService } from "./discovery.js";
import { ContentService } from "./content.js";
import { ImageStore } from "./images.js";
import { AttachmentService } from "./attachments.js";
import { ReviewService } from "./review.js";
import { AnalysisService } from "./analysis.js";
import { LibraryProposalService } from "./proposals.js";

export * from "./accounts.js";
export * from "./personas.js";
export * from "./benchmarks.js";
export * from "./archive.js";
export * from "./discovery.js";
export * from "./content.js";
export * from "./images.js";
export * from "./attachments.js";
export * from "./review.js";
export * from "./analysis.js";
export * from "./proposals.js";

export interface CoreServices {
  personas: PersonaService;
  accounts: AccountService;
  benchmarks: BenchmarkService;
  archive: ArchiveService;
  discovery: DiscoveryService;
  content: ContentService;
  images?: ImageStore;
  attachments?: AttachmentService;
  schedules: ScheduleRepository;
  review: ReviewService;
  reviews: ReviewRepository;
  analysis: AnalysisService;
  analyses: ContentAnalysisRepository;
  recommendations: RecommendationRepository;
  library: LibraryRepository;
  libraryProposals: LibraryProposalService;
  insights: InsightRepository;
  jobs: JobRepository;
  cancelJob?: (id: string) => void;
  posts: PostRepository;
  publishRepo: PublishRepository;
  agentRuns: AgentRunRepository;
  repositories: {
    personas: PersonaRepository;
    accounts: OwnAccountRepository;
    benchmarks: BenchmarkRepository;
    authors: AuthorRepository;
    posts: PostRepository;
    archive: DataXArchiveRepository;
    library: LibraryRepository;
    libraryProposals: LibraryProposalRepository;
    insights: InsightRepository;
    agentRuns: AgentRunRepository;
    recommendations: RecommendationRepository;
    jobs: JobRepository;
    chatAttachments: ChatAttachmentRepository;
    schedules: ScheduleRepository;
    reviews: ReviewRepository;
    analyses: ContentAnalysisRepository;
  };
}

export function createCoreServices(
  db: DB,
  datax: DataXClient,
  options: {
    dataDir?: string;
    attachmentLimits?: {
      maxTotalBytes: number;
      maxConversationBytes: number;
      maxFileBytes: number;
    };
  } = {},
): CoreServices {
  const personaRepo = new PersonaRepository(db);
  const accountRepo = new OwnAccountRepository(db);
  const benchmarkRepo = new BenchmarkRepository(db);
  const authorRepo = new AuthorRepository(db);
  const postRepo = new PostRepository(db);
  const archiveRepo = new DataXArchiveRepository(db);
  const libraryRepo = new LibraryRepository(db);
  const libraryProposalRepo = new LibraryProposalRepository(db);
  const insightRepo = new InsightRepository(db);
  const agentRunRepo = new AgentRunRepository(db);
  const recommendationRepo = new RecommendationRepository(db);
  const jobRepo = new JobRepository(db);
  const chatAttachmentRepo = new ChatAttachmentRepository(db);
  const scheduleRepo = new ScheduleRepository(db);
  const reviewRepo = new ReviewRepository(db);
  const analysisRepo = new ContentAnalysisRepository(db);
  const publishRepo = new PublishRepository(db);
  const attachments = options.dataDir
    ? new AttachmentService(
        chatAttachmentRepo,
        options.dataDir,
        options.attachmentLimits,
      )
    : undefined;

  const images = options.dataDir
    ? new ImageStore(
        new MediaArchive(options.dataDir, archiveRepo),
        authorRepo,
        postRepo,
      )
    : undefined;
  const benchmarkService = new BenchmarkService(
    personaRepo,
    benchmarkRepo,
    authorRepo,
    postRepo,
    datax,
    images,
  );
  return {
    personas: new PersonaService(personaRepo, accountRepo, benchmarkRepo, insightRepo),
    accounts: new AccountService(personaRepo, accountRepo),
    benchmarks: benchmarkService,
    archive: new ArchiveService(archiveRepo),
    discovery: new DiscoveryService(personaRepo, benchmarkRepo, authorRepo, postRepo, recommendationRepo, datax),
    content: new ContentService(
      personaRepo,
      benchmarkService,
      benchmarkRepo,
      authorRepo,
      postRepo,
      libraryRepo,
      datax,
      images,
    ),
    images,
    attachments,
    schedules: scheduleRepo,
    review: new ReviewService(
      personaRepo,
      benchmarkRepo,
      postRepo,
      recommendationRepo,
      libraryRepo,
      reviewRepo,
      publishRepo,
      insightRepo,
    ),
    reviews: reviewRepo,
    analysis: new AnalysisService(datax, analysisRepo),
    analyses: analysisRepo,
    recommendations: recommendationRepo,
    library: libraryRepo,
    libraryProposals: new LibraryProposalService(
      libraryRepo,
      libraryProposalRepo,
    ),
    insights: insightRepo,
    jobs: jobRepo,
    posts: postRepo,
    publishRepo,
    agentRuns: agentRunRepo,
    repositories: {
      personas: personaRepo,
      accounts: accountRepo,
      benchmarks: benchmarkRepo,
      authors: authorRepo,
      posts: postRepo,
      archive: archiveRepo,
      library: libraryRepo,
      libraryProposals: libraryProposalRepo,
      insights: insightRepo,
      agentRuns: agentRunRepo,
      recommendations: recommendationRepo,
      jobs: jobRepo,
      chatAttachments: chatAttachmentRepo,
      schedules: scheduleRepo,
      reviews: reviewRepo,
      analyses: analysisRepo,
    },
  };
}
