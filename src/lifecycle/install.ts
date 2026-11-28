/**
 * Asset installation lifecycle.
 */

import {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    rmdirSync,
    rmSync,
    statSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { OperationResult, Scope, Target } from "../types.js";
import { getTargetAdapter } from "../targets/index.js";
import { isLocalSourceName, loadEffectiveManifest } from "../sources/local.js";
import { hashAssetPath, hashString } from "./hash.js";
import {
    computeAssetStatus,
    findSubscription,
    upsertSubscription,
} from "./subscriptions.js";
import { assertPathWithin, backupsRoot } from "../utils/paths.js";

export interface InstallOptions {
    target: Target;
    scope: Scope;
    dryRun?: boolean;
    force?: boolean;
    cwd?: string;
    home?: string;
    source?: string;
    link?: boolean;
    backupRoot?: string;
}

function isSymlinkPath(targetPath: string): boolean {
    try {
        return lstatSync(targetPath).isSymbolicLink();
    } catch {
        return false;
    }
}

function removeLinkOnly(linkPath: string): void {
    if (process.platform === "win32") {
        try {
            rmdirSync(linkPath);
            return;
        } catch {
            unlinkSync(linkPath);
            return;
        }
    }
    unlinkSync(linkPath);
}

/**
 * Installs a single asset from the local cache or configured local source into the specified target and scope.
 */
export function installAsset(
    assetId: string,
    options: InstallOptions
): OperationResult {
    // Reject asset IDs containing path separators or traversal sequences
    if (/[/\\]|\.\./.test(assetId)) {
        return {
            id: assetId,
            target: options.target,
            scope: options.scope,
            success: false,
            action: "failed",
            reason: `Invalid asset ID '${assetId}': IDs must not contain path separators or traversal sequences.`,
        };
    }

    const {
        target,
        scope,
        dryRun = false,
        force = false,
        cwd,
        home,
        source,
    } = options;
    const manifest = loadEffectiveManifest(source, home);
    const entry = manifest.find((m) => m.id === assetId);

    if (!entry) {
        return {
            id: assetId,
            target,
            scope,
            success: false,
            action: "failed",
            reason: `Asset '${assetId}' not found in local cache. Run 'agentsmith sync' first.`,
        };
    }

    if (!existsSync(entry.localPath)) {
        return {
            id: assetId,
            target,
            scope,
            success: false,
            action: "failed",
            reason: `Cached source file missing at '${entry.localPath}'. Run 'agentsmith sync' to repair.`,
        };
    }

    const adapter = getTargetAdapter(target);
    let targetPath: string | null;
    try {
        targetPath = adapter.resolveTargetPath(
            entry.id,
            entry.type,
            scope,
            cwd,
            home
        );
    } catch (err) {
        return {
            id: assetId,
            target,
            scope,
            success: false,
            action: "failed",
            reason: (err as Error).message,
        };
    }

    if (!targetPath) {
        return {
            id: assetId,
            target,
            scope,
            success: false,
            action: "skipped",
            reason: `Asset type '${entry.type}' is not supported by target '${target}' (${scope} scope).`,
        };
    }

    const baseDir = adapter.resolveBaseDir(scope, cwd, home);
    const isDir = statSync(entry.localPath).isDirectory();
    const useLink =
        isDir &&
        entry.type === "skill" &&
        (options.link ?? isLocalSourceName(entry.source));

    try {
        assertPathWithin(targetPath, baseDir, false, useLink);
    } catch (err) {
        return {
            id: assetId,
            target,
            scope,
            success: false,
            action: "failed",
            reason: (err as Error).message,
        };
    }

    const existing = findSubscription(entry.id, target, scope, targetPath);
    if (existing && !force && existing.mode !== "link" && !useLink) {
        const status = computeAssetStatus(existing, manifest);
        if (status.locallyModified) {
            return {
                id: assetId,
                target,
                scope,
                success: false,
                action: "skipped",
                reason: `Local modifications detected at '${existing.installedPath}'. Pass --force to overwrite.`,
            };
        }
    }

    const now = new Date().toISOString();

    if (isDir && useLink) {
        const linkPresent = isSymlinkPath(targetPath);
        const realPresent = !linkPresent && existsSync(targetPath);

        if (realPresent && !force) {
            return {
                id: assetId,
                target,
                scope,
                success: false,
                action: "skipped",
                reason: `Existing directory detected at '${targetPath}'. Pass --force to back up and replace with a link.`,
            };
        }

        if (!dryRun) {
            if (realPresent) {
                const stamp = now.replace(/[:.]/g, "-");
                const backupDir = join(
                    options.backupRoot ?? backupsRoot(),
                    stamp,
                    target,
                    entry.id
                );
                mkdirSync(dirname(backupDir), { recursive: true });
                cpSync(targetPath, backupDir, { recursive: true, force: true });
                rmSync(targetPath, { recursive: true, force: true });
            } else if (linkPresent) {
                removeLinkOnly(targetPath);
            }

            mkdirSync(dirname(targetPath), { recursive: true });
            const linkType = process.platform === "win32" ? "junction" : "dir";
            symlinkSync(entry.localPath, targetPath, linkType);

            upsertSubscription({
                id: entry.id,
                type: entry.type,
                target,
                scope,
                installedPath: targetPath,
                installedHash: entry.hash,
                sourceHash: entry.hash,
                installedAt: existing?.installedAt ?? now,
                updatedAt: now,
                mode: "link",
                source: entry.source,
            });
        }

        return {
            id: entry.id,
            target,
            scope,
            success: true,
            action: existing ? "updated" : "installed",
            adapted: false,
            adaptations: [],
        };
    }

    if (isDir) {
        if (!existing && !force && existsSync(targetPath)) {
            try {
                if (hashAssetPath(targetPath) !== entry.hash) {
                    return {
                        id: assetId,
                        target,
                        scope,
                        success: false,
                        action: "skipped",
                        reason: `Existing untracked asset detected at '${targetPath}'. Pass --force to overwrite.`,
                    };
                }
            } catch {
                // Ignore hash failure and allow install
            }
        }

        if (!dryRun) {
            if (isSymlinkPath(targetPath)) {
                removeLinkOnly(targetPath);
            } else if (existsSync(targetPath)) {
                rmSync(targetPath, { recursive: true, force: true });
            }
            mkdirSync(dirname(targetPath), { recursive: true });
            cpSync(entry.localPath, targetPath, {
                recursive: true,
                force: true,
            });
            const installedHash = hashAssetPath(targetPath);
            upsertSubscription({
                id: entry.id,
                type: entry.type,
                target,
                scope,
                installedPath: targetPath,
                installedHash,
                sourceHash: entry.hash,
                installedAt: existing?.installedAt ?? now,
                updatedAt: now,
                mode: "copy",
                source: entry.source,
            });
        }

        return {
            id: entry.id,
            target,
            scope,
            success: true,
            action: existing ? "updated" : "installed",
            adapted: false,
            adaptations: [],
        };
    }

    const rawContent = readFileSync(entry.localPath, "utf-8");
    const adaptation = adapter.adaptContent(rawContent, entry.type);

    if (adaptation.outcome === "unsupported") {
        return {
            id: entry.id,
            target,
            scope,
            success: false,
            action: "skipped",
            reason: adaptation.reason ?? "Unsupported asset format.",
        };
    }

    if (!existing && !force && existsSync(targetPath)) {
        try {
            if (hashAssetPath(targetPath) !== hashString(adaptation.content)) {
                return {
                    id: assetId,
                    target,
                    scope,
                    success: false,
                    action: "skipped",
                    reason: `Existing untracked file detected at '${targetPath}'. Pass --force to overwrite.`,
                };
            }
        } catch {
            // Ignore hash failure and allow install
        }
    }

    if (!dryRun) {
        mkdirSync(dirname(targetPath), { recursive: true });
        writeFileSync(targetPath, adaptation.content, "utf-8");
        const installedHash = hashAssetPath(targetPath);
        upsertSubscription({
            id: entry.id,
            type: entry.type,
            target,
            scope,
            installedPath: targetPath,
            installedHash,
            sourceHash: entry.hash,
            installedAt: existing?.installedAt ?? now,
            updatedAt: now,
            mode: "copy",
            source: entry.source,
        });
    }

    return {
        id: entry.id,
        target,
        scope,
        success: true,
        action: existing ? "updated" : "installed",
        adapted: adaptation.outcome === "adapted",
        adaptations: adaptation.adaptations,
    };
}
