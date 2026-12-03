import { availableParallelism } from 'node:os';
import { defineConfig, devices, type PlaywrightTestOptions, type PlaywrightWorkerOptions, type Project } from '@playwright/test';
import { BROWSER_KEYS, type BrowserKey } from './src/support/accounts';
import { environment } from './src/support/environment';
import type { SuiteOptions } from './src/support/fixtures';

const OUTPUT_ROOT = '../../dist/.playwright/apps/cyberrangecz-platform-e2e';

const WORKER_CPU_SHARE = 0.25;
const MINIMUM_WORKERS = 2;

/** Parallel workers: the share of the available CPUs given to the suite, never fewer than the minimum. */
const WORKER_COUNT = Math.max(MINIMUM_WORKERS, Math.floor(availableParallelism() * WORKER_CPU_SHARE));

/**
 * Tag of a test that opens no page and calls only API clients. Only the Chromium projects run
 * such tests; the other browsers would repeat the same requests.
 */
const API_ONLY_TAG = /@api\b/;

/** Page specs that run on the deployed origin instead of the application origin. */
const DEPLOYED_ORIGIN_SPECS = /microservice\.[\w.-]*spec\.ts$/;

const DEVICES: Record<BrowserKey, Partial<PlaywrightTestOptions & PlaywrightWorkerOptions>> = {
    chromium: { ...devices['Desktop Chrome'], permissions: ['clipboard-read', 'clipboard-write', 'local-fonts'] },
    firefox: devices['Desktop Firefox'],
    webkit: devices['Desktop Safari'],
};

/**
 * Specs that create or delete sandbox definitions, or count them for paging, in run order.
 * They run one after another across every browser, because a definition one of them adds or
 * removes changes the totals and pages the others read.
 */
const SANDBOX_DEFINITION_SPECS = [
    { name: 'sandbox-definition-create', testMatch: /sandbox-definition\.create\.spec\.ts$/ },
    { name: 'sandbox-definition', testMatch: /sandbox-definition\.spec\.ts$/ },
] as const;

const SANDBOX_DEFINITION_ORDER = SANDBOX_DEFINITION_SPECS.flatMap((spec) =>
    BROWSER_KEYS.map((browser) => ({ browser, ...spec, projectName: `${browser}-${spec.name}` })),
);

const allOf = (suffix: string) => BROWSER_KEYS.map((browser) => `${browser}-${suffix}`);

/** Specs of the one serial sandbox project, run one file after another so their sandboxes never add up. */
const SERIAL_SANDBOX_SPECS = /[\\/]src[\\/](pool-actions|trainee-allocation)[\\/].*\.spec\.ts$/;

/**
 * Title of the sandbox maintenance test that reads a ready sandbox of the shared pool, which only
 * the chains allocate. It runs in its own project after the chains, not with the other
 * maintenance tests.
 */
const SHARED_POOL_READ_TEST = /every stage of a request with a pending stop shows the Stop pending line/;

/** The browser's sandbox definition projects, chained in one run order across all browsers. */
function sandboxDefinitionProjects(browser: BrowserKey): Project<SuiteOptions>[] {
    const use = { ...DEVICES[browser], browserKey: browser };
    return SANDBOX_DEFINITION_ORDER.flatMap((step, index) =>
        step.browser === browser
            ? [
                  {
                      name: step.projectName,
                      testDir: './src/pages',
                      testMatch: step.testMatch,
                      fullyParallel: false,
                      dependencies:
                          index === 0 ? ['shared'] : [SANDBOX_DEFINITION_ORDER[index - 1]!.projectName],
                      use,
                  },
              ]
            : [],
    );
}

const lastSandboxDefinitionProject = (browser: BrowserKey) =>
    SANDBOX_DEFINITION_ORDER.filter((step) => step.browser === browser).at(-1)!.projectName;

/**
 * Projects of one browser: its page specs, its sandbox chain, the confirmation that every
 * chain left a run, the multi-trainee review, the destructive teardown that runs once every
 * review, the serial sandbox project and the shared pool read have ended, whatever their
 * results, and the trainee's logout after its pages and review. Every project of a browser other than Chromium skips the tests tagged as API only.
 */
function browserProjects(browser: BrowserKey): Project<SuiteOptions>[] {
    const use = { ...DEVICES[browser], browserKey: browser };
    const projects: Project<SuiteOptions>[] = [
        {
            name: browser,
            testDir: './src/pages',
            testIgnore: [
                ...SANDBOX_DEFINITION_SPECS.map((spec) => spec.testMatch),
                ...(environment.deployedOriginSpecs ? [] : [DEPLOYED_ORIGIN_SPECS]),
            ],
            dependencies: ['shared'],
            use,
        },
        ...sandboxDefinitionProjects(browser),
        { name: `${browser}-chain`, testDir: './src/chain', dependencies: ['shared', 'chromium-sandbox-maintenance'], use },
        {
            name: `${browser}-runs-ready`,
            testDir: './src/review',
            testMatch: /runs-ready\.setup\.ts/,
            dependencies: allOf('chain'),
            teardown: `${browser}-destructive`,
            use,
        },
        {
            name: `${browser}-review`,
            testDir: './src/review',
            testIgnore: /runs-ready\.setup\.ts/,
            dependencies: allOf('runs-ready'),
            use,
        },
        { name: `${browser}-destructive`, testDir: './src/destructive', use },
        {
            name: `${browser}-logout`,
            testDir: './src/logout',
            dependencies: [browser, `${browser}-review`, lastSandboxDefinitionProject(browser)],
            use,
        },
    ];
    return browser === 'chromium' ? projects : projects.map((project) => ({ ...project, grepInvert: API_ONLY_TAG }));
}

