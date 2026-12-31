# Inbound Intake and outbound triggers

Spaces is two-way: work can arrive from other tools, and things that happen in
Spaces can trigger actions back in them. Both directions are organization-scoped,
audited and additive — with no configured source, Slack link or subscription the
feature is inert and pipeline, gate and authorization behavior is unchanged.

## Inbound Intake

Every inbound request — a GitHub, Jira or Linear issue, a Slack message or `/spaces`
request, a Datadog alert — lands in the organization's **Intake** queue as one
normalized item. Items are deduplicated per `(source, external_ref)`: a
re-delivery updates the row and bumps its repeat count instead of creating a
duplicate, so an alert storm aggregates into one item.

- Items are stored masked through the organization's **Data guardrails**, and
  every read and write is filtered by `org_id`. Two organizations never see each
  other's queue.
- The queue is ordered by priority (`urgent`, `high`, `normal`, `low`) and then
  by first arrival. A triager can change priority, dismiss with a reason,
  restore, merge duplicates, or convert an item into project work.
- Conversion starts the existing `specify` stage in the chosen project with
  `feature` or `bugfix` scope and records a durable work link (`intake_work_links`)
  pointing at the run and, once it exists, the intent directory. The board links
  that converted intent back to Intake.
- Updating the source ticket after conversion is **best effort**: a GitHub,
  Jira or Linear comment is attempted, a failure records
  `source_update_state = failed`, and the conversion itself is never rolled back.
- Source health (`intake_sources.last_sync_*`) is shown in the queue. A failed
  connector fetch marks the source unhealthy and stops new arrivals from it,
  while already-queued items stay.

### Automation

One switch in the Work inbox, off until an owner or admin turns it on. While it
is on, a small AI model reads each waiting ticket and decides the project,
whether it is a feature or a bugfix, a priority if the ticket has none, and
whether it is clear enough to start. The ticket shows the decision and reason.

- Clear tickets start at `specify`, one per project at a time and within a daily
  limit, so a person still approves the spec before anything is built. It can
  also be set to sort only.
- Vague tickets, questions, repeats and tickets that fit no project wait for a
  person. Automation never dismisses or merges anything.
- A GitHub issue is only started when its author is an owner, member or
  collaborator. Other tools do not say this, so if outsiders can open tickets
  there, such as through a Jira help desk, choose sort only.
- Flows go first: a ticket a flow claimed, even one it leaves waiting, is not
  touched. Neither is one a person overrode or restored.
- An edited ticket is read again. At most 200 tickets are read a day.
- Turning it off stops new work at once. Work already started continues.

It uses the organization's own provider key, and ticket text passes through the
**Data guardrails** first. The code is `src/lib/intake-autopilot.ts`.

### Flows

A flow says which tickets become work, whatever tool they come from: source,
place (repo, team, status or service), label, words and priority, then the
project and whether it is a feature or a bugfix. It either suggests that and
waits for a person, or starts the work itself.

- Started work goes through the same conversion as the button and begins at
  `specify`, so a person still approves the spec before anything is built.
- A project takes one ticket at a time. The rest wait in priority order.
- Each flow has a daily limit, so a backlog or a flood of tickets cannot start
  unlimited runs.
- A flow applies to tickets that arrive or change after it was created. A
  ticket that gets the label later is picked up then.
- A ticket a person restored after conversion is not started again.
- Where strangers can open tickets, such as a public repo, require a label only
  your team can add.

Flows are stored as routing rules (`src/lib/intake-flows.ts` starts the work).
Enabled rules pre-suggest project, team and priority when an item first
arrives, or when an item no rule has matched yet changes. Precedence is higher `priority_order`, then more specific match, then
oldest. Suggestions are advisory: a manual choice overrides them, sets
`rule_overridden`, and is recorded in the item's transition history. A disabled
rule is never evaluated.

### Connectors

