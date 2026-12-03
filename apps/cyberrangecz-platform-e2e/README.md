# cyberrangecz-platform-e2e

Playwright e2e suite of the platform frontend. It drives the app at `https://localhost:4200`
against the backends named by the `E2E_*` variables below, in Chromium, Firefox and WebKit. Specs
assert state and components only. No origin of the deployed platform is written into this
directory; every origin, API root and sign-in setting is read from environment variables.

## What it covers

The suite runs as Playwright projects chained by dependencies. Project names are used with
`--project` (see Commands).

| Stage | Projects | Source | What it does |
|---|---|---|---|
| setup | `auth` | `src/setup/` | Signs every account in and saves its storage state. |
| setup | `shared` | `src/setup/` | Creates the shared training definition (from `src/resources/shared-training.yaml`), the sandbox definition, the pool and the instance. |
| pages | `chromium`, `firefox`, `webkit` | `src/pages/<area>/` | Every page of the app, grouped into the areas common, sandbox-definition, pool, training-definition, training-instance and user-and-group: inputs, validation, tables (sort, filter, paging), dialogs and role guards. |
| chain | `<browser>-chain` | `src/chain/` | Starts after the trainee allocation project has ended. One trainee per browser allocates a sandbox and plays the shared training to a finished run, the variant-answer level included. |
| pool actions | `chromium-sandbox-serial` | `src/pool-actions/` | Chromium only, a file of the serial sandbox project that runs beside the review, after the trainee allocation file or before it. In a pool of its own, the sandbox organiser allocates, locks, unlocks and deletes sandboxes through each confirmation, then deletes the pool. |
| cloud usage audit | `cloud-usage-audit`, `cloud-usage-audit-teardown` | `src/setup/cloud-usage.*.ts` | Set up before the sandbox maintenance and trainee allocation projects only (it needs no sandbox, so it runs at the start): records the cloud usage no sandbox accounts for (the cloud project's usage less every pool's estimated usage) in `.state/cloud-usage-baseline.json`. Its teardown runs once the projects after it have ended, the chains, the pool actions and the shared pool project included, and expects that usage back within 10 minutes. The tolerance per resource is `0.0005 × limit` for every estimated pool, plus 0.1 of RAM for every virtual machine the pools account for; a pool whose estimate is missing counts as none. |
| sandbox maintenance | `chromium-sandbox-maintenance` | `src/sandbox-maintenance/` | Chromium only, starts first of the sandbox projects (after `shared` and the cloud usage audit), one worker, one test at a time, against real builds on the shared sandbox definition. One serial chain owns a pool of 4 and walks it from empty through allocation, the pool detail's Delete menu and Cancel all allocations to the cleanup of its last sandbox, the pool overview's Delete of the emptied pool and the cloud RAM's return to its level before the chain; every step that needs a sandbox in a given build state checks that state first and fails naming the state it found. Each other test owns a pool of its own: Cancel all allocations as a training organiser, the Cancel build row action with the Stop pending marker and a forced pool deletion of building units. |
| sandbox maintenance, shared pool | `chromium-sandbox-maintenance-shared-pool` | `src/sandbox-maintenance/` | Chromium only, starts after the three chain projects have ended, one worker. It holds the one test of the Stop pending spec that checks the Stop pending line of every stage read-only on a ready sandbox's request of the shared pool, which only the chains allocate, its stage answers stubbed. The test is picked out by its title (`SHARED_POOL_READ_TEST` in `playwright.config.ts`): this project selects it with `grep`, the maintenance project skips it with `grepInvert`. It allocates no sandbox. |
| trainee allocation | `chromium-sandbox-serial` | `src/trainee-allocation/` | Chromium only, files of the serial sandbox project (one file at a time, with the pool actions file, beside the review). The run file removes its 4 pools and their sandboxes in its `afterAll`. The training organiser checks the runtime setting and the access token of a not managed instance (the Managed toggle itself is covered by the instance create and edit specs); the Chromium page trainee allocates its own sandbox by entering access tokens, is blocked from a second one, sees the sandbox organiser's Delete Unlocked on that pool skip it while removing the organiser's own sandbox, removes it, finishes a run and enters a managed and an ended instance. |
| review | `<browser>-runs-ready`, `<browser>-review` | `src/review/` | `runs-ready` (`runs-ready.setup.ts`) waits until all three chains left a run. The review then has the organiser go through the three runs: results, runs, cheating detection, pool and sandbox pages, topology, console. It checks the exact score of every level, assessment included, worked out from the shared training and the training service's scoring rules. On the analysis dashboard it also checks the local event cache (the first visit fetches every event, a reload resumes from the cached events, rapid reloads leave it working) and that rich tooltips clamp a long trainee name and answer within their surface; the long texts are put into the page's own answers from the training service. |
| destructive | `<browser>-destructive` | `src/destructive/` | Deletes one run with its sandbox. Runs as the teardown of `runs-ready`, once every review has ended, whatever the review results. |
| logout | `<browser>-logout` | `src/logout/` | Each browser's trainee logs out, after that browser's pages and review have ended. |

