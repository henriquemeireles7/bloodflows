# Changelog

All notable changes to `bloodflows` are documented in this file.

## [0.1.0] - 2026-12-29

### Added
- **Standalone quickstart example (`examples/quickstart/`):** Copy-pasteable Blood example executing a transactional `quotation` workflow with optimistic locking, idempotency replay, separation of duties, and fail-closed money approval in under 60 seconds.
- **Contributor & agent kit:** Added `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, and GitHub issue forms.
- **Headless transactional engine (`bloodflows.core`, `caps: []`):** Optimistic locking (`rev` + `version`), mandatory `idempotency_key` replay/conflict detection, strict `project_id` isolation, separation of duties, payment-hold freezes, exact-ms deadline settlement, transactional outbox, and 9-theorem bounded BFS formal model checker + TLA+ exporter.
- **30 canonical business blueprints (`bloodflows.blueprints`, `caps: []`):** Money & Commerce, Decisions & Delivery, People & Trust, Content & Async, and Growth & Retention + `approval:explicit` preset and `BlueprintCatalog`.
- **Adapters, UI, Transport & WASM (`bloodflows.{adapters,ui,transport,wasm}`):** SQLite WAL store, outbox delivery bridge, 8-class chaos suite, `bloodui` approval inbox views, signed webhook/callback handlers, and freestanding 64 KB caller-arena `wasm32` playground.
- **CLI & MCP (`bloodflows.cli`):** `list`, `find`, `formal`, `verify`, `doctor --json`, `dev --demo`, `graph`, `paths`, `codegen`, `init`, `add`, `diff`, `upgrade`, `bench`, and read-only `mcp` stdio server.

### Changed
- Standardized repository license to `Apache-2.0` across `LICENSE`, `registry.json`, `registry_gen.blood`, and documentation.
