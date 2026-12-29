# `bloodflows` Integrations Guide

Copy-paste setup snippets for AI coding agents, CI pipelines, shell completions, and sibling Blood ecosystem repos.

---

## Claude Code (`CLAUDE.md` / `SKILL.md`)

Add this block to your project's `CLAUDE.md` (or symlink `skills/bloodflows/SKILL.md` into `.claude/skills/bloodflows/SKILL.md`):

```markdown
## Transactional Workflows (`bloodflows`)
- Load `skills/bloodflows/SKILL.md` before adding or editing state machines, approvals, refunds, or billing flows.
- Run read-only diagnostics first: `bloodflows doctor --json && bloodflows list --json`.
- Always pass `expected_rev`, `expected_version`, `idempotency_key`, and `project_id`; keep `money_gated: true` transitions fail-closed behind explicit human `money_approved: true`.
- Verify all specs formally before finishing: `blood check && blood test && bloodflows formal --all --json`.
```

---

## OpenAI Codex (`AGENTS.md`)

Add this section to your repository `AGENTS.md`:

```markdown
## `bloodflows` Contract
1. Inspect blueprints with `bloodflows list --json` and `bloodflows find <query> --json`.
2. Preserve optimistic locking (`expected_rev`), deterministic idempotency replay, separation of duties (`forbid_same_actor_as`), and fail-closed money gates.
3. Keep `bloodflows.core`, `bloodflows.blueprints`, and `bloodflows.wasm` strictly `caps: []`.
4. Verify with `blood check && blood test && bloodflows doctor --json`.
```

---

## Cursor (`.cursor/rules/bloodflows.mdc`)

Save as `.cursor/rules/bloodflows.mdc`:

```markdown
---
description: Enforce bloodflows transactional safety, fail-closed money gates, and 9/9 formal BFS proofs
globs: ["**/*.blood", "registry.json"]
---

- Reuse one of the 30 canonical blueprints (or `approval:explicit`) before authoring a custom state machine.
- Never bypass `MoneyGateBlocked`, `SeparationOfDuties`, `StaleRevision`, or `IdempotencyConflict`.
- Validate `doctor --json` against `schemas/doctor.schema.json` and blueprint metadata against `schemas/blueprint.schema.json`.
```

---

## GitHub Actions

Save as `.github/workflows/bloodflows-ci.yml`:

```yaml
name: bloodflows CI
on:
  push:
    branches: [main]
  pull_request:

jobs:
  verify:
    runs-on: ubuntu-latest
    env:
      NO_COLOR: "1"
    steps:
      - uses: actions/checkout@v4
      - name: Check & test workspace
        run: |
          blood check
          blood test
      - name: Run doctor, 9-theorem formal BFS, and 8-class chaos suite
        run: |
          blood build packages/cli -o /tmp/bloodflows
          /tmp/bloodflows doctor --json
          /tmp/bloodflows formal --all --json
          /tmp/bloodflows verify --all --json
```

---

## Sibling Blood Repos (`clot`, `bloodbot`, `spine`)

### With `clot` (Layer 0 Gate)

Run `clot check` plus formal verification before landing workflow changes:

```sh
clot check . --strict
blood check && blood test
blood run packages/cli -- doctor --json
```

### With `bloodbot` (Agent Fleet & MCP)

Connect `bloodflows mcp` over stdio for read-only blueprint lookup, simulation, and graph previews, or run non-interactive JSON checks in worker cards:

```sh
NO_COLOR=1 bloodflows doctor --json
NO_COLOR=1 bloodflows formal --all --json
```

### With `spine` (Layer 3 Full-Stack Framework)

`spine` wires `bloodflows` + SQLite WAL outbox automatically via the `flows` module (`tool`, `desktop`, `saas`, `ai`, `media` profiles):

```sh
spine new acme-app --name "Acme App" --profile saas --out /tmp/acme-app
# Or add workflows to an existing site app:
spine add flows --dir /tmp/acme-site
```

Or import directly in `package.blood` (Mode A, `caps: []`):

```blood
Dep {
    name: "bloodflows.core",
    source: .Git { url: "https://github.com/henriquemeireles7/bloodflows.git", tag: "v0.1.0", path: "packages/core" },
    caps: []
}
```

---

## Shell Completions & `NO_COLOR=1`

Generate tab completions for your shell:

```sh
# Bash
bloodflows completions bash > ~/.local/share/bash-completion/completions/bloodflows

# Zsh
bloodflows completions zsh > ~/.zfunc/_bloodflows

# Fish
bloodflows completions fish > ~/.config/fish/completions/bloodflows.fish
```

- **`NO_COLOR=1`:** `bloodflows` honors [`NO_COLOR`](https://no-color.org/) and suppresses ANSI escape sequences across stdout and stderr.
- **JSON Schemas:** Validate outputs against [`schemas/doctor.schema.json`](../schemas/doctor.schema.json) and [`schemas/blueprint.schema.json`](../schemas/blueprint.schema.json).
