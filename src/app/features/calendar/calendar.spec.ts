import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CalendarItem, CalendarPeriod, RecurringRule } from '../../core/api/api-types';
import { SessionStore } from '../../core/auth/session-store';
import { apiErrorInterceptor } from '../../core/http/api-interceptors';
import { TODAY } from '../../core/period/period-store';
import { TEST_USER, TEST_WORKSPACE, provideSession } from '../../core/testing/signed-in';
import { WorkspaceStore } from '../../core/workspace/workspace-store';
import { Calendar } from './calendar';

const BASE = `/api/v1/workspaces/${TEST_WORKSPACE.id}`;
const CALENDAR_URL = `${BASE}/calendar?from=2026-10-01&to=2026-10-31`;

const item = (id: string, date: string, description: string, extra: Partial<CalendarItem> = {}): CalendarItem => ({
  id,
  date,
  kind: 'expense',
  status: 'confirmed',
  description,
  amount: 100,
  currency: 'PEN',
  accountName: 'BCP',
  ruleId: null,
  isRecurring: false,
  ...extra,
});
const OCTOBER: CalendarPeriod = {
  from: '2026-10-01',
  to: '2026-10-31',
  today: '2026-10-13',
  baseCurrency: 'PEN',
  incomeReceived: 4000,
  pendingIncome: 0,
  pendingExpenses: 380,
  projectedBalance: 2620,
  items: [
    item('op:1', '2026-10-05', 'Wong'),
    item('rule:r1:2026-10-10', '2026-10-10', 'Seguro', { status: 'pending', ruleId: 'r1', amount: 80 }),
    item('op:2', '2026-10-13', 'Sueldo', { kind: 'income', amount: 4000 }),
    item('rule:r2:2026-10-20', '2026-10-20', 'Alquiler', { status: 'scheduled', ruleId: 'r2', amount: 300, isRecurring: true }),
  ],
  missingRates: [],
};

const ACCOUNTS = [{ id: 'a-bcp', name: 'BCP', type: 'bank', currency: 'PEN', balance: 100, isArchived: false }];

