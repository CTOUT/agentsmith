# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Local content repository source adapter (`src/sources/local.ts`) supporting `--source <path>`, `AGENTSMITH_KNOWLEDGE`, `~/.agentsmith/config.json`, and `knowledge.json` vendor enablement filtering.
- Link mode (`--link` / `--no-link`, default enabled for local source skills) creating Windows directory junctions or POSIX symlinks without copying, with automatic backup of existing directories on `--force`.
- Target adapters for `claude` (`.claude/` and `~/.claude/`), `agents` (`.agents/skills/` and `~/.agents/skills/`), `jan` (`~/.jan/skills/`), and `hermes` (`~/.hermes/config.yaml` `skills.external_dirs` & `skills.create_dir` YAML merge).
- User-scope environment detection (`detectUserTargets`) and `.claude` workspace detection.

### Security

- **Security Impact (Link Mode):** `assertPathWithin` now accepts `allowLeafSymlink` strictly for the final destination path segment while continuing to reject intermediate symlink traversal. `removeAsset` inspects `lstatSync` and removes only the junction/symlink, never recursing into the source directory.
- **Security Impact (Hermes Config Writes):** `configureHermesForSource` validates path boundaries before editing `~/.hermes/config.yaml`, preserves existing keys and comments, and writes a timestamped backup under `~/.agentsmith/backups/` prior to modification.

## [0.1.0] - 2026-10-31

### Added

- `awesome-copilot` source adapter with git clone/pull, frontmatter parser, structural change check, and mass-removal guard (`src/sources/awesome-copilot.ts`).
- Target adapters for `vscode`, `kiro`, and `antigravity` across `repo` and `user` scopes with frontmatter translation (`src/targets/`).
- Subscription lifecycle commands (`sync`, `install`, `update`, `remove`, `list`), SHA-256 local-edit detection, workspace auto-detection, and interactive picker (`src/lifecycle/`, `src/cli/`).
- Unit and integration test suites (`vitest`) and GitHub Actions CI workflow (`.github/workflows/ci.yml`).

### Security

- `assertPathWithin` uses `isAbsolute()` for unambiguous cross-platform path escape detection.
- Asset IDs validated before filename construction in `installAsset` and `removeAsset` — IDs containing `/`, `\`, or `..` are rejected.
- `removeAsset` infers repo `cwd` from the recorded `installedPath`, preventing false-positive security errors when removing from a different working directory.
- Mass removal threshold set to 25% (blocks sync if ≥ 25% of tracked assets would be removed without `--force`).
- `AGENTSMITH_HOME` documented as a trusted-input override in `SECURITY.md`.
- All dependencies pinned to exact versions.
