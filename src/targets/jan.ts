/**
 * Jan AI target adapter.
 * User scope only: ~/.jan/skills/
 */

import { homedir } from "node:os";
import { join } from "node:path";
import type { AssetType, Scope } from "../types.js";
import { assertPathWithin } from "../utils/paths.js";
import type { AdaptationResult } from "./vscode.js";

export function resolveJanBaseDir(
    scope: Scope,
    cwd: string = process.cwd(),
    home: string = homedir()
): string {
    return scope === "repo" ? join(cwd, ".jan") : join(home, ".jan");
}

export function resolveJanTargetPath(
    assetId: string,
    type: AssetType,
    scope: Scope,
    cwd: string = process.cwd(),
    home: string = homedir()
): string | null {
    if (scope !== "user" || type !== "skill") {
        return null;
    }
    const baseDir = resolveJanBaseDir(scope, cwd, home);
    const targetPath = join(baseDir, "skills", assetId);
    assertPathWithin(targetPath, baseDir);
    return targetPath;
}

export function adaptForJan(
    content: string,
    type: AssetType
): AdaptationResult {
    if (type !== "skill") {
        return {
            outcome: "unsupported",
            content,
            adaptations: [],
            reason: `Target 'jan' only supports user-scoped skills (got '${type}').`,
        };
    }
    return {
        outcome: "native",
        content,
        adaptations: [],
    };
}
