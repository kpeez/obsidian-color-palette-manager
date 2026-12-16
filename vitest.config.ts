import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vitest/config";

function yamlRawPlugin(): Plugin {
  return {
    name: "yaml-raw",
    transform(code, id) {
      if (/\.yaml(\?|$)/.test(id)) {
        const filePath = id.split("?")[0];
        const text = readFileSync(filePath, "utf8");
        return `export default ${JSON.stringify(text)};`;
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [yamlRawPlugin()],
  resolve: {
    alias: {
      obsidian: resolve(__dirname, "tests/mocks/obsidian.ts"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
  },
});
