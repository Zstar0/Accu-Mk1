# Tasks workspace: Postgres proof and screenshots

Run on 2026-12-30 on devbox stack `tasksws` (Postgres, golden `golden-20260911-233650`), with
branch `feat/tasks-workspace` at `8d81d9e6` mounted. Health reported version 1.67.0, stack `tasksws`.
Three logins: two standard users made for the test (A and B) and the stack's admin.
Result: 55 checks, 54 passed. The one failure was the test's own wording match, see "Lab items".

## Upgrade from master's table shape

The task tables were first put back into the shape master leaves them in (the six new columns
and the `via` columns dropped, the status rule set to five statuses) with 37 existing rows kept.
Then the backend was started twice.

| Check | Boot 1 | Boot 2 |
|---|---|---|
| Healthy, startup complete, no traceback | yes | yes |
| Skipped migration statements that name a task table | 0 | 0 |
| Status rule on `flag_flags` | one rule, six statuses, `review` included | same |
| New columns (`visibility` default `team` not null, `group_id`, `ai_requested_at`, `ai_requested_by`, `needs_from_you`, `ai_last_at`) | present | present |
| Existing rows | all 37 on `team` | all 37 on `team` |

The only skipped statement on either boot is the `lims_analyses` review state rule, which master
skips in the same way.

## Review status

`POST /api/flags/{id}/status {"to_status": "review"}` answered 200.

## A private task and a second login (26 of 26)

A made a private task. For B, who was in no group:

- every list tab, the status filter and the level filter leave it out
- `GET /api/flags/{id}` answers 404, and so do comment, status, level, rename and add watcher
- search finds nothing, while A's own search finds it
- unread, activity and summary carry no trace of it
- B's open stream received nothing when A commented, moved and renamed it, while the same stream
  did receive a Lab team task made as a control

The stack's admin got 404 and an empty stream too: an admin role grants nothing on a private task.

## Groups (16 of 16)

- B, in the group, lists and opens the group's task; B gets 404 on another group's task and does
  not list A's private task; an admin outside the group gets 404.
- An admin removed B from the group while B's stream was open. From that moment B got 404 on the
  task and it left B's list. The last live update reached B 40 seconds after the removal, inside
  the 60 second limit, on a direct connection and through the dev server's proxy. The later
  comments were not delivered.
- Narrowing a task to private in one session while another session links a sample to it, 20 times:
  8 times the narrowing won and the link was refused, 12 times the link won and the narrowing was
  refused. Never a private task with a sample link, never a 500.

## Lab items (12 of 13)

- Making a task on a sample private is refused with 400 and the text "A private or group task
  can't be tied to a sample, order or worksheet. Change it to Lab team first." The test looked
  for other words, which is the one failed check. In the app the other levels are switched off
  for such a task and the hint in screenshot 05 shows.
- Making it "Everyone" is refused with "A task tied to a sample, order or worksheet is always
  visible to the lab team."
- Creating a private task on a sample, and linking a sample to a private task, are refused.
- An On Hold flag moved to `review` still holds its sample: the scheduled publish check stays
  true and Ready to Publish still parks the row. With the Ready for Publish flag in `review` the
  sample is still listed. Resolving the hold releases both, as a control.

## Not covered here

- The two nginx hops of production. The live update limit was measured directly and through the
  dev server's proxy only.
- A publish by hand. On master and on this branch an On Hold flag stops a scheduled publish and
  parks the row on Ready to Publish; neither has a hold check on the publish button itself.
- Any browser other than headless Chromium.

## Screenshots

Made-up task titles, signed in as test user A. No customer data.

| File | Shows |
|---|---|
| `01-my-tasks-waiting-on-me.png` | The Tasks page on Waiting on me, with the ask line under each title and the private and group marks |
| `02-new-task-dialog-level-picker.png` | The New task dialog with "Who can see it" |
| `02b-new-task-dialog-level-options.png` | The four levels |
| `02c-new-task-dialog-group-picked.png` | The group choice that appears for Group |
| `03-thread-review-callout.png` | A task in review: the "Needs from you" line, and the ask kept in the history |
| `04-flyout-table-long-ask.png` | The flags flyout table. Its title column is about 130 px wide at this window size, on master too, so titles and ask lines are cut short there |
| `05-sample-task-thread-laptop-height.png` | A task on a sample at 1366 x 768: the level stays Lab team, with the hint |
