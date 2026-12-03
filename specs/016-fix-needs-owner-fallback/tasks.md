# Tasks — 016-fix-needs-owner-fallback

Repository-local tasks for initiative **016-fix-needs-owner-fallback** (Feature Specification: Owner Fallback for Decided Stages in the Needs-Owner List). Planning lives in the governing workspace; this file is what this repository owns. Tick items as they land; the pipeline commits it with the code.

## Test fixture scaffolding
- [x] T001 [P] Add `recordGateDecision()` that inserts the closed gate's `approval_decisions` row for the fixture run in `tests/helpers/handoff-fixture.ts`

**Scoped files**
- May modify: `tests/helpers/handoff-fixture.ts`
- May add tests for the helper only inside `tests/helpers/handoff-fixture.ts` or not at all; must not create `tests/owner-fallback.test.ts`.
- Must not touch: `src/**`, `.github/workflows/ci.yml`, other `tests/**` files.

**Outputs**
- `recordGateDecision()` exported from the fixture helper; it records an `approval_decisions` row against a closed review gate of the fixture run with a caller-selected outcome (`approve`, `approve_with_notes`, `request_changes`) and returns the decision id.
- No behavioural change to `createHandoffFixture()`; existing fixture consumers still pass.

**Depends on**
- None. Starts in wave 0.
- **Merge checkpoint CP-1**: helper merged and `bun test tests/artifact-handoff-store.test.ts` still passes; unchanged fixture signature. Blocks T004–T008.

**QA focus**
- The inserted row must satisfy the real lookup: `approval_decisions.gate_id` → `pipeline_gates.run_id` → `pipeline_runs`, `pipeline_gates.kind = 'review'`, `pipeline_runs.feature = intents.dir_id`.
- Keep the helper deterministic and fixture-scoped (no shared project/org ids); cleanup remains in `fx.cleanup()`.
- No schema change, no new table; use the applied schema only.
- Run the suite against the guarded test database; never against a developer or application database.

---
## Foundational contracts
- [x] T002 [P] Export `ARTIFACT_STAGE_FALLBACK = 'implement'` and use it as the unknown-path fallback in `artifactStageFor` in `src/lib/artifact-ownership.ts`
- [x] T003 [P] Add `owner-fallback-attributed` to the `HandoffAction` union in `src/lib/artifact-handoff-store.ts`

**Scoped files**
- May modify: `src/lib/artifact-ownership.ts` (constant + fallback argument only), `src/lib/artifact-handoff-store.ts` (union member only).
- Must not touch: `src/server.ts`, `src/lib/artifact-owner-fallback.ts` (does not exist yet), `tests/**`, CI.
- Frozen after CP-2: `artifactStageFor`'s fallback behaviour and the union's existing members are owned by WS2; later workstreams may only add around them.

**Outputs**
- `ARTIFACT_STAGE_FALLBACK` exported and used by `artifactStageFor`; no `'implement'` literal remains as an unknown-path default in the function.
- `HandoffAction` includes `'owner-fallback-attributed'`; the column stays free text, no migration.

**Depends on**
- T002 and T003 are mutually independent (different files) and may run as two sub-agents.
- **Merge checkpoint CP-2**: both edits merged, `bun run typecheck` passes, and `grep` shows no remaining stage fallback literal inside `artifactStageFor`. Blocks every US1 task.

**QA focus**
- `bun run typecheck` is the gate; the constant must be exported with a stable name because `src/server.ts` (WS6) imports it.
- Confirm the literal `'implement'` at `src/server.ts:1849` is **not** changed here — WS6 does that with the imported constant.
- No behavioural change to stage mapping in this workstream; existing `tests/artifact-ownership.test.ts` must pass unchanged.

