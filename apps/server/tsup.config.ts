import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  external: ["fastify", "@fastify/cors", "@fastify/static", "zod", "dotenv"],
  noExternal: [/^@maitian\//],
  removeNodeProtocol: false,
});
