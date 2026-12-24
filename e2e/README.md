# Browser tests (Playwright)

How to run them, the projects and the environment variables: see the "Tests" part of [../README.md](../README.md).
`desktop`, `tablet` and `preview` run against the in-browser mock and change nothing outside the browser. The `live`
project (`e2e/live/*.live.spec.ts`, only with `E2E_LIVE=1`) talks to a real backend.

## Live specs that change data

Run a live spec only against a throw-away organization (the seeded DEMO one on a local backend), never against data
anybody needs.

### `live/planning.live.spec.ts` — leaves changes behind

| What | Left as | Undone? |
|---|---|---|
| Sign-ins of the Org Admin (and the manager, if given) | sessions and sign-in audit entries | no |
| Two still-planned visits of a running weekly plan, reassigned | REASSIGNED, a follow-up item on the receiver's weekly plan, carry-forward records | no |
| A weekly plan for the receiver, when none exists (`ensureReceiverWeek`, `POST /admin/plans`) | DRAFT | no |
| Approval rule `e2e_move_approval` on entity `carry_forward` (created, changed, published) | all its versions, DEACTIVATED (rules cannot be deleted) | deactivated only |
| The approval request of the second move | APPROVED by the admin | no |
| A PLANNED_MOVE exception | ACTIONED | no |
| Audit entries for all of the above | kept | no |

Its `finally` only deactivates the rule and rejects a request that is still waiting. Running it twice moves two more
visits each time and needs two more still-planned visits in a running week.