---
## Owner-fallback regression suite
- [x] T004 [US1] Write the required acceptance regression `REG-OWNER-FALLBACK-001` covering decided stage → `owner-fallback`, undecided stage still `repair_needed`, the count reflecting both, and a second reconcile returning zero in `tests/owner-fallback.test.ts`
- [x] T005 [US1] Add decided-stage cases for `approve`, `approve_with_notes`, `request_changes`, a document revised after its decision, a decision recorded on an earlier run of the same intent, and multiple decisions for one stage in `tests/owner-fallback.test.ts`
- [x] T006 [US1] Add fail-closed cases for no eligible Owner (no owning team, deactivated assignment), a decision not attributable to the artifact's intent, and a stage with no decision in `tests/owner-fallback.test.ts`
- [x] T007 [US1] Add idempotency and manual-reassignment cases: repeated reconcile creates no duplicate row, changes no owner, and never overwrites an `owned`/`explicit` row in `tests/owner-fallback.test.ts`
- [x] T008 [US1] Add the audit case (`owner-fallback-attributed` with actor label, reason, before/after, decision untouched), the pre-existing `repair_needed` document, decided-stage change-set and unknown-path stage-mapping cases, and assert no `artifact_handoffs` row or notification is created for an attributed historical artifact in `tests/owner-fallback.test.ts`

**Scoped files**
- May modify: `tests/owner-fallback.test.ts` (new, sole owner).
- May read and call: `tests/helpers/handoff-fixture.ts`, `src/lib/*` exports as specified by the contract.
- Must not modify: `tests/helpers/handoff-fixture.ts` (request T001 follow-up from WS1), `tests/artifact-handoff-store.test.ts`, `tests/artifact-handoff-api.test.ts`, any `src/**`, CI.

**Outputs**
- `tests/owner-fallback.test.ts`, complete and **failing for the right reason** before WS4/WS5 land: import/behaviour failures caused by the absent reconcile entry point, not by fixture or database setup.
- One test proves the FR-010 single-run acceptance (`REG-OWNER-FALLBACK-001`).

**Depends on**
- Depends on T001 (CP-1) and T002/T003 (CP-2).
- Runs concurrently with WS4 and WS5 in wave 1 against the frozen contract; it must not wait for the implementation, and the implementation must not edit this file.
- **Merge checkpoint CP-3**: red suite committed. WS4/WS5 must then make it green without weakening assertions. If the contract in `contracts/ownership-surfaces.md` is insufficient to write a case, stop and request a contract clarification instead of guessing.

**QA focus**
- T004→T008 are one file and MUST stay sequential in this order; no second agent may edit this file.
- Assertions come from the contract, not the implementation: `state`, `source`, `responsibilityKey`, owner identity, event `action`/`actor_label`/reason, decision rows unchanged.
- Use `clearOwnerFallbackCache()` when a test relies on a fresh pass; never sleep for the 5s TTL.
- Cover both decision sources (gate and hand-off) and the `request_changes` outcome; a superseded hand-off still qualifies.
- Insert `repair_needed` rows through the legacy path to prove correction on access, and assert no duplicate audit row on the second pass.
- Tests must be order-independent and self-cleaning (`createHandoffFixture`/`cleanup` per test).

---
## Decided-stage lookup and reconcile
- [x] T009 [P] [US1] Implement the decided-stage lookup for gate decisions (`approval_decisions` → `pipeline_gates` → `pipeline_runs`, review kind, `feature = intents.dir_id`) and hand-off decisions (all outcomes, superseded included) in `src/lib/artifact-owner-fallback.ts`
- [x] T010 [US1] Implement `reconcileLegacyArtifactOwnership` (candidate documents plus `repair_needed` rows, conditional attribution to the eligible Owner, document version refresh, audit event, zero-candidate cache) and `clearOwnerFallbackCache()` in `src/lib/artifact-owner-fallback.ts` (after T011)

**Scoped files**
- May modify/add: `src/lib/artifact-owner-fallback.ts` (new, sole owner).
- May import from: `src/lib/artifact-ownership.ts`, `src/lib/artifact-handoff-store.ts`, `src/lib/db.ts`, `src/lib/project-responsibilities.ts`.
- Must not modify: `src/lib/artifact-ownership.ts` (WS5 owns the only addition there), `src/lib/artifact-handoff-store.ts` (WS7 deletes the old backfill later), `src/server.ts` (WS6), `tests/owner-fallback.test.ts` (WS3), CI.

