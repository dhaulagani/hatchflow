import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { basename, extname, join, parse } from "node:path";
import type { CollisionPolicy, RoutedFile, RouteRule } from "./types";

export function matchRule(
  fileName: string,
  rules: RouteRule[],
  defaultDestination: string
): { ruleName: string; destination: string } {
  const ext = extname(fileName).toLowerCase();
  for (const rule of rules) {
    const extMatch =
      rule.extensions.length === 0 ||
      rule.extensions.some((e) => e.toLowerCase() === ext);
    const patternMatch = rule.namePattern
      ? new RegExp(rule.namePattern, "i").test(fileName)
      : true;
    if (extMatch && patternMatch) {
      return { ruleName: rule.name, destination: rule.destination };
    }
  }
  return { ruleName: "Default", destination: defaultDestination };
}

function collectFiles(rootDir: string): string[] {
  const results: string[] = [];
  if (!existsSync(rootDir)) return results;

  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function resolveCollisionPath(destDir: string, fileName: string, policy: CollisionPolicy): string | null {
  const candidate = join(destDir, fileName);
  if (!existsSync(candidate)) return candidate;
  if (policy === "skip") return null;
  if (policy === "overwrite") return candidate;

  const parsed = parse(fileName);
  let counter = 1;
  while (true) {
    const next = join(destDir, `${parsed.name}_${counter}${parsed.ext}`);
    if (!existsSync(next)) return next;
    counter += 1;
  }
}

function moveFileSafe(src: string, dest: string) {
  try {
    renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    // Handle cross-device EXDEV or Windows file lock fallback via copy + unlink
    if (code === "EXDEV" || code === "EPERM") {
      copyFileSync(src, dest);
      unlinkSync(src);
    } else {
      throw err;
    }
  }
}

export function routeExtractedFiles(opts: {
  stagingDir: string;
  outputBaseDir: string;
  rules: RouteRule[];
  defaultDestination: string;
  collisionPolicy: CollisionPolicy;
  deleteEmptyStaging: boolean;
}): RoutedFile[] {
  const files = collectFiles(opts.stagingDir);
  const routed: RoutedFile[] = [];

  for (const srcPath of files) {
    const fileName = basename(srcPath);
    const sizeBytes = statSync(srcPath).size;
    const { ruleName, destination } = matchRule(fileName, opts.rules, opts.defaultDestination);
    const destDir = join(opts.outputBaseDir, destination);
    mkdirSync(destDir, { recursive: true });

    const destPath = resolveCollisionPath(destDir, fileName, opts.collisionPolicy);
    if (!destPath) {
      routed.push({
        sourcePath: srcPath,
        destPath: join(destDir, fileName),
        ruleName,
        sizeBytes,
        status: "skipped",
      });
      continue;
    }

    try {
      moveFileSafe(srcPath, destPath);
      routed.push({
        sourcePath: srcPath,
        destPath,
        ruleName,
        sizeBytes,
        status: "moved",
      });
    } catch {
      routed.push({
        sourcePath: srcPath,
        destPath,
        ruleName,
        sizeBytes,
        status: "error",
      });
    }
  }

  if (opts.deleteEmptyStaging && existsSync(opts.stagingDir)) {
    try {
      rmSync(opts.stagingDir, { recursive: true, force: true });
    } catch {
      // Non-fatal if a skipped file remains
    }
  }

  return routed;
}
