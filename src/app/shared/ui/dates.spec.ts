import { formatDay, formatFullDate, formatShortDate, formatTime } from './dates';
import { useFormats } from './formats';
import { formatMoney } from './money';

const written = () => [formatDay('2026-10-05'), formatShortDate('2026-10-05'), formatFullDate('2026-10-05')];

describe('dates', () => {
  afterEach(() => useFormats(null));

  it('are written in the order chosen in Preferencias, always with Spanish names', () => {
    expect(written()).toEqual(['Lunes, 5 de octubre', '5 oct', '05/10/2026']);

    useFormats({ locale: 'en-US', dateFormat: 'MM/dd/yyyy' });
    expect(written()).toEqual(['Lunes, octubre 5', 'oct 5', '10/05/2026']);

    useFormats({ locale: 'es-PE', dateFormat: 'yyyy-MM-dd' });
    expect(written()).toEqual(['Lunes, octubre 5', 'oct 5', '2026-10-05']);
  });

  it('takes the time from the region, and money reads the same in both', () => {
    const evening = new Date(2026, 9, 5, 20, 5);
    expect(formatTime(evening).replaceAll(/\s/g, ' ')).toBe('08:05 p. m.');
    expect(formatMoney(-1234.5, 'PEN')).toBe('−S/ 1,234.50');

    useFormats({ locale: 'en-US', dateFormat: 'dd/MM/yyyy' });
    expect(formatTime(evening).replaceAll(/\s/g, ' ')).toBe('08:05 PM');
    expect(formatMoney(-1234.5, 'PEN')).toBe('−S/ 1,234.50');
  });
});
