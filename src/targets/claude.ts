/**
 * Claude Code target adapter.
 * Repo scope: .claude/
 * User scope: ~/.claude/
 */

import { homedir } from "node:os";
import { join } from "node:path";
import type { AssetType, Scope } from "../types.js";
import { assertPathWithin } from "../utils/paths.js";
import {
    parseFrontmatter,
    serialiseFrontmatter,
} from "../utils/frontmatter.js";
import type { AdaptationResult } from "./vscode.js";

const GLOBAL_PATTERNS = new Set(["", "**", "*", "**/*"]);

export function resolveClaudeBaseDir(
    scope: Scope,
    cwd: string = process.cwd(),
    home: string = homedir()
): string {
    return scope === "repo" ? join(cwd, ".claude") : join(home, ".claude");
}

export function resolveClaudeTargetPath(
    assetId: string,
    type: AssetType,
    scope: Scope,
    cwd: string = process.cwd(),
    home: string = homedir()
): string | null {
    const baseDir = resolveClaudeBaseDir(scope, cwd, home);
    let targetPath: string;

    switch (type) {
        case "instruction":
        case "rule":
            targetPath = join(baseDir, "rules", `${assetId}.md`);
            break;
        case "agent":
            targetPath = join(baseDir, "agents", `${assetId}.md`);
            break;
        case "skill":
            targetPath = join(baseDir, "skills", assetId);
            break;
        default:
            return null;
    }

    assertPathWithin(targetPath, baseDir);
    return targetPath;
}

export function adaptForClaude(
    content: string,
    type: AssetType
): AdaptationResult {
    if (
        type !== "instruction" &&
        type !== "rule" &&
        type !== "agent" &&
        type !== "skill"
    ) {
        return {
            outcome: "unsupported",
            content,
            adaptations: [],
            reason: `Asset type '${type}' is not supported by the Claude target adapter.`,
        };
    }

    if (type === "skill") {
        return {
            outcome: "native",
            content,
            adaptations: [],
        };
    }

    const { attributes, body, hasFrontmatter } = parseFrontmatter(content);

    if (type === "agent") {
        if (!hasFrontmatter) {
            return { outcome: "native", content, adaptations: [] };
        }
        const updated = { ...attributes };
        const adaptations: string[] = [];
        for (const field of ["tools", "chat-tools", "handoffs", "target"]) {
            if (updated[field] !== undefined) {
                delete updated[field];
                adaptations.push(`omitted ${field}`);
            }
        }
        if (adaptations.length > 0) {
            return {
                outcome: "adapted",
                content: serialiseFrontmatter(updated, body),
                adaptations,
            };
        }
        return { outcome: "native", content, adaptations: [] };
    }

    // instruction / rule -> Claude Code rules (.claude/rules/*.md) use `paths: [...]` when scoped
    if (!hasFrontmatter) {
        return { outcome: "native", content, adaptations: [] };
    }

    const updated = { ...attributes };
    const adaptations: string[] = [];

    if (updated.applyTo !== undefined) {
        const applyTo = String(updated.applyTo).trim();
        delete updated.applyTo;
        if (GLOBAL_PATTERNS.has(applyTo)) {
            adaptations.push("omitted global applyTo");
        } else {
            updated.paths = [applyTo];
            adaptations.push(`applyTo -> paths: [${applyTo}]`);
        }
    } else if (updated.inclusion !== undefined) {
        const pattern =
            typeof updated.fileMatchPattern === "string"
                ? updated.fileMatchPattern.trim()
                : "";
        delete updated.inclusion;
        delete updated.fileMatchPattern;
        if (pattern && !GLOBAL_PATTERNS.has(pattern)) {
            updated.paths = [pattern];
            adaptations.push(`inclusion -> paths: [${pattern}]`);
        } else {
            adaptations.push("omitted global inclusion");
        }
    } else if (updated.trigger !== undefined) {
        const globs =
            typeof updated.globs === "string" ? updated.globs.trim() : "";
        delete updated.trigger;
        delete updated.globs;
        if (globs && !GLOBAL_PATTERNS.has(globs)) {
            updated.paths = [globs];
            adaptations.push(`trigger -> paths: [${globs}]`);
        } else {
            adaptations.push("omitted global trigger");
        }
    }

    if (adaptations.length > 0) {
        return {
            outcome: "adapted",
            content: serialiseFrontmatter(updated, body),
            adaptations,
        };
    }

    return {
        outcome: "native",
        content,
        adaptations: [],
    };
}