| Source | How items arrive |
|---|---|
| Jira | Polled over JQL for the watched project scope, updated since the cursor. |
| Linear | Polled over the watched team, updated since the cursor. |
| GitHub | Open issues polled per watched repository, optionally only those with one label, updated since the cursor. Pull requests are skipped. A `priority: high` style label sets the priority. |
| Datadog | Polled from `/api/v1/events` by severity and tags; alerts normalize to name, severity, service and link. Connected as a token integration (API key + application key + site), sealed in `app_integrations`. |
| Slack | Pushed from a message shortcut, an `app_mention` or the `/spaces` slash command; attributed to the verified Slack person. |

## The two-way Slack surface

With Slack connected, a person can file a request and decide a gate without
opening Spaces — with the same authority, verbatim feedback and exactly-once
effect as the in-app gate.

1. **Link identity.** A Slack DM or command matches the Slack profile email to
   exactly one active member of the organization. A unique match verifies
   immediately; zero or ambiguous matches create a `pending` link and send a
   one-time verification link the person opens signed in as their Spaces user.
   A Slack identity link grants no project or team role.
2. **File work.** A verified person files an Intake item under the same rules as
   any other source, attributed to them.
3. **Decide a gate.** The interactive prompt's **Approve**, **Approve with
   notes** and **Request changes** buttons map to the same decision core the
   in-app gate and owner approval links use. The decision is inserted once per
   gate (`UNIQUE (gate_id)`); a second or stale action shows the winning outcome
   and changes nothing.
4. **Answer a question.** A clarification thread prompt carries the agent's
   question and an in-app link; the answer is delivered verbatim and the run
   continues.

Slack HTTP endpoints (`/api/slack/{events,interactions,commands}`) authenticate
by signature, never by session: each request verifies `X-Slack-Signature` and a
bounded timestamp window against the organization's sealed signing secret. The
workspace is resolved to an organization only when exactly one matches; a
multi-org workspace fails closed. Refusals and successful links are audited.

## Outbound triggers

Per-organization or per-project **subscriptions** map a notable event to an
action in another tool:

| Event | Fires when |
|---|---|
| `run_failed` | A run ends in error. |
| `gate_opened` | A run pauses for a review or clarification. |
| `stage_completed` | A stage finishes. |
| `verification_completed` | An intent's verification passes or is accepted. |
| `feature_delivered` | A feature's delivery status becomes merged. |

Each matching enabled subscription gets an `outbound_deliveries` row inserted
`ON CONFLICT (subscription_id, event_key) DO NOTHING`, so an event applies at
most once per target. A background drain retries `pending`/`failed` rows with
exponential backoff and a bounded attempt cap.

Actions are reversible: comment or update an issue (Jira, Linear, GitHub),
create an issue (GitHub, Linear), or post a channel message (Slack). Payloads
are masked through the organization's guardrails before they leave the app and
carry no secrets. Emission is fire-and-forget: a target outage retries, and
delivery never changes a run's state.

## API summary

| Route | Purpose |
|---|---|
| `GET` / `PATCH /api/intake` | List the queue / change priority or routing override. |
| `GET` / `PUT /api/intake/sources` | List / configure watched sources. |
| `PATCH` / `DELETE /api/intake/sources/:id` | Edit / remove a source. A changed scope is read from the start. |
| `GET` / `PUT /api/intake/autopilot` | Read / change inbox automation. |
| `GET` / `PUT /api/intake/routing-rules` | List / replace routing rules. |
| `POST /api/intake/:id/{convert,dismiss,restore,merge}` | Triage actions. |
| `POST /api/integrations/datadog/{verify,token}` | Verify / connect Datadog. |
| `GET` / `PUT /api/outbound/subscriptions` | List / replace subscriptions. |
| `POST /api/slack/{events,interactions,commands}` | Signature-verified Slack inbound. |
| `GET /api/slack/identity/:token`, `POST /api/slack/identity/:token/confirm` | Open / confirm a Slack identity link. |

All mutating Intake and outbound routes are org-admin gated and `org_id` scoped.
