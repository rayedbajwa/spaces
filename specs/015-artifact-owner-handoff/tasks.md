# Tasks — 015-artifact-owner-handoff

Repository-local tasks for initiative **015-artifact-owner-handoff** (Feature Specification: Artifact Ownership and Persona Hand-off). Planning lives in the governing workspace; this file is what this repository owns. Tick items as they land; the pipeline commits it with the code.

## Artifact model and ownership resolution
- [x] T001 [P] Create the artifact ownership, hand-off, decision, delivery and audit event row types in `src/lib/artifact-handoff-store.ts`
- [x] T002 [P] Create the artifact→stage mapping, persona and owner-resolution type signatures in `src/lib/artifact-ownership.ts`
- [x] T004 Add the five additive tables, their unique indexes and idempotent `CREATE TABLE/INDEX IF NOT EXISTS` DDL in `src/lib/db-schema.sql`
- [x] T005 [P] Add the migration idempotency test (apply `db-schema.sql` twice is a no-op; no existing table altered; dropping the five tables restores prior behaviour, TC-MIG-002; legacy artifacts surface `repair_needed`) in `tests/artifact-handoff-store.test.ts`
- [x] T006 [P] Add intent-document path, `sha256` and label read helpers for ownership joins in `src/lib/intent-store.ts`
- [x] T008 [P] [US1] Owner-resolution unit tests (explicit assignee, Owner fallback flagged, unresolved → repair-needed with no guessed owner, unknown-path stage fallback, change-set refs) in `tests/artifact-ownership.test.ts`
- [x] T009 [P] [US1] Ownership-persistence integration tests (exactly one current row per artifact, repeated resolution upserts in place, audit event written) in `tests/artifact-handoff-store.test.ts`
- [x] T010 [US1] Implement `artifactStageFor` path→stage map (`spec.md`, `plan.md`, `tasks.md`, `test-plan.md`, `code-review.md`, `verification-report.md`, `delivery-report.md`, `research.md`, `contracts/*`) with current-stage fallback in `src/lib/artifact-ownership.ts`
- [x] T011 [US1] Implement `resolveArtifactOwner` returning `explicit`/`owner-fallback`/`repair_needed` via the existing responsibility model and catching `ResponsibilityError('not_found')` after the seed/repair path in `src/lib/artifact-ownership.ts`
- [x] T012 [US1] Implement `changeSetRefs` (`<repo>@<branch>` from `currentBranch`/`hasCommitsAhead` and `change.yaml`) that skips, never fails, when git state is unavailable in `src/lib/artifact-ownership.ts`
- [x] T013 [US1] Implement `recordArtifactOwnership` idempotent upsert of one current `artifact_ownership` row per `(intent, kind, path)` in `src/lib/artifact-handoff-store.ts`
- [x] T014 [US1] Implement `listArtifactOwnership` and the resolution/reassignment/repair-needed audit writes in `src/lib/artifact-handoff-store.ts`
- [x] T015 [US1] Record ownership for the stage's artifacts immediately after `syncProjectIntentsQuietly` in `src/worker.ts`
- [x] T016 [US1] Extend the intent detail document payload with per-document `ownership` (`owner`, `role`, `source`, `state`, `needsRepair`) in `src/server.ts`
- [x] T017 [US1] Display the current owner, role and fallback/repair flag on each document in `src/web/intent-viewer.tsx`

**Scoped files**
Allowed to modify only: `src/lib/artifact-ownership.ts`, `src/lib/artifact-handoff-store.ts`
(ownership functions and types only), `src/lib/db-schema.sql`, `src/lib/intent-store.ts`,
`src/worker.ts` (ownership call site only), `src/server.ts` (intent-detail `ownership` block only),
`src/web/intent-viewer.tsx`, `src/web/styles.css` (ownership styles only),
`tests/artifact-ownership.test.ts`, `tests/artifact-handoff-store.test.ts` (migration + ownership
describe blocks). Coordinate `src/server.ts`/`src/web/intent-viewer.tsx` edits with WS2/WS3/WS4.

