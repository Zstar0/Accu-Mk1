# Order Dashboard: what needs attention

Date: 2026-12-28. Base: master `e745cfd0` (v1.66.1). Status: awaiting approval.

## Intent

The Order Dashboard is the page the lab team lands on. Today it leads with
Outstanding Orders, which lists everything open and says little about what is
urgent. It should show, at a glance, what is late or about to be late, what is
ready to go out, and what is stuck.

**Goals:** late work visible without filtering; each person can see which tests a
sample is waiting on; one click to the order or sample.

**Non-goals:** changes to Order Status, SLA rules, SLA Performance or Ready to
Publish behaviour. No database changes, no writes, no emails or notifications.

**It has failed if** the at-risk list fills with work nobody in the lab can act
on, or if it misses a late sample because the order is old.

## Layout

```
[Late] [At risk] [Ready to publish (n partial)] [On time, last 30 days vs prior 30]
[SLA AT RISK, by order, worst first   ] [NEEDS ATTENTION                     ]
[  order, customer, samples, SLA      ] [  Failed orders                     ]
[    sample, waiting on: tests        ] [  Failed scheduled publishes        ]
[                                     ] [  On hold / waiting on customer     ]
[RECENT ORDERS (newest 25)            ] [ORDERS, LAST 14 DAYS (kept)         ]
[                                     ] [NEW CUSTOMERS BY MONTH (6 months)   ]
```

Two columns on wide screens, one column on narrow ones.

## Approaches

1. **Server, every open sample. Picked by the Handler, 2026-12-28.** Finds old
   late orders and loads in one request. Counts can differ from Order Status,
   which checks the newest 200 orders only.
2. Same browser calculation as Order Status. Less work, numbers match, but old
   late orders stay hidden and every sample needs its own lookup.
3. Extend SLA Performance. Ruled out: it treats a sample as finished at its first
   COA, so partly published samples would drop off.

## At-risk rules

A parent sample is listed when all of these hold:

- it has been received, and it is still open (same candidate set as Ready to
  Publish: not published, cancelled, invalid or rejected, unless an open Ready
  flag says a publish is still owed);
- its SLA colour is red (**late**) or amber (**at risk**, using the tier's own
  amber threshold);
- it is not a test order;
- it is not parked.

**Parked** means an open On Hold flag, an open Waiting on Customer flag, or a
pending or firing scheduled publish. On Hold and Waiting on Customer samples are
listed under Needs Attention whatever their SLA colour. Scheduled samples are
finished work held on purpose, so they appear in neither place. A failed schedule
is not parked.

**Older than 30 days (Handler, 2026-12-28).** Late or at-risk samples received more
than 30 calendar days ago go in their own collapsed section, "Open more than 30
days". They are left out of the Late and At risk counts; the Late card shows how
many there are. Without this, long-open samples fill the top of the list.

**SLA target:** the Ready to Publish rule, unchanged. Tightest tier until a COA has
gone out, then the loosest, in business hours.

**Waiting on:** the sample's live lines that are not verified. When every line is
verified it reads "Ready to publish".

**Order:** late before at risk, then least time remaining. An order takes the
position of its worst sample.

## Backend

- `backend/ready_to_publish.py`: `build_ready_rows` gains `include_unready=False`.
  When true, samples with no ready reason are kept. The default leaves Ready to
  Publish exactly as it is.
- `backend/sla_at_risk.py` (new, pure): turns those rows plus the Waiting on
  Customer flags into `rows`, `old`, `parked` and `totals`.
- `GET /reports/sla-at-risk` in `backend/main.py`: signed-in users, plain `def`,
  the loaded inputs are cached for 60 seconds and shared with Ready to Publish, so
  the page adds no second load. Any publish clears them. Failure returns 503 like its siblings.

`totals`: `late`, `at_risk`, `orders`, `old`, `parked`.

## Frontend

`OrderDashboard.tsx` becomes the page shell; each section is its own component
under `src/components/dashboard/`. Every section loads and fails on its own, so one
broken source never blanks the page. Polling is every 60 seconds, except On time and New customers (30 minutes), whose
reports take seconds to build.

| Section | Source |
|---|---|
| Late, At risk, SLA At Risk list, On hold / waiting | `GET /reports/sla-at-risk` |
| Ready to publish | existing `useReadyToPublishCount` query |
| On time, last 30 days | `GET /reports/sla-performance`, `kpi.last30` and `kpi.prev30` |
| Failed scheduled publishes | `GET /reports/scheduled-publishes`, `totals.failed` |
| Failed orders, Recent orders, 14 day chart | existing explorer orders call (newest 200) |
| New customers by month | `GET /reports/customers/cohorts`, cohort sizes |

- Cards link to Ready to Publish and SLA Performance. Order rows open Order Status,
  sample rows open the sample.
- Every SLA value uses the shared `SlaBreakdownTooltip`.
- A failed source shows "Unavailable", never 0.
- The SLA list shows 25 orders with a "Show all" button and the full count.

## Calls made by the builder, open to correction

- **Recent orders** is every order, newest first, without the SLA column. That
  column is what forces a separate lookup per sample, and SLA now has its own list.
- The old today / outstanding / completed / failed strip is removed. Outstanding and
  completed only counted the newest 200 orders. Today's count moves to the 14 day
  chart.
- **New customers** counts first testing orders and leaves out launch accounts, the
  same as the re-order cohorts on Customer Insights. The current month is marked
  as partial.
- No revenue figures on this page.
- Failed orders covers the newest 200 orders, and the row says so.

## Testing

- Engine: late, amber, green, partly published, each parked reason, test orders,
  order sorting.
- Ready to Publish output is identical with `include_unready` left at its default.
- Response model declares every key the engine emits.
- Page: each section's loading, empty and failed states; click targets, including
  that an order number from the report finds its order on Order Status.
- Look at it running on an isolated stack before a PR.

## Rollback

Revert the PR. Nothing is stored.
