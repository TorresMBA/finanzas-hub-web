import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  ExchangeRate,
  OperationKind,
  OperationStatus,
  EditTransferRequest,
  PostBookTransferRequest,
  PostTransferRequest,
  Transaction,
  TransactionPage,
  TransactionType,
} from '../../core/api/api-types';
import { IDEMPOTENCY_KEY } from '../../core/http/api-interceptors';
import { WorkspaceStore } from '../../core/workspace/workspace-store';
import { TileColor } from '../../shared/ui/icon-tile';

export const KIND_LABELS: Readonly<Record<OperationKind, string>> = {
  income: 'Ingreso',
  expense: 'Gasto',
  refund: 'Reembolso',
  transfer: 'Transferencia',
  adjustment: 'Ajuste de saldo',
  openingBalance: 'Saldo inicial',
};

export const STATUS_LABELS: Readonly<Record<OperationStatus, string>> = { confirmed: 'Confirmada', pending: 'Pendiente', voided: 'Anulada' };

/** The kinds of movement the list can be narrowed to. */
export type MovementFilter = TransactionType | 'transfer';

/** The icon and colour of a movement: its category's, the one of a transfer, or a neutral one for what the application registered. */
export function lookOf(transaction: Transaction): { icon: string; color: TileColor } {
  const voided = transaction.status === 'voided';
  if (transaction.category) {
    return { icon: transaction.category.icon, color: voided ? 'neutral' : (transaction.category.color as TileColor) };
  }

  if (transaction.transfer) {
    return transaction.transfer.isCardPayment
      ? { icon: 'credit_card', color: voided ? 'neutral' : 'amber' }
      : { icon: 'swap_horiz', color: voided ? 'neutral' : 'blue' };
  }

  return { icon: transaction.kind === 'adjustment' ? 'tune' : 'flag', color: 'neutral' };
}

export interface TransactionFilters {
  readonly type: MovementFilter | null;
  readonly voided: boolean;
  readonly accountId: string;
  /** Matches the category and its subcategories. */
  readonly categoryId: string;
  readonly text: string;
  /** Movements on an account of that currency, a transfer by either side; empty for every currency. */
  readonly currency: string;
  /** Both null for every date. */
  readonly from: string | null;
  readonly to: string | null;
}

/** What a transaction says, as the form sends it. */
export interface TransactionBody {
  readonly type: TransactionType;
  readonly accountId: string;
  readonly amount: number;
  readonly categoryId: string;
  readonly occurredOn: string;
  readonly description: string;
  readonly merchant: string | null;
  readonly note: string | null;
  readonly tags: readonly string[];
  /** The price in the currency something was sold in, with `originalCurrency`. Only a reference. */
  readonly originalAmount?: number | null;
  readonly originalCurrency?: string | null;
  /** Units of the base currency per unit of the account's, when the person states the rate. */
  readonly fxRate?: number | null;
}

/**
 * The rates of the person towards the base currency, ready to convert: what one unit of a currency is worth in
 * another, through the base one. Null where a rate is missing.
 */
export class RateBook {
  constructor(
    readonly baseCurrency: string | null,
    private readonly rates: readonly ExchangeRate[],
  ) {}

  /** Units of the base currency per unit of `currency`. */
  inBase(currency: string): number | null {
    if (currency === this.baseCurrency) {
      return 1;
    }

    const rate = this.rates.find((candidate) => candidate.currency === currency);
    return rate ? Number(rate.rate) : null;
  }

  /** Units of `quote` that one unit of `currency` is worth today. */
  cross(currency: string, quote: string): number | null {
    const [valued, quoted] = [this.inBase(currency), this.inBase(quote)];
    return valued !== null && quoted ? valued / quoted : null;
  }

  /** The rates there are, apart from the base currency, for the header. */
  get all(): readonly ExchangeRate[] {
    return this.rates;
  }
}

/** The calls about the transactions of the signed-in person in the selected workspace. */
@Injectable({ providedIn: 'root' })
export class TransactionsApi {
  private readonly http = inject(HttpClient);
  private readonly workspaces = inject(WorkspaceStore);

