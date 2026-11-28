/**
 * Hermes Agent target adapter.
 * Integrates via ~/.hermes/config.yaml (`skills.external_dirs` and `skills.create_dir`).
 */

import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseDocument, YAMLMap, YAMLSeq } from "yaml";
import type { AssetType, Scope } from "../types.js";
import { assertPathWithin, backupsRoot, expandHome } from "../utils/paths.js";
import type { AdaptationResult } from "./vscode.js";

export interface HermesConfigOptions {
    home?: string;
    dryRun?: boolean;
    backupRoot?: string;
}

export interface HermesConfigResult {
    configPath: string;
    skillsDir: string;
    changed: boolean;
    backedUpTo?: string;
    dryRun: boolean;
}

export function resolveHermesBaseDir(
    _scope: Scope,
    _cwd: string = process.cwd(),
    home: string = homedir()
): string {
    return join(home, ".hermes");
}

export function resolveHermesTargetPath(
    _assetId: string,
    _type: AssetType,
    _scope: Scope,
    _cwd: string = process.cwd(),
    _home: string = homedir()
): string | null {
    // Hermes links the repository's skills/ folder via ~/.hermes/config.yaml rather than per-asset copies.
    return null;
}

export function adaptForHermes(
    content: string,
    type: AssetType
): AdaptationResult {
    if (type !== "skill") {
        return {
            outcome: "unsupported",
            content,
            adaptations: [],
            reason: `Target 'hermes' only integrates skills via ~/.hermes/config.yaml (got '${type}').`,
        };
    }
    return {
        outcome: "native",
        content,
        adaptations: [],
    };
}

function sameResolvedPath(a: string, b: string): boolean {
    const ra = resolve(a);
    const rb = resolve(b);
    return process.platform === "win32"
        ? ra.toLowerCase() === rb.toLowerCase()
        : ra === rb;
}

/**
 * Safely updates ~/.hermes/config.yaml so `skills.external_dirs` includes `<sourceRoot>/skills`
 * and `skills.create_dir` points to `<sourceRoot>/skills`. Preserves all other keys and comments.
 */
export function configureHermesForSource(
    sourceRoot: string,
    options: HermesConfigOptions = {}
): HermesConfigResult {
    const home = options.home ?? homedir();
    const dryRun = Boolean(options.dryRun);
    const resolvedSource = resolve(expandHome(sourceRoot, home));
    const skillsDir = join(resolvedSource, "skills");

    assertPathWithin(skillsDir, resolvedSource);
    if (!existsSync(skillsDir)) {
        throw new Error(
            `Local source skills directory does not exist: '${skillsDir}'.`
        );
    }

    const hermesDir = join(home, ".hermes");
    const hermesConfigPath = join(hermesDir, "config.yaml");
    assertPathWithin(hermesConfigPath, hermesDir);

    const existingRaw = existsSync(hermesConfigPath)
        ? readFileSync(hermesConfigPath, "utf-8")
        : "";
    const doc = parseDocument(existingRaw);
    if (!doc.contents || !(doc.contents instanceof YAMLMap)) {
        doc.contents = doc.createNode({}) as YAMLMap;
    }

    let skillsNode = doc.get("skills", true);
    if (!(skillsNode instanceof YAMLMap)) {
        skillsNode = doc.createNode({});
        doc.set("skills", skillsNode);
    }

    const skillsMap = doc.get("skills", true) as YAMLMap;
    let externalDirs = skillsMap.get("external_dirs", true);
    if (!(externalDirs instanceof YAMLSeq)) {
        externalDirs = doc.createNode([]);
        skillsMap.set("external_dirs", externalDirs);
    }

    const seq = skillsMap.get("external_dirs", true) as YAMLSeq;
    const alreadyPresent = seq.items.some((item) => {
        const val =
            item && typeof item === "object" && "value" in item
                ? String((item as { value: unknown }).value ?? "")
                : String(item ?? "");
        return (
            val.length > 0 && sameResolvedPath(expandHome(val, home), skillsDir)
        );
    });

    if (!alreadyPresent) {
        seq.add(skillsDir);
    }

    const currentCreateDir = skillsMap.get("create_dir");
    if (
        typeof currentCreateDir !== "string" ||
        !sameResolvedPath(expandHome(currentCreateDir, home), skillsDir)
    ) {
        skillsMap.set("create_dir", skillsDir);
    }

    const rendered = doc.toString();
    const changed = rendered !== existingRaw;
    let backedUpTo: string | undefined;

    if (changed && !dryRun) {
        if (existsSync(hermesConfigPath)) {
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            const backupDir = join(
                options.backupRoot ?? backupsRoot(),
                stamp,
                "hermes"
            );
            mkdirSync(backupDir, { recursive: true });
            backedUpTo = join(backupDir, "config.yaml");
            copyFileSync(hermesConfigPath, backedUpTo);
        }
        mkdirSync(hermesDir, { recursive: true });
        writeFileSync(hermesConfigPath, rendered, "utf-8");
    }

    return {
        configPath: hermesConfigPath,
        skillsDir,
        changed,
        backedUpTo,
        dryRun,
    };
}
