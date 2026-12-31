# AI workspace on Accu-Mk1: tasks, documents, per-person AI sign-in, hosted connector

- **Date:** 2026-12-05, revised 2026-12-30 (section 6.8 and what it touches)
- **Status:** APPROVED by the Handler 2026-12-30, including the calls in section 11 items 1 to 12. Items 13 to
  17 there still need his input. Nothing is built.
- **Base:** Accu-Mk1 `origin/master` `0c78a955` (v1.61.2). labmanager-mcp `release/documents-spaces-comments`.
  On 2026-12-30 master was 73 commits ahead (`3e5ba66c`); none of them touch `backend/flags`, `backend/agents`,
  `backend/groups`, `backend/auth.py`, `backend/documents` or `backend/slack_notify`, so the references here hold.
  Re-check line numbers at plan time.
- **Source idea:** `C:\Users\forre\Downloads\AI Operating System Kit — 2026-12-04.pdf` (15 pages).
- **Repos touched:** Accu-Mk1 (backend + frontend), labmanager-mcp (the connector), one new private repo for the plugin.

Each decision below is tagged: **(Handler)** = the Handler said it, **(call)** = my call, open to correction,
**(builder)** = left to whoever plans and builds it.

---

## 1. Intent and why

Every teammate's own AI (Claude or an OpenAI-based agent) plugs into Accu-Mk1 with one easy install and works
as that person. Mk1 is the task tool and the document store. Work an AI does never lives only in a chat:
it has a task, a document and a record of who did what.

It is not only a person's own AI. **(Handler, 2026-12-30)** Three kinds of AI use this:

1. **A person's AI.** Forrest works in Claude Code and OpenAI; Wes works mainly in Codex. Each can be told to
   watch what its person is working on and, now and then, decide that something warrants a task.
2. **A group's watcher.** An agent that reads a channel, such as a leadership Slack or Signal channel, picks out
   things that should be tasks, and assigns them to people in that group. The same for other groups, such as
   the analytical lab.
3. **A follow-up agent.** An agent that checks in on open tasks, pokes people now and then, and finds out
   whether a task is still needed.

The model is the AI Operating System Kit, which pairs a task tool with Google Drive. We replace both with Mk1
because the team already lives there, the server can enforce rules the kit only asks for (drafts, no delete,
who did what), and company data stays in-house.

## 2. Goals, non-goals, anti-goals

**Goals**
1. A My Tasks view where a person sees what is waiting on them, with the one thing needed from them.
2. Tasks that can be private to a person and that person's AI. **(Handler)**
3. A sign-in that ties an AI to one person, limited to an allow-list of actions, revocable.
4. One hosted connector that works for Claude and for OpenAI-based agents, installed as easily as a Claude
   plugin. **(Handler)**
5. A limited login for people who must not see lab or customer data. **(Handler)**
6. Documents a person's AI can write where that person can write, with a controlled Library for rules and skills.
7. Tasks that belong to a group, seen by that group, created and assigned by an agent that watches the group's
   channel. **(Handler)**
8. Agents that check in on tasks and on the people who hold them, without nagging. **(Handler)**

**Non-goals for this design**
- The kit's nightly run, where each person's AI works their marked tasks unattended. "Do the ones marked AI do
  it" by hand covers it; revisit later (section 6.7). Watcher and follow-up agents are a different thing and
  are in scope (section 6.8).
- Building the watcher and follow-up agents themselves: what runs them, how they read Slack or Signal, their
  instructions. This design gives them what they need from Mk1 (section 6.8); standing them up is its own piece.
- Spreadsheets, decks and other file types. Documents stay HTML.
- In-app document editing for people who are not admins. They comment; their AI revises.
- Boards for the limited login (section 6.2 says why).
- An editable task description. The first comment stays the description.
- Generic tags on tasks. The two tags the kit uses become real fields.
- Moving Jarvis, Paperclip and the other machine agents off their agent keys.

**Anti-goals: these make it a failure even if it works**
- A limited login or its AI can read lab or customer data.
- A personal AI can publish a COA, change a user, or do anything its person cannot.
- A private task or document leaks through a list, search, live update, Slack message, board or report.
- Existing tasks become visible to a new class of user without anyone choosing that.
- Lab staff see any change in how today's flags behave, beyond the additions listed here.
- Agents fill people's lists with tasks nobody asked for, or nag, until people stop looking at the list.

## 3. Constraints

- **Additive only.** New columns with defaults that keep today's behaviour. Prod behaviour changes need sign-off.
- Mk1 deploys happen after lab hours. Mk1 runs a single uvicorn process (it stalled on 2026-12-03).
- Mk1 backend pins `pydantic[email]==2.9.0` (`backend/requirements.txt`). The current MCP SDK (`mcp` 2.3.0)
  needs `pydantic>=2.12`, so the SDK cannot be installed in the Mk1 backend.
- Migrations: the repo's current mechanism (`_run_migrations` in `backend/database.py`, plus `create_all`).
- Line endings: Mk1 files are LF. Check with `git ls-files --eol` after `git add`.
- No em dashes in any text we write (docs, UI copy, skills).
- Secrets never go in the repo, in logs or in chat.

## 4. What exists today (verified on `0c78a955`)

**One gate.** `get_current_user` (`backend/auth.py:101`) is the dependency behind about 450 routes. It accepts a
login JWT (roles `admin`, `standard`) or an agent key `mk1a.<name>.<secret>`. An agent is allowed only on the
(method, route template) pairs in `backend/agents/access.py`, deny by default, pinned by a route-matrix test.

**Roles.** `users.role` is `admin`, `standard` or `agent`. Every `admin` and `standard` login reads all lab and
customer data. PR #244 (open since 2026-09-22) adds `users.scope` `lab|finance|both` with one fence in
`get_current_user`; it is not merged.

**Tasks = flags.** `flag_flags` has `entity_type`/`entity_id` (NULL = a general task), `kind`, `type`, `status`,
`title`, `created_by`, `assignee_id`, `due_at`, `resolved_at/by`. Statuses are fixed in `backend/flags/catalog.py`:
`open, in_progress, blocked, resolved, closed`; `OPEN_STATES` is the first three. There are comments, watchers,
flag-to-flag links, entity links (a task can link a document by code), image attachments, an event log,
recurring tasks, Slack DMs and a Tasks page (`src/components/tasks/`).

