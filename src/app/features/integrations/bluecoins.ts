import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import {
  Account,
  BluecoinsAccount,
  BluecoinsCategory,
  BluecoinsChange,
  BluecoinsConnection,
  BluecoinsMatches,
  BluecoinsOriginal,
  BluecoinsOutgoing,
  BluecoinsPreview,
  NewAccountType,
} from '../../core/api/api-types';
import { valueOf } from '../../core/api/value-of';
import { errorMessage } from '../../core/errors/error-messages';
import { NotificationCenter } from '../../core/notifications/notification-center';
import { formatShortDate, formatTime, toIsoDate } from '../../shared/ui/dates';
import { Disclosure } from '../../shared/ui/disclosure';
import { ErrorState } from '../../shared/ui/error-state';
import { MoneyPipe } from '../../shared/ui/money';
import { Skeleton } from '../../shared/ui/skeleton';
import { Switch } from '../../shared/ui/switch';
import { CategoryOption, IntegrationsApi, NEW_ACCOUNT_TYPES, NOT_SENT } from './integrations-api';

const POLL_MS = 3_000;

/** Writing in the phone's copy comes after the synchronisation ends, so it keeps looking a little longer. */
const LOOKS_AFTER = 5;

/** What the last look at the folder found, when there is something to say. A problem asks for the person. */
const CHECK_NOTE: Readonly<Partial<Record<NonNullable<BluecoinsConnection['lastCheck']>, { text: string; isProblem: boolean }>>> = {
  needsConfirmation: { text: 'La última copia quitaría más movimientos de lo normal. No se cambió nada: pulsa «Revisar» y confirma.', isProblem: true },
  noAccess: { text: 'No podemos abrir la carpeta: dejó de estar compartida o ya no existe. Compártela otra vez o cambia de carpeta.', isProblem: true },
  noCopy: { text: 'En la carpeta no está la copia de Bluecoins. Revisa que la app siga sincronizando con Google Drive.', isProblem: true },
  invalidCopy: { text: 'No se pudo leer la última copia. Tus movimientos no cambiaron.', isProblem: true },
  olderCopy: { text: 'La copia de la carpeta es más antigua que la última que trajimos. No se cambió nada.', isProblem: false },
  unavailable: { text: 'No se pudo completar la última vez. Lo volveremos a intentar solos.', isProblem: false },
};

const REASON: Readonly<Record<NonNullable<BluecoinsChange['reason']>, string>> = {
  needsAccount: 'Falta elegir su cuenta',
  needsCategory: 'Falta elegir su categoría',
  currencyMismatch: 'Su moneda no es la de la cuenta elegida',
  unreadable: 'No se pudo interpretar',
  openingBalanceExists: 'La cuenta ya tiene saldo inicial aquí',
  usedElsewhere: 'Se usa en otra sección, como una meta o un gasto compartido',
  refused: 'No se pudo registrar en esa cuenta',
};

const ISSUE: Readonly<Record<NonNullable<BluecoinsChange['issue']>, string>> = {
  unknownType: 'Es de un tipo que no conocemos',
  unknownState: 'Tiene un estado que no conocemos',
  unknownCurrency: 'Su moneda no está disponible aquí',
  invalidDate: 'Su fecha no es válida',
  missingReference: 'Su cuenta o su categoría ya no existe en Bluecoins',
  zeroAmount: 'Su monto es cero',
  unexpectedSign: 'Su monto tiene el signo contrario al esperado',
  brokenTransfer: 'A esta transferencia le falta una de sus dos partes. Corrígela en Bluecoins',
};

/** How the last attempt to write in the folder ended, when there is something to say. */
const WRITE_NOTE: Readonly<Partial<Record<NonNullable<BluecoinsConnection['lastWrite']>, { text: string; isProblem: boolean }>>> = {
  readOnly: { text: 'No pudimos enviar: la carpeta está compartida solo para leer. En Drive, cambia ese correo a Editor.', isProblem: true },
  refused: { text: 'No enviamos nada: la copia de tu celular tiene un formato que no conocemos. No la modificamos.', isProblem: true },
  postponed: { text: 'Tu celular acababa de sincronizar. Lo enviaremos en unos minutos.', isProblem: false },
  unavailable: { text: 'No se pudo enviar la última vez. Lo volveremos a intentar solos.', isProblem: false },
};

const OUTGOING: Readonly<Record<BluecoinsOutgoing['state'], string>> = {
  waiting: 'Sale con el próximo envío',
  sent: 'Enviado. Abre Bluecoins para verlo',
  needsAccount: `No se envía: ${NOT_SENT.needsAccount}`,
  needsCategory: `No se envía: ${NOT_SENT.needsCategory}`,
  otherCurrency: `No se envía: ${NOT_SENT.otherCurrency}`,
  usedElsewhere: `No se envía: ${NOT_SENT.usedElsewhere}`,
};

