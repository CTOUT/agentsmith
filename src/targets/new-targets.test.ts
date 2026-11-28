import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adaptForClaude, resolveClaudeTargetPath } from "./claude.js";
import { adaptForAgents, resolveAgentsTargetPath } from "./agents.js";
import { adaptForJan, resolveJanTargetPath } from "./jan.js";
import { configureHermesForSource } from "./hermes.js";

describe("new targets (claude, agents, jan, hermes)", () => {
    let tempDir: string;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), "agentsmith-new-targets-"));
    });

    afterEach(() => {
        rmSync(tempDir, { recursive: true, force: true });
    });

    it("adapts scoped VS Code instructions to Claude Code rules with paths frontmatter", () => {
        const src = [
            "---",
            'applyTo: "src/**/*.ts"',
            'description: "TypeScript rules"',
            "---",
            "# TS Rules",
            "Use strict types.",
        ].join("\n");

        const res = adaptForClaude(src, "instruction");
        expect(res.outcome).toBe("adapted");
        expect(res.content).toContain("paths:");
        expect(res.content).toContain("src/**/*.ts");
        expect(res.content).not.toContain("applyTo:");
    });

    it("omits paths frontmatter for global '**' instructions in Claude Code", () => {
        const src = [
            "---",
            'applyTo: "**"',
            'description: "Global rule"',
            "---",
            "# Global",
        ].join("\n");

        const res = adaptForClaude(src, "instruction");
        expect(res.outcome).toBe("adapted");
        expect(res.content).not.toContain("applyTo:");
        expect(res.content).not.toContain("paths:");
        expect(res.content).toContain("description: Global rule");
    });

    it("strips VS Code agent fields for Claude Code agents", () => {
        const src = [
            "---",
            "name: reviewer",
            "tools: ['edit/editFiles']",
            "handoffs: []",
            "---",
            "# Reviewer",
        ].join("\n");

        const res = adaptForClaude(src, "agent");
        expect(res.outcome).toBe("adapted");
        expect(res.content).not.toContain("tools:");
        expect(res.content).not.toContain("handoffs:");
        expect(res.content).toContain("name: reviewer");
        expect(
            resolveClaudeTargetPath(
                "reviewer",
                "agent",
                "user",
                tempDir,
                tempDir
            )
        ).toBe(join(tempDir, ".claude", "agents", "reviewer.md"));
    });

    it("enforces skills-only support for agents and user-scoped skills-only for jan", () => {
        expect(
            resolveAgentsTargetPath(
                "my-skill",
                "skill",
                "user",
                tempDir,
                tempDir
            )
        ).toBe(join(tempDir, ".agents", "skills", "my-skill"));
        expect(
            resolveAgentsTargetPath(
                "my-rule",
                "instruction",
                "user",
                tempDir,
                tempDir
            )
        ).toBeNull();
        expect(adaptForAgents("# x", "instruction").outcome).toBe(
            "unsupported"
        );

        expect(
            resolveJanTargetPath("my-skill", "skill", "user", tempDir, tempDir)
        ).toBe(join(tempDir, ".jan", "skills", "my-skill"));
        expect(
            resolveJanTargetPath("my-skill", "skill", "repo", tempDir, tempDir)
        ).toBeNull();
        expect(adaptForJan("# x", "agent").outcome).toBe("unsupported");
    });

    it("merges Hermes config.yaml idempotently, preserving keys/comments and creating backup", () => {
        const knowledgeDir = join(tempDir, "Knowledge");
        const skillsDir = join(knowledgeDir, "skills");
        const homeDir = join(tempDir, "home");
        const backupDir = join(tempDir, "backups");
        const hermesDir = join(homeDir, ".hermes");

        mkdirSync(skillsDir, { recursive: true });
        mkdirSync(hermesDir, { recursive: true });

        const configPath = join(hermesDir, "config.yaml");
        writeFileSync(
            configPath,
            [
                "# Existing Hermes config",
                "model: claude-sonnet",
                "skills:",
                "  external_dirs:",
                "    - /existing/skills",
                "  auto_load: true",
                "",
            ].join("\n"),
            "utf-8"
        );

        const dryRes = configureHermesForSource(knowledgeDir, {
            home: homeDir,
            dryRun: true,
            backupRoot: backupDir,
        });
        expect(dryRes.changed).toBe(true);
        expect(dryRes.backedUpTo).toBeUndefined();
        expect(readFileSync(configPath, "utf-8")).not.toContain("create_dir");

        const firstRes = configureHermesForSource(knowledgeDir, {
            home: homeDir,
            backupRoot: backupDir,
        });
        expect(firstRes.changed).toBe(true);
        expect(firstRes.backedUpTo).toBeDefined();
        expect(existsSync(firstRes.backedUpTo!)).toBe(true);

        const updated = readFileSync(configPath, "utf-8");
        expect(updated).toContain("# Existing Hermes config");
        expect(updated).toContain("model: claude-sonnet");
        expect(updated).toContain("auto_load: true");
        expect(updated).toContain("/existing/skills");
        expect(updated).toContain(skillsDir);
        expect(updated).toContain(`create_dir:`);

        // Second call is idempotent
        const secondRes = configureHermesForSource(knowledgeDir, {
            home: homeDir,
            backupRoot: backupDir,
        });
        expect(secondRes.changed).toBe(false);
    });
});
