# Feature Specification: Owner Fallback for Decided Stages in the Needs-Owner List — delta for rayedbajwa/spaces

Initiative: `016-fix-needs-owner-fallback` · Change: `016-fix-needs-owner-fallback` · Repository: `github.com/rayedbajwa/spaces`

## Scope in this repository

- **Test fixture scaffolding** — `recordGateDecision()` exported from the fixture helper; it records an `approval_decisions` row against a closed review gate of the fixture run with a caller-selected outcome (`approve`, `approve_with_notes`, `request_changes`) and returns the decision id.
- **Foundational contracts** — `ARTIFACT_STAGE_FALLBACK` exported and used by `artifactStageFor`; no `'implement'` literal remains as an unknown-path default in the function.
- **Owner-fallback regression suite** — `tests/owner-fallback.test.ts`, complete and **failing for the right reason** before WS4/WS5 land: import/behaviour failures caused by the absent reconcile entry point, not by fixture or database setup.
- **Decided-stage lookup and reconcile** — `src/lib/artifact-owner-fallback.ts` with a single public entry point `reconcileLegacyArtifactOwnership(projectId, intentId?)` returning the number of changed rows, `clearOwnerFallbackCache()`, and internal decided-stage helpers.
- **Owner fallback resolution** — `resolveOwnerFallback()` exported from `src/lib/artifact-ownership.ts`, returning the eligible Owner resolution labelled `source='owner-fallback'`, or an unresolved result that lets the caller leave `repair_needed`.
- **Server wiring and API contract tests** — Three server call sites on the reconcile path with the shared stage constant; no `backfillRepairNeededOwnership` import in `src/server.ts`.
- **Legacy backfill retirement** — `TC-MIG-003` exercises the reconcile entry point and asserts legacy documents are still surfaced as `repair_needed` when there is no decision.
- **Type and web-build gates** — Clean `bun run typecheck` and clean `bun run build:web`, with no behavioural change beyond fixing errors introduced by the feature.
- **Test sweep and quickstart validation** — Two identical passing runs of the feature and impacted suites, a full-suite result with no new failure attributable to the change, and a quickstart validation record (commands, observed counts, second-pass audit-row count).
- **Delivery** — Green PR, one-line CI registration, recorded human approval, merge, deployment confirmation and UAT results.

## Specification (from the initiative)

# Feature Specification: Owner Fallback for Decided Stages in the Needs-Owner List

**Scope**: bugfix

**Feature Branch**: `016-fix-needs-owner-fallback`  
**Created**: 2026-12-01  
**Status**: Draft  
**Input**: User description: "the needs an owner shows a huge list for existing projects, we should have it fallback for stages that were made decision on by owner"

## Problem Statement *(mandatory)*

Every artifact is meant to have a named accountable owner, and when no owner can
be resolved the artifact is listed under **Needs an owner** so a manager can
repair it. For projects that existed before per-artifact ownership was
introduced, the system records all of their existing documents as
"needs an owner" instead of resolving who was already accountable. A project
with many intents and documents therefore shows a huge, noisy list that mainly
repeats work whose stages were already reviewed and decided by an owner. The
list stops being a signal of genuine gaps and becomes something managers learn
to ignore.

**Steps to reproduce**

1. Open an existing project that has intents and documents created before
   per-artifact ownership existed, and whose stages already had decisions
   recorded by an owner.
2. Open the project's **Needs an owner** panel, or the artifact list for one of
   its intents.
3. Observe that every historical document is listed as needing an owner,
   including documents from stages the owner already decided.

**Expected**: artifacts from stages where an owner already made a decision are
attributed to the project Owner as a labelled fallback; the **Needs an owner**
list contains only artifacts from stages that have no owner decision and no
resolvable Owner.

**Actual**: every pre-existing document is shown as needing an owner, so the
list is huge and dominated by already-decided work.

**Intended outcome**: existing projects inherit accountability for work that
was already decided instead of being asked to re-own it, while artifacts that
genuinely lack an owner remain visible and repairable. Projects with no recorded
owner decisions, and documents from stages that were never decided, remain
listed; this fix does not empty the list for them. No decision, access right or
gate behaviour is changed by this fix.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Decided work is attributed to the Owner, not listed as needing an owner (Priority: P1)

As a project manager opening an existing project, I want documents whose stages
an owner already decided to show that Owner as their accountable owner, so the
**Needs an owner** list only contains work that actually still needs attention.