/**
 * The e2e suite of the platform frontend, run against the frontend at
 * https://localhost:4200 and the devel backends. Every test records video and a final screenshot;
 * the slideshow reporter chains them into one HTML player.
 *
 * Playwright starts a phase only when the previous one has ended, and a project joins the first
 * phase in which all its dependencies have ended; the cloud RAM quota holds 6 sandboxes beyond
 * the platform's own load, so the phases keep at most 6 sandboxes up:
 * 1. `auth`, then `shared` and `cloud-usage-audit`.
 * 2. The page specs, the sandbox definition projects' first step and `chromium-sandbox-maintenance`,
 *    listed before the page projects so it starts first; it is the only project that allocates
 *    in this phase (peak 4 sandboxes).
 * 3. The three `{browser}-chain` projects, one sandbox each, held until the destructive teardown.
 * 4. `{browser}-runs-ready`.
 * 5. `{browser}-review`, `chromium-sandbox-maintenance-shared-pool` and `chromium-sandbox-serial`,
 *    which runs the pool actions and trainee allocation files one after another, each removing
 *    its sandboxes before the next starts (peak 3, beside the chains' 3). Its runs-ready dependency
 *    is `chromium-runs-ready`, which places it in this phase beside the review projects; it uses
 *    no chain sandbox.
 * 6. The `{browser}-destructive` teardowns, which start once every dependent of
 *    `{browser}-runs-ready` has ended, and each `{browser}-logout`, which also waits for the
 *    last sandbox definition step.
 * The sandbox definition projects run one after another across all browsers and allocate nothing.
 */
export default defineConfig<SuiteOptions>({
    outputDir: `${OUTPUT_ROOT}/test-output`,
    globalSetup: './src/setup/session-keep-alive.ts',
    fullyParallel: true,
    workers: WORKER_COUNT,
    forbidOnly: process.env['CI'] === 'true',
    retries: 2,
    timeout: 120_000,
    expect: { timeout: 15_000 },
    reporter: [
        ['list'],
        ['html', { open: 'never', outputFolder: `${OUTPUT_ROOT}/report` }],
        ['./src/reporting/slideshow-reporter.ts', { outputFolder: `${OUTPUT_ROOT}/slideshow` }],
        ['./src/reporting/retry-warning-reporter.ts'],
        ['./src/reporting/immediate-failure-reporter.ts', { logFile: `${OUTPUT_ROOT}/failures.log` }],
        ['./src/reporting/step-report-reporter.ts', { reportFile: `${OUTPUT_ROOT}/step-failures.json` }],
    ],
    use: {
        ignoreHTTPSErrors: true,
        actionTimeout: 20_000,
        navigationTimeout: 45_000,
        video: 'on',
        screenshot: 'on',
        trace: 'on-first-retry',
    },
    projects: [
        {
            name: 'auth',
            testDir: './src/setup',
            testMatch: /auth\.setup\.ts/,
            use: DEVICES.chromium,
        },
        {
            name: 'shared',
            testDir: './src/setup',
            testMatch: /shared\.setup\.ts/,
            dependencies: ['auth'],
            use: DEVICES.chromium,
        },
        {
            name: 'chromium-sandbox-maintenance',
            testDir: './src/sandbox-maintenance',
            dependencies: ['shared', 'cloud-usage-audit'],
            grepInvert: SHARED_POOL_READ_TEST,
            fullyParallel: false,
            workers: 1,
            use: { ...DEVICES.chromium, browserKey: 'chromium' },
        },
        ...BROWSER_KEYS.flatMap(browserProjects),
        {
            name: 'cloud-usage-audit',
            testDir: './src/setup',
            testMatch: /cloud-usage\.setup\.ts/,
            dependencies: ['auth'],
            teardown: 'cloud-usage-audit-teardown',
            use: DEVICES.chromium,
        },
        {
            name: 'cloud-usage-audit-teardown',
            testDir: './src/setup',
            testMatch: /cloud-usage\.teardown\.ts/,
            use: DEVICES.chromium,
        },
        {
            name: 'chromium-sandbox-maintenance-shared-pool',
            testDir: './src/sandbox-maintenance',
            grep: SHARED_POOL_READ_TEST,
            dependencies: ['shared', ...allOf('runs-ready')],
            fullyParallel: false,
            workers: 1,
            use: { ...DEVICES.chromium, browserKey: 'chromium' },
        },
        {
            name: 'chromium-sandbox-serial',
            testDir: './src',
            testMatch: SERIAL_SANDBOX_SPECS,
            dependencies: ['shared', 'cloud-usage-audit', 'chromium-runs-ready'],
            fullyParallel: false,
            workers: 1,
            use: { ...DEVICES.chromium, browserKey: 'chromium' },
        },
    ],
});
