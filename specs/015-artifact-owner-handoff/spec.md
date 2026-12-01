# Feature Specification: Artifact Ownership and Persona Hand-off — delta for rayedbajwa/spaces

Initiative: `015-artifact-owner-handoff` · Change: `015-artifact-owner-handoff` · Repository: `github.com/rayedbajwa/spaces`

## Scope in this repository

- **Artifact model and ownership resolution** — Five additive `artifact_*` tables and indexes; `artifactStageFor`, `resolveArtifactOwner`,
- **Persistence, state, audit and decisions** — `personasForStage`; `recordStageHandoffs` (one hand-off per artifact/version, idempotent,
- **Notification and gate-decision integration** — `deliverArtifactHandoffs` channel selection, masking, per-attempt audit, never-throw;
- **API and SPA visibility, audit and reassignment** — Intent-detail `handoffs`/history; run-snapshot `artifactHandoffs` + `artifactsNeedingOwner`;
- **Security and cross-cutting verification** — `tests/artifact-handoff-api.test.ts` security assertions; `bun run typecheck` clean;
- **Spaces release, migration and UAT** — Feature PR from branch `015-artifact-owner-handoff`; `.github/workflows/ci.yml` runs the five new

## Specification (from the initiative)

# Feature Specification: Artifact Ownership and Persona Hand-off

**Scope**: feature

**Feature Branch**: `015-artifact-owner-handoff`  
**Created**: 2026-12-01  
**Status**: Draft  
**Input**: User description: "Support hand-off between personas, notifying them and recording their approval or revisions. Every artifact should have a named owner."

## Problem Statement *(mandatory)*

Work in Spaces moves through a line of roles — a product persona writes the
specification, an engineering persona produces the plan and the code, a review
persona critiques it, a quality persona verifies it, and a delivery persona
releases it. Each stage leaves artifacts behind (`spec.md`, `plan.md`,
`tasks.md`, the test plan, the code review, the verification report, the code
changes and pull request). Today those artifacts carry no accountable person.
A run pauses at human gates and, where a stage is mapped to a project
responsibility, a request is delivered to the relevant assignee — but the
accountability is attached to the *stage*, not to the artifact, and there is no
durable record that a named person took ownership of what the previous persona
produced, accepted it, or asked for it to be changed.

The result is that hand-offs between personas are invisible. When an artifact
is wrong, teams cannot tell who was accountable for it; when a stage finishes,
the next persona has no acknowledgement that a named person accepted the
output; and the feedback that would send work back for revision is not
recorded against the artifact it concerns. Teams end up relying on chat history
and memory to answer "who owns this, and did anyone sign it off?".

The intended outcome: **every artifact has exactly one named, accountable
owner** at the moment it is produced, drawn from the project's accountability
roles and never guessed. Each time work passes from one persona to the next,
the system records a **hand-off** naming the producing persona, the artifact,
the accountable owner and the receiving persona; it **notifies the owner**; and
the owner can **record an approval or revisions**. Decisions, feedback and the
artifact version they acted on are kept as a durable, visible record, feedback
is returned to the producing agent for rework, and approval advances the work.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every artifact has a named owner (Priority: P1)

As soon as a stage produces an artifact, the system works out who is
accountable for it — the person assigned to the stage's accountability role, or
the project Owners when that role is unassigned — and records that person as
its **named owner**. If no eligible owner exists, the artifact is explicitly
marked as needing repair rather than silently unowned.

**Why this priority**: Named ownership is the foundation of the whole feature.
Without it there is nobody to hand off to, nobody to notify and no accountable
person against whom an approval can be recorded.

**Independent Test**: Complete a stage that produces an artifact in a project
with an active responsibility assignee, and verify the artifact shows exactly
one named owner; repeat for a project whose role is unassigned and verify the
owner resolves to the project Owners as a labelled fallback; repeat with no
eligible owner and verify the artifact is flagged as repair-needed.

**Acceptance Scenarios**:

1. **Given** a project with an active assignee for the accountability role mapped to a stage, **When** the stage produces an artifact, **Then** the artifact is recorded with exactly that person as its named owner and the role is shown.
2. **Given** a stage whose accountability role has no explicit assignee but the project has an active Owner, **When** the artifact is produced, **Then** the owner resolves to that Owner and the record states it is an Owner fallback.
3. **Given** a project with no eligible active owner, **When** an artifact is produced, **Then** no owner is guessed, the artifact is marked as needing repair, and it is still readable.
4. **Given** an artifact with an owner, **When** a project participant views the artifact, **Then** they can see the owner's name and role without leaving the artifact.

---

### User Story 2 - A hand-off notifies the owner and records their approval or revisions (Priority: P1)

When work passes from one persona to the next, the receiving owner is notified
of the artifact they have been given, with a summary and a single action link.
From that link, or in the app, the owner can **approve**, **approve with
notes**, or **request revisions** with feedback. The decision is recorded
against the artifact and its version, and revisions are returned to the
producing agent so the work is re-done.

**Why this priority**: Ownership without notification and a decision is only a
label. This is the behaviour that actually closes a hand-off and supplies the
feedback loop the description asks for.

**Independent Test**: Complete a stage, take the hand-off notification,
approve it, and verify the approval is recorded against the artifact; repeat
with "request revisions" and verify the feedback reaches the producing agent
and the artifact is reworked before it can be recorded as accepted.

**Acceptance Scenarios**:

1. **Given** a stage completes and produces an artifact, **When** the hand-off is created, **Then** the named owner is notified over the configured channels with the project, stage, artifact, summary and one action link.
2. **Given** an owner receives a hand-off, **When** they approve it, **Then** the approval is recorded with the actor, time, outcome and the artifact version, and the artifact is shown as accepted by that person.
3. **Given** an owner receives a hand-off, **When** they approve with notes, **Then** the notes are recorded and passed to the producing agent as guidance.
4. **Given** an owner receives a hand-off, **When** they request revisions with feedback, **Then** the feedback is recorded verbatim, returned to the producing agent, and the artifact cannot be reported as accepted until it is reworked and re-submitted.
5. **Given** a hand-off decision has already been recorded, **When** the owner opens the hand-off again, **Then** the recorded outcome is shown and no second decision can be made.

---

### User Story 3 - Ownership and hand-offs are visible and auditable (Priority: P2)

Managers and teammates can see, for any artifact or run, who owns it, which
persona produced it, which persona received it, what was decided and when —
and authorized team owners and admins can reassign an artifact's owner when
accountability needs to move.

**Why this priority**: The record is only trustworthy if people can inspect and
correct it. Reassignment and history turn the feature from a notification into
an operating control.

**Independent Test**: Produce several artifacts, reassign one owner as a team
admin, and confirm the project and run surfaces show the current owner, the
producing and receiving personas, and the full history of assignments and
decisions.

**Acceptance Scenarios**:

1. **Given** an artifact with an owner, **When** a team owner or admin reassigns it to another eligible active team member, **Then** the new owner is recorded, the change is audited with actor and time, and the previous owner is no longer shown as accountable.
2. **Given** an artifact, **When** a participant opens its history, **Then** they see every ownership change, hand-off, notification attempt and decision in order, with actor and time.
3. **Given** a project with one or more unowned artifacts, **When** a manager views the project, **Then** the artifacts needing repair are listed so ownership can be resolved.

---

### User Story 4 - One person can own many artifacts without losing track (Priority: P3)

An owner may be accountable for several artifacts across stages, and an
artifact may be reworked and re-submitted. Each hand-off and decision stays
independently trackable, so a single person's queue is clear and a new revision
does not inherit a stale approval.

**Why this priority**: Real teams are small; the same person often holds
several roles. Handling this correctly prevents the feature from becoming
ambiguous as soon as it is used in practice.

**Independent Test**: Assign one person to multiple artifacts and confirm each
appears as a separate item in their queue with its own state; revise an
approved artifact and confirm the old approval is superseded rather than
reused.

**Acceptance Scenarios**:

1. **Given** one person owns several artifacts, **When** they view their hand-offs, **Then** each artifact appears separately with its own stage, state and decision.
2. **Given** an artifact that was approved and then revised, **When** the new version is produced, **Then** a new hand-off is created and the previous approval is marked superseded, not current.

---

### Edge Cases

- **No eligible owner**: the artifact is marked repair-needed, remains readable, and is listed for a manager; the system never guesses a person.
- **Owner loses access before deciding**: the hand-off is refused and re-resolved to the current accountable owner, or marked repair-needed; it never silently stays with someone who can no longer act.
- **Owner deleted or deactivated**: same as above, without blocking the run or losing the artifact.
- **Multiple artifacts from one stage**: each artifact is owned and tracked separately, even when they share a stage and an owner.
- **Concurrent decisions on one hand-off**: exactly one decision is recorded; the second attempt shows the winning outcome.
- **Artifact revised after approval**: a new hand-off and ownership record is created; the prior approval is no longer current.
- **Stage produces no artifact**: no hand-off and no owner are invented; the stage simply has nothing to own.
- **Stage is skipped or the run is cancelled**: outstanding hand-offs are closed and shown as no longer actionable.
- **Hand-off recipient is not the producer**: the producing persona is recorded for traceability but holds no approval authority.
- **Reassigning to an ineligible person**: a person who is not an active member of the owning team cannot be made an owner.
- **Cross-team or cross-organization attempt**: ownership and hand-off data from one organization or team is never exposed to or actionable by another.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Every artifact produced by a stage MUST have exactly one named owner at creation — a person account — or be explicitly marked as needing repair when no eligible owner can be resolved. The system MUST NOT invent or guess an owner.
- **FR-002**: Ownership MUST be resolved from the accountability role mapped to the artifact's producing stage, preferring an explicit assignee and otherwise falling back to the project Owners, consistent with the existing responsibility model.
- **FR-003**: Ownership and hand-off participation MUST NOT grant access, role or permission, and owners MUST be restricted to active members of the owning team; the system MUST respect organization and team boundaries on every read and write.
- **FR-004**: When a stage completes, the system MUST record one hand-off per artifact it produced, naming the artifact, the producing persona, the accountable owner and the receiving persona or end of work.
- **FR-005**: When a hand-off is created or its owner changes, the system MUST notify the owner over the organization's configured channels, including the project, stage, artifact, a summary of the work, and one action link.
- **FR-006**: A notification failure MUST NOT fail, pause or block the run; the hand-off MUST remain actionable in the app and the failure MUST be recorded.
- **FR-007**: The owner MUST be able to record a decision on a hand-off: approve, approve with notes, or request revisions with feedback.
- **FR-008**: The system MUST record every decision with the actor, time, outcome, feedback text, and the artifact version or summary it was made against.
- **FR-009**: Feedback from a request-revisions decision MUST be delivered verbatim to the producing agent and MUST cause the artifact to be reworked before it can be reported as accepted.
- **FR-010**: Each hand-off MUST accept at most one current decision; a later attempt MUST show the recorded outcome and MUST NOT change it.
- **FR-011**: The current owner, role, hand-off state and decision history of an artifact MUST be visible on the artifact and run surfaces, and unowned artifacts MUST be listed for repair.
- **FR-012**: Authorized team owners and admins MUST be able to reassign an artifact's owner to another eligible active team member; the change MUST be audited with actor and time.
- **FR-013**: Ownership assignments, reassignments, hand-offs, notification attempts and decisions MUST all be auditable.
- **FR-014**: If an owner becomes ineligible or loses access before deciding, the hand-off MUST be re-resolved to the current accountable owner or marked repair-needed, and MUST NOT silently remain with an ineligible person.
- **FR-015**: When one person owns several artifacts, each hand-off MUST remain independently tracked with its own state and decision.
- **FR-016**: When an artifact is revised after a decision, the system MUST create a new hand-off and ownership record and MUST mark the previous decision as superseded rather than current.
- **FR-017**: The hand-off mechanism MUST integrate with existing human gates: where a stage has a gate, the hand-off decision is the gate decision, so one artifact is not approved twice by different paths.
- **FR-018**: Stages that produce no artifact, are skipped, or belong to a cancelled run MUST NOT create or leave actionable hand-offs.

### Key Entities *(include if feature involves data)*

- **Artifact**: a durable output of a stage (for example a specification, plan, task list, research note, data model, contract, test plan, code review, verification report, delivery report, or code change set). Key attributes: which run, stage and intent produced it; its location or identity; its version or content reference; when it was produced.
- **Artifact Ownership**: the named accountable person for one artifact. Key attributes: artifact; owner (person); the accountability role the owner holds; whether the owner is explicit or an Owner fallback; whether the artifact needs repair because no owner could be resolved; the current state.
- **Persona**: the role associated with a stage — the producing role that runs the stage and the receiving role that owns the next step. Key attributes: role name; the stage or stages it maps to; whether it is the producer or the receiver of a given hand-off.
- **Hand-off**: the recorded transfer of an artifact from a producing persona to its accountable owner and receiving persona. Key attributes: artifact; producing persona; receiving persona; accountable owner; summary; state (pending, decided, superseded, closed); timestamps.
- **Hand-off Decision**: the owner's recorded action on a hand-off. Key attributes: hand-off; outcome (approve, approve with notes, request revisions); feedback text; acting person; time; the artifact version or summary acted on.
- **Notification**: a delivery attempt for a hand-off. Key attributes: hand-off; recipient; channel; outcome; failure detail; time.
- **Ownership Change**: a reassignment or resolution event for an artifact. Key attributes: artifact; previous owner; new owner; actor; reason; time.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of artifacts produced by a run have either a named owner or an explicit repair-needed flag — zero artifacts are silently unowned.
- **SC-002**: When a delivery channel is configured and the owner is reachable, the owner is notified of a hand-off within one minute of it being created.
- **SC-003**: Zero runs fail, pause or stall because of a hand-off notification or ownership error.
- **SC-004**: 100% of hand-off decisions record the acting person, time, outcome, feedback and the artifact version acted on.
- **SC-005**: 100% of request-revisions decisions deliver their feedback verbatim to the producing agent and result in rework before the artifact can be recorded as accepted.
- **SC-006**: A participant can identify the current owner of any artifact in under 30 seconds without leaving the artifact.
- **SC-007**: Zero hand-off or ownership records grant access; only active members of the owning team can be owners.
- **SC-008**: Zero cross-organization or cross-team ownership or hand-off disclosures occur.
- **SC-009**: The share of artifacts whose ownership is unresolved at the end of a run is visible and trends to zero within one quarter of adoption.

## Dependencies and Assumptions *(mandatory)*

### Dependencies

- The existing project responsibility model and its resolution rules (standard roles, ordered assignees, Owner fallback, repair-needed when no valid Owner exists) are the source of truth for "named owner".
- The existing pipeline stages, personas, stage-to-role mapping and cross-stage hand-off summary are the source of truth for what a persona is and when a hand-off happens.
- The existing human-gate mechanism and the owner approval-notification path (single action link, Slack/email delivery) are reused for notifying the owner and recording a decision; the in-app gate remains the fallback decision surface.
- The existing authentication, team-role and tenant-boundary rules continue to apply unchanged to who may be an owner and who may reassign ownership.

### Assumptions

- **Scope**: this is a complete feature, not a new product area. It extends the existing per-stage responsibility and gate model to per-artifact ownership and recorded hand-offs without replacing team roles, approval authority or the gate model.
- **Meaning of "persona"**: a persona is the SDLC role associated with a stage — the producing role that runs the stage and the human accountability role that owns its artifacts. The agent persona is recorded for traceability; the accountable owner is always a person. This reading is a deliberate default and is recorded here because the description is silent on the distinction.
- **Meaning of "artifact"**: a durable output recorded by a run (the documents and code changes listed under Key Entities). Chat messages, log lines and other ephemeral output are not artifacts.
- **Owner eligibility**: owners are active members of the project's owning team, matching the current responsibility rules. Ownership never makes someone a member and never grants access.
- **Timing and blocking**: creating a hand-off records ownership and notifies the owner; it does not by itself block the next persona. Where a stage has a human gate, the hand-off decision is the gate decision and follows the existing gate behaviour. This keeps run behaviour consistent and reversible.
- **Notification channels**: the existing configured channels (Slack direct message and/or email) are used; when none works the hand-off stays actionable in the app and is recorded as undeliverable. No new channel is introduced.
- **Custom roles**: only the standard accountability roles are used to resolve ownership in this increment; custom responsibility creation and editing remain out of scope.
- **Reassignment**: authorized team owners and admins may reassign an artifact's owner explicitly; a reassignment is a recorded, auditable event rather than a silent overwrite.
- **Repair posture**: legacy projects, deleted owners, users with no team, and artifacts produced before this feature are surfaced as repair-needed on access rather than migrated by guessing.

### Out of Scope

- Changing team-role authorization, project access rules or the AIDLC stage/gate model.
- Organization-wide or cross-project role templates, and custom responsibility CRUD.
- A general-purpose workflow engine or a configurable approval matrix beyond the existing gate semantics.
- Processing email replies as decisions; decisions are made through the action link or in the app.

## Acceptance Test Coverage

QA can trace each requirement to the scenarios and case families below.

| Requirement group | Primary scenarios | Test families |
|---|---|---|
| FR-001, FR-002 | US1 #1–#3 | Owner resolution: explicit assignee, Owner fallback, repair-needed |
| FR-003, FR-014 | Edge cases (ineligible owner, revoked access, cross-team) | Eligibility, authorization, tenant isolation |
| FR-004, FR-017 | US2 #1; Edge cases (gate integration) | Hand-off creation, one-decision-per-gate |
| FR-005, FR-006 | US2 #1; Edge cases (delivery failure) | Notification delivery, failure fallback, idempotency |
| FR-007, FR-008, FR-010 | US2 #2–#5 | Decision recording, single decision, version capture |
| FR-009 | US2 #4 | Feedback delivery verbatim, rework before acceptance |
| FR-011, FR-012, FR-013 | US3 #1–#3 | Visibility, reassignment, audit history |
| FR-015, FR-016 | US4 #1–#2; Edge cases (concurrent, revised) | Multi-artifact tracking, supersession, concurrency |
| FR-018 | Edge cases (empty stage, skipped stage, cancelled run) | Lifecycle closure |
| SC-001…SC-009 | All | End-to-end ownership completeness, timing, isolation, audit |