**Outputs**
Five additive `artifact_*` tables and indexes; `artifactStageFor`, `resolveArtifactOwner`,
`changeSetRefs`; `recordArtifactOwnership`, `listArtifactOwnership`; the worker ownership call after
`syncProjectIntentsQuietly`; intent-detail `ownership` payload; viewer owner/role/flag display and
styles.
**Merge checkpoint**: schema applies twice as a no-op; `bun test tests/artifact-ownership.test.ts
tests/artifact-handoff-store.test.ts` green for explicit, Owner-fallback, repair-needed and
unknown-path cases; `bun run typecheck` passes. No later workstream starts before this checkpoint.

**Depends on**
None beyond the on-disk artifacts (Setup T001–T002 included here).

**QA focus**
Exactly one current owner per artifact (unique `(intent_id, kind, path)`); never guess an owner;
`resolveResponsibility` `not_found` is caught after the seed/repair path so no error reaches the run;
eligibility joins `team_members`; all DDL additive and idempotent; change-set git failure skips, never
fails.

---
## Persistence, state, audit and decisions
- [x] T003 [P] Create the hand-off delivery and decision-confirmation type signatures in `src/lib/artifact-handoff-notify.ts`
- [x] T007 Add the store transaction, project→org tenant resolution and `writeHandoffEvent` audit helper in `src/lib/artifact-handoff-store.ts`
- [x] T019 [P] [US2] Hand-off lifecycle, notification and decision integration tests (one hand-off per artifact/version, personas recorded, idempotency, stage producing no artifact or skipped creates no hand-off (TC-HOF-007), channel precedence, delivery within the one-minute threshold (SC-002), undeliverable fallback never throws, one decision under concurrency, verbatim feedback, `409 already_decided`) in `tests/artifact-handoff-store.test.ts`
- [x] T021 [US2] Implement `personasForStage` recording producer and next non-parallel receiver (`end of work` for last/loop-target/parallel steps) in `src/lib/artifact-ownership.ts`
- [x] T022 [US2] Implement `recordStageHandoffs` creating one hand-off per artifact version, superseding the prior decision on a new version and returning the existing hand-off on repeat in `src/lib/artifact-handoff-store.ts`
- [x] T023 [US2] Implement `decideHandoff` inside a `SELECT … FOR UPDATE` transaction returning `already_decided`/`not_actionable` outcomes in `src/lib/artifact-handoff-store.ts`
- [x] T024 [US2] Implement `attachGateToStageHandoffs` and `applyGateDecisionToHandoffs` (canonical `approval_decisions` reference, one decision shared by the stage's hand-offs) in `src/lib/artifact-handoff-store.ts`
- [x] T033 [US2] Deliver request-changes feedback verbatim to the producing agent through the existing answer/event path and mark the artifact not acceptable until a new version is produced in `src/lib/artifact-handoff-store.ts`
- [x] T036 [P] [US3] Store tests for owner deactivation/project-move re-resolution and ordered audit history in `tests/artifact-handoff-store.test.ts`
- [x] T049 [P] [US4] Store tests for one independent item per artifact in the owner's queue, new-version supersession, and cancellation closure in `tests/artifact-handoff-store.test.ts`
- [x] T051 [US4] Implement `closeHandoffsForRun` closing outstanding undecided hand-offs and hook it into `cancelProjectWork` in `src/lib/project-cancel.ts`

**Scoped files**
Allowed to modify only: `src/lib/artifact-handoff-store.ts` (handoff/decision/audit functions),
`src/lib/artifact-handoff-notify.ts` (types only, T003), `src/lib/project-cancel.ts`,
`tests/artifact-handoff-store.test.ts` (lifecycle/decision/re-resolution/supersession blocks).
Do not touch `src/lib/run-store.ts` here — the transaction seam is owned by WS3 (T031).

**Outputs**
`personasForStage`; `recordStageHandoffs` (one hand-off per artifact/version, idempotent,
supersession); `decideHandoff` (`SELECT … FOR UPDATE`); `attachGateToStageHandoffs` /
`applyGateDecisionToHandoffs`; request-changes feedback back to the producing agent;
`getHandoffHistory`, `listArtifactHandoffsForRun`; `reResolveHandoffsForOwner`/`ForProject`;
`closeHandoffsForRun` + cancellation hook; delivery signature.
**Merge checkpoint**: `bun test tests/artifact-handoff-store.test.ts` green including idempotency,
concurrency exactly-one decision, supersession and cancellation closure. No run-blocking throw path.

**Depends on**
WS1 (types + tables). Provides the store API WS3 and WS4 consume.

**QA focus**
One hand-off per `(ownership, version)`; one decision per hand-off enforced in the DB; feedback
stored verbatim (≤ 4000 chars) and required for `approve_with_notes`/`request_changes`; every query
scoped through the project to `org_id`; audit rows for resolution, reassignment, repair, creation,
notification, decision and supersession in order.

---
## Notification and gate-decision integration
- [x] T020 [P] [US2] Gate↔hand-off projection and single-notification tests (question pause and human gate reuse the approval delivery, `409 use_gate` on the hand-off route, link/Slack/in-app answer project identically, cancelling or resolving a gate elsewhere invalidates its outstanding hand-offs (TC-GAT-003), review loop-back re-notifies) in `tests/artifact-handoff-gate.test.ts`
- [x] T025 [US2] Implement `deliverArtifactHandoffs` channel selection (Slack DM → email → platform fallback), guardrail masking, per-attempt audit and never-throw into the run in `src/lib/artifact-handoff-notify.ts`
- [x] T026 [US2] Implement `notifyHandoffDecision` confirmation reusing the existing `notifyApprovalDecision` path in `src/lib/artifact-handoff-notify.ts`
- [x] T027 [US2] Add `willPauseForQuestion` (from `QUESTION_PATTERN`) to the `onStageHandoff` sink payload and its type in `src/lib/pipeline-engine.ts`
- [x] T028 [US2] Call `recordStageHandoffs` after the document sync and, only when no gate opens (`!willPauseForQuestion && (autonomousMode || !step.humanGate)`), `deliverArtifactHandoffs` in `src/worker.ts`
- [x] T029 [US2] Pass the created `gateId` into `notifyGate` and call `attachGateToStageHandoffs` before `deliverApprovalRequestsForGate` in `src/worker.ts`
- [x] T030 [US2] Add the stage's artifact list, role and fallback flag to the approval request/DM/email body so the gated notification carries one action link in `src/lib/approval-notify.ts`
- [x] T031 [US2] Project the gate decision onto the stage's hand-offs inside `answerPausedRun`'s existing transaction in `src/lib/run-store.ts`
- [x] T032 [US2] Implement `POST /api/projects/:ns/artifacts/:intentId/handoffs/:handoffId/decision` with outcome/feedback validation, `use_gate` for gated hand-offs, the one-decision rule and a `notifyHandoffDecision` confirmation after an ungated decision in `src/server.ts`
- [x] T034 [US2] Add the in-app approve / approve-with-notes / request-changes control and the `?handoff=:handoffId` focused open in `src/web/intent-viewer.tsx`

**Scoped files**
Allowed to modify only: `src/lib/artifact-handoff-notify.ts`, `src/lib/approval-notify.ts`,
`src/lib/pipeline-engine.ts`, `src/lib/run-store.ts`, `src/worker.ts` (handoff/gate call sites),
`src/server.ts` (decision route block only), `src/web/intent-viewer.tsx` (decision control),
`tests/artifact-handoff-gate.test.ts`. Coordinate the shared `src/server.ts`,
`src/worker.ts` and `src/web/intent-viewer.tsx` edits with WS1/WS4.

**Outputs**
`deliverArtifactHandoffs` channel selection, masking, per-attempt audit, never-throw;
`notifyHandoffDecision`; `willPauseForQuestion` on the sink; worker gate-aware record + notify;
`gateId` attach-before-delivery; artifact list in the approval body; gate-decision projection in
`answerPausedRun`; hand-off decision route; viewer decision control and `?handoff=` focus.
**Merge checkpoint**: `bun test tests/artifact-handoff-gate.test.ts` green; a stage that asks a
question or opens a human gate is notified exactly once (the approval delivery), an ungated stage
exactly once (hand-off delivery), and a gate decision never diverges from its hand-offs; stubbed
`fetch` only, no live credential.

**Depends on**
WS2 (store API). Blocks WS4 (routes/viewer must be stable). The run-store seam (T031) is WS3-owned.

**QA focus**
Exactly one notification per hand-off, gate-aware, from the engine's `willPauseForQuestion` (not a
truncated tail); a total channel failure leaves the hand-off actionable and records `undeliverable`;
notification never throws, fails, pauses or blocks a run; outbound text masked; a gated hand-off is
`409 use_gate` on the hand-off route; one canonical `approval_decisions` row shared by the stage's
hand-offs, written in the same transaction as the gate settlement.

