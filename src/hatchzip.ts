import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ExtractResult, SpacePlan } from "./types";

export function resolveHatchZipBin(configuredPath?: string): string {
  const candidates: string[] = [];
  if (configuredPath) candidates.push(configuredPath);
  if (process.env.HATCHZIP_BIN) candidates.push(process.env.HATCHZIP_BIN);

  // Relative to current executable or project root
  const execDir = dirname(process.execPath);
  const exeName = process.platform === "win32" ? "hatchzip.exe" : "hatchzip";
  candidates.push(join(execDir, exeName));
  candidates.push(resolve("bin", exeName));
  candidates.push(resolve(import.meta.dir, "..", "bin", exeName));

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }

  // Fallback to PATH lookup via Bun.which
  const found = Bun.which("hatchzip");
  if (found) return found;

  throw new Error(
    `hatchzip binary not found. Place ${exeName} in ./bin/ or set HATCHZIP_BIN / config.hatchzipBin.`
  );
}

async function runProcess(cmd: string[], env?: Record<string, string | undefined>) {
  const start = performance.now();
  const proc = Bun.spawn(cmd, {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return {
    stdout: stdout.trim(),
    stderr: stderr.trim(),
    exitCode,
    durationMs: Math.round(performance.now() - start),
  };
}

export async function checkSpacePlan(
  binPath: string,
  archivePath: string,
  opts: { outputDir: string; keepArchive: boolean; keepFree: string; password?: string }
): Promise<SpacePlan> {
  const args = [
    binPath,
    "check",
    archivePath,
    "-o",
    opts.outputDir,
    "--keep-free",
    opts.keepFree,
    "--json",
  ];
  if (opts.keepArchive) args.push("--keep-archive");

  const env = opts.password ? { HATCHZIP_PASSWORD: opts.password } : undefined;
  const res = await runProcess(args, env);

  let raw: Record<string, unknown> = {};
  try {
    if (res.stdout) raw = JSON.parse(res.stdout) as Record<string, unknown>;
  } catch {
    // Non-JSON output on error (e.g. exit code 3/4/5)
  }

  return {
    raw,
    fits: res.exitCode === 0,
    stdout: res.stdout,
    stderr: res.stderr,
    exitCode: res.exitCode,
  };
}

export function mapHatchZipError(exitCode: number, stderr: string): string {
  switch (exitCode) {
    case 0:
      return "";
    case 3:
      return "Insufficient disk space (archive untouched)";
    case 4:
      return "Archive is damaged (no files removed)";
    case 5:
      return "Archive is password-protected (set HATCHZIP_PASSWORD)";
    case 130:
      return "Interrupted (resumable by re-running)";
    default:
      return stderr || `HatchZip exited with code ${exitCode}`;
  }
}

export async function extractArchive(
  binPath: string,
  archivePath: string,
  opts: {
    outputDir: string;
    keepArchive: boolean;
    keepFree: string;
    nested: boolean;
    password?: string;
  }
): Promise<ExtractResult> {
  const args = [
    binPath,
    "extract",
    archivePath,
    "-o",
    opts.outputDir,
    "--keep-free",
    opts.keepFree,
    "-y",
    "-q",
  ];
  if (opts.keepArchive) args.push("--keep-archive");
  if (opts.nested) args.push("--nested");

  const env = opts.password ? { HATCHZIP_PASSWORD: opts.password } : undefined;
  const res = await runProcess(args, env);

  return {
    success: res.exitCode === 0,
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    outputDir: opts.outputDir,
    stdout: res.stdout,
    stderr: res.stderr,
    errorReason: res.exitCode === 0 ? undefined : mapHatchZipError(res.exitCode, res.stderr),
  };
}

export async function packArchive(
  binPath: string,
  sourceDir: string,
  destZip: string
): Promise<{ success: boolean; stderr: string }> {
  const res = await runProcess([binPath, "pack", sourceDir, "-o", destZip, "--keep-source", "-q"]);
  return { success: res.exitCode === 0, stderr: res.stderr };
}
