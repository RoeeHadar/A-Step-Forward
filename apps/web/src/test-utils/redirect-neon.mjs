/** Test-only: sends the Neon HTTP driver's calls to the test database instead. */
const real = globalThis.fetch;
globalThis.fetch = (url, init) =>
  new URL(url).hostname.endsWith('.test-db.invalid')
    ? real(process.env.TEST_DB_ENDPOINT, init)
    : Promise.reject(new Error(`network is off in this test: ${new URL(url).hostname}`));