---
## API and SPA visibility, audit and reassignment
- [x] T018 [P] [US1] Add ownership badge and repair-needed styles in `src/web/styles.css`
- [x] T035 [P] [US3] API tests for intent-detail ownership/hand-off state, run snapshot, owner queue, repair-needed list, reassignment eligibility (`400`/`403`/`404`), tenant isolation and `/api/projects/:ns/artifacts/*` route precedence in `tests/artifact-handoff-api.test.ts`
- [x] T037 [US3] Extend the intent detail response with per-document `handoffs` and the ordered history in `src/server.ts`
- [x] T038 [US3] Extend the run snapshot with `artifactHandoffs` (owner, role, state, gate id, decision) and `artifactsNeedingOwner` in `src/server.ts`
- [x] T039 [US3] Implement `GET /api/projects/:ns/artifacts/handoffs` returning the signed-in user's undecided hand-offs, one item per artifact, in `src/server.ts`
- [x] T040 [US3] Implement `GET /api/projects/:ns/artifacts/repair-needed` returning unresolved artifacts oldest first in `src/server.ts`
- [x] T041 [US3] Implement `POST /api/projects/:ns/artifacts/:intentId/owner` (team owner/admin only) in `src/server.ts`
- [x] T042 [US3] Implement `reassignArtifactOwner` validating active-team membership, writing the audit event, re-pointing the current hand-off and re-notifying in `src/lib/artifact-handoff-store.ts`
- [x] T043 [US3] Implement `reResolveHandoffsForOwner` and `reResolveHandoffsForProject` re-resolving or marking `repair_needed` in `src/lib/artifact-handoff-store.ts`
- [x] T044 [US3] Hook hand-off re-resolution into `deactivateAssignmentsForMember` and `reconcileProjectAssignments` in `src/lib/project-responsibilities.ts`
- [x] T045 [US3] Implement `getHandoffHistory` and `listArtifactHandoffsForRun` read models in `src/lib/artifact-handoff-store.ts`
- [x] T046 [US3] Show hand-off state, decision history and the authorized "Change owner" control in `src/web/intent-viewer.tsx`
- [x] T047 [US3] Add the "needs an owner" count/list and the compact hand-off queue to the board in `src/web/main.tsx`
- [x] T048 [P] [US3] Add hand-off queue, history, reassign and repair-list styles in `src/web/styles.css`
- [x] T050 [P] [US4] Playwright test that reads an owner in the viewer, decides a hand-off from the queue, observes the recorded outcome and the repair-needed list in `tests/artifact-handoff.e2e.test.ts`
- [x] T052 [US4] Display `superseded`/`closed` state and each artifact's independent hand-off state in `src/web/intent-viewer.tsx`