**Why this priority**: This is the entire defect. The current behaviour makes
the repair surface untrustworthy for every project that predates the feature.

**Independent Test**: Load an existing project with two historical documents —
one from a stage with a recorded owner decision and one from a stage with no
decision — and confirm the first is shown with a named Owner and a fallback
label, while the second alone appears in **Needs an owner**.

**Acceptance Scenarios**:

1. **Given** an existing project with a historical document whose producing stage has a recorded owner decision and an eligible active project Owner, **When** the project or intent is viewed, **Then** the document shows the project Owner as its named owner with an owner-fallback label and does not appear in **Needs an owner**.
2. **Given** an existing project with a historical document whose producing stage has no recorded owner decision, **When** the project is viewed, **Then** that document still appears in **Needs an owner** with its stage, and no owner is guessed for it.
3. **Given** a project where all historical stages have recorded owner decisions, **When** the **Needs an owner** panel is opened, **Then** it shows no artifacts from those stages (rather than every historical document).
4. **Given** a project with a historical document from a decided stage but no eligible active Owner, **When** it is viewed, **Then** the document remains in **Needs an owner** and stays readable, rather than receiving an ineligible or invented owner.
5. **Given** the same project is viewed repeatedly, **When** the attribution runs again, **Then** the owner, fallback label and list membership stay the same and no duplicate ownership records are created.

### Edge Cases

- **Decision recorded but artifact revised afterwards**: the artifact still belongs to the stage that produced it; any recorded decision for that stage qualifies it for fallback, and the latest decision is not replayed.
- **Request-changes decision**: a `request changes` decision is still an owner decision; the artifact is attributed to the Owner rather than listed as needing an owner.
- **Stage decided on an earlier run of the same intent**: the decision qualifies regardless of which run recorded it.
- **Multiple decisions for the same stage**: attribution is the same and idempotent; the fix does not alter or replay any decision.
- **Owner changed since the decision**: the current eligible project Owner is attributed, not the person who happened to decide, so accountability follows the existing responsibility model.
- **No owning team, deleted owner or inactive owner**: no eligible Owner can be resolved, so the artifact stays listed as needing an owner.
- **Document produced by an unrecognised path**: it uses the same stage mapping that displays the artifact for the decision check, and is never silently dropped from the list.
- **Project with no recorded owner decisions**: every historical document remains listed as needing an owner; the fix does not empty the list for such projects.
- **Decision from an unattributable run**: the artifact remains listed as needing an owner; a decision from another intent never qualifies it.
- **Newly produced artifacts**: unchanged — an artifact from a stage already decided now is owned exactly as it is today; the fix only affects artifacts created before ownership existed.
- **Cross-team or cross-organization access**: attribution and listing respect the existing team and tenant boundaries; the fix grants no new access.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: For an artifact that has no resolved owner, the system MUST determine whether the stage that produced it already has a recorded human owner decision for the same intent.
- **FR-002**: Where such a decision exists and an eligible active project Owner can be resolved, the system MUST attribute the artifact to that Owner with an explicit owner-fallback label, without requiring a manager to repair it manually.
- **FR-003**: Where no such decision exists, or no eligible active Owner can be resolved, the system MUST leave the artifact listed as needing an owner and MUST NOT guess or invent an owner.
- **FR-004**: The **Needs an owner** list, the project panel count, the run-snapshot count and the per-document owner indicator MUST all reflect the same resolved state, so artifacts attributed by owner fallback are no longer counted or displayed as needing an owner on any surface.
- **FR-005**: An artifact's owner and fallback state MUST be visible wherever the artifact is shown, including the per-document owner indicator and the project-level needs-owner surface.
- **FR-006**: The attribution MUST be idempotent: repeated views or repair runs MUST NOT create duplicate ownership records, change an already resolved owner, or alter the recorded decision.
- **FR-007**: The fix MUST apply to artifacts already recorded as needing an owner, not only to documents discovered afterwards, so existing projects are corrected without a manual data operation.
- **FR-008**: The fix MUST NOT change team-role authorization, project access, responsibility assignment, gate semantics or any recorded decision; accountability attribution MUST NOT grant access.
- **FR-009**: The fix MUST NOT remove from the needs-owner list any artifact whose stage has no owner decision, and MUST keep such artifacts readable.
- **FR-010**: The fix MUST be covered by a regression test proving that decided-stage artifacts resolve to the Owner fallback, undecided-stage artifacts remain listed, the count reflects both, and repeated attribution is idempotent.
- **FR-011**: A recorded decision MUST qualify an artifact only when the run that recorded it is attributable to the artifact's intent; a decision that cannot be attributed to that intent MUST NOT qualify the artifact, which MUST remain listed as needing an owner.
- **FR-012**: Automatic attribution MUST be recorded as an auditable ownership resolution naming the acting system, the reason, the artifact, and the previous and new ownership state, without modifying the recorded decision or granting access.

