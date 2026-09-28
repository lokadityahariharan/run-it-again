import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
	resolve: { alias: { "server-only": resolve(root, "test/empty.ts"), "@": root } },
	// .env.local, so the integration tests can reach Supabase. (Next's loader skips it under NODE_ENV=test.)
	test: { env: loadEnv("test", root, ""), testTimeout: 30000 },
});