**Outputs**
- `src/lib/artifact-owner-fallback.ts` with a single public entry point `reconcileLegacyArtifactOwnership(projectId, intentId?)` returning the number of changed rows, `clearOwnerFallbackCache()`, and internal decided-stage helpers.
- Fail-closed behaviour: no eligible Owner or unattributable decision leaves `repair_needed`; failures are wrapped and return `0`; repeat passes return `0` and write no event.

**Depends on**
- T009 starts after CP-2, concurrently with WS3 and WS5.
- T010 is sequential after **both** T009 (same module) and T011 (WS5); it must not be started by a second agent while T009 is open.
- **Merge checkpoint CP-4**: T009, T010 and T011 merged together; `bun test tests/owner-fallback.test.ts` green; WS3 assertions unchanged. CP-4 requires CP-3 (the red suite must already be committed) so implementation cannot merge ahead of its acceptance test. Blocks T012.

**QA focus**
- Candidate selection: missing document rows **and** pre-existing `repair_needed` rows; only `owner_user_id IS NULL`; never touch `owned` rows.
- Attribution conditional on `state = 'repair_needed' AND owner_user_id IS NULL`; document `artifact_version` = current `intent_documents.sha256`, change-set keeps its branch version.
- Intent attribution key: gate `feature = intents.dir_id`; hand-off decision linked through the ownership row's `intent_id`; a null `project_id`/`feature` never qualifies.
- One audit event per actually changed row, with `actor_label='system:owner-fallback-backfill'`, reason `owner-decision-recorded`, qualifying decision id, before/after; never touch `approval_decisions` or `artifact_handoff_decisions`.
- Cache only the zero-candidate result (per project, 5s); `clearOwnerFallbackCache()` resets the map. Never cache a non-zero pass.
- Conditional updates make concurrency safe; verify SQL uses the unique key `(intent_id, artifact_kind, artifact_path)`.

---
## Owner fallback resolution
- [x] T011 [P] [US1] Implement `resolveOwnerFallback()` that resolves the Owner through the existing seed-and-retry path and labels the result `source='owner-fallback'` in `src/lib/artifact-ownership.ts`

**Scoped files**
- May modify: `src/lib/artifact-ownership.ts` — add `resolveOwnerFallback()` and its types only.
- Must not change: `artifactStageFor`, `ARTIFACT_STAGE_FALLBACK`, `resolveArtifactOwner` semantics, `project-responsibilities.ts`.
- Must not touch: `src/lib/artifact-owner-fallback.ts` (WS4), `src/server.ts` (WS6), tests (WS3).

**Outputs**
- `resolveOwnerFallback()` exported from `src/lib/artifact-ownership.ts`, returning the eligible Owner resolution labelled `source='owner-fallback'`, or an unresolved result that lets the caller leave `repair_needed`.

**Depends on**
- Starts after CP-2; concurrent with WS3 and WS4 (T009).
- Must land before T010 in WS4 (CP-4).
- **Merge checkpoint CP-4**: merged with WS4; no change to the existing `resolveArtifactOwner` contract or to eligibility rules.

**QA focus**
- Reuse the seed-and-retry path rather than reimplementing eligibility; a legacy project with unseeded responsibilities must repair once and resolve.
- Fail closed: no owning team, deleted user or deactivated assignment → unresolved, no invented owner.
- Return shape must make the caller's `source='owner-fallback'` label unambiguous and must not mutate assignments or authorization.
- Existing `tests/artifact-ownership.test.ts` must pass unchanged; add no assertions here that belong in WS3.

---
## Server wiring and API contract tests
- [x] T012 [US1] Replace the two `backfillRepairNeededOwnership` call sites (`src/server.ts:1782`, `:1845`) with `reconcileLegacyArtifactOwnership` (intent scope for intent detail, project scope for repair-needed), add the project-scope reconcile to the run-snapshot count path (`snapshotFromRow`), and import `ARTIFACT_STAGE_FALLBACK` instead of the `'implement'` literal at `src/server.ts:1849`
- [x] T015 [US1] Add API tests for the reconciled surfaces — repair-needed omits attributed artifacts, intent detail reports `state`/`source`/owner, `GET /api/runs/:runId` `artifactsNeedingOwner` agrees after `clearOwnerFallbackCache()`, non-members are still refused, and cross-org/cross-team reads return nothing — in `tests/artifact-handoff-api.test.ts`