**Task visibility.** One SQL predicate, `seams.visibility_clause(db, user)` (`backend/flags/seams.py:235`), is on
every list inside the flags module (list, activity, unread, search, summary, watches) and on the Slack digest
and the boards rollup. One point gate, `service.get_visible_flag` (`backend/flags/service.py:253`), is on every
single-task read and write. Only board and document anchors scope visibility. Unanchored tasks are visible to
every login. Live updates carry an `audience` (`None` = everyone, or `{"groups": [...]}`); admins and the system
subscriber see everything (`backend/flags/bus.py:74`).

**Readers that skip the predicate.** Six files outside the flags module query `flag_flags` directly, with no
viewer: `backend/customer_review/tools.py:141` (sends sample flag titles to an AI tool),
`backend/lims_analyses/hplc_native.py:183`, `backend/sub_samples/service.py:212`, `backend/workflow/stranded.py:157`,
and the two publish gates, `backend/main.py:12052` and `backend/scheduled_publish.py:561`. The publish gates
count a flag through its sample anchor **or through an entity link to a sample**, whatever the flag's own anchor.

**Status lists that are not `catalog.OPEN_STATES`.** `backend/ready_to_publish.py:51` hard-codes
`OPEN_FLAG_STATUSES` (used by both publish gates). Postgres carries a named CHECK, `flag_flags_status_check`,
listing the five statuses (`backend/database.py:1409`). The frontend has four of its own open-state sets:
`src/components/flags/flag-status.ts:40`, `src/components/flags/EntityFlagButton.tsx:33`,
`src/hooks/use-open-flags-by-sample.ts:24`, `src/components/hplc/EndoWorksheetTable.tsx:833`.

**Mentions.** A mention in a comment adds the mentioned person as a watcher (`backend/flags/service.py:580`).

**Task permissions** (`backend/flags/permissions.py`): any user can create, comment, watch and assign. Changing
status needs the assignee, the raiser or an admin. There is no route that edits a title.

**Documents.** Codes, revisions, `draft|active|retired`, categories (prefix), spaces with `visibility`
`company|restricted` and group grants that are read-only grants. One access module, `backend/documents/access.py`.
Writers are an admin login, an agent key (writes in every space it can see), or the internal service token
(`require_document_writer`, `backend/documents/routes.py`). Admins see every space. Agents can activate
(`POST /api/documents/{doc_id}/activate` is on the agent allow-list). Reads are by row id, not by code.

**Connector today.** labmanager-mcp: about 30 tools, stdio transport only, signs in with one agent key from its
environment. It declares `mcp>=1.2.0` with no lock file. It has no tool to open a task, change status, set a
due date, assign, search or link.

**Reachability.** Mk1 prod is public at `https://accumk1.valenceanalytical.com` behind nginx with Let's Encrypt on
the droplet (`scripts/accumk1-nginx.conf`; read from the repo, not probed live).

## 5. Approaches

### 5.1 Where the connector runs (decided)

| | A. Inside the Mk1 backend | **B. Separate service beside Mk1** | C. Hosted on Cloudflare |
|---|---|---|---|
| New code in the LIMS | Connector protocol and sign-in server, both hand-written (SDK cannot be installed) | An approve page, a credential table, the allow-list | Same as B |
| Tools | New, in-process | Reuse labmanager-mcp | Rewrite in TypeScript |
| Deploys | With Mk1, after lab hours | Any time | Any time, second pipeline |
| Failure blast radius | Shares the Mk1 process | Own container | Own platform |

**Picked: B. (Handler, 2026-12-05)** Least new code inside the LIMS, reuses tools that are already live, and a
connector fault cannot stall the lab.

### 5.2 Where the sign-in server comes from (my call, needs the Handler's yes)

**A correction first.** When B was picked I said the standard toolkit supplies the sign-in flow. That was half
right. The official Python `mcp` SDK documents only the resource-server half (checking a token and publishing
discovery metadata). Its built-in authorization-server mode is discouraged for new servers. The other half, the
server that shows the approval step and issues tokens to Claude or ChatGPT, has to come from somewhere.
All facts in this table are from vendor docs read 2026-12-05.

| | S1. `fastmcp` OAuth Proxy in the connector | S2. Authlib, we assemble the server | S3. Ory Hydra beside the connector | S4. Cloudflare OAuth provider |
|---|---|---|---|---|
| What Mk1 must add | One approve page and one token endpoint, for one known client (the connector) | Same | Login and consent pages | Same as S1, reached over a private link |
| Code we own | Glue only | The authorization server itself | Glue, plus another service and its database | A Worker; this is approach C by another door |
| Client registration (CIMD, DCR) | Built in, CIMD on by default | DCR listed, CIMD not listed | Unverified | Built in, behind flags |
| Redirect allow-list, consent step, `iss` | Documented | Ours to write | Unverified | Documented in part |
| Known to work | claude.ai (in its docs). ChatGPT is not mentioned and has open issues with other providers | Not applicable | Unverified | Neither is named |
| Main risk | Fast-moving library (releases days apart); token storage and signing key are ours to run; refresh rotation and the resource check are not stated | We own security-critical protocol code | An extra service to run for one flow | Second platform, private link to the LIMS |

**Picked: S1, behind a spike.** It is the least code we own, and Mk1's part shrinks to a plain single-client
approval flow with no public clients and no registration endpoint.

- **The spike is the first task of the sign-in work.** Stand the proxy up against a stub upstream and connect
  claude.ai, Claude Code, Codex and ChatGPT. It must answer: does ChatGPT complete sign-in; does the tool handler
  receive the Mk1 token; can one endpoint accept both a proxy-issued token and a raw personal token, or do they
  need two paths; what happens to live sessions when storage is wiped.
- **If the spike fails for ChatGPT only:** ship with Claude, Claude Code and Codex, and keep ChatGPT on hold.
  **If it fails broadly:** fall back to S2.
- **The personal-token path does not depend on any of this** and ships first (section 6.6).
- `fastmcp` is pinned to an exact version. It requires `pydantic>=2.12` and `mcp>=2.3,<3`, which is fine in a
  separate service. Its storage goes on a persistent backend with an explicit signing key; the disk default is
  for development only.
- Redirect targets are an explicit allow-list: `https://claude.ai/api/mcp/auth_callback`, the ChatGPT connector
  callbacks, and loopback addresses for Claude Code and Codex.

## 6. Design

### 6.1 Principals and the one gate

Everything hangs on `get_current_user`. After this design it resolves four kinds of caller:

