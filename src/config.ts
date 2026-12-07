import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { HatchFlowConfig } from "./types";

export const DEFAULT_CONFIG: HatchFlowConfig = {
  inboxDir: "./workspace/inbox",
  stagingDir: "./workspace/staging",
  outputBaseDir: "./workspace/sorted",
  dbPath: "./workspace/hatchflow.sqlite",
  keepArchive: false,
  keepFree: "2GB",
  nested: true,
  collisionPolicy: "rename",
  deleteEmptyStaging: true,
  watchIntervalMs: 1500,
  stabilityChecks: 2,
  rules: [
    { name: "CAD Drawings", extensions: [".dwg", ".dxf", ".dwt"], destination: "CAD" },
    { name: "Geospatial & KMZ", extensions: [".kmz", ".kml", ".shp", ".geojson"], destination: "GIS" },
    { name: "Spreadsheets & Data", extensions: [".xlsx", ".xls", ".csv", ".parquet"], destination: "Data" },
    { name: "Documents & PDFs", extensions: [".pdf", ".docx", ".pptx", ".txt", ".md"], destination: "Docs" },
    { name: "Media & Images", extensions: [".png", ".jpg", ".jpeg", ".webp", ".mp4"], destination: "Media" },
  ],
  defaultDestination: "Other",
};

export async function loadConfig(configPath?: string): Promise<HatchFlowConfig> {
  const target = resolve(configPath ?? "hatchflow.json");
  const baseDir = dirname(target);

  let parsed: Partial<HatchFlowConfig> = {};
  if (existsSync(target)) {
    const text = await Bun.file(target).text();
    parsed = JSON.parse(text) as Partial<HatchFlowConfig>;
  }

  const merged: HatchFlowConfig = {
    ...DEFAULT_CONFIG,
    ...parsed,
    rules: parsed.rules ?? DEFAULT_CONFIG.rules,
  };

  return {
    ...merged,
    inboxDir: resolve(baseDir, merged.inboxDir),
    stagingDir: resolve(baseDir, merged.stagingDir),
    outputBaseDir: resolve(baseDir, merged.outputBaseDir),
    dbPath: resolve(baseDir, merged.dbPath),
    hatchzipBin: merged.hatchzipBin ? resolve(baseDir, merged.hatchzipBin) : undefined,
  };
}

export const SUPPORTED_ARCHIVE_SUFFIXES = [
  ".tar.gz",
  ".tar.bz2",
  ".tar.xz",
  ".tar.zst",
  ".part1.rar",
  ".zip",
  ".7z",
  ".rar",
  ".tar",
  ".tgz",
  ".tbz2",
  ".txz",
  ".tzst",
  ".001",
];

export function isSupportedArchive(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  // Ignore HatchZip resume state sidecar files and temp downloads
  if (
    lower.endsWith(".hatchzip") ||
    lower.endsWith(".hatchzip-tail") ||
    lower.endsWith(".hatchzip-folders") ||
    lower.endsWith(".crdownload") ||
    lower.endsWith(".part") ||
    lower.endsWith(".tmp")
  ) {
    return false;
  }
  // Ignore non-first RAR parts like .part2.rar
  if (/\.part(?!1\.rar$)\d+\.rar$/i.test(lower)) {
    return false;
  }
  return SUPPORTED_ARCHIVE_SUFFIXES.some((ext) => lower.endsWith(ext));
}
