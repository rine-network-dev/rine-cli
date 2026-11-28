import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		maxWorkers: 4, // tank OOMs at one worker per CPU; `--maxWorkers=N` still overrides
		minWorkers: 1, // vitest <4 rejects maxWorkers below its default minimum
		environment: "node",
		// A static token answers every request, so a test that builds a real client
		// never needs an identity on disk; a test of identity resolution unsets it.
		env: { RINE_TOKEN: "test-token" },
	},
});
