import esbuild from "esbuild";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";

await mkdir("dist/web", { recursive: true });

// The local server (Node).
await esbuild.build({
  entryPoints: ["src/server/main.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  outfile: "dist/server.cjs",
  minify: false,
});

// The page's script (browser).
await esbuild.build({
  entryPoints: ["src/web/app.ts"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2020",
  outfile: "dist/web/app.js",
  minify: true,
});

// The page: Obsidian's stylesheet plus the theme that defines the variables it reads.
await copyFile("web/index.html", "dist/web/index.html");
await writeFile("dist/web/styles.css", (await readFile("web/theme.css", "utf8")) + "\n" + (await readFile("styles.css", "utf8")));
console.log("Built dist/server.cjs and dist/web/");