**Scoped files**
Allowed to modify only: `src/server.ts` (run/queue/repair/owner route blocks),
`src/lib/artifact-handoff-store.ts` (reassign/re-resolution/read models),
`src/lib/project-responsibilities.ts` (hook calls), `src/web/intent-viewer.tsx`,
`src/web/main.tsx`, `src/web/styles.css` (queue/history styles),
`tests/artifact-handoff-api.test.ts`, `tests/artifact-handoff.e2e.test.ts`.

**Outputs**
Intent-detail `handoffs`/history; run-snapshot `artifactHandoffs` + `artifactsNeedingOwner`;
`GET /artifacts/handoffs`, `GET /artifacts/repair-needed`, `POST /artifacts/:intentId/owner`;
`reassignArtifactOwner` and re-resolution hooks; history/run read models; viewer hand-off/history/
reassign UI; board "needs an owner" list and queue; styles; API and Playwright suites.
**Merge checkpoint**: `bun test tests/artifact-handoff-api.test.ts tests/artifact-handoff.e2e.test.ts`
green; `/api/projects/:ns/artifacts/*` resolves to the new routes (not the exact
`/api/projects/:ns/artifact` route or a catch-all); team-owner/admin-only reassignment with
eligibility and audit; cross-org/cross-team reads return nothing.

