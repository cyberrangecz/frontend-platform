import type { Page } from '@playwright/test';

/** Sandbox access methods the deployed frontend offers; each is offered unless the runtime configuration turns it off. */
export interface SandboxAccess {
    sshConfig: boolean;
    vpn: boolean;
    guacamole: boolean;
}

/** The parts of the deployed frontend's runtime configuration the suite reads. */
export interface RuntimeConfiguration {
    enableTraineeSandboxAllocation?: boolean;
    sandboxAccess?: Partial<SandboxAccess>;
}

/** Fetches the runtime configuration the deployed frontend serves to the origin of the page. */
export async function readRuntimeConfiguration(page: Page): Promise<RuntimeConfiguration> {
    const response = await page.request.get('/assets/config.json');
    return (await response.json()) as RuntimeConfiguration;
}

/** The sandbox access methods the deployed frontend offers, with an omitted method counted as offered. */
export async function readSandboxAccess(page: Page): Promise<SandboxAccess> {
    const { sandboxAccess } = await readRuntimeConfiguration(page);
    return { sshConfig: true, vpn: true, guacamole: true, ...sandboxAccess };
}
