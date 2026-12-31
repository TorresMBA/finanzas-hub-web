import { HttpClient, httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormField, form, maxLength, required, submit } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Workspace, WorkspaceDeletion, WorkspaceKind } from '../../core/api/api-types';
import { CircleAccess, onCircleClosed } from '../../core/circle/circle-access';
import { errorMessage, messageForCode } from '../../core/errors/error-messages';
import { timeZonesWith } from '../../core/workspace/time-zones';
import { SessionStore } from '../../core/auth/session-store';
import { WORKSPACE_KIND_LABELS, WORKSPACE_ROLE_LABELS, WorkspaceStore, workspaceLabel } from '../../core/workspace/workspace-store';
import { ErrorState } from '../../shared/ui/error-state';
import { Field } from '../../shared/ui/field';
import { Skeleton } from '../../shared/ui/skeleton';

/** What choosing each kind means, said before the workspace is created: the kind does not change afterwards. */
const KIND_HINTS: Readonly<Record<WorkspaceKind, string>> = {
  business: 'Empieza vacío, con sus propias cuentas, movimientos, presupuestos y categorías de negocio. Solo tú lo ves y no admite miembros.',
  other: 'Empieza vacío, con sus propias cuentas y movimientos, separados de los personales. Solo tú lo ves y no admite miembros.',
  personal: 'Para compartir con otras personas metas y gastos. No tiene cuentas propias: cada miembro ve las suyas personales.',
};

/** The person's workspaces and the open one: its name, its time zone and the way to its circle. Never anyone's finances. */
@Component({
  selector: 'app-settings-workspace',
  imports: [Field, FormField, ErrorState, Skeleton],
  templateUrl: './workspace.html',
  styleUrl: './panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsWorkspace {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  protected readonly workspaces = inject(WorkspaceStore);
  private readonly session = inject(SessionStore);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly feedback = viewChild<ElementRef<HTMLElement>>('feedback');
  protected readonly label = workspaceLabel;

  protected readonly circle = inject(CircleAccess);
  protected readonly roleLabels = WORKSPACE_ROLE_LABELS;
  protected readonly workspace = this.workspaces.current;
  protected readonly isOwner = computed(() => this.workspace()?.role === 'owner');
  protected readonly timeZones = computed(() => timeZonesWith(this.workspace()?.timeZone));

  private readonly base = computed(() => `/api/v1/workspaces/${this.workspace()?.id}`);
  /** Whether the owner can delete the open workspace now (ADR-024). The personal one never goes, so it is not asked. */
  protected readonly deletion = httpResource<WorkspaceDeletion>(() =>
    this.workspace() && this.isOwner() && !this.workspace()!.isPersonal ? `${this.base()}/deletion` : undefined,
  );
  protected readonly deletionReason = computed(() => {
    const reason = this.deletion.value()?.reason;
    return reason ? messageForCode(reason) : null;
  });
  protected readonly confirmingDelete = signal(false);

  protected readonly failure = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly detailsModel = signal({ name: '', timeZone: '' });
  protected readonly detailsForm = form(this.detailsModel, (path) => {
    required(path.name, { message: 'Escribe un nombre.' });
    maxLength(path.name, 80, { message: 'Máximo 80 caracteres.' });
    required(path.timeZone);
  });

  /** The workspace the person is being asked to confirm they want to leave. */
  protected readonly leaving = signal<string | null>(null);

  protected readonly kindLabels = WORKSPACE_KIND_LABELS;
  protected readonly kinds: readonly WorkspaceKind[] = ['business', 'other', 'personal'];
  protected readonly newWorkspaceModel = signal({ name: '', kind: 'business' as WorkspaceKind });
  protected readonly newWorkspaceForm = form(this.newWorkspaceModel, (path) => {
    required(path.name, { message: 'Escribe un nombre.' });
    maxLength(path.name, 80, { message: 'Máximo 80 caracteres.' });
  });
  protected readonly kindHint = computed(() => KIND_HINTS[this.newWorkspaceModel().kind]);

  constructor() {
    // Someone may have joined or left: how many there are, and whether the workspace can be deleted, depend on it.
    onCircleClosed(() => {
      void this.workspaces.refresh();
      this.deletion.reload();
    });

    // The form follows the selected workspace: switching it in the top bar reloads these fields. Loading the same
    // one again does not, or it would throw away what was being typed.
    const details = computed(() => ({ id: this.workspace()?.id, name: this.workspace()?.name ?? '', timeZone: this.workspace()?.timeZone ?? '' }), {
      equal: (a, b) => a.id === b.id && a.name === b.name && a.timeZone === b.timeZone,
    });
    effect(() => {
      const { name, timeZone } = details();
      untracked(() => this.detailsModel.set({ name, timeZone }));
    });
  }

  protected saveDetails(): void {
    void submit(this.detailsForm, () => this.run('Espacio guardado.', () => this.workspaces.update(this.detailsModel().name.trim(), this.detailsModel().timeZone)));
  }

  /** Shows another of the person's workspaces. What is on screen belongs to this one, so it starts from the home page. */
  protected async open(workspace: Workspace): Promise<void> {
    this.workspaces.select(workspace.id);
    await this.router.navigateByUrl(this.workspaces.needsOnboarding() ? '/onboarding' : '/');
  }

  /** Leaves a workspace the person was invited to, whichever is on screen. Their own money in it stays theirs, out of reach until they are invited back. */
  protected leaveWorkspace(workspace: Workspace): Promise<void> {
    const me = this.session.user()?.id;
    return this.run(`Saliste de «${workspaceLabel(workspace)}».`, async () => {
      await firstValueFrom(this.http.delete(`/api/v1/workspaces/${workspace.id}/members/${me}`));
      this.leaving.set(null);
      await this.workspaces.refresh();
    });
  }

  /** Deletes the open workspace and goes back to the personal one, where the person's own finances are. */
  protected deleteWorkspace(workspace: Workspace): Promise<void> {
    this.confirmingDelete.set(false);
    return this.run(`«${workspaceLabel(workspace)}» eliminado.`, async () => {
      await firstValueFrom(this.http.delete(`/api/v1/workspaces/${workspace.id}`));
      await this.workspaces.refresh();
      const personal = this.workspaces.personal();
      if (personal) {
        this.workspaces.select(personal.id);
      }

      await this.router.navigateByUrl('/');
    });
  }

  protected createWorkspace(): void {
    void submit(this.newWorkspaceForm, () =>
      this.run(null, async () => {
        await this.workspaces.create(this.newWorkspaceModel().name.trim(), this.newWorkspaceModel().kind);
        this.newWorkspaceModel.set({ name: '', kind: 'business' });
        await this.router.navigateByUrl('/onboarding');
      }),
    );
  }

  private async run(success: string | null, action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.failure.set(null);
    this.notice.set(null);
    try {
      await action();
      this.notice.set(success);
    } catch (error) {
      this.failure.set(errorMessage(error));
    } finally {
      this.busy.set(false);
      // The page is long: the answer to a button at its end has to come into view.
      // Not when the action led to another page: this one is gone.
      if (!this.destroyRef.destroyed) {
        afterNextRender(() => this.feedback()?.nativeElement.scrollIntoView?.({ block: 'center' }), { injector: this.injector });
      }
    }
  }
}
