import type { ContentAnalysis, Platform, Post, TranscriptSegment } from "@maitian/shared";
import type { ContentAnalysisRepository } from "@maitian/db";
import type { DataXClient, DataXTranscript } from "@maitian/datax";
import { transcriptCapability } from "@maitian/datax";

export interface AnalysisPending {
  pending: true;
  job: string;
  retryAfterSeconds: number;
}

export interface AnalysisDone {
  pending: false;
  analysis: ContentAnalysis;
}

export type AnalysisResult = AnalysisPending | AnalysisDone;

function timestamp(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const hour = Math.floor(ms / 3_600_000);
  const minute = Math.floor((ms % 3_600_000) / 60_000);
  const sec = Math.floor((ms % 60_000) / 1000);
  const millis = ms % 1000;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(sec).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

function buildSrt(segments: TranscriptSegment[]): string {
  return segments
    .map(
      (segment, index) =>
        `${index + 1}\n${timestamp(segment.start)} --> ${timestamp(segment.end)}\n${segment.text.trim()}\n`,
    )
    .join("\n");
}

function classifyHook(text: string): string {
  const value = text.trim();
  if (/[?？]|为什么|怎么|如何|凭什么/.test(value)) return "提问";
  if (/\d|万|千|%|倍|第一|三个|五个/.test(value)) return "数字承诺";
  if (/但|却|反而|不是|别再|错了/.test(value)) return "反差";
  if (/教你|方法|步骤|清单|模板|做到/.test(value)) return "利益承诺";
  if (/我|我们|亲身|经历|去年/.test(value)) return "身份/故事";
  return "陈述";
}

function buildAnalysis(
  post: Post,
  segments: TranscriptSegment[],
  duration: number | null,
) {
  const first = segments[0]?.text ?? post.text.slice(0, 120);
  const last = segments.at(-1)?.text ?? "";
  const words = segments.reduce(
    (sum, segment) => sum + segment.text.replace(/\s/g, "").length,
    0,
  );
  const structure = segments.slice(0, 8).map((segment, index) => ({
    part:
      index === 0
        ? "hook"
        : index === segments.length - 1
          ? "cta"
          : "body",
    range: `${segment.start.toFixed(1)}-${segment.end.toFixed(1)}s`,
    summary: segment.text.slice(0, 120),
  }));
  return {
    hook: {
      type: classifyHook(first),
      firstLine: first,
      why: "由首段文本和标点/关键词启发式识别，不是模型结论",
    },
    structure,
    transcriptSource: "datax-transcript",
    duration,
    wordCount: words,
    hasCta: /评论|关注|私信|主页|下载|领取|收藏|点赞/.test(last),
    lastLine: last,
    replicability: "待结合画像与作者基线判断",
    confidence: 0.55,
  };
}

export class AnalysisService {
  constructor(
    private readonly datax: DataXClient,
    private readonly repo: ContentAnalysisRepository,
  ) {}

  get(platform: Platform, postId: string): ContentAnalysis | null {
    return this.repo.get(platform, postId);
  }

  async analyze(post: Post): Promise<AnalysisResult> {
    const capability = transcriptCapability(post.platform);
    if (!capability)
      throw new Error(`${post.platform} 暂未接入转写能力`);
    const envelope = await this.datax.call<DataXTranscript>(
      capability,
      { id: post.postId, view: "full", speakers: "no" },
      { maxPrice: "0.05", cacheTtlMs: 0 },
    );
    const item = envelope.data?.item;
    if (!item) throw new Error("DataXAPI 没有返回转写结果");
    if (item.status !== "done" || !item.segments?.length) {
      if (!item.job)
        throw new Error(
          `转写未完成：${item.status || "unknown"}，且没有返回 job`,
        );
      return {
        pending: true,
        job: item.job,
        retryAfterSeconds: Math.max(5, item.retry_after_seconds ?? 30),
      };
    }
    return this.save(post, item);
  }

  async poll(
    job: string,
    post: Post,
  ): Promise<AnalysisResult> {
    const capability = transcriptCapability(post.platform);
    if (!capability)
      throw new Error(`${post.platform} 暂未接入转写能力`);
    const envelope = await this.datax.call<DataXTranscript>(
      capability,
      { job, view: "full" },
      { maxPrice: "0.05", cacheTtlMs: 0 },
    );
    const item = envelope.data?.item;
    if (!item) throw new Error("DataXAPI 没有返回转写结果");
    if (item.status !== "done" || !item.segments?.length) {
      return {
        pending: true,
        job: item.job ?? job,
        retryAfterSeconds: Math.max(5, item.retry_after_seconds ?? 30),
      };
    }
    return this.save(post, item);
  }

  private save(post: Post, item: DataXTranscript): AnalysisDone {
    const segments: TranscriptSegment[] = (item.segments ?? []).map(
      (segment) => ({
        start: segment.start,
        end: segment.end,
        text: segment.text,
        speaker: segment.speaker,
      }),
    );
    const transcript =
      item.text?.trim() ||
      segments.map((segment) => segment.text.trim()).join("\n");
    const srt = item.ext?.srt || buildSrt(segments);
    const duration = item.duration ?? post.duration;
    const features = {
      duration,
      segmentCount: segments.length,
      wordCount: transcript.replace(/\s/g, "").length,
      hookType: classifyHook(segments[0]?.text ?? transcript),
      titleLength: post.title.length,
      hasNumbers: /\d/.test(transcript),
      hasQuestion: /[?？]/.test(transcript),
      source: item.ext?.source ?? "datax",
    };
    const analysis = buildAnalysis(post, segments, duration ?? null);
    const saved = this.repo.save({
      platform: post.platform,
      postId: post.postId,
      version: "v1",
      model: "datax-transcript+heuristic",
      transcript,
      srt,
      features,
      analysis,
      confidence: 0.55,
    });
    return { pending: false, analysis: saved };
  }
}
