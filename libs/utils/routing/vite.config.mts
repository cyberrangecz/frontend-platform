/// <reference types='vitest' />
import { defineConfig } from 'vite';
import angular from '@analogjs/vite-plugin-angular';
import { nxViteTsPaths } from '@nx/vite/plugins/nx-tsconfig-paths.plugin';
import { createTestConfig } from '../../../vitest.shared';

export default defineConfig(() => ({
    root: import.meta.dirname,
    cacheDir: '../../../node_modules/.vite/libs/utils/routing',
    plugins: [angular(), nxViteTsPaths()],
    test: createTestConfig('../../../coverage/libs/utils/routing'),
}));