`<browser>` is `chromium`, `firefox` or `webkit`. The wipe (`src/wipe/`) has a config of its own
and never runs as part of the suite.

## Prerequisites

- Node and npm as the frontend requires. `package.json` pins no Node version; it uses
  `@types/node` 24.
- Dependencies installed and the Playwright browsers installed (Chromium, Firefox, WebKit).
- The dev server running at `https://localhost:4200`, started separately. Neither the suite nor
  the wipe starts it. It uses a self-signed certificate, which the suite accepts.
- A wipe run before the first suite run (see Accounts).

## Commands

Run from the frontend root.

Wipe devel and prepare the accounts. Headed, a person signs in as an administrator in the window:

    npx nx run cyberrangecz-platform-e2e:wipe

Headless, signing in by itself as the administrator `user-30` (see the variables below):

    E2E_ADMIN_LOGIN=user-30 E2E_ADMIN_PASSWORD='<password>' npx nx run cyberrangecz-platform-e2e:wipe

Once `.state/credentials.json` holds that login's entry, the password variable is not needed:

    E2E_ADMIN_LOGIN=user-30 npx nx run cyberrangecz-platform-e2e:wipe

The whole suite:

    npx nx run cyberrangecz-platform-e2e:e2e

One project, or one spec, with the Playwright CLI and the suite's config. Projects a project
depends on run first, so `chromium` also runs `auth` and `shared`:

    npx playwright test -c apps/cyberrangecz-platform-e2e/playwright.config.ts --project=chromium
    npx playwright test -c apps/cyberrangecz-platform-e2e/playwright.config.ts --project=chromium src/pages/common/home.spec.ts

Project names: `auth`, `shared`, `chromium`, `firefox`, `webkit`, `chromium-sandbox-serial`,
`cloud-usage-audit`, `cloud-usage-audit-teardown`, `chromium-sandbox-maintenance`, `chromium-sandbox-maintenance-shared-pool`,
and
for each browser `<browser>-chain`, `<browser>-runs-ready`, `<browser>-review`,
`<browser>-destructive` and `<browser>-logout`.

The wipe deletes the training runs, sandboxes, training instances, training definitions, pools
and sandbox definitions on devel, and every deletable group except the kept ones
(`DEFAULT-GROUP`, `USER-AND-GROUP_ADMINISTRATOR`, `USER-AND-GROUP_USER`, `All Mighty Users`). It
then prepares the accounts and writes `.state/credentials.json`. Anything it could not remove is
listed as a leftover and fails its test.

## Environment variables

