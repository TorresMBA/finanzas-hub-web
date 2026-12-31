import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { QUICK_OUTLET } from '../movements/movements-feed';
import { onNewVersion } from '../signals';

/** The path of the circle inside the outlet of the frame for dialogs over any page. */
export const CIRCLE_PATH = 'circulo';

/**
 * Opens the circle, the people of the open workspace, over the page on screen: Metas, Gastos compartidos and
 * Configuración all lead to the same dialog. The address stays, since it is not a place to come back to.
 */
@Injectable({ providedIn: 'root' })
export class CircleAccess {
  private readonly router = inject(Router);
  private readonly count = signal(0);

  /** Goes up each time the dialog closes: someone may have joined or left meanwhile. */
  readonly version = this.count.asReadonly();

  open(): void {
    void this.router.navigate([{ outlets: { [QUICK_OUTLET]: CIRCLE_PATH } }], { skipLocationChange: true });
  }

  close(): void {
    void this.router.navigate([{ outlets: { [QUICK_OUTLET]: null } }], { skipLocationChange: true });
  }

  /** The dialog is gone, however it was closed. */
  closed(): void {
    this.count.update((count) => count + 1);
  }
}

/** Calls `react` each time the circle closes, for the page behind to catch up. */
export function onCircleClosed(react: () => void): void {
  onNewVersion(inject(CircleAccess).version, react);
}