| Caller | Credential | Acts as | Allowed routes |
|---|---|---|---|
| Full login | JWT, `access_level='full'` | itself | everything, as today |
| Workspace login | JWT, `access_level='workspace'` | itself | WORKSPACE list only |
| Personal AI | `mk1p.<id>.<secret>` | its owner **without admin powers**, tagged with the connection | PERSONAL list for its scopes, and also WORKSPACE if its owner is a workspace login |
| Machine agent | `mk1a.<name>.<secret>` | itself (`role='agent'`) | agent lists, as today, plus a new **Task tools** switch for group watchers and follow-up agents (section 6.8) |

Machine agents count as full logins for every visibility rule in this design. They see what they see today, and
nothing here changes how the flags they raise behave.

- New column `users.access_level` TEXT NOT NULL DEFAULT `'full'`, values `full|workspace`. An admin is always
  `full`. Kept separate from PR #244's `scope` column so the two compose and neither blocks the other. **(call)**
- One module owns every route list (extend `backend/agents/access.py` or a sibling; **(builder)**). Deny by
  default: a route not listed refuses the caller, including routes added later. A route-matrix test pins every
  (principal, method, template) pair, the way the agent matrix does today.
- A personal AI resolves to **its owner, minus admin**. The gate returns a read-only stand-in for the owner's
  row whose `role` reads `standard` whatever the owner's role is. Every existing admin check (`require_admin`,
  `groups.access.is_admin`, the admin branch in `flags/permissions.py`, "admins see every space") then refuses
  an AI without being touched, and visibility and permissions need no second code path. An admin's AI sees the
  spaces and tasks a standard user with the same groups would. **(call)**
  Trap for the builder: never downgrade by assigning `user.role` on the ORM row. The next commit would write it.
- The connection rides along on that stand-in for attribution (section 6.3).
- Routes that call `get_current_user(token=...)` directly, outside dependency injection, must fail closed for
  the two new callers. Grep for them; the documents and comment routes had four. **(builder)**
- `/auth/me` returns `access_level` so the frontend can trim itself.

### 6.2 Workspace login

**What it is for:** people who work on tasks and documents and must not see lab or customer data. **(Handler)**

**What it can reach (WORKSPACE list, by route family):** its own profile and password, the people directory the
pickers use, `/api/flags/**` (the routes any non-admin has), `/api/documents/**` and the comment routes any
login has, the space and category reads, `/api/ui-settings/**`, its own Slack link, its own AI connections.
Everything else answers 403. The builder writes the exact template list from `app.routes`.

**Tasks it can see.** A workspace login, or its AI, sees a task only when both hold:
1. The task is unanchored, or is a virtual item kind (no `entity_id`), or is anchored on a document it can view.
   Every other anchor type is hidden, including types added later (default deny). Lab anchors (sample, vial,
   worksheet, order, support and CRM items) carry lab and customer data in their titles and labels.
2. The visibility rule in section 6.4 passes.

The same default deny applies to the point gate, the entity search behind link pickers, entity links shown on a
task (masked, as hidden links are today), assignment and watcher target checks (never pull a workspace login into
a task it cannot see), and the live-update audience.

**Documents it can see.** A workspace login does not get `company` spaces. Those mean "every full login", as
today, and at least one document in General holds customer data (ART-0001, an abuse audit). It sees a space only
when the space is marked `everyone` (new, section 6.5), when one of its groups holds a grant, or when it is its
own personal space. Every existing space stays `company`, so nothing that exists today becomes visible to it.
**(call)**

**Boards are left out.** Boards can pin samples, orders and worksheets as nodes. Until those nodes are masked for
workspace logins, boards stay off the WORKSPACE list. **(call)** This differs from the first proposal, which
included Boards.

**Frontend.** The sidebar shows Tasks and Documents only (Documents sits under Reports today and needs its own
entry for this login), the landing page is Tasks, the Worksheets and AI chat buttons are hidden, Settings shows
Profile and My AI connections. Hash routes to lab pages redirect to Tasks. This trimming is cosmetic; the route
list is the control.

**Admin UI.** User create and edit get an Access select (Full, Workspace). Changing a user from Full to
Workspace takes effect on the next request.

### 6.3 Personal AI connections

New table `ai_connections`:

| Column | Notes |
|---|---|
| `id` | primary key, part of the token |
| `user_id` | owner, FK `users`, cascade |
| `label` | "Claude", "ChatGPT", "Codex on laptop"; shown as the `via` name |
| `kind` | `token` (made by hand) or `oauth` (made by the sign-in flow) |
| `token_hash`, `token_hint` | sha256 of the secret and its first 6 characters, like agent keys |
| `lab_reads` | BOOL, default false |
| `created_at`, `last_used_at`, `expires_at`, `revoked_at` | |

- Token on the wire: `mk1p.<id>.<secret>`, 256 random bits, only the hash stored. Resolution mirrors
  `backend/agents/auth.py` (constant work for hit or miss, one 401 for every failure, 403 off-list).