| Variable | Default | Effect |
|---|---|---|
| `E2E_APPLICATION_ORIGIN` | `https://localhost:4200` | The URL the app under test is served from. Read by the suite and the wipe. |
| `E2E_DEPLOYED_ORIGIN` | unset | The URL of the deployed frontend, on which the page specs whose file name matches `microservice.*spec.ts` run. Unset drops those specs together with the sign-in they need. |
| `E2E_ISSUER` | required | OIDC issuer URL, for example `https://<identity-provider>/realms/<realm>`. The run fails at start when it is unset. |
| `E2E_CLIENT_ID` | required | OIDC client id the suite signs in with. |
| `E2E_TRAINING_API_ROOT` | required | Root URL of the training REST API, for example `https://<host>/training/api/v1`. |
| `E2E_SANDBOX_API_ROOT` | required | Root URL of the sandbox REST API. |
| `E2E_USER_AND_GROUP_API_ROOT` | required | Root URL of the user-and-group REST API. |
| `E2E_ADMIN_LOGIN` | unset | Sign-in name of the administrator the wipe uses, such as `user-30`. Unset means a person signs in by hand in a headed browser, also under `CI`. An empty value counts as unset. |
| `E2E_ADMIN_PASSWORD` | unset | Password of that administrator. Meant for CI. Never printed or logged. An empty value counts as unset. |
| `E2E_SANDBOX_BUILD_TIMEOUT_MINUTES` | `20` | Longest wait for one sandbox build or cleanup in the sandbox maintenance and trainee allocation specs. A sandbox maintenance test may take twice as long, its pool's removal included. |
| `E2E_SESSION_KEEP_ALIVE_MINUTES` | `4` | Minutes between two refreshes of every saved account's session during a run. Keep it below the realm's SSO Session Idle. |
| `CI` | unset | Any non-empty value makes the suite config refuse `test.only`, and makes the wipe fail at once when `E2E_ADMIN_LOGIN` is set but no password is found. |

Wipe sign-in, by what is set:

- Login set and a password found: the browser runs headless and the wipe signs in itself. The
  password comes from `E2E_ADMIN_PASSWORD`, otherwise from the login's entry in
  `.state/credentials.json`.
- Login set, no password, `CI` unset: headed manual sign-in, as if the login were unset.
- Login set, no password, `CI` set: the wipe fails and the error names `E2E_ADMIN_PASSWORD`.
- Login unset: headed manual sign-in.

The first headless run needs `E2E_ADMIN_PASSWORD`. The wipe then stores that login's seed password
in `.state/credentials.json`, so later local runs need only `E2E_ADMIN_LOGIN`. If the seed
users file has no entry for the login, the wipe reports a `seed account` leftover and the headless
sign-in fails.

## Accounts

Roles are defined in `src/support/accounts.ts`. Accounts are the seed users `user-1` to `user-13`
of the platform's seed users file; their sign-in names are those dashed names, numbered in the
order of `ACCOUNT_KEYS`.

| Account | Role |
|---|---|
| `user-1` | training designer |
| `user-2` | second training designer, in the group of `user-1` |
| `user-3` | training organiser, plus the sandbox organiser role |
| `user-4` | second training organiser, in the group of `user-3`; the training instance editor's organiser picker offers only users holding that role |
| `user-5` | sandbox designer |
| `user-6` | sandbox organiser |
| `user-7` | user-and-group administrator |
| `user-8`, `user-9`, `user-10` | the trainees of Chromium, Firefox and WebKit that the page specs use |
| `user-11`, `user-12`, `user-13` | the trainees of Chromium, Firefox and WebKit that play the chain and review specs |

`user-30` is the administrator the wipe signs in with. It is not a suite account and no spec uses
it.

The wipe removes each suite account from every kept group except `DEFAULT-GROUP`, then creates
one group `e2e-<account key>` for each non-trainee account, grants it the account's role set and
adds the account to it; the second training designer joins `e2e-trainingDesigner` and the second training organiser joins `e2e-trainingOrganizer` instead of getting a group. Trainees get no group of their own and keep the roles of `DEFAULT-GROUP`.
The account key is the name in `src/support/accounts.ts`, such as `trainingDesigner`.

