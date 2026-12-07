export type CollisionPolicy = "rename" | "skip" | "overwrite";

export interface RouteRule {
  name: string;
  extensions: string[];
  namePattern?: string;
  destination: string;
}

export interface HatchFlowConfig {
  inboxDir: string;
  stagingDir: string;
  outputBaseDir: string;
  dbPath: string;
  hatchzipBin?: string;
  keepArchive: boolean;
  keepFree: string;
  nested: boolean;
  collisionPolicy: CollisionPolicy;
  deleteEmptyStaging: boolean;
  watchIntervalMs: number;
  stabilityChecks: number;
  rules: RouteRule[];
  defaultDestination: string;
}

export interface SpacePlan {
  raw: Record<string, unknown>;
  fits: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface ExtractResult {
  success: boolean;
  exitCode: number;
  durationMs: number;
  outputDir: string;
  stdout: string;
  stderr: string;
  errorReason?: string;
}

export interface RoutedFile {
  sourcePath: string;
  destPath: string;
  ruleName: string;
  sizeBytes: number;
  status: "moved" | "skipped" | "error";
}

export interface PipelineRunResult {
  runId: number;
  archivePath: string;
  archiveName: string;
  archiveSizeBytes: number;
  status: "success" | "insufficient_space" | "damaged" | "password_required" | "failed";
  durationMs: number;
  filesRouted: number;
  filesSkipped: number;
  routedFiles: RoutedFile[];
  message: string;
}
