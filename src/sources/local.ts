/**
 * Local content repository source adapter (e.g. CTOUT/Knowledge).
 * Supports first-party skills/instructions/agents and vendor/<id> enablement via knowledge.json.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type {
    AgentsmithConfig,
    Asset,
    CatalogueEntry,
    LocalSourceConfig,
    ManifestEntry,
} from "../types.js";
import { assertPathWithin, configPath, expandHome } from "../utils/paths.js";
import {
    loadCatalogue,
    loadManifest,
    parseAssetMetadata,
    SOURCE_NAME as AWESOME_COPILOT_SOURCE,
    stripAssetSuffix,
} from "./awesome-copilot.js";

export interface KnowledgeVendorConfig {
    enabled?: "*" | string[];
}

export interface KnowledgeManifest {
    version?: number;
    vendor?: Record<string, KnowledgeVendorConfig>;
}

const INVALID_ID_RE = /[/\\]|\.\./;

function assertValidAssetId(id: string): void {
    if (!id || INVALID_ID_RE.test(id)) {
        throw new Error(
            `Security: invalid asset ID '${id}' — must not be empty or contain path separators or traversal sequences.`
        );
    }
}

/**
 * Loads ~/.agentsmith/config.json if present.
 */
export function loadConfig(filePath: string = configPath()): AgentsmithConfig {
    if (!existsSync(filePath)) return {};
    const parsed = JSON.parse(
        readFileSync(filePath, "utf-8")
    ) as AgentsmithConfig;
    return parsed ?? {};
}

/**
 * Resolves configured local sources from --source override, AGENTSMITH_KNOWLEDGE env, and config.json.
 */
export function resolveLocalSources(
    sourceOverride?: string,
    home: string = homedir(),
    cfgPath: string = configPath()
): LocalSourceConfig[] {
    if (sourceOverride) {
        return [
            {
                id: "local",
                type: "local",
                path: resolve(expandHome(sourceOverride, home)),
            },
        ];
    }

    const sources: LocalSourceConfig[] = [];
    const seenPaths = new Set<string>();

    const envPath = process.env.AGENTSMITH_KNOWLEDGE;
    if (envPath && envPath.trim()) {
        const resolved = resolve(expandHome(envPath.trim(), home));
        seenPaths.add(resolved.toLowerCase());
        sources.push({
            id: "knowledge",
            type: "local",
            path: resolved,
        });
    }

    const config = loadConfig(cfgPath);
    for (const src of config.sources ?? []) {
        if (src.type !== "local" || !src.path) continue;
        const resolved = resolve(expandHome(src.path, home));
        const key = resolved.toLowerCase();
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);
        sources.push({
            id: src.id || "local",
            type: "local",
            path: resolved,
        });
    }

    return sources;
}

function scanDirectoryAssets(
    rootDir: string,
    boundaryDir: string,
    sourceLabel: string,
    allowedFilter?: Set<string>
): Asset[] {
    const assets: Asset[] = [];

    const instructionsDir = join(rootDir, "instructions");
    if (existsSync(instructionsDir)) {
        assertPathWithin(instructionsDir, boundaryDir);
        const entries = readdirSync(instructionsDir, {
            withFileTypes: true,
        }).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (
                !entry.isFile() ||
                !entry.name.endsWith(".md") ||
                entry.name.toLowerCase() === "readme.md"
            ) {
                continue;
            }
            const id = stripAssetSuffix(entry.name);
            assertValidAssetId(id);
            if (allowedFilter && !allowedFilter.has(id)) continue;
            const fullPath = join(instructionsDir, entry.name);
            assertPathWithin(fullPath, boundaryDir);
            const content = readFileSync(fullPath, "utf-8");
            assets.push(
                parseAssetMetadata(
                    id,
                    "instruction",
                    fullPath,
                    false,
                    content,
                    sourceLabel
                )
            );
        }
    }

    for (const folder of ["agents", "chatmodes"]) {
        const agentsDir = join(rootDir, folder);
        if (!existsSync(agentsDir)) continue;
        assertPathWithin(agentsDir, boundaryDir);
        const entries = readdirSync(agentsDir, {
            withFileTypes: true,
        }).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (
                !entry.isFile() ||
                !entry.name.endsWith(".md") ||
                entry.name.toLowerCase() === "readme.md"
            ) {
                continue;
            }
            const id = stripAssetSuffix(entry.name);
            assertValidAssetId(id);
            if (allowedFilter && !allowedFilter.has(id)) continue;
            const fullPath = join(agentsDir, entry.name);
            assertPathWithin(fullPath, boundaryDir);
            const content = readFileSync(fullPath, "utf-8");
            assets.push(
                parseAssetMetadata(
                    id,
                    "agent",
                    fullPath,
                    false,
                    content,
                    sourceLabel
                )
            );
        }
    }

    const skillsDir = join(rootDir, "skills");
    if (existsSync(skillsDir)) {
        assertPathWithin(skillsDir, boundaryDir);
        const entries = readdirSync(skillsDir, {
            withFileTypes: true,
        }).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const id = entry.name;
            assertValidAssetId(id);
            if (allowedFilter && !allowedFilter.has(id)) continue;
            const skillPath = join(skillsDir, id);
            assertPathWithin(skillPath, boundaryDir);
            const skillMdPath = join(skillPath, "SKILL.md");
            const readmePath = join(skillPath, "README.md");
            const docPath = existsSync(skillMdPath)
                ? skillMdPath
                : existsSync(readmePath)
                  ? readmePath
                  : null;
            if (!docPath) continue;
            const content = readFileSync(docPath, "utf-8");
            assets.push(
                parseAssetMetadata(
                    id,
                    "skill",
                    skillPath,
                    true,
                    content,
                    sourceLabel
                )
            );
        }
    }

    return assets;
}