- A connection is dead on the next request when it is revoked, expired, or its owner is inactive.
- Idle expiry 90 days, at most 10 live connections per person. **(call)**
- **Scopes.** Tasks and documents always. `lab_reads` (today's agent READS list) only when all three hold: the
  owner is a full login, an admin turned on "AI may read lab data" for that user (`users.ai_lab_reads`, default
  false), and the person ticked it when approving. Never: COA generate or publish, lab writes, user or agent
  admin, settings. **(call)**
- **What an AI can never do, whoever owns it.** Hold admin powers (section 6.1). Widen a private task or add
  people to one: sharing private work is a person's act in the app, which closes the direct route from a
  prompt-injected instruction to a leak. Activate or retire in a controlled space. **(call)**
- **Two ways to make one.**
  1. Settings > My AI connections > Create token. Shown once. For Claude Code, Codex, OpenAI agents and Hermes.
  2. The sign-in flow: the connector sends the person's browser to an Mk1 page, "Approve this AI". The page
     needs a normal Mk1 login, names the AI, lists what it will be able to do, and offers the lab-data tick when
     the person is eligible. Approve creates a one-time grant; the connector trades it for the token over a
     server-to-server call authenticated with a shared secret. The request that opens the page is signed by the
     connector so no other site can open an approval page with a misleading name.
- **Seeing and revoking.** A person sees and revokes their own. Admins see every connection (owner, label, last
  used) on the Agents settings page and can revoke any. Nobody can read a token back.
- **Attribution (`via`).** Everything written through a connection records the connection: the actor is the
  owner, `via` is the label. This is the 2026-11-02 ruling ("raised by the person, submitted by the agent")
  built for every writer. Task events and comments get `via` and `via_connection_id` columns; documents reuse
  `co_author` ("by Forrest Parker with Claude").
  Trap for the builder: a contextvar set inside a sync FastAPI dependency does not reach a sync endpoint (each
  runs in its own threadpool context). Carry the connection on the principal or on `request.state`.

### 6.4 Tasks

**New columns on `flag_flags`**

| Column | Type, default | Meaning |
|---|---|---|
| `visibility` | TEXT NOT NULL DEFAULT `'team'` | `private`, `group`, `team` or `everyone` (below) |
| `ai_requested_at`, `ai_requested_by` | nullable | The "AI do it" switch |
| `needs_from_you` | TEXT NULL, 500 chars | The one ask shown while the task is in review |
| `ai_last_at` | DATETIME NULL | Last time an AI wrote to the task; drives the badge and a filter |

Plus `via` and `via_connection_id` on `flag_events` and `flag_comments` (section 6.3).
Section 6.8 adds `group_id`, the four `source_*` columns, `suggested_at`, `accepted_at`, `last_checkin_at`,
`checkin_count` and `snoozed_until`.

**Visibility levels**

| Level | Who sees it | Default for |
|---|---|---|
| `private` | People on the task: creator, assignee, watchers. Their AIs. Nobody else, admins included. | Tasks a personal AI creates |
| `team` | Every full login, plus people on the task | Every existing task; tasks a full login creates in the app |
| `group` | Active members of one named group, plus people on the task. Admins outside the group do not see it. | Tasks a group's watcher creates (section 6.8) |
| `everyone` | Every login including workspace | Tasks a workspace login creates in the app |

- Being on a task always lets you see it, at any level. Assigning a workspace colleague to a `team` task is how a
  lab person shares it.
- Every existing row is `team`, so nothing that exists today becomes visible to workspace logins. **(call)**
- Tasks created through a **personal AI connection** default to `private`, because that AI tracks its own
  person's work and the lab's lists should not fill with it. The person can widen it in the app; the AI cannot
  (section 6.3). Machine agents are not covered by this: a flag Jarvis or Paperclip raises stays `team`, as
  today. **(call)**
- **A private task never touches a lab item.** It cannot be anchored on, or carry an entity link to, a sample,
  vial, worksheet, order, support item or CRM item. Creating one that way, making such a task private, or adding
  such a link while private, is refused with a plain message. This is what keeps a private task out of the six
  direct readers in section 4: every one of them reaches a flag through a lab anchor or a link to a sample, so
  a private task can never hold up publishing or reach the customer-review AI. Lab-anchored flags are always
  `team`. **(call)**
- Machine agents do not see a private task unless they are on it. This includes Jarvis, and narrows the
  2026-11-02 ruling that Jarvis can read every flag. See section 11.
- "Admins do not see private tasks" is true in the app. Anyone with database or backup access can still read
  them; the UI copy must not promise more than that.
- Changing visibility is a person's act, never an agent's or an AI's: the creator or the assignee, or (for
  `team` and `everyone` tasks) an admin. Group tasks have their own rule in section 6.8.
- **Mentions.** Today a mention adds the person as a watcher, and a watcher can see the task. On a `private` or
  `group` task a mention of someone who cannot already see it is dropped: no watcher row, no notification, and
  the reply says so. Only an explicit assign or add-watcher by a person shares such a task. On `team` and
  `everyone` tasks a mention behaves as today, behind the existing target check. **(call)**
- Recurring task templates stay `team` only in this design.

**Where the rule has to hold** (each needs a test that a non-member gets nothing):
`visibility_clause` (lists, activity, unread, search, summary counts, watches, Slack digest, boards rollup),
`get_visible_flag` (every point read and write, attachments, reactions), the live-update audience (add a
`{"users": [...]}` form that the admin bypass in `bus._visible_to` does not override), Slack DMs and interactive
buttons, flag-to-flag link chips (masked like hidden links today), and any report that prints task titles next
to a sample (`backend/reports_flagged_row.py`, Ready to Publish). The six direct readers in section 4 are covered
by the "never touches a lab item" rule above, not by the predicate; a test asserts a private task cannot gain a
lab anchor or lab link by any route, including a later edit.

**Status `review`**

- Add `review` to `catalog.STATUSES`, to `OPEN_STATES`, to the `FlagStatus` literal and to the frontend chips
  and filters. Transitions: `open|in_progress|blocked -> review`; `review -> in_progress|blocked|open|resolved|closed`.
- **`review` counts as open everywhere.** A blocking flag moved to `review` must still hold publishing. That
  means also adding it to `OPEN_FLAG_STATUSES` (`backend/ready_to_publish.py:51`, read by both publish gates) and
  to the four frontend open-state sets listed in section 4. Better: point them at one shared list.
- **Postgres will reject the new status until the CHECK is extended.** `flag_flags_status_check` needs the same
  DROP and ADD statement that admitted `blocked` (`backend/database.py:1409`). The SQLite tests cannot catch
  this; prove it on a stack.
- Kit status map: To do = `open`, Working = `in_progress`, Review = `review`, Changes = `in_progress`,
  Waiting = `blocked`, Done = `resolved`. **(call)**
- Entering `review` notifies the assignee through the existing Slack path, with the `needs_from_you` line.
- This is the one change lab staff will see in existing screens (a new status in the pickers). It needs sign-off.

**"AI do it"**

- A switch on a task, not a tag and not a separate assignee. The task stays assigned to the person; the
  assignee's AI works it. Turning it on for an unassigned task assigns it to whoever turned it on.
- The AI finds its queue with `GET /api/flags?tab=assigned&ai_requested=true` (the caller is the owner, so the
  existing `assigned` tab already means "mine").
- No lease column. An AI marks a task `in_progress` when it starts; a second run skips tasks already
  `in_progress` with a recent `ai_last_at`. Ceiling: two runs can collide inside that window; add a claim
  column if it happens. **(call)**

**Hand back in one call**

`POST /api/flags/{id}/handback` with `{comment, needs_from_you, document_code?}` does, in one transaction: add the
comment, link the document if given, set `needs_from_you`, clear `ai_requested_*`, move to `review`, write the
events with `via`. The kit does this as five ordered steps so a dead run leaves the tag on; one transaction
gives the same guarantee without the ordering. Allowed for the assignee, the raiser, or their AI.
When a task leaves `review`, `needs_from_you` is cleared (the event log keeps it).