**Scoped files**
- May modify: `src/server.ts` (imports, three call sites, the one stage-mapping literal at ~1849), `tests/artifact-handoff-api.test.ts`.
- Must not modify: `src/lib/**` (WS4/WS5/WS7 own those), `tests/owner-fallback.test.ts` (WS3), `tests/artifact-handoff-store.test.ts` (WS7), CI.
- Do not refactor unrelated routes in `src/server.ts`; keep the edit to the ownership call sites.

**Outputs**
- Three server call sites on the reconcile path with the shared stage constant; no `backfillRepairNeededOwnership` import in `src/server.ts`.
- Extended API suite proving the four surfaces agree and authorization is unchanged.

**Depends on**
- T012 requires CP-4 (T010 + T011). It is the **first** item of wave 2 and must land alone.
- **Merge checkpoint CP-5**: T012 merged; `grep -n backfillRepairNeededOwnership src/server.ts` returns nothing; server boots on `PORT=3369`. T015 and WS7 may then proceed.
- T015 requires CP-5 (and therefore T010) and runs concurrently with WS7.
- **Merge checkpoint CP-6**: T015 merged with WS7; impacted API/store suites green.

**QA focus**
- Intent detail scope = `detail.intent.intentId`; repair-needed and snapshot scope = project-wide; do not swap them.
- Call the reconcile before reading ownership rows/counts, with the existing defensive `.catch()`; a reconcile failure must not turn a read into an error.
- Snapshot: only the zero-candidate cache applies; clear it in the test before asserting `artifactsNeedingOwner`, never in production code.
- Authorization tests must assert the same `403`/empty result before and after attribution; attribution grants no access.
- The API test fixture starts its own server (ephemeral port); do not target port 3000, and do not reuse the quickstart's 3369 server.

---
## Legacy backfill retirement
- [x] T013 [US1] Re-point the `TC-MIG-003` backfill test at `reconcileLegacyArtifactOwnership` and remove the `backfillRepairNeededOwnership` import in `tests/artifact-handoff-store.test.ts`
- [x] T014 [US1] Delete `backfillRepairNeededOwnership` and its now-unused imports, keeping the audit write path reusable, in `src/lib/artifact-handoff-store.ts`

**Scoped files**
- May modify: `tests/artifact-handoff-store.test.ts`, `src/lib/artifact-handoff-store.ts` (delete the backfill function and only its now-unused imports).
- Must not modify: `tests/owner-fallback.test.ts`, `tests/artifact-handoff-api.test.ts`, `src/server.ts`, `src/lib/artifact-owner-fallback.ts`, CI.
- Do not remove `writeHandoffEvent`, decision/event query helpers, or any export still referenced elsewhere.
- **Resolved by review note 1**: `ownershipStage()` at `src/lib/artifact-handoff-store.ts:491` keeps its own `'implement'` fallback. TF-12 is explicitly scoped to the server display and attribution paths, so this line is intentionally unchanged and out of scope. Do not change it in this workstream.

**Outputs**
- `TC-MIG-003` exercises the reconcile entry point and asserts legacy documents are still surfaced as `repair_needed` when there is no decision.
- `backfillRepairNeededOwnership` removed; no dangling import; `writeHandoffEvent` still exported for the reconcile module.

**Depends on**
- T013 starts only after CP-5 (T012 merged) and CP-4.
- T014 is strictly after T013 in the same workstream (deleting the symbol before its last importer is re-pointed breaks the build).
- Runs concurrently with WS6's T015 after CP-5.
- **Merge checkpoint CP-6**: T013+T014 merged with T015; `grep -rn backfillRepairNeededOwnership src tests` returns nothing; `bun run typecheck` clean.

**QA focus**
- `TC-MIG-003` keeps its intent (`missing row → repair_needed`, second pass `0`) but no longer asserts the deleted function's behaviour.
- Run `bun test tests/artifact-handoff-store.test.ts tests/artifact-ownership.test.ts` plus the new suite after T014; a leftover import or unused-symbol error fails `bun run typecheck`.
- No schema assertion changes; no migration is introduced by the deletion.

