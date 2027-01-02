import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Account, BluecoinsConnection, BluecoinsPreview } from '../../core/api/api-types';
import { apiErrorInterceptor } from '../../core/http/api-interceptors';
import { TEST_WORKSPACE, provideSession } from '../../core/testing/signed-in';
import { WorkspaceStore } from '../../core/workspace/workspace-store';
import { Bluecoins } from './bluecoins';

const BASE = `/api/v1/workspaces/${TEST_WORKSPACE.id}`;
const URL = `${BASE}/bluecoins/connection`;

const OFF: BluecoinsConnection = {
  isAvailable: true, readerEmail: 'lector@ejemplo.test', isEnabled: false, folderId: null, code: null, isVerified: false, isStarted: false, isRequested: false,
  lastCheck: null, checkedAt: null, copyAt: null, syncedAt: null, waiting: 0, isWriting: false, lastWrite: null, writtenAt: null,
};
const VERIFIED: BluecoinsConnection = { ...OFF, isEnabled: true, folderId: 'carpeta', code: 'finanzashub-abcd2345', isVerified: true };
const STARTED: BluecoinsConnection = { ...VERIFIED, isStarted: true, lastCheck: 'synced', copyAt: '2026-12-31T10:00:00Z', syncedAt: '2026-12-31T10:05:00Z' };

const PREVIEW: BluecoinsPreview = {
  counts: { new: 0, edited: 0, voided: 0, restored: 0, matched: 0, pending: 3, missing: 0, unchanged: 0, removals: 0, needsConfirmation: false, reminders: 0 },
  accounts: [
    { externalId: '1', name: 'Banco', type: 'Bank', currency: 'PEN', isCreditCard: false, isHidden: false, accountId: null, suggestedAccountId: 'a-1', movementCount: 2 },
    { externalId: '2', name: 'Monedero', type: 'Cash', currency: 'PEN', isCreditCard: false, isHidden: false, accountId: null, suggestedAccountId: null, movementCount: 1 },
  ],
  categories: [{ externalId: '8', isIncome: false, group: 'Salidas', name: 'Menú', categoryId: null, suggestedCategoryId: null, movementCount: 3 }],
  changes: [],
  balances: [],
};