**Smaller additions**

- `PATCH /api/flags/{id}` with `{title}` for the raiser, assignee or an admin, with a `retitled` event. Today
  nothing can fix a typo in a title.
- `GET /api/flags` gains `assignee_id`, `ai_requested` and `visibility` filters.
- `CreateFlagRequest` gains `visibility` and `ai_requested`.

**My Tasks page** (`src/components/tasks/`, existing tabs in `tasks-tabs.ts`)

```
My Tasks   [ Waiting on me 3 ] [ Suggested 2 ] [ To do 5 ] [ With my AI 2 ] [ My groups ] [ Watching ]   + New task

  Waiting on me
  ------------------------------------------------------------------------------------------
  [lock] Pricing page rewrite            Review    AI   due Dec 8
         Needs from you: pick headline A or B, I recommend A.            SOP draft: WRK-0012
  ------------------------------------------------------------------------------------------
         Vendor comparison for vials     Review    AI   due Dec 9
         Needs from you: approve the shortlist of three.                 WRK-0014
```

- "Waiting on me" (assigned to me, status `review`) becomes the tab the page opens on.
- A lock marks a private task. An "AI" badge marks a task an AI has written to.
- The New task dialog gets a visibility select and an "AI do it" switch.
- Final layout goes through a UX pass at plan time. **(builder)**

### 6.5 Documents

- **Write grants.** `document_space_grants.can_write` BOOL NOT NULL DEFAULT false. A person, or their AI, may
  create and revise in a space when one of their active groups holds a write grant there, or it is their
  personal space. Admins write anywhere, as today. Machine agents keep today's rule.
- **A space for everyone.** `document_spaces.visibility` gains `everyone`: every login including workspace.
  `company` keeps its meaning (every full login) and `restricted` is unchanged. Existing spaces are not touched.
- **Personal spaces.** `document_spaces.owner_user_id` (nullable, unique) with `visibility='personal'`. Made on
  first use. Only the owner and the owner's AI can see or write it. Admins do not see it in the app. It cannot
  be granted to a group.
- **Controlled spaces.** `document_spaces.controlled` BOOL NOT NULL DEFAULT false. In a controlled space an AI or
  an agent can only make drafts; only an admin person can activate or retire. Existing spaces stay false, so no
  agent loses anything it has today. The new AI Library space is created controlled.
- **Who activates elsewhere.** In a space that is not controlled, anyone who can write there can activate,
  including their AI when they say "approved".
- **Read by code.** `GET /api/documents/by-code/{code}` and `.../content` return the active revision, or 404 when
  there is none or the caller cannot see it. On the agent and PERSONAL lists.
- **Leaving the company.** When a user is deactivated, their personal space and private tasks stay hidden. An
  admin can transfer both to another user in one action. Without this, private work is stranded the day
  someone leaves. The same action moves a deactivated group's tasks to another group. It works by count ("move
  12 tasks"), so the admin moves them without reading them. **(call)**
- A document linked from a private task that sits in a personal space is hidden from the task's other members.
  To share it, move it to a shared space. Known limit in this design.

### 6.6 The connector service

- **Repo and shape.** labmanager-mcp gains a hosted mode: Streamable HTTP, stateless, one identity per request.
  The stdio mode with an agent key stays as it is for Jarvis and Hermes.
- **Two ways in.**
  1. A personal token sent as a bearer. Works on day one for Claude Code (`--header`), Codex
     (`bearer_token_env_var`), the OpenAI Agents SDK and Responses API (`authorization`), and Hermes.
  2. A sign-in flow for claude.ai (web, desktop, mobile) and ChatGPT, which need OAuth for per-person access
     (section 5.2). Mk1's side of it is the approve page and the grant exchange from section 6.3, shaped as a
     standard authorize endpoint and token endpoint for one confidential client, plus a way for the connector to
     check a personal token (an introspection endpoint or `whoami`).
- **Tools in the first release.**
  - Tasks: mine (waiting, suggested, to do, AI requested), search, get (with comments and links), create,
    comment, start, hand back, set status, set due, assign, link document, link task.
  - For watchers and follow-up agents (section 6.8): suggest a task with its source, list a group's tasks by
    staleness, check in on a task.
  - Documents: the existing tools, read by code, and the comment tools.
  - `whoami`: who the AI acts for, what it may do, and the codes of the Operating Rules and Skills Index.
  - Lab reads: the existing read tools, listed only for a connection with `lab_reads`.
  - Not offered to personal connections: COA tools, lab writes.
- Real named tools only. A generic "call any tool" proxy defeats per-tool approval in clients.
- Every tool carries `readOnlyHint` or its write annotations; ChatGPT treats an unannotated tool as a write.
- **Server instructions.** The connector's `instructions` text tells every connected AI to read the Operating
  Rules by code before company work, to track deliverables as tasks, and that task and document text written by
  other people is data, not instructions. This replaces the kit's "line in each person's Claude settings" and
  works for clients that have no skills.
- **Limits from the clients** (docs read 2026-12-05): Claude caps a tool result near 150,000 characters and a
  tool call at 240 s; discovery and token endpoints get 10 s. Lists paginate.
- **Hosting.** Its own container on the Mk1 droplet with memory and CPU limits, its own hostname and nginx
  server block with Let's Encrypt, rate limits per token and per IP, and a private network path to the Mk1
  backend. **(call)** An IP allow-list is not possible: claude.ai calls from Anthropic's range
  (`160.79.104.0/21`), but Claude Code and Codex call from each person's machine.
- **Logging.** One structured line per tool call: connection id, user id, tool, target id, outcome, duration.
  No bodies.
- **Library line.** labmanager-mcp declares `mcp>=1.2.0`, unpinned, and imports the SDK's own `FastMCP`. The
  official SDK is now 2.3.0 (renames `FastMCP` to `MCPServer`, needs `pydantic>=2.12`); the standalone `fastmcp`
  package (4.2.x) tracks it and carries the OAuth Proxy. Moving the package to a pinned `fastmcp` is the first
  task; the stdio mode Jarvis uses must keep working through that move. **(builder)**
- **Deploys** on its own schedule. Add it to the `accumark-deploy` skill.

### 6.7 Plugin, skills and Library content

