import { defineConfig } from 'vitest/config';

// Many tests copy the whole website or start a browser-like page, so on a busy machine (or CI) the default
// 5 seconds is too tight even though each test is fine on its own.
export default defineConfig({
  test: { testTimeout: 30000, hookTimeout: 30000 },
});
