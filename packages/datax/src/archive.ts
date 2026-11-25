import fs from "node:fs/promises";
import path from "node:path";

export class JsonArchive {
  constructor(private readonly dataDir: string) {}

  async write(payload: unknown, requestId?: string): Promise<string> {
    const day = new Date().toISOString().slice(0, 10);
    const id = requestId || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const fileName = `${id.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`;
    const relative = path.join("archive", "datax", day, fileName);
    const absolute = path.join(this.dataDir, relative);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, JSON.stringify(payload, null, 2), "utf8");
    return relative;
  }
}
