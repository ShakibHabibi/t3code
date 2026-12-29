import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { version } = JSON.parse(readFileSync(here("package.json"), "utf8"));

await build({
  entryPoints: [here("src/main.ts")],
  outfile: here("../apps/web/public/godmode/t3-godmode.mjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  define: { GODMODE_VERSION: JSON.stringify(version) },
  // ws is CommonJS and calls require() for Node's own modules.
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