  private readonly base = computed(() => `/api/v1/workspaces/${this.workspaces.current()?.id}`);

  /** Undefined until a workspace is selected, which is how a resource knows to wait. */
  readonly accountsUrl = computed(() => (this.workspaces.current() ? `${this.base()}/accounts?includeArchived=true` : undefined));
  readonly categoriesUrl = computed(() => (this.workspaces.current() ? `${this.base()}/categories?includeArchived=true` : undefined));
  readonly ratesUrl = computed(() => (this.workspaces.current() ? `${this.base()}/exchange-rates` : undefined));
  readonly summaryUrl = computed(() => (this.workspaces.current() ? `${this.base()}/accounts/summary` : undefined));

  list(filters: TransactionFilters, cursor: string | null): Promise<TransactionPage> {
    let params = new HttpParams().set('limit', 50);
    if (filters.from) params = params.set('from', filters.from);
    if (filters.to) params = params.set('to', filters.to);
    if (filters.type) params = params.set('type', filters.type);
    if (filters.voided) params = params.set('status', 'voided');
    if (filters.accountId) params = params.set('accountId', filters.accountId);
    if (filters.categoryId) params = params.set('categoryId', filters.categoryId);
    if (filters.text) params = params.set('q', filters.text);
    if (filters.currency) params = params.set('currency', filters.currency);
    if (cursor) params = params.set('cursor', cursor);
    return firstValueFrom(this.http.get<TransactionPage>(`${this.base()}/transactions`, { params }));
  }

  /** `key` makes the request safe to repeat: create it when the form opens, not when it is sent. */
  post(body: TransactionBody, pending: boolean, key: string): Promise<Transaction> {
    return firstValueFrom(
      this.http.post<Transaction>(`${this.base()}/transactions`, { ...body, pending }, { context: new HttpContext().set(IDEMPOTENCY_KEY, key) }),
    );
  }

  /** Schedules the same income or expense for that day of every month, registered automatically. */
  repeatMonthly(body: TransactionBody, startsOn: string): Promise<unknown> {
    return firstValueFrom(
      this.http.post(`${this.base()}/recurring-rules`, {
        type: body.type,
        accountId: body.accountId,
        categoryId: body.categoryId,
        amount: body.amount,
        description: body.description,
        frequency: 'monthly',
        startsOn,
        postingMode: 'automatic',
      }),
    );
  }

  /** Moves money between two accounts of the person. It comes back as a movement like any other. */
  transfer(body: PostTransferRequest, key: string): Promise<Transaction> {
    return firstValueFrom(this.http.post<Transaction>(`${this.base()}/transfers`, body, { context: new HttpContext().set(IDEMPOTENCY_KEY, key) }));
  }

  /** Replaces what a transfer within this book says; without a fee, the one it had is voided. */
  editTransfer(transferId: string, body: EditTransferRequest): Promise<Transaction> {
    return firstValueFrom(this.http.patch<Transaction>(`${this.base()}/transfers/${transferId}`, body));
  }

  /** Moves money to an account of another book of the person. Each book keeps its own leg; this one comes back. */
  transferToBook(body: PostBookTransferRequest, key: string): Promise<Transaction> {
    return firstValueFrom(this.http.post<Transaction>(`${this.base()}/book-transfers`, body, { context: new HttpContext().set(IDEMPOTENCY_KEY, key) }));
  }

  /** The accounts of another book of the person, to choose where a transfer between books arrives. */
  accountsOfUrl(workspaceId: string): string {
    return `/api/v1/workspaces/${workspaceId}/accounts`;
  }

  edit(transactionId: string, body: TransactionBody): Promise<Transaction> {
    return firstValueFrom(this.http.patch<Transaction>(`${this.base()}/transactions/${transactionId}`, body));
  }

  confirm(transactionId: string): Promise<Transaction> {
    return firstValueFrom(this.http.post<Transaction>(`${this.base()}/transactions/${transactionId}/confirm`, null));
  }

  void(transactionId: string, reason: string | null): Promise<Transaction> {
    return firstValueFrom(this.http.post<Transaction>(`${this.base()}/transactions/${transactionId}/void`, { reason }));
  }
}
