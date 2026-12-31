import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { Account, Category, RecurringRule } from '../../core/api/api-types';
import { isManagedAccount } from '../../core/api/managed-accounts';
import { errorMessage } from '../../core/errors/error-messages';
import { AccountPicker, accountGroups } from '../../shared/ui/account-picker';
import { Dialog } from '../../shared/ui/dialog';
import { Field } from '../../shared/ui/field';
import { parseAmount } from '../../shared/ui/money';
import { CalendarApi, FREQUENCY_LABELS, REMINDER_OPTIONS } from './calendar-api';

/** What the dialog needs: how to classify the money, the day it opens on, and the rule when it changes one. */
export interface ScheduleFormTarget {
  readonly categories: readonly Category[];
  readonly date: string;
  readonly rule?: RecurringRule;
}

const REQUIRED = { kind: 'required', message: 'Este dato es necesario.' };

/**
 * Schedules an income or an expense for a day: once or every so often. It becomes a movement on its
 * date, by itself or when the person confirms it. It also changes a rule: what it registered stays as it was.
 */
@Component({
  selector: 'app-schedule-form',
  imports: [AccountPicker, Dialog, Field, FormField],
  template: `
    <app-dialog [title]="rule() ? 'Editar programado' : 'Programar movimiento'" (closed)="closed.emit()">
      <form class="form-stack" (submit)="$event.preventDefault(); save()" novalidate>
        @if (failure(); as text) {
          <div class="alert" role="alert">{{ text }}</div>
        }
        @if (rule()) {
          <p class="form-note">Lo que ya se registró no cambia. Lo demás se aplica a las fechas que siguen, y también a las vencidas que no hayas registrado.</p>
        } @else {
          <div class="segmented segmented--block" role="group" aria-label="Tipo de movimiento">
            <button type="button" [attr.aria-pressed]="model().type === 'expense'" (click)="setType('expense')">Gasto</button>
            <button type="button" [attr.aria-pressed]="model().type === 'income'" (click)="setType('income')">Ingreso</button>
          </div>
        }
        <app-field label="Descripción" [state]="scheduleForm.description()">
          <input class="input" type="text" placeholder="ej. Alquiler" [formField]="scheduleForm.description" />
        </app-field>
        <div class="form-pair">
          <app-field [label]="'Monto' + (currency() ? ' (' + currency() + ')' : '')" [state]="scheduleForm.amount()">
            <input class="input" type="text" inputmode="decimal" placeholder="0.00" [formField]="scheduleForm.amount" />
          </app-field>
          <app-field [label]="rule()?.nextDate ? 'Próxima fecha' : 'Fecha'" [state]="scheduleForm.date()">
            <input class="input" type="date" [formField]="scheduleForm.date" />
          </app-field>
        </div>
        <app-field label="Cuenta" [state]="scheduleForm.accountId()">
          <app-account-picker label="Cuenta" [groups]="accountGroups()" [formField]="scheduleForm.accountId" />
        </app-field>
        <app-field label="Categoría" [state]="scheduleForm.categoryId()">
          <select class="input" [formField]="scheduleForm.categoryId">
            <option value="">Elige una categoría</option>
            @for (option of categoryOptions(); track option.id) {
              <option [value]="option.id">{{ option.label }}</option>
            }
          </select>
        </app-field>
        <div class="form-pair">
          <app-field label="Se repite">
            <select class="input" [formField]="scheduleForm.frequency">
              @for (option of frequencies; track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </app-field>
          <app-field label="Recordatorio">
            <select class="input" [formField]="scheduleForm.reminder">
              @for (option of reminders; track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </app-field>
        </div>
        @if (model().frequency === 'semiMonthly') {
          <p class="form-note">Cae el 15 y el último día de cada mes, desde la fecha que elijas.</p>
        }
        <label class="form-check">
          <input type="checkbox" [formField]="scheduleForm.automatic" />
          <span>Registrarlo solo en su fecha. Sin marcar, espera a que lo confirmes, por si el monto cambia.</span>
        </label>
        <div class="form-actions">
          <button class="button" type="button" (click)="closed.emit()">Cancelar</button>
          <button class="button button--primary" type="submit" [disabled]="busy()">{{ busy() ? 'Guardando…' : rule() ? 'Guardar cambios' : 'Programar' }}</button>
        </div>
      </form>
    </app-dialog>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScheduleForm {
  private readonly api = inject(CalendarApi);

  readonly target = input.required<ScheduleFormTarget>();
  /** The person's accounts, bound live: a balance that changes while the dialog is open shows here. */
  readonly accounts = input.required<readonly Account[]>();

  /** Emits the message to show once the movement is scheduled. */
  readonly saved = output<string>();
  readonly closed = output<void>();

  protected readonly reminders = REMINDER_OPTIONS;
  protected readonly frequencies = (['once', 'weekly', 'semiMonthly', 'monthly', 'yearly'] as const).map((value) => ({ value, label: FREQUENCY_LABELS[value] }));

  protected readonly rule = computed(() => this.target().rule ?? null);

  protected readonly model = linkedSignal(() => this.termsOf(this.rule()) ?? ({
    type: 'expense' as 'expense' | 'income',
    description: '',
    amount: '',
    date: this.target().date,
    // Not tracked: balances arriving while the dialog is open must not clear what was typed.
    accountId: untracked(() => (this.usable().length === 1 ? this.usable()[0].id : '')),
    categoryId: '',
    frequency: 'monthly' as RecurringRule['frequency'],
    reminder: '1',
    automatic: true,
  }));
  protected readonly scheduleForm = form(this.model, (path) => {
    validate(path.description, ({ value }) => (value().trim() ? undefined : REQUIRED));
    validate(path.amount, ({ value }) => ((parseAmount(value()) ?? 0) > 0 ? undefined : { kind: 'amount', message: 'Un monto mayor que cero, con hasta dos decimales.' }));
    validate(path.date, ({ value }) => (value() ? undefined : REQUIRED));
    validate(path.accountId, ({ value }) => (value() ? undefined : REQUIRED));
    validate(path.categoryId, ({ value }) => (value() ? undefined : REQUIRED));
  });

  /** Where the money can come from or go to: the fund of a goal or an investment moves only from its own section. */
  protected readonly usable = computed(() => this.accounts().filter((account) => !isManagedAccount(account.type)));
  protected readonly accountGroups = computed(() => accountGroups(this.usable()));

  protected readonly currency = computed(() => this.usable().find((account) => account.id === this.model().accountId)?.currency ?? '');

  /** The categories of the chosen kind, each followed by its subcategories. */
  protected readonly categoryOptions = computed(() =>
    this.target()
      .categories.filter((category) => category.kind === this.model().type && !category.isArchived)
      .flatMap((category) => [
        { id: category.id, label: category.name },
        ...category.subcategories.filter((subcategory) => !subcategory.isArchived).map((subcategory) => ({ id: subcategory.id, label: `${category.name} / ${subcategory.name}` })),
      ]),
  );

  protected readonly failure = signal<string | null>(null);
  protected readonly busy = signal(false);

  /** What a rule says now, with its next date; that of one with none ahead, as a paused one, is its first. */
  private termsOf(rule: RecurringRule | null) {
    return (
      rule && {
        type: rule.type,
        description: rule.description,
        amount: Number(rule.amount).toFixed(2),
        date: rule.nextDate ?? rule.startsOn,
        accountId: rule.accountId,
        categoryId: rule.categoryId,
        frequency: rule.frequency,
        reminder: rule.reminderDaysBefore === null ? '' : String(rule.reminderDaysBefore),
        automatic: rule.postingMode === 'automatic',
      }
    );
  }

  protected setType(type: 'expense' | 'income'): void {
    // A category of the other kind no longer applies.
    this.model.update((model) => ({ ...model, type, categoryId: '' }));
  }

  protected save(): void {
    void submit(this.scheduleForm, async () => {
      this.busy.set(true);
      this.failure.set(null);
      try {
        const model = this.model();
        const terms = {
          accountId: model.accountId,
          categoryId: model.categoryId,
          amount: parseAmount(model.amount) ?? 0,
          description: model.description.trim(),
          frequency: model.frequency,
          postingMode: model.automatic ? ('automatic' as const) : ('confirm' as const),
          reminderDaysBefore: model.reminder === '' ? null : Number(model.reminder),
        };
        const current = this.rule();
        if (current) {
          // Dates nobody touched are not sent: a rule of the 31st whose next date is the 28th goes on being of the 31st.
          const moved = model.frequency !== current.frequency || model.date !== this.termsOf(current)?.date;
          const edited = await this.api.edit(current.id, {
            ...terms,
            startsOn: moved ? model.date : null,
            endsOn: current.frequency === 'once' ? null : current.endsOn,
          });
          this.saved.emit(`«${edited.description}» actualizado.`);
          return;
        }

        const rule = await this.api.create({ ...terms, type: model.type, startsOn: model.date });
        this.saved.emit(`«${rule.description}» programado: ${FREQUENCY_LABELS[rule.frequency].toLowerCase()}.`);
      } catch (error) {
        this.failure.set(errorMessage(error));
      } finally {
        this.busy.set(false);
      }
    });
  }
}
