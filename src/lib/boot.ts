import { startEngine } from "./engine";

/**
 * Boots the background scan engine exactly once per server process.
 *
 * Called from every API route, which is the only place the native SQLite
 * driver loads cleanly in both dev and production:
 *
 *   - `instrumentation.ts` is compiled in a webpack layer that stubs Node
 *     built-ins. It could not load the old native SQLite driver, and still
 *     cannot load the MongoDB driver, which needs `net`. Retested after the
 *     move to MongoDB; it fails the same way.
 *   - Importing it from the root layout (a server component) built, but the
 *     production webpack runtime then failed to resolve the chunk and every
 *     page render returned 500.
 *
 * The practical consequence: the engine starts on the first request that hits
 * any API route — which the dashboard makes immediately on load. Once started
 * it keeps scanning on its own timers, with or without a browser attached, so
 * email alerts continue after you close the tab. After restarting the server,
 * open the dashboard once to start it again.
 */

let started: Promise<void> | null = null;

/**
 * `next build` renders pages to check them, which would otherwise open the
 * database and start scan timers inside the build process.
 */
function isBuildPhase(): boolean {
  return process.env.NEXT_PHASE === "phase-production-build";
}

export function bootEngine(): Promise<void> {
  if (isBuildPhase()) return Promise.resolve();

  started ??= startEngine().catch((err: unknown) => {
    // Reset so the next request can retry rather than failing forever.
    started = null;
    console.error("[stock-alert] engine failed to start:", err);
  });
  return started;
}
