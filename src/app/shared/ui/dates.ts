// Business dates travel as "2026-10-12": a day in the person's calendar, not an instant. They are built and
// read here part by part, never through Date's parser, which would shift them by the time zone.

// The order of day and month is the one chosen in Preferencias; the names are always in Spanish, like every other word.

import { formats } from './formats';

const WEEKDAY = new Intl.DateTimeFormat('es-PE', { weekday: 'long' });
const LONG_MONTH = new Intl.DateTimeFormat('es-PE', { month: 'long' });
const MONTH = new Intl.DateTimeFormat('es-PE', { month: 'short' });

// On its own, Intl gives a month in es-PE a capital letter; inside a sentence it has none.
const longMonth = (date: Date) => LONG_MONTH.format(date).toLowerCase();
const shortMonth = (date: Date) => MONTH.format(date).replace('.', '').toLowerCase();

/** Whether the person writes the day before the month. */
const dayFirst = () => formats().dateFormat.startsWith('dd');

function toDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** The same day of the following month, or its last day when that month is shorter. */
export function sameDayNextMonth(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  const lastDay = new Date(year, month + 1, 0).getDate();
  return toIsoDate(new Date(year, month, Math.min(day, lastDay)));
}

/** Today in the person's own calendar. */
export function todayIso(now = new Date()): string {
  return toIsoDate(now);
}

/** First and last day of a month, for a date range filter. */
export function monthRange(year: number, month: number): { from: string; to: string } {
  return { from: toIsoDate(new Date(year, month - 1, 1)), to: toIsoDate(new Date(year, month, 0)) };
}

/** "Lunes, 12 de octubre", or "Lunes, octubre 12" with the month first. */
export function formatDay(iso: string): string {
  const date = toDate(iso);
  const weekday = WEEKDAY.format(date);
  const month = longMonth(date);
  const day = dayFirst() ? `${date.getDate()} de ${month}` : `${month} ${date.getDate()}`;
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${day}`;
}

/** "12 oct", or "oct 12" with the month first. */
export function formatShortDate(iso: string): string {
  const date = toDate(iso);
  const month = shortMonth(date);
  return dayFirst() ? `${date.getDate()} ${month}` : `${month} ${date.getDate()}`;
}

/** "12/10/2026", "10/12/2026" or "2026-10-12": a date with its year, exactly as chosen in Preferencias. */
export function formatFullDate(iso: string): string {
  const [year, month, day] = iso.split('-');
  return formats().dateFormat.replace('yyyy', year).replace('MM', month).replace('dd', day);
}

/** "08:05 p. m.", or "08:05 PM" in the United States: an instant, in the time zone of the device. */
export function formatTime(instant: Date): string {
  return instant.toLocaleTimeString(formats().locale, { hour: '2-digit', minute: '2-digit' });
}

/** "octubre" */
export function formatLongMonth(year: number, month: number): string {
  return longMonth(new Date(year, month - 1, 1));
}

/** "oct": a month (1 to 12) as the charts and summaries name it. */
export function formatShortMonth(year: number, month: number): string {
  return shortMonth(new Date(year, month - 1, 1));
}