/**
 * Scans a local Knowledge-compatible repository directory for first-party and enabled vendor assets.
 */
export function scanLocalSource(
    sourcePath: string,
    sourceId = "local",
    home: string = homedir()
): Asset[] {
    const resolvedRoot = resolve(expandHome(sourcePath, home));
    if (!existsSync(resolvedRoot)) {
        return [];
    }

    const discovered: Asset[] = [];
    const seenIds = new Set<string>();

    const register = (asset: Asset) => {
        if (seenIds.has(asset.id)) return;
        seenIds.add(asset.id);
        discovered.push(asset);
    };

    // 1. First-party assets at repository root (always enabled)
    for (const asset of scanDirectoryAssets(
        resolvedRoot,
        resolvedRoot,
        sourceId
    )) {
        register(asset);
    }

    // 2. Vendor assets controlled by knowledge.json
    const knowledgeFile = join(resolvedRoot, "knowledge.json");
    if (existsSync(knowledgeFile)) {
        const manifest = JSON.parse(
            readFileSync(knowledgeFile, "utf-8")
        ) as KnowledgeManifest;
        const vendors = manifest.vendor ?? {};
        for (const [vendorId, vendorCfg] of Object.entries(vendors)) {
            assertValidAssetId(vendorId);
            const enabled = vendorCfg?.enabled;
            if (
                enabled !== "*" &&
                (!Array.isArray(enabled) || enabled.length === 0)
            ) {
                continue;
            }
            const vendorRoot = join(resolvedRoot, "vendor", vendorId);
            assertPathWithin(vendorRoot, resolvedRoot);
            if (!existsSync(vendorRoot)) continue;

            const filter =
                enabled === "*" ? undefined : new Set<string>(enabled);
            for (const asset of scanDirectoryAssets(
                vendorRoot,
                resolvedRoot,
                `${sourceId}:vendor/${vendorId}`,
                filter
            )) {
                register(asset);
            }
        }
    }

    return discovered;
}

/** Returns true if a source name represents a local repository rather than awesome-copilot. */
export function isLocalSourceName(source?: string): boolean {
    return Boolean(source && source !== AWESOME_COPILOT_SOURCE);
}

/**
 * Loads the effective asset manifest.
 * If `sourceOverride` is given, only that local source is scanned.
 * Otherwise, configured local sources are merged ahead of the cached awesome-copilot manifest.
 */
export function loadEffectiveManifest(
    sourceOverride?: string,
    home: string = homedir(),
    cfgPath: string = configPath()
): ManifestEntry[] {
    const localSources = resolveLocalSources(sourceOverride, home, cfgPath);
    const now = new Date().toISOString();
    const merged: ManifestEntry[] = [];
    const seenIds = new Set<string>();

    for (const src of localSources) {
        const assets = scanLocalSource(src.path, src.id, home);
        for (const asset of assets) {
            if (seenIds.has(asset.id)) continue;
            seenIds.add(asset.id);
            merged.push({
                id: asset.id,
                type: asset.type,
                localPath: asset.localPath,
                hash: asset.hash,
                syncedAt: now,
                source: asset.source,
            });
        }
    }

    if (!sourceOverride) {
        for (const entry of loadManifest()) {
            if (seenIds.has(entry.id)) continue;
            seenIds.add(entry.id);
            merged.push({
                ...entry,
                source: entry.source ?? AWESOME_COPILOT_SOURCE,
            });
        }
    }

    return merged;
}

/**
 * Loads the effective catalogue for picker and CLI discovery.
 */
export function loadEffectiveCatalogue(
    sourceOverride?: string,
    home: string = homedir(),
    cfgPath: string = configPath()
): CatalogueEntry[] {
    const localSources = resolveLocalSources(sourceOverride, home, cfgPath);
    const merged: CatalogueEntry[] = [];
    const seenIds = new Set<string>();

    for (const src of localSources) {
        const assets = scanLocalSource(src.path, src.id, home);
        for (const asset of assets) {
            if (seenIds.has(asset.id)) continue;
            seenIds.add(asset.id);
            merged.push({
                id: asset.id,
                type: asset.type,
                title: asset.title,
                description: asset.description,
                source: asset.source,
                requiresSetup: asset.requiresSetup,
                tags: asset.tags,
            });
        }
    }

    if (!sourceOverride) {
        for (const entry of loadCatalogue()) {
            if (seenIds.has(entry.id)) continue;
            seenIds.add(entry.id);
            merged.push(entry);
        }
    }

    return merged;
}
