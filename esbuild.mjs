import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { context } from "esbuild";

const watch = process.argv.includes("--watch");
const production = process.argv.includes("--production");
const shared = { bundle: true, minify: production, sourcemap: !production, logLevel: "info" };

const builds = await Promise.all([
  context({
    ...shared,
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    platform: "node",
    format: "cjs",
    target: "node22",
    // VS Code provides this module itself
    external: ["vscode"],
    // The CommonJS build of yaml loads files in a way that can't be bundled well
    mainFields: ["module", "main"],
  }),
  context({
    ...shared,
    entryPoints: ["details", "frame", "images", "preview"].map((name) => `src/webview/${name}.ts`),
    outdir: "dist/webview",
    platform: "browser",
    format: "iife",
    target: "es2023",
  }),
]);

// These ship inside the bundle, so their licenses have to come along
mkdirSync("dist", { recursive: true });
writeFileSync("dist/licenses.txt", ["yaml", "smol-toml"].map((name) => `${name}\n\n${readFileSync(`node_modules/${name}/LICENSE`, "utf8").trim()}\n`).join("\n---\n\n"));

if (watch) {
  await Promise.all(builds.map((build) => build.watch()));
} else {
  await Promise.all(builds.map((build) => build.rebuild()));
  await Promise.all(builds.map((build) => build.dispose()));
}