describe('Calendar', () => {
  let fixture: ComponentFixture<Calendar>;
  let element: HTMLElement;
  let http: HttpTestingController;

  async function create(user = TEST_USER): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideSession(user),
        { provide: TODAY, useValue: () => new Date(2026, 9, 13) },
      ],
    });
    await TestBed.inject(SessionStore).ensureLoaded();
    await TestBed.inject(WorkspaceStore).ensureLoaded();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Calendar);
    element = fixture.nativeElement;
    TestBed.tick();
  }

  afterEach(() => http.verify());

  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  }

  async function load(rules: RecurringRule[] = []): Promise<void> {
    http.expectOne(CALENDAR_URL).flush(OCTOBER);
    http.expectOne(`${BASE}/recurring-rules`).flush(rules);
    http.expectOne(`${BASE}/accounts`).flush(rules.length ? ACCOUNTS : []);
    http.expectOne(`${BASE}/categories`).flush([]);
    await fixture.whenStable();
  }

  const texts = (selector: string) => Array.from(element.querySelectorAll(selector)).map((node) => node.textContent?.replace(/\s+/g, ' ').trim());

  it('lays the month out from Monday, opens on today and registers a date that was waiting', async () => {
    await create();
    await load();

    // October 2026 starts on a Thursday: three empty cells before the 1st.
    const firstWeek = Array.from(element.querySelector('.week')!.children);
    expect(firstWeek.map((cell) => cell.classList.contains('day--empty'))).toEqual([true, true, true, false, false, false, false]);
    expect(element.querySelectorAll('.day:not(.day--empty)').length).toBe(31);
    expect(texts('#day-title')).toEqual(['Martes, 13 de octubre']);
    expect(texts('.panel:first-child .items strong:first-child')).toContain('Sueldo');
    expect(texts('.panel:last-child .items .names strong')).toEqual(['Alquiler']);

    // The 10th has a date of a rule nobody settled: it can be registered from its day.
    Array.from(element.querySelectorAll<HTMLButtonElement>('.day')).find((day) => day.querySelector('.day-number')?.textContent === '10')!.click();
    await settle();
    Array.from(element.querySelectorAll<HTMLButtonElement>('.item-actions button')).find((button) => button.textContent?.trim() === 'Registrar')!.click();
    await settle();
    http.expectOne({ method: 'POST', url: `${BASE}/recurring-rules/r1/occurrences/2026-10-10/confirm` }).flush(null);
    await settle();
    http.expectOne(CALENDAR_URL).flush(OCTOBER);
    http.expectOne(`${BASE}/recurring-rules`).flush([]);
    await fixture.whenStable();
    expect(texts('[role="status"]')).toEqual(['«Seguro» registrado.']);
  });

  it('shows when a goal and a deposit are due as dates, with nothing to register', async () => {
    await create();
    http.expectOne(CALENDAR_URL).flush({
      ...OCTOBER,
      items: [
        item('goal:g1', '2026-10-13', 'Meta: Viaje', { kind: 'goalTarget', status: 'scheduled', amount: 700, accountName: '' }),
        item('deposit:h1', '2026-10-13', 'Vence Plazo fijo', { kind: 'depositMaturity', status: 'scheduled', amount: 1004.87, accountName: 'Caja Cusco' }),
      ],
    });
    http.expectOne(`${BASE}/recurring-rules`).flush([]);
    http.expectOne(`${BASE}/accounts`).flush([]);
    http.expectOne(`${BASE}/categories`).flush([]);
    await fixture.whenStable();
    expect(texts('.panel:first-child .items .lead')).toEqual(['Fecha objetivo · falta ahorrar', 'Vence depósito · Caja Cusco']);
    expect(texts('.panel:first-child .items .tabular')).toEqual(['S/ 700.00', 'S/ 1,004.87']);
    expect(element.querySelector('.item-actions')).toBeNull();
  });

  it('changes a rule without sending the dates nobody touched, so one of the 31st goes on being of the 31st', async () => {
    const rent: RecurringRule = {
      id: 'r2', type: 'expense', description: 'Alquiler', amount: 300, currency: 'PEN', accountId: 'a-bcp', accountName: 'BCP', categoryId: 'c-home', categoryName: 'Vivienda',
      frequency: 'monthly', startsOn: '2026-08-31', endsOn: null, postingMode: 'automatic', reminderDaysBefore: null, status: 'active', pauseReason: null, nextDate: '2026-11-30', canDelete: false,
    };
    await create();
    await load([rent]);
    const button = (root: Element, name: string) => [...root.querySelectorAll('button')].find((node) => node.textContent?.trim() === name)!;
    const edit = async (change: (inputs: { amount: HTMLInputElement; date: HTMLInputElement }) => void) => {
      button(element, 'Editar').click();
      await settle();
      http.expectOne(`${BASE}/accounts`).flush(ACCOUNTS);
      await fixture.whenStable();
      const form = element.querySelector('app-schedule-form form')!;
      const inputs = { amount: form.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!, date: form.querySelector<HTMLInputElement>('input[type="date"]')! };
      expect([inputs.amount.value, inputs.date.value]).toEqual(['300.00', '2026-11-30']);
      change(inputs);
      Object.values(inputs).forEach((input) => input.dispatchEvent(new Event('input')));
      await fixture.whenStable();
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      await settle();
      return http.expectOne({ method: 'PATCH', url: `${BASE}/recurring-rules/r2` });
    };

    const same = await edit(({ amount }) => (amount.value = '350'));
    expect(same.request.body).toEqual({
      accountId: 'a-bcp', categoryId: 'c-home', amount: 350, description: 'Alquiler', frequency: 'monthly', postingMode: 'automatic', reminderDaysBefore: null, startsOn: null, endsOn: null,
    });
    // A refusal stays on the form, with what to do about it.
    same.flush({ code: 'scheduling.rule.has_overdue' }, { status: 422, statusText: 'Unprocessable' });
    await settle();
    await fixture.whenStable();
    expect(texts('app-schedule-form [role="alert"]')[0]).toContain('fechas vencidas');
    button(element, 'Cancelar').click();
    await fixture.whenStable();

    const moved = await edit(({ date }) => (date.value = '2026-11-15'));
    expect(moved.request.body.startsOn).toBe('2026-11-15');
    moved.flush(rent);
    await settle();
    http.expectOne(CALENDAR_URL).flush(OCTOBER);
    http.expectOne(`${BASE}/recurring-rules`).flush([rent]);
    await fixture.whenStable();
    expect(texts('[role="status"]')).toEqual(['«Alquiler» actualizado.']);
  });

  it('starts the week on Sunday for who chose it', async () => {
    await create({ ...TEST_USER, preferences: { ...TEST_USER.preferences, weekStart: 'sunday' } });
    await load();

    expect(texts('.weekdays span')).toEqual(['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']);
    // Four empty cells, Sunday to Wednesday, before Thursday the 1st.
    expect([...element.querySelector('.week')!.children].map((cell) => cell.classList.contains('day--empty'))).toEqual([true, true, true, true, false, false, false]);
  });
});