### Key Entities

- **Artifact ownership**: the accountable person recorded for a document, their accountability role, whether the owner is explicit or an Owner fallback, and whether the artifact still needs an owner.
- **Owner decision**: a recorded human decision (approve, approve with notes or request changes) made through the existing approval or hand-off path at a pipeline stage for an intent. It qualifies that stage's artifacts for Owner fallback; it is read-only for this fix.
- **Project responsibility**: the existing Owner accountability role whose eligible active assignees provide the fallback owner. It is unchanged by this fix.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For an existing project whose historical stages all have recorded owner decisions, the **Needs an owner** list drops from every historical document to zero artifacts from those stages.
- **SC-002**: 100% of historical artifacts from decided stages show a named Owner and a fallback label on the project and intent surfaces.
- **SC-003**: 100% of historical artifacts from stages without an owner decision remain listed as needing an owner, so no genuine gap is hidden.
- **SC-004**: A manager no longer has to repair already-decided work: zero manual owner reassignments are required for artifacts covered by the fallback.
- **SC-005**: Repeated project views produce zero duplicate ownership records and zero changes to already-attributed owners.
- **SC-006**: Zero changes to access, approvals or gate behaviour: the number of people who can view or act on a project is unchanged by the fix.
- **SC-007**: A project with no recorded owner decisions still shows the same set of artifacts as needing an owner; the fix does not claim to empty the list for such projects.

## Dependencies

- **Repository**: all changes are in `rayedbajwa/spaces`; the governance repository holds this specification only.
- **Existing responsibility model**: the project Owner responsibility and its eligibility rules (active owning-team members) are the source of truth for the fallback owner.
- **Existing decision records**: the recorded owner decisions, gate approvals and hand-off choices are the source of truth for "a decision was made by an owner".
- **Existing access model**: the current authentication, team-role and tenant rules are unchanged and continue to limit who may see or act on an artifact.
- **Existing run and intent history**: decisions are read from existing project/run records; no new external integration is introduced.

## Assumptions

- **"Stages that were made decision on by owner"**: a stage qualifies when a recorded human decision exists for that stage and intent, made by a user through the existing approval or hand-off path. This reading is chosen because the description does not name a data source and these are the system's only owner decisions.
- **Who is attributed**: the current eligible project Owner per the existing fallback rules, not the individual who made the decision. This keeps accountability aligned with the responsibility model and avoids stale owners.
- **Scope of the list**: the **Needs an owner** list remains project-wide; the fix reduces it by attribution rather than by hiding artifacts or narrowing it to the current intent.
- **Repair posture**: the earlier rule that all pre-existing artifacts are surfaced as needing an owner is superseded only for stages with a recorded owner decision. Everything else keeps the existing repair-needed posture.
- **No backfill of decisions**: the fix attributes ownership; it does not create, copy or re-decide gates, hand-offs or approvals.

## Acceptance Test Coverage

QA can trace each requirement to the scenarios and test families below. The
regression test is required for this fix, not optional.

| Requirement group | Primary scenarios | Test families |
|---|---|---|
| FR-001, FR-002, FR-003 | US1 #1, #2, #4 | Decided stage → Owner fallback; undecided stage → needs owner; no eligible Owner → needs owner |
| FR-004, FR-005 | US1 #1, #3 | Needs-owner list, project panel count and run-snapshot count reflect fallback; owner label visible on both surfaces |
| FR-006 | US1 #5 | Idempotent repeated attribution; no duplicate records; owner unchanged |
| FR-007 | US1 #1, #3 | Pre-existing needs-owner records are corrected on access, without manual repair |
| FR-008, FR-009 | Edge cases (owner changed, no team, cross-team) | Access and tenant boundaries unchanged; genuine gaps preserved |
| FR-010 | Acceptable test evidence | Automated regression test covering the above and passing in the standard suite |
| FR-011 | Edge case (unattributable run) | No cross-intent attribution; artifact remains listed |
| FR-012 | Acceptable test evidence | Automatic attribution event recorded with reason and before/after; decision and access unchanged |
| FR-017 | Addendum scenarios #5, #6 | Atomic bulk selection, owner/admin authorization, per-artifact audit, stale-selection refusal |
## Addendum: Needs-owner UI/UX (owner feedback, implement stage)

