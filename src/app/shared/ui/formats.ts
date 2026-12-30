import { signal } from '@angular/core';

/** How the person wants dates, times and numbers written, as chosen in Preferencias. */
export interface Formats {
  /** The region that rules numbers and times. The words, names of months included, stay in Spanish. */
  readonly locale: string;
  /** "dd/MM/yyyy", "MM/dd/yyyy" or "yyyy-MM-dd". */
  readonly dateFormat: string;
}

export const DEFAULT_FORMATS: Formats = { locale: 'es-PE', dateFormat: 'dd/MM/yyyy' };

// A signal, so what is on screen follows a change; the frame of the application sets it from the session.
const current = signal<Formats>(DEFAULT_FORMATS);

export const formats = current.asReadonly();

export function useFormats(chosen: Formats | null | undefined): void {
  const next = chosen ?? DEFAULT_FORMATS;
  if (next.locale !== current().locale || next.dateFormat !== current().dateFormat) {
    current.set({ locale: next.locale, dateFormat: next.dateFormat });
  }
}

// Building an Intl format costs far more than using it, and a list formats hundreds of amounts.
const numbers = new Map<string, Intl.NumberFormat>();

/** "1,234.5": a number that is not money. At most three decimals unless said otherwise. */
export function formatNumber(value: number | string, options: { readonly min?: number; readonly max?: number } = {}): string {
  const { locale } = current();
  const min = options.min ?? 0;
  const max = options.max ?? Math.max(3, min);
  const key = `${locale} ${min} ${max}`;
  let format = numbers.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, { minimumFractionDigits: min, maximumFractionDigits: max });
    numbers.set(key, format);
  }

  return format.format(Number(value));
}