The wipe also reads the seed users from the user-and-group service and writes the passwords of the
thirteen suite accounts, `user-1` to `user-13` in that order, and of `E2E_ADMIN_LOGIN` when set after
them, to `.state/credentials.json`, a flat map from sign-in name to password. The `auth` project
signs each account in with it. It also signs `user-7` in on the deployed origin, when `E2E_DEPLOYED_ORIGIN` is set.

## Local state

`.state/` in the suite directory holds what the stages hand to each other. It is local only: it is
excluded from git, and its files are never printed or committed. Files and folders the code
writes are mode 600 and folders mode 700.

| Path | Written by | Holds |
|---|---|---|
| `credentials.json` | the wipe | Passwords of the suite accounts and of the wipe administrator. |
| `storage/<origin>-<account key>.json` | `auth` | Browser storage state of one account at the application origin or the deployed origin, including its tokens. |
| `shared.json` | `shared` | The shared fixture: the entities the later projects use. |
| `chain-<browser>.json` | `<browser>-chain` | The record of that browser's chain, read by its review and teardown. |
| `attempts/<project>-<spec file>.json` | specs that create removable entities | The pools each attempt of that spec file created and the attempt number, read by the reset before a retry. |
| `cloud-usage-baseline.json` | `cloud-usage-audit` | The cloud usage no sandbox accounted for before the sandbox maintenance and trainee allocation projects, read by the audit's teardown. |

## Token refresh

The identity provider's realm gives access tokens a short lifespan. When an account's saved tokens
are about to expire, the suite exchanges the saved refresh token for new ones, gives the browser
context the new set and saves it back to the account's storage state file, so every worker starts
from the newest tokens. API clients and browser contexts of one account in one worker share one
refresh. Nothing needs to be done by hand.

The suite does not need the `offline_access` scope. Its refresh tokens belong to each account's
sign-in session, which ends when it idles past the realm's SSO Session Idle, reaches SSO Session
Max, or is logged out. Two mechanisms keep the run going:

- While the run lasts, the global setup refreshes every saved account every
  `E2E_SESSION_KEEP_ALIVE_MINUTES`, so no session idles out.
- When the identity provider refuses a refresh token with `invalid_grant`, the worker takes a newer
  refresh token another worker saved, or signs the account in again in a browser of its own with
  the password from `credentials.json` and saves the new storage state over the old one.

Neither mechanism signs an account in again on its own: the keep-alive skips an ended session, and
the logout spec reads its account's refresh token without the renewal, so a session it ended stays
ended.

## Retries and infrastructure outages

The config retries a failed test twice.

- Infrastructure outage: after a failed test, a fixture of the shared `test` probes the identity
  provider's OIDC discovery URL and the three API roots from the app config. While any of them
  fails to answer (no connection, a timeout or a 5xx), it waits with exponentially growing pauses,
  5 seconds up to 5 minutes, for 30 minutes in total, then lets the retry start. A failure with
  the infrastructure answering fails as it would without the wait. Playwright cannot lengthen the
  retry count per test, so each wait uses up one retry; a test hit by outages more often than the
  retries allow stays failed. The wait is noted as an `infrastructure outage` annotation.
- Retry reset: a spec that creates removable entities records them through the `attemptLedger`
  fixture. Before a retried test, the fixture removes what earlier attempts of that spec file
  recorded, so the retry starts clean; removal is safe to repeat. Today the pool actions spec
  records its pool, the sandbox maintenance specs and the trainee run spec record theirs, and the
  chain removes its allocation only when it failed, otherwise a retry reuses it. The destructive
  spec creates nothing removable and runs without retries.

## Sandbox removal

