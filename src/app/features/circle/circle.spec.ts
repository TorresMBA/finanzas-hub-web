import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Member, Workspace } from '../../core/api/api-types';
import { CircleAccess } from '../../core/circle/circle-access';
import { apiErrorInterceptor } from '../../core/http/api-interceptors';
import { TEST_USER, TEST_WORKSPACE, provideSession } from '../../core/testing/signed-in';
import { WorkspaceStore } from '../../core/workspace/workspace-store';
import { Circle } from './circle';

const BASE = `/api/v1/workspaces/${TEST_WORKSPACE.id}`;
const person = (userId: string, displayName: string, role: Member['role'], isYou = false): Member => ({
  userId, displayName, email: `${userId}@example.com`, role, isYou, joinedAt: '2026-10-01T00:00:00Z',
});

describe('Circle', () => {
  let fixture: ComponentFixture<Circle>;
  let element: HTMLElement;
  let http: HttpTestingController;

  async function open(workspace: Partial<Workspace>): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), provideHttpClient(withInterceptors([apiErrorInterceptor])), provideHttpClientTesting(),
        provideSession(TEST_USER, [{ ...TEST_WORKSPACE, ...workspace }]),
      ],
    });
    await TestBed.inject(WorkspaceStore).ensureLoaded();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Circle);
    element = fixture.nativeElement;
    TestBed.tick();
  }

  const buttons = () => [...element.querySelectorAll('button')].map((node) => node.textContent?.trim()).filter((text) => text && text !== 'close');
  const click = (name: string) => [...element.querySelectorAll('button')].find((node) => node.textContent?.trim() === name)!.click();

  it('lets the owner invite and take someone out after asking, but not hand over the personal workspace', async () => {
    await open({ role: 'owner', isPersonal: true });
    http.expectOne(`${BASE}/members`).flush([person(TEST_USER.id, 'Brian', 'owner', true), person('u-juan', 'Juan', 'member')]);
    http.expectOne(`${BASE}/invitations`).flush([]);
    await fixture.whenStable();
    expect(buttons()).toEqual(['Enviar invitación', 'Quitar']);

    click('Quitar');
    await fixture.whenStable();
    http.expectNone(`${BASE}/members/u-juan`);
    click('Sí, quitar');
    // He still owes something: the refusal is shown and he stays.
    http.expectOne({ method: 'DELETE', url: `${BASE}/members/u-juan` }).flush({ code: 'workspaces.member_has_pending' }, { status: 422, statusText: 'Unprocessable' });
    await fixture.whenStable();
    expect(element.querySelector('[role="alert"]')!.textContent).toContain('todavía tiene algo pendiente');
    expect(element.textContent).toContain('Juan');
  });

  it('shows a member who is in and how to leave, and tells the page behind when it closes', async () => {
    await open({ role: 'member', isPersonal: false });
    // The invitations are not even asked for: they are not a member's to see.
    http.expectOne(`${BASE}/members`).flush([person('u-ana', 'Ana', 'owner'), person(TEST_USER.id, 'Brian', 'member', true)]);
    await fixture.whenStable();
    expect(buttons()).toEqual(['Salir del círculo']);
    http.verify();

    const { version } = TestBed.inject(CircleAccess);
    const before = version();
    fixture.destroy();
    expect(version()).toBe(before + 1);
  });
});