**Depends on**
WS3 (routes/viewer decision control). Blocks WS5.

**QA focus**
Ownership grants no membership, role or access; every route resolves the project's org/team and
returns nothing across it; non-owner decision is `403` and not recorded; reassignment to a
non-member/inactive user is `400 ineligible_owner`; route precedence; one independent queue item per
artifact.

---
## Security and cross-cutting verification
- [x] T053 [P] Add security assertions (ownership grants no membership/role/access, cross-org and cross-team reads return nothing, non-owner decision is `403` and not recorded) in `tests/artifact-handoff-api.test.ts`
- [x] T054 Run `bun run typecheck` and fix all errors in `src/`
- [x] T055 Run `bun run build:web` and fix all web build errors in `src/web/`
- [x] T056 Run the artifact/hand-off suites and the full `bun test` suite and fix failures in `tests/`
- [x] T057 Validate the manual steps in `specs/015-artifact-owner-handoff/quickstart.md` against a local run on `PORT=3369`

**Scoped files**
May add security cases to `tests/artifact-handoff-api.test.ts`. Otherwise read-only across `src/`
and `tests/` — a failure is returned to the owning workstream and fixed there, not silently rescoped.

**Outputs**
`tests/artifact-handoff-api.test.ts` security assertions; `bun run typecheck` clean;
`bun run build:web` clean; full `bun test` green; quickstart validated on `PORT=3369`.
**Merge checkpoint**: all listed commands green on the integration branch, recorded in the PR.

**Depends on**
WS1–WS4. Runs after the last code workstream; nothing else starts from it except WS6.

**QA focus**
Zero cross-org disclosure; no access/role/membership granted by ownership; no secret logged; migration
apply-twice exercised; no run-blocking path; key-requiring E2E may be skipped per org memory.

---
## Spaces release, migration and UAT
- [x] T058 Open the feature pull request from branch `015-artifact-owner-handoff` in the `rayedbajwa/spaces` repository
- [x] T059 Add the five `tests/artifact-handoff*.test.ts` suites to the `.github/workflows/ci.yml` test steps and get CI green on the pull request in `rayedbajwa/spaces` (`bun run typecheck`, `bun run build:web`, full `bun test`) (after T058)
- [ ] T060 [OWNER] Obtain human review approval on the pull request in `rayedbajwa/spaces` (after T059)
- [ ] T061 [OWNER] Merge the pull request in `rayedbajwa/spaces` after approval (after T060)
- [ ] T062 [OWNER] Confirm the deployment pipeline in `rayedbajwa/spaces` ran and `bun run db:migrate` applied the five artifact tables idempotently in the deployed environment (after T061)
- [ ] T063 [OWNER] Run the UAT/final acceptance checks in `specs/015-artifact-owner-handoff/test-plan.md` against the deployed `rayedbajwa/spaces` environment (after T062)
- [ ] T064 [OWNER] Confirm the accountable owner actually receives one hand-off notification over a configured channel (SC-002) against the deployed environment (after T062)

**Scoped files**
Branch `015-artifact-owner-handoff` in `rayedbajwa/spaces`; the CI wiring in
`.github/workflows/ci.yml` (T059) and no new source beyond the merged workstreams.

**Outputs**
Feature PR from branch `015-artifact-owner-handoff`; `.github/workflows/ci.yml` runs the five new
`tests/artifact-handoff*.test.ts` suites; CI green; human review approval; merge; confirmed deployment
with idempotent `db:migrate`; UAT/final acceptance; live owner-notification receipt.
**Merge checkpoint**: CI green and human approval before merge; deployed migration and UAT results
recorded after merge. Strictly sequential: T058 → T059 → T060 → T061 → T062 → T063/T064.

