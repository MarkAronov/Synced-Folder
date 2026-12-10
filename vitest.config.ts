import { defineConfig } from 'vitest/config';

// Mirrors the sibling projects (Pars/backend-express runs `vitest run`).
// The sync engine is plain Node code, so the default node environment is
// right; renderer tests opt in to a DOM with a per-file docblock.
export default defineConfig({
	test: {
		include: ['src/**/*.test.{ts,tsx}'],
		passWithNoTests: true,
	},
});
