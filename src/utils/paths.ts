/**
 * Cross-platform path utilities for agentsmith.
 */

import { homedir } from "node:os";
import { join, resolve, relative, sep, isAbsolute } from "node:path";
import { lstatSync } from "node:fs";

/** Root of the agentsmith cache directory. */
export function cacheRoot(): string {
    return process.env.AGENTSMITH_HOME || join(homedir(), ".agentsmith");
}

/** Root of the legacy vscode-copilot-sync cache directory. */
export function legacyCacheRoot(): string {
    return (
        process.env.AWESOME_COPILOT_HOME || join(homedir(), ".awesome-copilot")
    );
}

/** Path to the local awesome-copilot git checkout. */
export function awesomeCopilotRoot(): string {
    return join(cacheRoot(), "sources", "awesome-copilot");
}

/** Path to the agentsmith configuration JSON file. */
export function configPath(): string {
    return join(cacheRoot(), "config.json");
}

/** Root directory for backups created during --force overwrites or config edits. */
export function backupsRoot(): string {
    return join(cacheRoot(), "backups");
}

/** Path to the catalogue JSON file. */
export function cataloguePath(): string {
    return join(cacheRoot(), "catalogue.json");
}

/** Path to the manifest JSON file. */
export function manifestPath(): string {
    return join(cacheRoot(), "manifest.json");
}

/** Path to the subscriptions JSON file. */
export function subscriptionsPath(): string {
    return join(cacheRoot(), "subscriptions.json");
}

/**
 * Expands a leading `~` or `~/` (or `~\`) to the user's home directory.
 */
export function expandHome(rawPath: string, home: string = homedir()): string {
    if (rawPath === "~") return home;
    if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
        return join(home, rawPath.slice(2));
    }
    return rawPath;
}

/**
 * Asserts that a target path resides strictly within an authorised base directory.
 * Guards against path traversal attacks (e.g. '../' or absolute path escaping).
 * Throws if the path escapes the base, equals the base (unless allowEqual), or traverses a symlink.
 * When `allowLeafSymlink` is true, intermediate segments still reject symlinks, while the final leaf segment may be a symlink/junction.
 */
export function assertPathWithin(
    targetPath: string,
    baseDir: string,
    allowEqual = false,
    allowLeafSymlink = false
): void {
    const resolvedTarget = resolve(targetPath);
    const resolvedBase = resolve(baseDir);

    const rel = relative(resolvedBase, resolvedTarget);

    const isEqual = rel === "";
    const isOutside = rel.startsWith("..") || isAbsolute(rel);

    if (isOutside || (isEqual && !allowEqual)) {
        throw new Error(
            `Security: path '${resolvedTarget}' traverses outside authorised directory '${resolvedBase}'.`
        );
    }

    // Walk each path segment and reject symlinks / reparse points
    if (!isEqual) {
        const segments = rel.split(sep).filter((s) => s && s !== ".");
        let current = resolvedBase;
        for (let i = 0; i < segments.length; i++) {
            const segment = segments[i];
            const isLeaf = i === segments.length - 1;
            current = join(current, segment);
            try {
                const stat = lstatSync(current);
                if (stat.isSymbolicLink() && !(allowLeafSymlink && isLeaf)) {
                    throw new Error(
                        `Security: path '${resolvedTarget}' traverses a symbolic link at '${current}'.`
                    );
                }
            } catch (err) {
                // Path segment doesn't exist yet — that's fine, it will be created
                if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
                throw err;
            }
        }
    }
}