---
## Type and web-build gates
- [x] T016 [P] Run `bun run typecheck` and fix every error in `src/`
- [x] T017 [P] Run `bun run build:web` and fix every web build error in `src/web/`

**Scoped files**
- T016 may modify: `src/**` except `src/web/**`, and only lines causing type errors.
- T017 may modify: `src/web/**` and only lines causing build errors.
- Must not modify: `tests/**`, `src/web/styles.css` (no UI change is planned), `.github/workflows/ci.yml`.

**Outputs**
- Clean `bun run typecheck` and clean `bun run build:web`, with no behavioural change beyond fixing errors introduced by the feature.

**Depends on**
- Both require CP-6.
- T016 and T017 may run as two sub-agents with a hard file split: **T016 must not edit `src/web/**`; T017 owns `src/web/**`**. Any type error inside `src/web` is handed to T017. If an error spans both scopes, the pair stops and one agent fixes both.
- **Merge checkpoint CP-7**: both commands green, no file modified by both agents, and `git diff` shows no unrelated formatting churn.

**QA focus**
- If the build fails because of missing UI work rather than a type error, stop: the plan asserts no UI change, so a required UI edit is a scope change, not a fix.
- Do not "fix" errors by widening types, disabling checks, or adding `any`; keep the reconcile types real.
- Re-run the generator-free build only; no new dependency or bundler config.

---
## Test sweep and quickstart validation
- [x] T018 Run `tests/owner-fallback.test.ts` and the impacted artifact-ownership/hand-off suites twice, then the full `bun test` suite, fixing failures in `tests/`
- [x] T019 Validate the steps in `specs/016-fix-needs-owner-fallback/quickstart.md` against a local server on `PORT=3369` and confirm the audit rows do not grow on a second pass in `specs/016-fix-needs-owner-fallback/quickstart.md`

**Scoped files**
- May modify: `tests/**` — fixes limited to assertions, fixtures and test setup that belong to the failing suite's owner.
- Must not modify: `src/**`, `.github/workflows/ci.yml`, `quickstart.md` (governance document; record a correction note instead of editing it from this checkout).
- May create local, uncommitted validation artifacts/logs; do not commit logs, databases or screenshots.

**Outputs**
- Two identical passing runs of the feature and impacted suites, a full-suite result with no new failure attributable to the change, and a quickstart validation record (commands, observed counts, second-pass audit-row count).
- Test-only fixes if the sweep exposes gaps in the suites; production-code defects are returned to the owning workstream (WS4/WS5/WS6/WS7), not patched here.

**Depends on**
- After CP-7; T018 then T019 strictly sequential (T019 consumes the green state T018 establishes).
- **Merge checkpoint CP-8**: T018 and T019 complete; no open test failure; `git status` shows only intended test fixes. Blocks the PR (T020).

**QA focus**
- Run the impacted suites **twice** with unchanged results; idempotency and the 5s zero-candidate cache are the defect's main regression risks.
- Full `bun test` must show no new failure; pre-existing failures are recorded by name/baseline, not silently skipped. E2E runs requiring provider keys stay out of scope (org memory).
- Quickstart: `PORT=3369` only, never 3000; second pass must add zero `owner-fallback-attributed` rows and leave counts unchanged.
- If the quickstart steps are wrong, report the exact correction; do not change behaviour to match the document.

---
## Delivery
- [x] T020 Open the feature pull request from branch `016-fix-needs-owner-fallback` in `rayedbajwa/spaces` (after T018, T019)
- [x] T021 Add `tests/owner-fallback.test.ts` to the existing `Run artifact ownership and hand-off tests` step — CI runs an explicit file list, so the suite would otherwise never run — with no new job, and CI is green on `770d1b6` (`build & test`, `docker build`) in `.github/workflows/ci.yml` (after T020)
- [x] T022 [OWNER] Obtain human review approval on the pull request in `rayedbajwa/spaces` (after T021)
- [x] T023 [OWNER] Merge the pull request in `rayedbajwa/spaces` after approval (after T022)
- [x] T024 [OWNER] Confirm the deployment pipeline ran for the merge and the synced `specs/016-fix-needs-owner-fallback/` artifacts are visible in `rayedbajwa/spaces`; no `bun run db:migrate` step applies (after T023)
- [ ] T025 [OWNER] Run the UAT/final acceptance checks in `specs/016-fix-needs-owner-fallback/test-plan.md` against the deployed `rayedbajwa/spaces` environment (after T024)

