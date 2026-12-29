## Summary

<!-- Describe what this PR changes and why in 1–3 concise bullets. -->

-

## Linked Issue

<!-- Reference the issue or discussion (e.g. Closes #123). -->

## Verification

- [ ] `blood check && blood test` passes cleanly
- [ ] `blood run packages/cli -- doctor --json` returns healthy (`0` failures)
- [ ] `blood run packages/cli -- formal --all --json` passes 9/9 theorems across all 31 specs
- [ ] Optimistic locking, idempotency replay, separation of duties, and fail-closed money gates preserved
- [ ] `bloodflows.core`, `bloodflows.blueprints`, and `bloodflows.wasm` stay `caps: []`
- [ ] Zero secrets, database files, personal paths, or higher-layer (`spine`/app) imports introduced

## Notes for Reviewers

<!-- Optional: state diagram diff, formal proof notes, or benchmark delta. -->
