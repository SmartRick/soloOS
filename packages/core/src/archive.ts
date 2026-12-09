import type { DataXArchiveRepository, DataXCallRow, MediaAssetRow } from "@maitian/db";

export class ArchiveService {
  constructor(private readonly archive: DataXArchiveRepository) {}

  calls(options: { capability?: string; status?: string; query?: string; limit?: number; offset?: number }): DataXCallRow[] {
    return this.archive.listCalls(options);
  }

  call(id: number): DataXCallRow | null {
    return this.archive.getCall(id);
  }

  deleteCall(id: number): DataXCallRow | null {
    return this.archive.deleteCall(id);
  }

  purgeCallsBefore(cutoffIso: string): DataXCallRow[] {
    return this.archive.purgeCallsBefore(cutoffIso);
  }

  media(options: { platform?: string; postId?: string; limit?: number; offset?: number }): MediaAssetRow[] {
    return this.archive.listMedia(options);
  }

  getMedia(id: number): MediaAssetRow | null {
    return this.archive.getMedia(id);
  }

  deleteMedia(id: number): MediaAssetRow | null {
    return this.archive.deleteMedia(id);
  }

  spend(day?: string) {
    return {
      totalUsd: this.archive.spendToday(day),
      byCapability: this.archive.spendByCapability(day),
    };
  }
}
