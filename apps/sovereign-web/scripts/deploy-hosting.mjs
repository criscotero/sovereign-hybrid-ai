#!/usr/bin/env node
/**
 * Deploy the SOVEREIGN web build to Firebase Hosting.
 * Reads the project id from .env.local (git-ignored) so no project-specific value lives in git.
 * Refuses to deploy a build that would rely on an App Check debug token or lack a reCAPTCHA key.
 *
 * Usage (after `npx -y firebase-tools@15.36.0 login`):
 *   pnpm --filter @altamira/sovereign-web deploy:hosting            # build + deploy to live
 *   pnpm --filter @altamira/sovereign-web deploy:hosting -- --preview  # build + 7-day preview channel
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(root, ".env.local");
if (!existsSync(envFile)) fail(".env.local not found — copy .env.example and fill it in.");

const env = Object.fromEntries(
  readFileSync(envFile, "utf8").split("\n")
    .map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);

const project = env.VITE_FIREBASE_PROJECT_ID;
if (!project) fail("VITE_FIREBASE_PROJECT_ID is empty in .env.local.");
if (!env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY) {
  fail("VITE_RECAPTCHA_ENTERPRISE_SITE_KEY is empty: judges would get no App Check token and every cloud call would be refused.");
}

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

const preview = process.argv.includes("--preview");
run("pnpm", ["run", "build"]);
run("npx", ["-y", "firebase-tools@15.36.0",
  ...(preview ? ["hosting:channel:deploy", "preview", "--expires", "7d"] : ["deploy", "--only", "hosting"]),
  "--project", project]);

function fail(msg) { console.error(`deploy-hosting: ${msg}`); process.exit(1); }
