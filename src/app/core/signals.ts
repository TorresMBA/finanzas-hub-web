import { Signal, effect, untracked } from '@angular/core';

/** Calls `react` each time a version goes up, never on the first read. Call it in an injection context. */
export function onNewVersion(version: Signal<number>, react: () => void): void {
  let seen = untracked(version);
  effect(() => {
    const now = version();
    if (now !== seen) {
      seen = now;
      untracked(react);
    }
  });
}