Added after the code fix was reviewed, on direct owner feedback: *"fix the UI as
well, it looks weird with long list and not sure how owner is assigned and set —
make it modern UI/UX."* The data behaviour above is unchanged; this addendum
covers the surfaces that present it.

### Requirements

- **FR-013**: The project **Needs an owner** surface MUST present a bounded,
  scannable panel instead of an unbounded bullet list: a count, a short
  explanation of automatic Owner fallback, stage grouping with counts, a text
  filter and a stage filter, and its own scroll region so the project page
  layout is not distorted however many artifacts are listed.
- **FR-014**: An authorized team owner or admin MUST be able to assign an owner
  for a listed artifact from the project surface and from the intent document
  surface, by choosing a named active member of the project's owning team (with
  search), optionally recording a reason — never by typing a raw user id into a
  browser prompt.
- **FR-015**: The UI MUST make ownership legible: an automatically attributed
  artifact is labelled **Owner fallback** with the reason on hover; an
  unresolved artifact is labelled **needs owner**; a manual assignment is
  labelled with the member's name and role. Readers who cannot assign an owner
  MUST see why, rather than a silent failure.
- **FR-016**: The read surfaces the UI needs MUST stay authorized as before: the
  needs-owner list gains only the intent and team identifiers it already owns,
  and a new read-only `owner-candidates` response lists the owning team's
  members and whether the caller may change an owner. The write remains
  owner/admin-only and audited.
- **FR-017**: A team owner or admin MUST be able to select multiple artifacts
  in the needs-owner list and assign one eligible active team member to all of
  them in one action. The bulk write MUST be project-scoped, atomic, and limited
  to rows that are still `repair_needed`: a stale or mixed selection changes
  nothing and asks the caller to refresh. Each changed artifact MUST retain its
  own `reassigned` audit event, and the operation MUST NOT change team
  membership, roles, or project access. Select-all MUST apply only to the
  currently filtered, selectable rows, and changing the filter MUST clear any
  selection that would otherwise become hidden. A row missing its ownership
  identifier MUST remain visible but MUST NOT be selectable until a refresh
  supplies the identifier, so stale metadata can never fail a bulk request.

### Acceptance scenarios

1. **Given** a project with artifacts in several undecided stages, **When** the
   **Needs an owner** chip is opened, **Then** the artifacts are grouped by
   stage with per-stage counts, the list scrolls inside the panel, and filtering
   by text or stage narrows it (FR-013).
2. **Given** a team owner viewing a listed artifact, **When** they choose **Set
   owner** and pick a team member, **Then** the artifact leaves the needs-owner
   list, the count drops, and the intent surface shows that member as the owner
   (FR-014, FR-015).
3. **Given** a plain team member, **When** they open **Set owner**, **Then** the
   dialog explains that only a team owner or admin can change it and offers no
   write (FR-015, FR-016).
4. **Given** a document from a decided stage, **When** its intent is viewed,
   **Then** its badge reads **Owner fallback** and explains the automatic
   attribution on hover (FR-015).
5. **Given** a team owner viewing several artifacts that need an owner, **When**
   they select the artifacts, choose **Assign owner**, and pick one team member,
   **Then** all selected artifacts leave the list, the count drops by the
   selected number, and each artifact records the new owner and its own
   `reassigned` audit event (FR-017).
6. **Given** a selection containing an artifact that has already been assigned
   or removed, **When** the bulk write is submitted, **Then** the request is
   refused as a changed selection and no artifact in that request changes
   (FR-017). A plain team member cannot perform the write (FR-016, FR-017).
7. **Given** a filtered needs-owner list and a row whose ownership identifier is
   missing from a stale response, **When** the user selects all, **Then** only
   the visible, identifiable rows are selected; changing the filter clears the
   selection, and the stale row stays visible but disabled until refresh
   (FR-017).

Evidence: `evidence/ui-check.ts` (seed + local server), the browser run against
`PORT=3369` recorded in `evidence/*.png`, `TC-FBK-024` for the single-assignment
API surface, `TC-FBK-025` for the atomic/authorized/audited bulk API, and
`TC-E2E-004` for browser bulk assignment.
