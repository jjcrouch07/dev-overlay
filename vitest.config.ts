import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "happy-dom",
    passWithNoTests: true,
    // Many tests run `git init` and then assume the branch is `main`. Pin it here so the suite does not
    // depend on the machine's git config (CI on Linux defaults to `master`).
    env: {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "init.defaultBranch",
      GIT_CONFIG_VALUE_0: "main",
    },
  },
});