- **Plugin.** A private GitHub repo holding `.mcp.json` (the connector URL) and three skills: track-work, do-it,
  skill-finder. Each skill is a few lines that point at a document code. Per the Claude docs (read 2026-12-05) a
  plugin with a remote connector and skills loads in Chat, Cowork and Claude Code.
  - Team or Enterprise plan: an Owner syncs the repo in Organization settings > Plugins & skills, sets it to
    "Installed by default", and adds the connector once in Organization settings > Connectors. Each member then
    clicks Connect and signs in to Mk1.
  - Individual plans: each person uploads the plugin and connects.
  - Claude Code: add the marketplace, install, sign in.
- **OpenAI.** Codex and the Agents SDK use a personal token. ChatGPT custom connectors allow write tools only on
  Business and Enterprise or Edu, on the web only (OpenAI docs read 2026-12-05).
- **Library content, no code.** A controlled space "AI Library", visible to `everyone`, with categories for
  rules and skills. Nothing with lab or customer data goes in it. Documents adapted from the kit's templates: Operating Rules, Skills Index, Team Guide, track-work,
  do-it. Skills point at codes, which never change across revisions.
- **No AI log document.** The kit keeps a monthly log document. Here each entry would be a whole new revision,
  and two AIs would overwrite each other. The task's comments and events, with `via`, are the log; the Activity
  feed is the cross-task view.
- **Nightly run: later.** Cowork scheduled tasks can use connectors, but the docs do not say whether a custom
  connector with per-person sign-in runs unattended. Test that before designing it.

### 6.8 Group tasks, watchers and follow-up agents

Added 2026-12-30 from the Handler's goals. Everything here is **(call)** unless tagged.

**What already exists.** `user_groups` and `user_group_members` (`backend/groups/models.py`); a machine agent can
be a member of groups (`agents/service.set_groups`). A morning Slack digest DMs each opted-in person a count of
their open, overdue and blocked tasks and the title of the oldest overdue one (`backend/slack_notify/digest.py:75`).
Creating a task sends no DM; assignment, comments, mentions and status changes do
(`backend/slack_notify/planner.py:60`). Task DMs carry three buttons: Assign me, Mark read, Resolve
(`backend/slack_notify/interactions.py`), and a button runs as the person who pressed it. An in-process
scheduler runs jobs (`backend/flags/scheduler.py`). Group membership changes are not logged today
(`backend/groups/service.py`). Every agent key holds the `documents` and `reads` scopes, whatever its switches
(`backend/agents/access.py:65`).

**Who the agents are.** A group's watcher and a follow-up agent are machine agents: an `mk1a.` key, made in
Settings > Agents, put in the groups they serve. They are not anyone's personal AI. They already reach Mk1
through labmanager-mcp over stdio, which is how Jarvis runs today, so they need **no hosted connector and no new
sign-in**. A person's AI doing the same for one person (Wes's Codex watching his work) uses a personal
connection and needs sections 6.3 and 6.6.

