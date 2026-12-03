import type { Page } from '@playwright/test';

/** Sandbox access methods the deployed frontend offers; SSH config and Guacamole are offered unless the runtime configuration turns them off, VPN only when it turns VPN on. */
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

/** The sandbox access methods the deployed frontend offers, with an omitted method taking the frontend's default. */
export async function readSandboxAccess(page: Page): Promise<SandboxAccess> {
    const { sandboxAccess } = await readRuntimeConfiguration(page);
    return { sshConfig: true, vpn: false, guacamole: true, ...sandboxAccess };
}
