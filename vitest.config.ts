import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "cloudflare:email": fileURLToPath(new URL("./tests/stubs/cloudflare-email.ts", import.meta.url)),
      "cloudflare:sockets": fileURLToPath(new URL("./tests/stubs/cloudflare-sockets.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    server: { deps: { inline: ["edgeport"] } },
  },
});