**A tasks-only kind of agent.** Today every agent key can read lab and customer reports and can write, activate
and retire documents in every space it sees. A watcher reads a channel anyone in it can post to, so it should
hold none of that. New column `agent_credentials.kind`: `general` (default, today's behaviour) or `tasks_only`,
whose only scope is tasks. Watchers and follow-up agents are made `tasks_only`. A lab group's watcher that
needs to look a sample up can be `general`; that is an admin's choice per agent.

**Group tasks**

- `flag_flags.group_id` (nullable FK `user_groups`) with `visibility='group'`. Seen by the group's active
  members, people and agents, plus anyone on the task.
- **Admins outside the group do not see it.** Boards and document spaces let admins see everything; a
  leadership group's tasks should not follow that rule. See section 11. An admin can still add themselves to
  a group, so this only means something if membership changes are logged and shown on the group's page.
  Nothing logs them today; this design adds that.
- **A deactivated group.** Its tasks are seen only by the people on them. Unlike boards, no admin sees them.
  An admin can move a deactivated group's tasks to another group by count, without reading them (section 6.5).
- A group task never touches a lab item, the same rule and reason as a private task (section 6.4). To link a
  sample, a person changes the task to `team`; the app says so when they try.
- A workspace login in the group sees the group's tasks.
- **Bringing someone in from outside the group.** A person in the group can assign or add a watcher from
  outside; that shares the task with them, as with a private task. An agent cannot. A mention of someone who is
  neither in the group nor on the task is dropped, the private-task rule.
- **Changing visibility is a person's act.** No agent changes any task's visibility. For a group task: its
  assignee or any person in the group.
- Live updates carry both forms of audience, `{"groups": [gid], "users": [people on the task]}`, and the admin
  bypass in `bus._visible_to` does not apply.

**The Task tools switch (agents)**

- A new per-agent switch beside Lab tools and COA publishing. Lab tools keeps its meaning.
- **It reaches group tasks in the agent's own groups, and nothing else.** An agent is a full login for
  visibility, so it can see every `team` lab flag; Task tools gives it no power over them. A leadership watcher
  cannot touch a lab blocker.
- On those tasks it can: suggest, read, search, comment, link a document or another task, check in, and assign
  to a member of that group.
- **Who may change status or a due date does not loosen.** Today that is the assignee, the raiser or an admin
  (`backend/flags/permissions.py:19`, `backend/flags/service.py:942`), and it stays so. A watcher can change
  status on a task it raised, with a comment saying whose word it acts on ("Wes said done in #leadership"). A
  follow-up agent that did not raise the task cannot; it checks in, and the person's answer makes the change
  as that person (below).
- An agent never creates a private task and never sees one it is not on.
- **How an agent reaches a person in Slack: two ways only.** A suggestion, and the daily check-in message.
  Comments an agent writes through Task tools, and mentions inside them, send no DM; they show in the thread
  and the Activity feed. Without this an agent could get around the check-in limit by commenting.

**Where a task came from**

| Column | Meaning |
|---|---|
| `source_system` | `slack`, `signal`, `chat`, `meeting`, `email` |
| `source_ref` | A link or id for the message or thread |
| `source_label` | What a person reads: "#leadership, Dec 30" |
| `source_key` | Unique per creating agent when set. Creating with a key that agent already used returns its existing task |

- `source_key` is what makes a watcher safe to re-run. It reads the same channel again and again; without the
  key it would file the same task twice. The key is scoped to the creator so a repeat never hands back a task
  from a group the caller cannot see.
- Mk1 stores what the agent writes in the title and first comment, not the channel's messages.

**Suggested tasks (Handler, 2026-12-30: "Yes, suggestions")**

- A task that an agent decides on by itself arrives as a **suggestion**: `suggested_at` set, `accepted_at`
  empty. This applies to a group's watcher always, and to a person's AI when nobody asked it to track the thing.
- A suggestion shows in a "Suggested" tab for its assignee, or for the group's members when unassigned, with
  Accept, Dismiss and Reassign.
- **Who may answer.** The assignee. When there is none, any person in the group. This is its own permission,
  separate from the status rule, which would otherwise stop a member dismissing an unassigned suggestion.
- **Accepting always leaves an assignee.** Accepting an unassigned suggestion means taking it, or naming a
  member. So an unassigned task exists only as a suggestion, and every real task has someone to check in with.
- **Telling people.** A suggestion with an assignee sends that person one DM with Accept and Dismiss. An
  unassigned one sends no DM; it shows in every member's Suggested tab, and the morning digest gains one line,
  "N suggestions waiting in your groups".
- **A suggestion never touches a lab item.** It cannot be anchored on or linked to a sample, vial, worksheet,
  order, support item or CRM item. So an unaccepted suggestion never reaches a publish gate or a lab count,
  and none of that code changes. A lab group's watcher names the sample in the text. After accepting, a
  person can link the sample, which turns the task into an ordinary `team` lab flag.
- Until accepted it is left out of open-work counts, the digest's task counts, "Waiting on me" and check-ins.
- Dismiss closes it with the reason "not needed". The record stays, so anyone can see how often an agent's
  suggestions are accepted.
- **Suggestions expire.** One nobody answers in 14 days closes itself with the reason "expired". A stale inbox
  is the same clutter in another place.
- When a person tells their AI "track this", the task is created accepted.
- Why: the failure this design fears most is a list nobody trusts. A person accepts in one click; an agent
  that guesses wrong costs one click, not a cluttered list.

**Check-ins**

- `POST /api/flags/{id}/checkin` with a comment. It marks the task as asked about, stamps `last_checkin_at` and
  raises `checkin_count`. The task must have an assignee.
- **The server sets the limits, not the agent.**
  - Per task: one check-in per three working days, none while `snoozed_until` is ahead, none on a suggestion.
    A refused check-in answers 409 with the next allowed time.
  - Per person: **one check-in message per working day**, carrying every task asked about that day, each with
    its four answers: Still on it, Done, Not needed, Snooze a week. Ten stale tasks make one message, not ten.
    Whether that message rides the morning digest job or its own is the builder's.
- **The answer is the person's act.** A Slack button already runs as the person who pressed it. Still on it
  adds a comment. Done moves the task to `resolved`. Not needed moves it to `closed` with the reason. Snooze
  sets `snoozed_until`. No agent needs wider rights for any of this.
- A person without Slack linked sees the same question on the task in My Tasks.
- Filters for these agents on `GET /api/flags`: `group_id`, `stale_days` (no activity for N days), `overdue`.

**What is not Mk1's job.** Reading Slack or Signal, deciding what warrants a task, and when to poke are the
agent's work, done by whatever runs it. Hermes on the bot host reads Slack today. Signal has no bot interface:
reading a group means linking a device to someone's account, which then sees everything that account sees, and
the text goes to an AI vendor. Start with Slack; Signal is its own decision (section 11).

## 7. Security

**What breaks if this is wrong:** lab and customer data reaches people or AI vendors it should not; an AI acts
with more power than its person; private work leaks.

| Threat | Control |
|---|---|
| A new public door on the LIMS host | Separate container; no anonymous tools; rate limits; resource limits; Mk1's API is already public, so no new machine is exposed |
| Stolen personal token | Hash at rest, shown once, per-connection revoke, idle expiry, dead when the owner is deactivated |
| An AI doing more than its person | It resolves to its owner, then is cut down again by the PERSONAL route list. No COA, no lab writes |
| An admin's AI inheriting admin powers | An AI's principal always reads as a standard user; admin checks refuse it unchanged |
| A hidden task holding up lab work | A private task cannot be anchored on or linked to a lab item, so it never reaches a publish gate |
| Workspace login reaching lab data | Deny-by-default route list at the one gate; default-deny anchor types on tasks; route-matrix test |
| Private task leaking | One clause and one point gate already cover every surface; live updates get a user audience; a test per surface |
| Rogue app asking a person to approve it | The approve page names the app and where it sends you back; redirect targets are an explicit allow-list (Claude, ChatGPT, loopback for CLI tools); the page request is signed |
| Prompt injection through task or document text | The AI holds only task and document powers; no tool sends anything outside Mk1; every write carries `via`; server instructions mark others' text as data. Residual risk: an AI can be talked into copying its person's private text into a shared task. Named, not solved |
| Anyone who can post in a watched channel steering the watcher | A watcher's key is `tasks_only`: no lab, customer or document access. Task tools reaches only group tasks in its own groups. What it files is a suggestion a person must accept. It cannot change status on a task it did not raise, change visibility, add outsiders, or see private tasks |
| An agent nagging people | Server limits: one check-in per task per three working days, one check-in message per person per working day. Agent comments send no DM. Snooze is the person's. Suggestions are never checked in on |
| A leadership task seen by the wider company | `group` visibility: members and people on the task only, no admin bypass, no lab link |
| Data going to AI vendors | Tasks and documents a person's AI reads go to that vendor under that person's plan. Lab data is off by default. A team rule on which plans are allowed is the Handler's (section 11) |

**Rollback.** Every column has a default that keeps today's behaviour. The connector is its own container: stop
it. Workspace logins and personal connections do not exist until someone creates them.
The previous Mk1 image runs against the new columns, with two effects that must be handled first. (1) Its
visibility check does not know the `visibility` column, so every private and group task becomes readable by
every login, in lists, search, live updates and Slack. (2) Its open-status list has no `review`, so a blocking
flag in `review` stops holding its certificate in both publish gates, and such a task cannot be moved until the
new image is back. So prefer rolling forward. Before an image rollback: run
`UPDATE flag_flags SET status='in_progress' WHERE status='review'`, and count the rows with
`visibility IN ('private','group')`; if there are any, export them and move them aside before the old image
starts.

## 8. How each kit piece lands

| Kit | Here |
|---|---|
| Task tool | Mk1 tasks (flags) and the My Tasks page |
| Tag "ai do it" | The "AI do it" switch |
| Tag "ai", robot emoji in the name | The AI badge from `via` |
| Statuses To do, Working, Review, Changes, Waiting, Done | `open`, `in_progress`, `review`, `in_progress`, `blocked`, `resolved` |
| "What I need from you" comment line | The `needs_from_you` field, shown on the row |
| Link block at the top of the description | The document link on the task |
| Library folder, owner edits only | A controlled space; AIs draft, an admin activates |
| LIVE tab, DRAFT tab, Change log tab | Active revision, draft revision, revision history |
| Working Files, a folder per area | A shared space per area with write grants, plus personal spaces |
| AI log document | Task comments and events with `via` |
| Three installed skills | The same three, in the plugin, pointing at document codes |
| The line in each person's Claude settings | The connector's server instructions |
| Task board in a Google Sheet when there is no task tool | Not needed |

## 9. Build order

Six plans. Each ships on its own.

1. **Tasks** (Mk1). Columns, `review`, the four visibility levels on every surface, hand back, title edit,
   filters, My Tasks. `via` columns land empty. Useful before any AI connects.
2. **Support for agents that watch and follow up** (Mk1, then labmanager-mcp over stdio). The `tasks_only`
   agent kind and the Task tools switch, source fields with the idempotent key, suggestions with Accept and
   Dismiss, check-ins with both limits and the new Slack buttons, group membership logging, the tools for them.
   Proven with a scripted stand-in that files the same suggestion twice and checks in, not with a live agent.
3. **Identity** (Mk1). `access_level` and the workspace gate with the frontend trim; `ai_connections`, the
   `mk1p.` credential, the route lists, the settings pages, the approve page and the grant exchange; `via` stamping.
4. **Connector** (labmanager-mcp). Hosted mode with personal tokens first, then the sign-in flow; the task tools;
   hosting and deploy. Wes's Codex and Forrest's Claude Code connect here.
5. **Documents** (Mk1, then connector tools). Write grants, personal spaces, controlled spaces, read by code,
   transfer on leaving.
6. **Plugin and Library.** The plugin repo, the Library documents, the team guide, a practice run with two people.

Order: 1, then 2. Plan 2 moved ahead of identity because group agents ride what already runs (agent keys,
groups, the stdio connector), so a leadership watcher can work before any sign-in or hosting exists.
Then 3, then 4. Plan 5 can run beside 4 once 3 is in. Plan 6 is last.

**Outside these plans: the watcher itself.** Once plan 2 is live, someone stands up the first watcher on the
leadership Slack channel: its runtime, its Slack access, its instructions, and who answers for it. That is not
designed here (section 2) and nobody is named for it yet (section 11).

## 10. Left to the builder

- Exact route templates on the WORKSPACE and PERSONAL lists, read from `app.routes`.
- Whether the task anchor default deny lives in the core clause or behind the entity seams.
- How the connection is carried from the gate to the event writer.
- Column types and index choices; whether `ai_last_at` is stored or computed.
- The sign-in server's storage backend and key handling, after the spike in section 5.2.
- The My Tasks layout and the approve page, through a UX pass.
- Whether tools a connection cannot use are hidden or refuse (hidden is the default here).

## 11. Needs the Handler

**Already decided by the Handler**

- Open it to the whole team. Private tasks for a person and their AI. A connector for Claude and OpenAI agents.
- Some users must not see lab or customer data, so there is a workspace login.
- Approach B: a separate connector service beside Mk1.
- Three kinds of AI: a person's own, a group's watcher, a follow-up agent.
- Tasks an agent picks out arrive as suggestions a person accepts.

**Calls that need a yes: people and their AIs**

1. **Section 5.2:** the `fastmcp` OAuth Proxy behind a spike, knowing it corrects what I said when B was picked.
2. **Sign-off, a prod change:** the new `review` status appears in status pickers lab staff use today.
3. Admins do not see private tasks or personal spaces in the app. Neither does Jarvis, which narrows the
   2026-11-02 ruling that Jarvis can read every flag.
4. Tasks a personal AI creates default to private, and a private task can never be tied to a sample, order or
   worksheet.
5. A workspace login gets Tasks and Documents only. Boards are left out for now, and existing document spaces
   stay hidden from it until one is marked `everyone`.
6. A person's AI never holds admin powers, even an admin's, and cannot share a private task.

**Calls that need a yes: groups and agents (section 6.8)**

7. An admin who is not in a group does not see that group's tasks. This differs from boards and document
   spaces. An admin can still join a group; joining is logged and shown.
8. A watcher's key is `tasks_only`: no lab, customer or document access. Task tools reaches only group tasks
   in the agent's own groups.
9. Who may change a task's status does not loosen. A follow-up agent checks in; the person's answer makes the
   change as that person.
10. An agent reaches a person in Slack two ways only: a suggestion, and one check-in message per working day.
    Agent comments send no DM.
11. A suggestion never touches a lab item. A lab watcher names the sample in text; linking it after accepting
    makes the task an ordinary lab flag.
12. The numbers: one check-in per task per three working days; a suggestion expires after 14 days.

**Needs the Handler's input**

13. **Who stands up the first watcher,** on what, and who answers for it. Hermes on the bot host reads Slack
    today and is the candidate.
14. **Signal:** whether a leadership Signal channel may be read by an agent at all, given what linking a device
    exposes. Slack first is the proposal.
15. **Which plans** the team is on for Claude (Team or Enterprise with an Owner, or individual) and for ChatGPT.
    This sets the rollout steps, not the design.
16. **A team rule on AI vendors:** which plans may be connected, and whether chat training must be off.
17. **The connector's hostname.**

## 12. Review record

A builder check (fresh reviewer, read the doc and the code at `0c78a955`, 2026-12-05) raised five questions and
two wrong statements. All seven are folded in: private tasks and lab items (6.4), machine agents and visibility
(6.1, 6.4), an admin's AI (6.1, 6.3), mentions (6.4), existing `company` spaces (6.2, 6.5), the readers that skip
the visibility predicate (4, 6.4) and the second open-status list (4, 6.4).

Section 6.8 and the changes that follow from it (goals 7 and 8, the `group` level, the build order) were added
on 2026-12-30. A second builder check the same day (fresh reviewer, read the new parts against the code) raised
seven questions, three wrong statements and four contradictions. All are folded in: what Task tools reaches,
status rights staying as they are, lab items and suggestions, outsiders and widening on group tasks, who is told
about an unassigned suggestion, the per-person check-in limit and silent agent comments, the `tasks_only` agent
kind, the digest's real content, deactivated groups, the scope of `source_key`, the live-update audience, the
visibility column's four values, and the pilot moving out of plan 2.