**Scoped files**
- May modify: `.github/workflows/ci.yml` (single line in the existing ownership step only).
- Must not modify: every `src/**` and `tests/**` file (frozen after CP-8); other CI jobs; no new workflow file.
- T024/T025 touch no source file; they produce evidence only.

**Outputs**
- Green PR, one-line CI registration, recorded human approval, merge, deployment confirmation and UAT results.

**Depends on**
- T020→T021→T022→T023→T024→T025, strictly sequential; T022–T025 require the named human owner and are never delegated to a sub-agent.
- **Merge checkpoint CP-9**: PR green with the new suite registered, approval recorded, merge done, deployment confirmed, UAT-01…UAT-06 reported.
- No dependency on a governance-repository merge; the governance documents sync into this PR.

**QA focus**
- CI runs explicit file lists: adding `tests/owner-fallback.test.ts` to the existing step is mandatory for FR-010 evidence; do not add a per-feature job (project memory).
- If CI fails, fix by returning to the owning workstream; do not disable tests or widen the step's ignore list.
- No migration step: this change adds no table/column; a deploy needing `db:migrate` indicates scope drift.
- UAT must use a pre-existing project with mixed decided/undecided artifacts; rollback posture is the existing reassign path, not a data rewrite.

---

## Delivery-feedback follow-up: bulk owner assignment

- [x] T031 Add FR-017, acceptance scenarios, test cases and the bulk API contract to the governing feature artifacts; sync the repository-local spec.
- [x] T032 Add `bulkReassignArtifactOwners` and `POST /api/projects/{namespace}/artifacts/owners/bulk`, including project-scoped authorization, stale-selection refusal and one `reassigned` event per artifact.
- [x] T033 Add needs-owner row checkboxes, select-all-filtered, selection count and the bulk assignment dialog.
- [x] T034 Cover `TC-FBK-025` and `TC-E2E-004`; run typecheck, web build, the API suite (14/14) and the browser suite (4/4).
- [x] T035 Open the follow-up PR from `016-bulk-owner-assignment`; confirm the existing CI checks pass. PR #181 is open; `build & test` and `docker build` pass on `d99be9f`.
- [ ] T036 Obtain human review approval and merge the follow-up PR.
- [ ] T037 Confirm the follow-up deployment and run UAT-07 against the deployed environment.
- [x] T038 Fix select-all/filtered semantics, clear hidden selections on filter change, disable rows with stale ownership metadata, bypass HTTP cache for the repair read, align the master checkbox, and add `TC-E2E-005`.
- [x] T039 Open the selection-fix PR from `016-fix-bulk-owner-selection`; confirm the existing CI checks pass. PR #182 is open; `build & test` and `docker build` pass on `b0c8946`.
- [ ] T040 Merge the selection fix after approval, confirm deployment, and verify the UAT-07 filter/stale-metadata scenarios.

**Scoped files**
- May modify: `src/lib/artifact-handoff-store.ts`, `src/server.ts`, `src/web/main.tsx`, `src/web/owner-assignment.tsx`, `src/web/styles.css`, `tests/artifact-handoff-api.test.ts`, `tests/artifact-handoff.e2e.test.ts`, this task file and `spec.md`.
- No schema migration and no new CI job; the existing API and browser files already run in CI.

**Depends on**
- T031→T032→T033→T034→T035→T036→T037, sequential.
- This is a new branch from `origin/main`; it does not reopen merged PR #180.

---

## Tasks that must stay sequential

