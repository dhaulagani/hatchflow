import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, join, parse } from "node:path";
import { AuditDB } from "./db";
import { checkSpacePlan, extractArchive, resolveHatchZipBin } from "./hatchzip";
import { routeExtractedFiles } from "./router";
import type { HatchFlowConfig, PipelineRunResult } from "./types";

function mapExitStatus(exitCode: number): PipelineRunResult["status"] {
  if (exitCode === 0) return "success";
  if (exitCode === 3) return "insufficient_space";
  if (exitCode === 4) return "damaged";
  if (exitCode === 5) return "password_required";
  return "failed";
}

export async function processArchive(
  archivePath: string,
  config: HatchFlowConfig,
  db: AuditDB,
  password?: string
): Promise<PipelineRunResult> {
  const start = performance.now();
  const archiveName = basename(archivePath);
  const archiveSizeBytes = existsSync(archivePath) ? statSync(archivePath).size : 0;
  const binPath = resolveHatchZipBin(config.hatchzipBin);

  const safeStem = parse(archiveName).name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const runStagingDir = join(config.stagingDir, `${safeStem}_${Date.now()}`);
  mkdirSync(runStagingDir, { recursive: true });
  mkdirSync(config.outputBaseDir, { recursive: true });

  // 1. Preflight space check (does not modify archive)
  const plan = await checkSpacePlan(binPath, archivePath, {
    outputDir: runStagingDir,
    keepArchive: config.keepArchive,
    keepFree: config.keepFree,
    password,
  });

  if (!plan.fits) {
    const status = mapExitStatus(plan.exitCode);
    const message = plan.stderr || `Preflight failed (exit ${plan.exitCode})`;
    const baseResult = {
      archivePath,
      archiveName,
      archiveSizeBytes,
      status,
      durationMs: Math.round(performance.now() - start),
      filesRouted: 0,
      filesSkipped: 0,
      routedFiles: [],
      message,
    };
    const runId = db.recordRun(baseResult);
    return { runId, ...baseResult };
  }

  // 2. In-place parallel extraction via Rust HatchZip
  const extract = await extractArchive(binPath, archivePath, {
    outputDir: runStagingDir,
    keepArchive: config.keepArchive,
    keepFree: config.keepFree,
    nested: config.nested,
    password,
  });

  if (!extract.success) {
    const status = mapExitStatus(extract.exitCode);
    const baseResult = {
      archivePath,
      archiveName,
      archiveSizeBytes,
      status,
      durationMs: Math.round(performance.now() - start),
      filesRouted: 0,
      filesSkipped: 0,
      routedFiles: [],
      message: extract.errorReason ?? "Extraction failed",
    };
    const runId = db.recordRun(baseResult);
    return { runId, ...baseResult };
  }

  // 3. Rule-based post-extraction routing
  const routedFiles = routeExtractedFiles({
    stagingDir: runStagingDir,
    outputBaseDir: config.outputBaseDir,
    rules: config.rules,
    defaultDestination: config.defaultDestination,
    collisionPolicy: config.collisionPolicy,
    deleteEmptyStaging: config.deleteEmptyStaging,
  });

  const filesRouted = routedFiles.filter((f) => f.status === "moved").length;
  const filesSkipped = routedFiles.filter((f) => f.status === "skipped").length;
  const totalMs = Math.round(performance.now() - start);

  const baseResult = {
    archivePath,
    archiveName,
    archiveSizeBytes,
    status: "success" as const,
    durationMs: totalMs,
    filesRouted,
    filesSkipped,
    routedFiles,
    message: `Extracted in ${extract.durationMs}ms, routed ${filesRouted} file(s)`,
  };
  const runId = db.recordRun(baseResult);
  return { runId, ...baseResult };
}