/**
 * Keeps up with the Bluecoins app through the folder of Google Drive it synchronises with. It is off until the
 * person turns it on, connects a folder they show to be theirs, says what each account and category is here and
 * confirms. From then on it happens in the background; here they see how it goes and answer what needs them.
 */
@Component({
  selector: 'app-bluecoins',
  imports: [Disclosure, ErrorState, MoneyPipe, Skeleton, Switch],
  templateUrl: './bluecoins.html',
  styleUrls: ['./integrations.scss', './bluecoins.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Bluecoins {
  private readonly api = inject(IntegrationsApi);
  private readonly center = inject(NotificationCenter);

  /** Where money can go: the accounts in use of the person. */
  readonly accounts = input.required<readonly Account[]>();
  readonly categories = input.required<readonly CategoryOption[]>();

  /** Accounts or categories were created, so the lists above are out of date. */
  readonly opened = output();

  protected readonly newAccountTypes = NEW_ACCOUNT_TYPES;
  protected readonly formatShortDate = formatShortDate;
  protected readonly messageOf = errorMessage;
  protected readonly matchOptions: readonly { value: BluecoinsMatches; label: string }[] = [
    { value: 'link', label: 'Son los mismos: no duplicarlos' },
    { value: 'register', label: 'Son otros: registrarlos también' },
    { value: 'hold', label: 'Decidir después' },
  ];

  protected readonly connection = httpResource<BluecoinsConnection>(() => this.api.bluecoinsUrl());

  /** On as soon as the person wants it, even before there is a folder to read. */
  protected readonly on = linkedSignal(() => valueOf(this.connection)?.isEnabled ?? false);
  protected readonly writing = linkedSignal(() => valueOf(this.connection)?.isWriting ?? false);
  protected readonly changingFolder = signal(false);
  protected readonly folder = signal('');
  protected readonly reviewing = signal(false);
  protected readonly preview = httpResource<BluecoinsPreview>(() => {
    const url = this.api.bluecoinsUrl();
    return url && this.reviewing() ? `${url}/preview` : undefined;
  });

  /** What was registered here and the phone does not have yet, and the copies kept from before writing. */
  private readonly writingUrl = computed(() => {
    const state = valueOf(this.connection);
    return state?.isEnabled && state.isWriting ? this.api.bluecoinsUrl() : undefined;
  });

  // They depend on the address and not on the connection: each look at it would empty them and draw them again.
  protected readonly outgoing = httpResource<BluecoinsOutgoing[]>(() => this.whileWriting('outgoing'));
  protected readonly originals = httpResource<BluecoinsOriginal[]>(() => this.whileWriting('originals'));
  protected readonly outgoingText = OUTGOING;

  protected readonly failure = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly matches = signal<BluecoinsMatches>('hold');
  protected readonly removalsAccepted = signal(false);
  protected readonly showChosen = signal(false);

  /** What the person chose and did not save yet, by the id of Bluecoins. */
  private readonly accountChoices = signal<ReadonlyMap<string, string>>(new Map());
  private readonly categoryChoices = signal<ReadonlyMap<string, string>>(new Map());

  protected readonly switchHint = computed(() =>
    this.on()
      ? 'Buscamos una copia nueva cada media hora. Si lo apagas, dejamos de leer tu carpeta y lo que ya trajimos se queda.'
      : 'Trae solo lo que registras en la app Bluecoins, leyendo la copia que guarda en tu Google Drive.',
  );

  protected readonly checkNote = computed(() => {
    const check = valueOf(this.connection)?.lastCheck;
    return check ? (CHECK_NOTE[check] ?? null) : null;
  });

  protected readonly writeNote = computed(() => {
    const write = valueOf(this.connection)?.lastWrite;
    return write ? (WRITE_NOTE[write] ?? null) : null;
  });

  private readonly usedAccounts = computed(() => (valueOf(this.preview)?.accounts ?? []).filter((row) => Number(row.movementCount) > 0 || row.accountId));
  private readonly usedCategories = computed(() => (valueOf(this.preview)?.categories ?? []).filter((row) => Number(row.movementCount) > 0 || row.categoryId));
  protected readonly accountRows = computed(() => this.usedAccounts().filter((row) => this.showChosen() || !row.accountId));
  protected readonly categoryRows = computed(() => this.usedCategories().filter((row) => this.showChosen() || !row.categoryId));
  protected readonly chosenCount = computed(
    () => this.usedAccounts().filter((row) => row.accountId).length + this.usedCategories().filter((row) => row.categoryId).length,
  );

  private readonly changedAccounts = computed(() => this.usedAccounts().filter((row) => this.accountChoice(row) !== (row.accountId ?? '')));
  private readonly changedCategories = computed(() => this.usedCategories().filter((row) => this.categoryChoice(row) !== (row.categoryId ?? '')));
  protected readonly unsaved = computed(() => this.changedAccounts().length + this.changedCategories().length);
  protected readonly unchosenCategories = computed(() => this.usedCategories().filter((row) => !this.categoryChoice(row)).length);

  protected readonly counts = computed(() => {
    const counts = valueOf(this.preview)?.counts;
    const all = [
      { label: 'nuevos', value: Number(counts?.new ?? 0), warn: false },
      { label: 'editados', value: Number(counts?.edited ?? 0) + Number(counts?.restored ?? 0), warn: false },
      { label: 'por quitar', value: Number(counts?.removals ?? 0), warn: counts?.needsConfirmation === true },
      { label: 'ya registrados', value: Number(counts?.matched ?? 0), warn: false },
      { label: 'pendientes', value: Number(counts?.pending ?? 0), warn: Number(counts?.pending ?? 0) > 0 },
      { label: 'sin cambios', value: Number(counts?.unchanged ?? 0), warn: false },
    ];
    return all.filter((count) => count.value > 0 || count.label === 'nuevos');
  });

  /** What will not enter, and what would go when it is unusual. What only lacks an account or a category is asked above. */
  protected readonly attention = computed(() => {
    const data = valueOf(this.preview);
    return (data?.changes ?? []).filter(
      (change) =>
        (change.change === 'pending' && change.reason !== 'needsAccount' && change.reason !== 'needsCategory') ||
        change.change === 'missing' ||
        (change.change === 'voided' && data?.counts.needsConfirmation),
    );
  });

  protected readonly differences = computed(() =>
    (valueOf(this.preview)?.balances ?? []).filter((balance) => balance.finanzasHub !== null && Number(balance.bluecoins) !== Number(balance.finanzasHub)),
  );

  protected readonly canSync = computed(() => {
    const data = valueOf(this.preview);
    return (
      !!data &&
      !this.busy() &&
      !this.preview.isLoading() &&
      this.unsaved() === 0 &&
      data.accounts.some((account) => account.accountId) &&
      (!data.counts.needsConfirmation || this.removalsAccepted())
    );
  });

  constructor() {
    // What the background does is seen by asking: every few seconds while it was asked for, and with each notice.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let looks = 0;
    let seen = '';
    effect(() => {
      const state = valueOf(this.connection);
      clearTimeout(timer);
      if (!state) {
        return;
      }

      looks = state.isRequested ? LOOKS_AFTER : looks - 1;
      if (looks > 0) {
        timer = setTimeout(() => this.connection.reload(), POLL_MS);
      }

      // Most looks find it as it was, and the lists are then the same. What was there stays on screen meanwhile.
      const news = JSON.stringify(state);
      if (news === seen) {
        return;
      }

      seen = news;
      untracked(() => {
        this.outgoing.reload();
        this.originals.reload();
      });
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
    effect(() => {
      if (this.center.arrived() > 0) {
        this.connection.reload();
      }
    });
  }

  protected accountChoice(row: BluecoinsAccount): string {
    return this.accountChoices().get(row.externalId) ?? row.accountId ?? row.suggestedAccountId ?? '';
  }

  protected categoryChoice(row: BluecoinsCategory): string {
    return this.categoryChoices().get(this.categoryKey(row)) ?? row.categoryId ?? row.suggestedCategoryId ?? '';
  }

  /** The same category of Bluecoins can hold income and expenses, and each has its own here. */
  protected categoryKey(row: BluecoinsCategory): string {
    return `${row.externalId}:${row.isIncome}`;
  }

  protected categoryName(row: BluecoinsCategory): string {
    return row.group ? `${row.group} / ${row.name}` : row.name;
  }

  protected accountsFor(row: BluecoinsAccount): Account[] {
    return this.accounts().filter((account) => account.currency === row.currency || account.id === row.accountId);
  }

  protected categoriesFor(row: BluecoinsCategory): CategoryOption[] {
    return this.categories().filter((option) => option.isIncome === row.isIncome);
  }

  protected chooseAccount(row: BluecoinsAccount, value: string): void {
    this.accountChoices.update((choices) => new Map(choices).set(row.externalId, value));
  }

  protected chooseCategory(row: BluecoinsCategory, value: string): void {
    this.categoryChoices.update((choices) => new Map(choices).set(this.categoryKey(row), value));
  }

  protected createMissing(): void {
    const missing = this.usedCategories().filter((row) => !this.categoryChoice(row));
    this.categoryChoices.update((choices) => new Map([...choices, ...missing.map((row) => [this.categoryKey(row), 'new'] as const)]));
  }

  protected currencyOf(change: BluecoinsChange): string {
    return valueOf(this.preview)?.accounts.find((account) => account.name === change.account)?.currency ?? 'PEN';
  }

  protected reasonOf(change: BluecoinsChange): string {
    if (change.change === 'missing') {
      return 'Ya no está en la copia. No se quita solo: revísalo';
    }

    if (change.change === 'voided') {
      return 'Eliminado en Bluecoins: se anularía aquí';
    }

    if (change.issue) {
      return ISSUE[change.issue];
    }

    return change.reason ? REASON[change.reason] : 'Pendiente';
  }

  /** The day and the time something happened, where the person is. */
  protected moment(timestamp: string | null): string {
    if (!timestamp) {
      return 'Todavía no';
    }

    const when = new Date(timestamp);
    return `${formatShortDate(toIsoDate(when))}, ${formatTime(when)}`;
  }

  protected async turn(on: boolean): Promise<void> {
    this.on.set(on);
    this.reviewing.set(false);
    this.changingFolder.set(false);
    if (valueOf(this.connection)?.folderId && !(await this.change(() => this.api.turnBluecoins(on)))) {
      this.on.set(!on);
    }
  }

  /** If it is refused, like when the folder is shared only to read, the switch goes back. */
  protected async turnWriting(on: boolean): Promise<void> {
    this.writing.set(on);
    if (!(await this.change(() => this.api.turnBluecoinsWriting(on)))) {
      this.writing.set(!on);
    }
  }

  protected originalUrl(original: BluecoinsOriginal): string {
    return `${this.api.bluecoinsUrl()}/originals/${original.id}`;
  }

  protected async copy(text: string | null): Promise<void> {
    await this.run(async () => {
      await navigator.clipboard.writeText(text ?? '');
      this.notice.set('Copiado.');
    });
  }

  protected changeFolder(): void {
    this.folder.set('');
    this.changingFolder.set(true);
  }

  protected async connect(): Promise<void> {
    if (await this.change(() => this.api.connectBluecoins(this.folder().trim()))) {
      this.changingFolder.set(false);
    }
  }

  protected async verify(): Promise<void> {
    if (await this.change(() => this.api.verifyBluecoins())) {
      this.review();
    }
  }

  protected review(): void {
    this.accountChoices.set(new Map());
    this.categoryChoices.set(new Map());
    this.matches.set('hold');
    this.removalsAccepted.set(false);
    this.showChosen.set(false);
    this.notice.set(null);
    this.reviewing.set(true);
  }

  protected async save(): Promise<void> {
    const saved = await this.run(() =>
      this.api.mapBluecoins({
        accounts: this.changedAccounts().map((row) => {
          const choice = this.accountChoice(row);
          return choice.startsWith('new:')
            ? { externalId: row.externalId, accountId: null, create: { name: row.name, type: choice.slice(4) as NonNullable<NewAccountType>, currency: row.currency } }
            : { externalId: row.externalId, accountId: choice || null, create: null };
        }),
        categories: this.changedCategories().map((row) => {
          const choice = this.categoryChoice(row);
          return {
            externalId: row.externalId,
            isIncome: row.isIncome,
            categoryId: choice && choice !== 'new' ? choice : null,
            create: choice === 'new' ? { name: row.name, group: row.group } : null,
          };
        }),
      }),
    );
    if (saved) {
      this.accountChoices.set(new Map());
      this.categoryChoices.set(new Map());
      this.removalsAccepted.set(false);
      this.notice.set('Equivalencias guardadas.');
      this.preview.reload();
      this.opened.emit();
    }
  }

  protected async confirm(data: BluecoinsPreview): Promise<void> {
    if (await this.sync(this.matches(), data.counts.needsConfirmation ? Number(data.counts.removals) : null)) {
      this.reviewing.set(false);
    }
  }

  protected sync(matches: BluecoinsMatches, confirmedRemovals: number | null): Promise<boolean> {
    return this.change(() => this.api.requestBluecoinsSync(matches, confirmedRemovals));
  }

  private whileWriting(list: string): string | undefined {
    const url = this.writingUrl();
    return url ? `${url}/${list}` : undefined;
  }

  /** Does something that answers with how the connection is now. */
  private change(action: () => Promise<BluecoinsConnection>): Promise<boolean> {
    return this.run(async () => this.connection.set(await action()));
  }

  private async run(action: () => Promise<unknown>): Promise<boolean> {
    this.busy.set(true);
    this.failure.set(null);
    this.notice.set(null);
    try {
      await action();
      return true;
    } catch (error) {
      this.failure.set(errorMessage(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
