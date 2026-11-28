/**
 * Shared ~/.agents/skills (or .agents/skills) target adapter.
 * Read by Antigravity, Gemini CLI, and Codex. Skills only.
 */

import { homedir } from "node:os";
import { join } from "node:path";
import type { AssetType, Scope } from "../types.js";
import { assertPathWithin } from "../utils/paths.js";
import type { AdaptationResult } from "./vscode.js";

export function resolveAgentsBaseDir(
    scope: Scope,
    cwd: string = process.cwd(),
    home: string = homedir()
): string {
    return scope === "repo" ? join(cwd, ".agents") : join(home, ".agents");
}

export function resolveAgentsTargetPath(
    assetId: string,
    type: AssetType,
    scope: Scope,
    cwd: string = process.cwd(),
    home: string = homedir()
): string | null {
    if (type !== "skill") {
        return null;
    }
    const baseDir = resolveAgentsBaseDir(scope, cwd, home);
    const targetPath = join(baseDir, "skills", assetId);
    assertPathWithin(targetPath, baseDir);
    return targetPath;
}

export function adaptForAgents(
    content: string,
    type: AssetType
): AdaptationResult {
    if (type !== "skill") {
        return {
            outcome: "unsupported",
            content,
            adaptations: [],
            reason: `Target 'agents' only supports skills (got '${type}').`,
        };
    }
    return {
        outcome: "native",
        content,
        adaptations: [],
    };
}