| Tasks | Reason |
|---|---|
| T002/T003 before T004–T015 | Foundational constant and audit action block compile of every story task. |
| T001 before T004 | The regression suite calls `recordGateDecision()`. |
| T004 → T005 → T006 → T007 → T008 | One file (`tests/owner-fallback.test.ts`); parallel edits would conflict and duplicate fixture helpers. |
| T009 → T010 | Same new module; T010 builds on the lookup T009 defines. |
| T011 before T010 | Attribution needs the resolved `source='owner-fallback'` owner. |
| T010 before T012 | Server cannot import an unimplemented reconcile entry point. |
| T012 before T013/T014/T015 | T013 re-points at the final entry point; T014 deletes a function `src/server.ts` no longer imports; T015 asserts the wired routes. |
| T013 → T014 | The last importer must be re-pointed before the symbol is deleted. |
| T016, T017 before T018 | The sweep runs only after type and build gates are green. |
| T018 → T019 | Quickstart validation consumes a green, repeatable test state. |
| T020 → T021 → T022 → T023 → T024 → T025 | PR, CI registration, human approval, merge, deploy and UAT are one irreversible chain with owner gates. |
| T031 → T032 → T033 → T034 → T035 → T036 → T037 | The delivery-feedback bulk slice has its own branch, PR, CI, approval, merge, deploy and UAT chain; merged PR #180 is not rewritten. |

## QA coordination notes

- **One owner per file.** WS1 owns `tests/helpers/handoff-fixture.ts`; WS3 owns `tests/owner-fallback.test.ts`; WS6 owns `tests/artifact-handoff-api.test.ts`; WS7 owns `tests/artifact-handoff-store.test.ts`; WS4 owns `src/lib/artifact-owner-fallback.ts`; WS5 owns the `resolveOwnerFallback` region of `src/lib/artifact-ownership.ts`; WS2 owns the frozen constant/union edits; WS7 owns the deletion in `src/lib/artifact-handoff-store.ts`. A workstream that needs a change outside its scope requests it; it does not edit and does not merge around it.
- **Isolation.** Each concurrent workstream runs in its own git worktree and branch off `016-fix-needs-owner-fallback` (`016-fix-needs-owner-fallback/ws<N>`); the shared checkout is never written by two agents at once. Remove the worktree after its merge.
- **Merge discipline.** Merge one workstream at a time, rebase onto `016-fix-needs-owner-fallback` before merging, and verify the CP gate for that workstream first. WS4 and WS5 share CP-4 but touch different files; merge them as one checkpoint to avoid a broken `resolveOwnerFallback` caller. CP-4 is not mergeable before CP-3.
- **Shared database.** All store/API tests use the guarded test `DATABASE_URL` from the checkout's `.env` (`tests/setup/db-guard.ts`). Fixtures create random orgs/projects and clean up; no workstream truncates shared tables. API tests start their own server instance, so concurrent API test files must not share a fixed port and must not target 3000.
- **No schema change.** There is no migration. Any test or fix that needs a new column, index or table is scope drift and must be raised instead of implemented.
- **Cache-sensitive assertions.** Only the zero-candidate result is cached (5s). Tests that record a decision after an earlier read must call `clearOwnerFallbackCache()` (WS4 export) before asserting; do not add cache bypasses to production code.
- **Audit-row accounting.** Exactly one `owner-fallback-attributed` event per attributed artifact, zero on a second pass. WS3 owns the store-level assertion, WS6 owns the API-visible counts, WS9 owns the quickstart second-pass check — do not duplicate the assertion in conflicting files.
- **CI is late and one-line.** No workstream touches `.github/workflows/ci.yml` before T021. CI runs an explicit file list, so the new suite is registered once, in the existing ownership step, with no new job and no wider CI change.
- **Build scopes.** T016 and T017 split `src/**` vs `src/web/**`; overlapping errors stop the pair and are fixed by one agent. Neither agent touches tests.
- **Cross-repository.** No workstream spans `rayedbajwa/spaces` and the governance workspace. Governance holds `specs/016-fix-needs-owner-fallback/` only; those documents sync with the implementation PR, and no governance merge gates delivery.

## Recommendation

**Run 2 concurrent workstreams as the safe steady state.** Wave 0/1 can briefly run 3 (T001/T002/T003 are trivially disjoint; T009/T011 and the test suite touch three different files) **only after CP-3 is committed**, but the reconcile contract, the shared cache and the single test database make 3-way overlap a coordination cost, not a speed gain. Keep one merge in flight at a time, enforce the CP gates, and drop to a single stream from T012 onward; delivery (T020–T025) is strictly single-threaded and owner-gated.