**Depends on**
WS5. The `governance` workspace is local with no remote and no application code, so it has no PR,
push, merge or deploy task — its documents travel in the `spaces` PR.

**QA focus**
Migration idempotent in the deployed environment; no secret committed or logged; review, merge,
deploy and UAT are human-gated; key-dependent E2E may be skipped per org memory.
**CI note**: T059 adds the five new `tests/artifact-handoff*.test.ts` suites to the
`.github/workflows/ci.yml` test steps (org lesson: run the feature's tests in CI). No wider CI refactor
is in scope, and until T059 lands local `bun test` is the evidence of record. See `test-plan.md` Exit
criteria.

---

## Sequential Tasks (must not be parallelized)

- **Setup/foundation gate**: T001–T007 — no story code begins before WS1's merge checkpoint.
- **Ownership chain**: T010 → T011 → T013 → T014 → T015; T016 → T017.
- **Store chain**: T007 → T022 → T023 → T024 → T033; T021 → T022.
- **Notify/gate chain**: T027 → T028; T029 → T030; T031 → T032 → T034.
- **Shared-file serialization**: `src/server.ts` ownership (T016) → decision route (T032) →
  run/queue/repair/owner routes (T037–T041); `src/worker.ts` ownership (T015) → record/notify (T028)
  → gate attach (T029); `src/web/intent-viewer.tsx` ownership (T017) → decision (T034) →
  visibility/reassign (T046) → supersession (T052);
  `src/lib/artifact-handoff-store.ts` ownership (T013/T014) → lifecycle/decisions (T022–T024) →
  reassign/re-resolve/read (T042–T045) → close (T051).
- **API/SPA**: T037 → T038 → T039/T040/T041 → T042 → T043/T044 → T045 → T046 → T047/T048.
- **Verification**: T053 authored with WS4 but T054 → T055 → T056 → T057 run after WS2–WS4 merge.
- **Release**: T058 → T059 → T060 → T061 → T062 → T063/T064.

MVP boundary: US1 (T008–T018) is the first independently reviewable increment — every artifact has a
named owner or a repair flag; nothing after it may start before it is reviewable.

---

## QA Coordination Notes

1. **Single writer per shared file.** `src/server.ts`, `src/worker.ts`,
   `src/web/intent-viewer.tsx`, `src/lib/artifact-handoff-store.ts` and
   `src/lib/run-store.ts` each have one owning workstream at a time; merge order is WS1 → WS2 → WS3 →
   WS4.
2. **Shared test files.** `tests/artifact-handoff-store.test.ts` (T005, T009, T019, T036, T049) is
   owned by WS1 then WS2 in task order; `tests/artifact-handoff-api.test.ts` (T035, T053) by WS4 then
   WS5. One author per test file per merge window; rebase before appending.
3. **Interface freeze before parallel coding.** WS1 and WS2 confirm the `recordArtifactOwnership` /
   `recordStageHandoffs` shapes, and WS2/WS3 the `applyGateDecisionToHandoffs(tx, gateId, decision)`
   seam, before either starts.
4. **Database isolation.** All DB-backed suites run through `tests/setup/db-guard.ts` against the test
   Postgres; never point them at the application database.
5. **HTTP stubbing.** Slack and Resend are stubbed at `fetch`; no workstream adds a live-credential
   dependency to deterministic suites.
6. **CI.** No CI step is added (org memory); the new-suite CI blind spot is recorded in `test-plan.md`
   and WS6 as a follow-up.

---

## Concurrency Recommendation

Run **at most 2 implementation workstreams concurrently** after the single, sequential WS1 foundation
gate: WS2 (store/decisions) with the test-authoring half of WS3, then WS3 with the test-authoring half
of WS4. WS1, the `src/server.ts`/`src/worker.ts`/`src/web/intent-viewer.tsx` writers, and WS4's SPA
routes are serialization points. WS5 verification and WS6 release are strictly sequential end gates.
Every concurrent writer stays on a distinct file set and every merge checkpoint is independently
verifiable.
