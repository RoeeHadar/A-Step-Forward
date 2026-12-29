import { mergeConfig } from 'vitest/config';
import base from './vitest.config';

/** Tests that call the real model. Kept out of `pnpm test`; see src/evals/tutor. */
const config = mergeConfig(base, {});
config.test = {
  ...config.test,
  include: ['src/**/*.live.ts'],
  testTimeout: 5 * 60 * 60 * 1000,
  retry: 0,
};
export default config;
