import { HttpClient, httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { FormField, email, form, required, submit } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Invitation, Member, WorkspaceRole } from '../../core/api/api-types';
import { CircleAccess } from '../../core/circle/circle-access';
import { errorMessage } from '../../core/errors/error-messages';
import { WORKSPACE_ROLE_LABELS, WorkspaceStore, workspaceLabel } from '../../core/workspace/workspace-store';
import { Dialog } from '../../shared/ui/dialog';
import { ErrorState } from '../../shared/ui/error-state';
import { Field } from '../../shared/ui/field';
import { Skeleton } from '../../shared/ui/skeleton';

/** What waits for a second click: it takes someone out, or cannot be undone by whoever does it. */
interface Pending {
  readonly what: 'revoke' | 'remove' | 'leave' | 'transfer';
  readonly id: string;
}

/**
 * The circle: the people of the open workspace, who can share goals and expenses (ADR-023). Whoever administers it
 * invites, changes roles and takes people out; the others see who is in and can leave. Never anyone's finances.
 */
@Component({
  selector: 'app-circle',
  imports: [Dialog, ErrorState, Field, FormField, Skeleton],
  templateUrl: './circle.html',
  styleUrl: './circle.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Circle {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly circle = inject(CircleAccess);
  protected readonly workspaces = inject(WorkspaceStore);
  private readonly feedback = viewChild<ElementRef<HTMLElement>>('feedback');

  protected readonly roleLabels = WORKSPACE_ROLE_LABELS;
  protected readonly workspace = this.workspaces.current;
  protected readonly name = computed(() => {
    const workspace = this.workspace();
    return workspace ? workspaceLabel(workspace) : '';
  });
  protected readonly isOwner = computed(() => this.workspace()?.role === 'owner');

  private readonly base = computed(() => `/api/v1/workspaces/${this.workspace()?.id}`);
  protected readonly members = httpResource<Member[]>(() => (this.workspaces.allowsCollaboration() ? `${this.base()}/members` : undefined));
  protected readonly invitations = httpResource<Invitation[]>(() =>
    this.workspaces.allowsCollaboration() && this.workspaces.canAdminister() ? `${this.base()}/invitations` : undefined,
  );

  protected readonly failure = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  private readonly confirming = signal<Pending | null>(null);

  protected readonly inviteModel = signal<{ email: string; role: WorkspaceRole }>({ email: '', role: 'member' });
  protected readonly inviteForm = form(this.inviteModel, (path) => {
    required(path.email, { message: 'Escribe el correo de la persona.' });
    email(path.email, { message: 'El correo no es válido.' });
  });

  // The link of the invitation just created. The server answers it once and does not keep it, so it lives only here.
  protected readonly lastInvite = signal<{ email: string; link: string } | null>(null);
  protected readonly copied = signal(false);

  constructor() {
    this.destroyRef.onDestroy(() => this.circle.closed());
  }

  /** Whether the signed-in person may change this member's role or remove them. Mirrors the API's rules. */
  protected canManage(member: Member): boolean {
    const mayActOn = this.isOwner() || (this.workspaces.canAdminister() && member.role === 'member');
    return mayActOn && !member.isYou && member.role !== 'owner';
  }

  protected isConfirming(what: Pending['what'], id: string): boolean {
    const pending = this.confirming();
    return pending?.what === what && pending.id === id;
  }

  protected ask(what: Pending['what'], id: string): void {
    this.confirming.set({ what, id });
  }

  protected forget(): void {
    this.confirming.set(null);
  }

  protected invite(): void {
    void submit(this.inviteForm, () =>
      this.run(`Invitación creada para ${this.inviteModel().email}.`, async () => {
        const invitation = await firstValueFrom(this.http.post<Invitation>(`${this.base()}/invitations`, this.inviteModel()));
        this.copied.set(false);
        this.lastInvite.set(invitation.acceptLink ? { email: invitation.email, link: invitation.acceptLink } : null);
        this.inviteModel.set({ email: '', role: 'member' });
        this.inviteForm().reset();
        this.invitations.reload();
      }),
    );
  }

  /** Puts the link on the clipboard. Where the browser does not allow it, the person still selects it in the box. */
  protected async copyLink(link: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  protected revoke(invitation: Invitation): Promise<void> {
    // The link on screen may be the one being revoked.
    this.lastInvite.set(null);
    return this.run('Invitación revocada.', async () => {
      await firstValueFrom(this.http.delete(`${this.base()}/invitations/${invitation.id}`));
      this.invitations.reload();
    });
  }

  protected changeRole(member: Member, role: string): Promise<void> {
    return this.run(`${member.displayName} ahora es ${WORKSPACE_ROLE_LABELS[role as WorkspaceRole].toLowerCase()}.`, async () => {
      try {
        await firstValueFrom(this.http.patch(`${this.base()}/members/${member.userId}`, { role }));
      } finally {
        // Also after a refusal, so the selector goes back to the role the member really has.
        this.members.reload();
      }
    });
  }

  protected remove(member: Member): Promise<void> {
    return this.run(`${member.displayName} ya no está en el círculo.`, async () => {
      await firstValueFrom(this.http.delete(`${this.base()}/members/${member.userId}`));
      this.members.reload();
    });
  }

  protected transferTo(member: Member): Promise<void> {
    return this.run(`${member.displayName} es ahora el propietario.`, async () => {
      await firstValueFrom(this.http.post(`${this.base()}/ownership-transfer`, { userId: member.userId }));
      await this.workspaces.refresh();
      this.members.reload();
    });
  }

  /** Out of the circle the page behind is no longer theirs: the person goes home, to a workspace they are still in. */
  protected leave(member: Member): Promise<void> {
    return this.run(null, async () => {
      await firstValueFrom(this.http.delete(`${this.base()}/members/${member.userId}`));
      await this.workspaces.refresh();
      await this.router.navigateByUrl('/');
    });
  }

  private async run(success: string | null, action: () => Promise<void>): Promise<void> {
    this.confirming.set(null);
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
      // The list may be long: the answer to a button at its end has to come into view.
      // Not when the action led to another page: this one is gone.
      if (!this.destroyRef.destroyed) {
        afterNextRender(() => this.feedback()?.nativeElement.scrollIntoView?.({ block: 'center' }), { injector: this.injector });
      }
    }
  }
}
