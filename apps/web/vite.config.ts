import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const envDir = fileURLToPath(new URL("../../", import.meta.url));
  const env = loadEnv(mode, envDir, "VITE_");
  const apiTarget = env.VITE_API_BASE || "http://127.0.0.1:8790";
  return {
    envDir,
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    optimizeDeps: {
      // Prepare the lazy Agent page's dependencies at startup as well.
      include: ["@assistant-ui/react", "react-markdown", "remark-gfm"],
    },
    plugins: [
      tailwindcss(),
      react(),
      {
        name: "removed-standalone-view",
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            if (/^\/legacy(?:[/?#]|$)/.test(request.url ?? "")) {
              response.statusCode = 404;
              response.end("Not found");
              return;
            }
            next();
          });
        },
      },
    ],
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: apiTarget,
          changeOrigin: false,
        },
      },
    },
  };
});
