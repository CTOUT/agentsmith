import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installAsset } from "./install.js";
import { removeAsset } from "./remove.js";
import { updateSubscribedAssets } from "./update.js";
import { assertPathWithin } from "../utils/paths.js";

describe("link mode lifecycle for local skills", () => {
    let tempDir: string;
    let homeDir: string;
    let cacheDir: string;
    let knowledgeDir: string;
    let backupDir: string;
    let prevEnv: string | undefined;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), "agentsmith-link-"));
        homeDir = join(tempDir, "home");
        cacheDir = join(tempDir, "agentsmith-home");
        knowledgeDir = join(tempDir, "Knowledge");
        backupDir = join(tempDir, "backups");

        mkdirSync(homeDir, { recursive: true });
        mkdirSync(join(knowledgeDir, "skills", "shared-skill"), {
            recursive: true,
        });
        writeFileSync(
            join(knowledgeDir, "skills", "shared-skill", "SKILL.md"),
            "---\nname: shared-skill\ndescription: Shared\n---\n# Shared\n",
            "utf-8"
        );

        prevEnv = process.env.AGENTSMITH_HOME;
        process.env.AGENTSMITH_HOME = cacheDir;
    });

    afterEach(() => {
        if (prevEnv === undefined) delete process.env.AGENTSMITH_HOME;
        else process.env.AGENTSMITH_HOME = prevEnv;
        rmSync(tempDir, { recursive: true, force: true });
    });

    it("links skill directories from local source, skips update, and deletes only the link on remove", () => {
        const installRes = installAsset("shared-skill", {
            target: "claude",
            scope: "user",
            home: homeDir,
            source: knowledgeDir,
            backupRoot: backupDir,
        });

        expect(installRes.success).toBe(true);
        expect(installRes.action).toBe("installed");

        const installedPath = join(
            homeDir,
            ".claude",
            "skills",
            "shared-skill"
        );
        expect(lstatSync(installedPath).isSymbolicLink()).toBe(true);
        expect(
            readFileSync(join(installedPath, "SKILL.md"), "utf-8")
        ).toContain("# Shared");

        // Update is a no-op for linked skills
        const updateRes = updateSubscribedAssets({
            target: "claude",
            scope: "user",
            home: homeDir,
            source: knowledgeDir,
        });
        expect(updateRes).toHaveLength(1);
        expect(updateRes[0]?.action).toBe("skipped");
        expect(updateRes[0]?.reason).toContain("Linked");

        // Remove deletes only the link, leaving source intact
        const removeRes = removeAsset("shared-skill", {
            target: "claude",
            scope: "user",
            home: homeDir,
        });
        expect(removeRes.success).toBe(true);
        expect(existsSync(installedPath)).toBe(false);
        expect(
            existsSync(join(knowledgeDir, "skills", "shared-skill", "SKILL.md"))
        ).toBe(true);
    });

    it("skips existing real directories unless --force is passed, backing them up first", () => {
        const dest = join(homeDir, ".claude", "skills", "shared-skill");
        mkdirSync(dest, { recursive: true });
        writeFileSync(join(dest, "SKILL.md"), "# Old real file\n", "utf-8");

        const skipped = installAsset("shared-skill", {
            target: "claude",
            scope: "user",
            home: homeDir,
            source: knowledgeDir,
            backupRoot: backupDir,
        });
        expect(skipped.success).toBe(false);
        expect(skipped.action).toBe("skipped");
        expect(lstatSync(dest).isSymbolicLink()).toBe(false);

        const forced = installAsset("shared-skill", {
            target: "claude",
            scope: "user",
            home: homeDir,
            source: knowledgeDir,
            backupRoot: backupDir,
            force: true,
        });
        expect(forced.success).toBe(true);
        expect(lstatSync(dest).isSymbolicLink()).toBe(true);
        expect(existsSync(backupDir)).toBe(true);
    });

    it("rejects intermediate symlink traversal even when allowLeafSymlink is true", () => {
        const base = join(tempDir, "base");
        const realOutside = join(tempDir, "outside");
        mkdirSync(base, { recursive: true });
        mkdirSync(realOutside, { recursive: true });

        const midLink = join(base, "skills");
        symlinkSync(
            realOutside,
            midLink,
            process.platform === "win32" ? "junction" : "dir"
        );

        expect(() =>
            assertPathWithin(join(midLink, "my-skill"), base, false, true)
        ).toThrow(/traverses a symbolic link/);
    });
});