describe('Bluecoins', () => {
  let fixture: ComponentFixture<Bluecoins>;
  let element: HTMLElement;
  let http: HttpTestingController;

  const button = (text: string) =>
    [...element.querySelectorAll<HTMLButtonElement>('button:not([role=switch])')].find((item) => item.textContent?.trim().startsWith(text))!;
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
  };
  const click = async (text: string) => {
    button(text).click();
    await settle();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([apiErrorInterceptor])), provideHttpClientTesting(), provideSession()],
    });
    await TestBed.inject(WorkspaceStore).ensureLoaded();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Bluecoins);
    fixture.componentRef.setInput('accounts', [{ id: 'a-1', name: 'BCP', currency: 'PEN', type: 'bank' } as Account]);
    fixture.componentRef.setInput('categories', []);
    element = fixture.nativeElement;
    TestBed.tick();
  });

  afterEach(() => http.verify());

  it('shows nothing where the installation does not offer it', async () => {
    http.expectOne(URL).flush({ ...OFF, isAvailable: false, readerEmail: null });
    await settle();
    expect(element.textContent?.trim()).toBe('');
  });

  it('asks for nothing while it is off, and turning it on leads to showing the folder is theirs', async () => {
    http.expectOne(URL).flush(OFF);
    await settle();
    expect(element.textContent).not.toContain('lector@ejemplo.test');

    element.querySelector<HTMLButtonElement>('[role=switch]')!.click();
    await settle();
    expect(element.textContent).toContain('lector@ejemplo.test');

    const input = element.querySelector('input')!;
    input.value = 'https://drive.google.com/drive/folders/carpeta';
    input.dispatchEvent(new Event('input'));
    await settle();
    await click('Guardar carpeta');
    const connect = http.expectOne(URL);
    expect([connect.request.method, connect.request.body]).toEqual(['PUT', { folder: 'https://drive.google.com/drive/folders/carpeta' }]);
    connect.flush({ ...VERIFIED, isVerified: false });
    await settle();
    expect(element.textContent).toContain('finanzashub-abcd2345');

    await click('Ya la creé');
    http.expectOne(`${URL}/verify`).flush({ code: 'bluecoins.code_not_found' }, { status: 422, statusText: 'Unprocessable Entity' });
    await settle();
    expect(element.querySelector('[role=alert]')?.textContent).toContain('Todavía no vemos la carpeta con el código');
  });

  it('does not start until the choices are saved and the person confirms', async () => {
    http.expectOne(URL).flush(VERIFIED);
    await settle();
    await click('Ver qué traería');
    http.expectOne(`${URL}/preview`).flush(PREVIEW);
    await settle();

    // BCP is suggested, but a suggestion is not a choice: it is saved like the others.
    expect(button('Confirmar y empezar').disabled).toBe(true);
    const cash = element.querySelector<HTMLSelectElement>('[aria-label="Cuenta para Monedero"]')!;
    cash.value = 'new:cash';
    cash.dispatchEvent(new Event('change'));
    await settle();
    await click('Crear las que faltan (1)');
    await click('Guardar equivalencias');
    const save = http.expectOne(`${BASE}/bluecoins/mappings`);
    expect(save.request.body).toEqual({
      accounts: [
        { externalId: '1', accountId: 'a-1', create: null },
        { externalId: '2', accountId: null, create: { name: 'Monedero', type: 'cash', currency: 'PEN' } },
      ],
      categories: [{ externalId: '8', isIncome: false, categoryId: null, create: { name: 'Menú', group: 'Salidas' } }],
    });
    save.flush(null);
    await settle();
    http.expectOne(`${URL}/preview`).flush({
      ...PREVIEW,
      counts: { ...PREVIEW.counts, new: 3, pending: 0 },
      accounts: PREVIEW.accounts.map((account) => ({ ...account, accountId: `a-${account.externalId}` })),
      categories: PREVIEW.categories.map((category) => ({ ...category, categoryId: 'c-8' })),
    });
    await settle();

    await click('Confirmar y empezar');
    const sync = http.expectOne(`${URL}/sync`);
    expect(sync.request.body).toEqual({ matches: 'hold', confirmedRemovals: null });
    sync.flush({ ...VERIFIED, isStarted: true, isRequested: true });
    await settle();
    expect(element.querySelector('[role=status]')?.textContent).toContain('Sincronizando');
  });

  it('writes in Bluecoins only when it is turned on, and shows what goes and what cannot', async () => {
    http.expectOne(URL).flush(STARTED);
    await settle();
    const writing = () => element.querySelectorAll<HTMLButtonElement>('[role=switch]')[1];
    writing().click();
    await settle();
    http.expectOne(`${URL}/writing`).flush({ code: 'bluecoins.folder_read_only' }, { status: 422, statusText: 'Unprocessable Entity' });
    await settle();
    expect(element.querySelector('[role=alert]')?.textContent).toContain('de Lector a Editor');
    expect(writing().getAttribute('aria-checked')).toBe('false');

    writing().click();
    await settle();
    const turned = http.expectOne(`${URL}/writing`);
    expect([turned.request.method, turned.request.body]).toEqual(['PUT', { isEnabled: true }]);
    turned.flush({ ...STARTED, isWriting: true, lastWrite: 'written' });
    await settle();
    const movement = { kind: 'expense', occurredOn: '2026-12-31', amount: 12.5, currency: 'PEN' };
    http.expectOne(`${URL}/outgoing`).flush([
      { ...movement, operationId: 'o-1', description: 'Almuerzo', state: 'sent' },
      { ...movement, operationId: 'o-2', description: 'Taxi', state: 'needsCategory' },
    ]);
    http.expectOne(`${URL}/originals`).flush([{ id: 'c-1', copiedAt: '2026-12-31T10:00:00Z', savedAt: '2026-12-31T10:05:00Z' }]);
    await settle();
    expect(element.textContent).toContain('Ver lo que va a tu celular (2)');
    expect(element.textContent).toContain('Abre Bluecoins para verlo');
    expect(element.textContent).toContain('su categoría no está entre las de Bluecoins');
    expect(element.querySelector<HTMLAnchorElement>('a[download]')!.getAttribute('href')).toBe(`${URL}/originals/c-1`);
  });

  it('keeps what it shows while it asks how the synchronisation goes', async () => {
    const writing = { ...STARTED, isWriting: true };
    http.expectOne(URL).flush(writing);
    await settle();
    const item = { operationId: 'o-1', occurredOn: '2026-12-31', description: 'Mercado', amount: 20, currency: 'PEN', state: 'waiting' };
    http.expectOne(`${URL}/outgoing`).flush([item]);
    http.expectOne(`${URL}/originals`).flush([]);
    await settle();
    expect(element.textContent).toContain('Ver lo que va a tu celular (1)');

    await click('Sincronizar ahora');
    http.expectOne(`${URL}/sync`).flush({ ...writing, isRequested: true });
    await settle();
    const again = http.expectOne(`${URL}/outgoing`);
    expect(element.textContent).toContain('Ver lo que va a tu celular (1)');
    again.flush([]);
    http.expectOne(`${URL}/originals`).flush([]);
    await settle();
    expect(element.textContent).toContain('Tu celular ya tiene todo');

    // A look that finds nothing new does not ask for the lists again.
    await new Promise((resolve) => setTimeout(resolve, 3_100));
    TestBed.tick();
    http.expectOne(URL).flush({ ...writing, isRequested: true });
    await settle();
    http.expectNone(`${URL}/outgoing`);
    http.expectNone(`${URL}/originals`);
  });

  it('takes away more than usual only after accepting that number', async () => {
    http.expectOne(URL).flush({ ...STARTED, lastCheck: 'needsConfirmation' });
    await settle();
    expect(element.textContent).toContain('quitaría más movimientos de lo normal');
    await click('Revisar');
    http.expectOne(`${URL}/preview`).flush({
      ...PREVIEW,
      counts: { ...PREVIEW.counts, pending: 0, voided: 40, removals: 40, needsConfirmation: true },
      accounts: [{ ...PREVIEW.accounts[0], accountId: 'a-1' }],
      categories: [],
    });
    await settle();
    expect(button('Sincronizar').disabled).toBe(true);
    element.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    await settle();
    await click('Sincronizar');
    const sync = http.expectOne(`${URL}/sync`);
    expect(sync.request.body).toEqual({ matches: 'hold', confirmedRemovals: 40 });
    sync.flush(STARTED);
    await settle();
  });
});
