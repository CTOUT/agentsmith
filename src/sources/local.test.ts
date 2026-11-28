import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveLocalSources, scanLocalSource } from "./local.js";
import { expandHome } from "../utils/paths.js";

describe("local source adapter", () => {
    let tempDir: string;
    let homeDir: string;
    let knowledgeDir: string;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), "agentsmith-local-src-"));
        homeDir = join(tempDir, "home");
        knowledgeDir = join(tempDir, "Knowledge");
        mkdirSync(homeDir, { recursive: true });
        mkdirSync(join(knowledgeDir, "skills", "my-skill"), {
            recursive: true,
        });
        mkdirSync(join(knowledgeDir, "instructions"), { recursive: true });
        mkdirSync(join(knowledgeDir, "agents"), { recursive: true });
        mkdirSync(
            join(knowledgeDir, "vendor", "awesome-copilot", "skills", "v-one"),
            {
                recursive: true,
            }
        );
        mkdirSync(
            join(knowledgeDir, "vendor", "awesome-copilot", "skills", "v-two"),
            {
                recursive: true,
            }
        );

        writeFileSync(
            join(knowledgeDir, "skills", "my-skill", "SKILL.md"),
            "---\nname: my-skill\ndescription: First-party skill\n---\n# My Skill\n",
            "utf-8"
        );
        writeFileSync(
            join(knowledgeDir, "instructions", "ts-style.instructions.md"),
            "---\napplyTo: '**/*.ts'\ndescription: TS style\n---\n# TS Style\n",
            "utf-8"
        );
        writeFileSync(
            join(knowledgeDir, "agents", "reviewer.agent.md"),
            "---\nname: reviewer\ndescription: Reviewer\n---\n# Reviewer\n",
            "utf-8"
        );
        writeFileSync(
            join(
                knowledgeDir,
                "vendor",
                "awesome-copilot",
                "skills",
                "v-one",
                "SKILL.md"
            ),
            "---\nname: v-one\ndescription: Vendor one\n---\n# V1\n",
            "utf-8"
        );
        writeFileSync(
            join(
                knowledgeDir,
                "vendor",
                "awesome-copilot",
                "skills",
                "v-two",
                "SKILL.md"
            ),
            "---\nname: v-two\ndescription: Vendor two\n---\n# V2\n",
            "utf-8"
        );
    });

    afterEach(() => {
        rmSync(tempDir, { recursive: true, force: true });
    });

    it("scans first-party assets and all vendor assets when enabled is '*'", () => {
        writeFileSync(
            join(knowledgeDir, "knowledge.json"),
            JSON.stringify({
                version: 1,
                vendor: { "awesome-copilot": { enabled: "*" } },
            }),
            "utf-8"
        );

        const assets = scanLocalSource(knowledgeDir, "knowledge", homeDir);
        const ids = assets.map((a) => a.id).sort();
        expect(ids).toEqual([
            "my-skill",
            "reviewer",
            "ts-style",
            "v-one",
            "v-two",
        ]);
        expect(assets.find((a) => a.id === "my-skill")?.source).toBe(
            "knowledge"
        );
        expect(assets.find((a) => a.id === "v-one")?.source).toBe(
            "knowledge:vendor/awesome-copilot"
        );
    });

    it("filters vendor assets to the allowlist in knowledge.json", () => {
        writeFileSync(
            join(knowledgeDir, "knowledge.json"),
            JSON.stringify({
                version: 1,
                vendor: { "awesome-copilot": { enabled: ["v-two"] } },
            }),
            "utf-8"
        );

        const assets = scanLocalSource(knowledgeDir, "knowledge", homeDir);
        const ids = assets.map((a) => a.id).sort();
        expect(ids).toEqual(["my-skill", "reviewer", "ts-style", "v-two"]);
    });

    it("skips disabled vendor entries", () => {
        writeFileSync(
            join(knowledgeDir, "knowledge.json"),
            JSON.stringify({
                version: 1,
                vendor: { "awesome-copilot": { enabled: [] } },
            }),
            "utf-8"
        );

        const assets = scanLocalSource(knowledgeDir, "knowledge", homeDir);
        expect(assets.map((a) => a.id).sort()).toEqual([
            "my-skill",
            "reviewer",
            "ts-style",
        ]);
    });

    it("rejects path traversal in vendor IDs", () => {
        writeFileSync(
            join(knowledgeDir, "knowledge.json"),
            JSON.stringify({
                version: 1,
                vendor: { "../outside": { enabled: "*" } },
            }),
            "utf-8"
        );

        expect(() =>
            scanLocalSource(knowledgeDir, "knowledge", homeDir)
        ).toThrow(/Security: invalid asset ID/);
    });

    it("expands ~ in config.json and --source overrides", () => {
        const cfgFile = join(tempDir, "config.json");
        writeFileSync(
            cfgFile,
            JSON.stringify({
                sources: [
                    { id: "k", type: "local", path: "~/Repos/Knowledge" },
                ],
            }),
            "utf-8"
        );

        expect(expandHome("~/Repos/Knowledge", homeDir)).toBe(
            join(homeDir, "Repos", "Knowledge")
        );

        const resolved = resolveLocalSources(undefined, homeDir, cfgFile);
        expect(resolved).toHaveLength(1);
        expect(resolved[0]?.path).toBe(join(homeDir, "Repos", "Knowledge"));

        const overridden = resolveLocalSources("~/Override", homeDir, cfgFile);
        expect(overridden).toHaveLength(1);
        expect(overridden[0]?.path).toBe(join(homeDir, "Override"));
    });
});