Sandboxes are a limited cloud resource, so they are the one thing specs remove besides what a
deletion test deletes. Each sandbox maintenance test removes its pool after the test with every
sandbox in it, and the serial chain removes its pool after its last step, whatever the steps'
results: it cancels the unfinished allocations, deletes the pool with force, waits until every
cleanup has ended, then deletes the pool if it is still there; a cleanup that fails or outlasts
`E2E_SANDBOX_BUILD_TIMEOUT_MINUTES` fails the test, naming each unit left and its cleanup error.
In the trainee run spec, the organiser's sandbox beside the trainee's is removed by the Delete
Unlocked it checks, and the trainee's own sandbox by the trainee's removal and finished run.
Training instances, definitions and the trainee allocation pools stay for the wipe.

## Sandbox maintenance and trainee allocation requirements

- The cloud project needs room for 4 sandboxes for the sandbox maintenance specs, and for 3 for
  the trainee allocation specs (the trainee's own, the organiser's beside it and the managed
  instance's), besides the 3 the chains keep. The sandbox projects run in sequence: maintenance (at most 4), then trainee allocation (at most 3), then the 3 chains and the pool actions together (the 3 the chains keep plus 2 of the pool actions), then the shared pool project, which allocates none and reads a sandbox a chain kept. The suite holds at most 5 sandboxes at once, in the chains and pool actions stage. Other usage on the same cloud counts against its limits on top of that. The page, sandbox definition and review projects need none and run alongside them.
- The frontend's runtime configuration must have `enableTraineeSandboxAllocation` on and
  `enableLocalMode` off, and the training service's `single.sandbox.per.user.enabled` must be on.
- The trainee allocation run spec plays as the Chromium page trainee (`user-8`), which must own no
  sandbox when it starts; the wipe removes every sandbox.

## Output

Results go under `dist/.playwright/apps/cyberrangecz-platform-e2e/`:

- `report/`: the HTML report;
- `slideshow/index.html`: the whole run as one segmented video, each test's three browsers
  playing side by side. `slideshow/manifest.json` lists the same `segments` for agents, plus
  `visualChecks`: for each canvas view (chart, topology, visualisation), the video, the second it
  is held still from, and what it should show. Specs never assert canvas content; an agent
  reviews the videos against that list. The folder is rebuilt on every run;
- `test-output/`: raw clips, screenshots and traces. Every test records video and a final
  screenshot; a trace is recorded only for the first retry of a failed test;
- `failures.log`: every failed attempt, written when it ends: the header
  `FAILED (<status>, attempt <n>): <title>`, one `STEP FAILED (attempt <n>): <step path>: <first
  error line>` line for every failed step, then the full errors;
- `step-failures.json`: for every failed attempt that failed in a step, `{ test, attempt, status,
  steps: [{ path, message }] }`, one record per attempt, so retries stay apart;
- `wipe/`: the wipe's own report and test output.

## Merged tests and steps

A merged test replaces several one-check tests. Each old test becomes a `test.step(...)` titled
with the old test's title; related steps may nest, and `checkpoint(...)` calls sit inside them.

- Use `expect.soft` for content assertions inside a read-only battery, so one run reports every
  step that is wrong. Give a soft assertion a message (`expect.soft(value, 'what is checked')`);
  without one the report shows only the matcher.
- Give a long test `test.setTimeout(...)` or `test.slow()`; the default timeout is 120 s. Retries
  are 2, so a red merged test reruns from its first step.
- Known defects are merged like any other test: the step fails and so does the test.
- A test that opens no page and calls only API clients carries the `@api` tag (see API-only tests).
- Role-access specs (`access.spec.ts` or `*.access.spec.ts` of a page area) hold one test per role
  that visits every guarded path of the area with `expectEachRedirectedAway`; signed-out visitors
  use `expectEachSentToLogin`.
- A step that depends on stored settings or earlier edits starts from a state it sets itself
  (restores a valid value, clears storage and reloads), so a failed step does not break the next.
- After a save inside a merged test, wait for the previous popup to go away before waiting for the
  next one, so a stale notification cannot satisfy the wait.
- Cheating detections are created once per spec; a retry reuses the detection with the same
  threshold (`findDetectionByThreshold`). The four submit steps of
  `linear-instance.cheating-detection.create.spec.ts` share one started instance, since the
  backend accepts several detections on one instance.
- Destructive or navigating steps (logout, delete, leaving the page) are the last steps.

### Failure and duration records by step

- Every failed step is listed, not only the first: a soft assertion that fails inside a step is
  listed under that step, and a thrown error under the innermost `test.step` around it, as the
  titles of the enclosing steps joined by ` > `, outermost first. An error outside any step shows
  as `(outside any step)`. Example from `failures.log`:

      FAILED (failed, attempt 1): chromium > pool/pool.overview.spec.ts > pool overview > checks the whole table
        at .../pool.overview.spec.ts:20
      STEP FAILED (attempt 1): the table sorts by size > descending: Expected 3 rows, got 2
      STEP FAILED (attempt 1): the table pages > next page: locator.click: Timeout 20000ms exceeded.

- `.state/test-durations.jsonl` (written by `playwright.remote.config.ts`) keeps, besides the line
  per test `{"test", "seconds"}`, one line per passed step `{"test", "step", "seconds"}` with the
  step path as above. Only the test lines feed the time estimate; sort the step lines by
  `seconds` to find slow steps. Older files without step lines read as before.
- The deploy tool `e2e` selects by full test title, matched literally once per browser project;
  it cannot select a step. To rerun a merged test give its title (the test title in the header
  line, without the project) as `test`. Locally use `--grep` on that title with the project, for
  example `npx playwright test -c apps/cyberrangecz-platform-e2e/playwright.config.ts
  --project=chromium --grep 'checks the whole table'`. The step to look at is the path in the
  `STEP FAILED` line or `step-failures.json`; the HTML report shows the same steps in the test's
  tree. All steps of the test rerun.
- The Teams card and `e2e_status`/`e2e_logs` read the list reporter's lines and the header and
  first lines of each `failures.log` entry, so the first `STEP FAILED` lines reach the card.

## API-only tests

A test that never opens a page and calls only API clients (`apiAs`) runs once, in the Chromium
projects, not again in Firefox and WebKit. Tag it by giving its `test` or `test.describe` the tag
`@api`:

    test.describe('unknown sort', { tag: '@api' }, () => { ... });

Every project of a browser other than Chromium sets `grepInvert: /@api\b/` in
`playwright.config.ts`, so tagged tests are not listed there. A test that opens a page in any step
must not carry the tag. Tagged today: `src/pages/common/unknown-sort.spec.ts`,
`src/pages/training-definition/linear-definition.archive.spec.ts` (export, refused ZIP imports) and
`src/pages/training-definition/linear-definition.import-refusals.spec.ts` (API).

## Platform requirements

- The Keycloak client `CRCZP-Client` must list `https://localhost:4200` and
  `https://localhost:4200/login` as redirect URIs, or sign-in against a local dev server fails.
- Token lifespan needs no setting; see Token refresh.

## GitHub Actions

Store the administrator password as a repository secret and map it to `E2E_ADMIN_PASSWORD`; set
`E2E_ADMIN_LOGIN` beside it. GitHub Actions sets `CI`, so a missing password fails the wipe at
once instead of waiting for a person.

    env:
      E2E_ADMIN_LOGIN: user-30
      E2E_ADMIN_PASSWORD: ${{ secrets.E2E_ADMIN_PASSWORD }}

To run against a deployed frontend instead of a dev server, also set `E2E_APPLICATION_ORIGIN` to
its URL, for example `E2E_APPLICATION_ORIGIN=<origin>`. The microservice specs need
`E2E_DEPLOYED_ORIGIN=<origin>`.

## Known limitations

- The microservice specs run on the deployed origin, because the backends refuse the localhost
  origin (CORS). They run only when `E2E_DEPLOYED_ORIGIN` is set.

