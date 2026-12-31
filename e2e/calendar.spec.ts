import { expect, test } from '@playwright/test';
import { signUp } from './support';

test('a monthly payment is scheduled, shows on its day and in the months to come, and can be paused', async ({ page }) => {
  await signUp(page);
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Nueva cuenta' }).click();
  const account = page.getByRole('dialog', { name: 'Nueva cuenta' });
  await account.getByLabel('Nombre').fill('BCP');
  await account.getByLabel('Saldo actual (opcional)').fill('5000');
  await account.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(account).toBeHidden();

  await page.goto('/calendar');
  await expect(page.getByText('Nada programado')).toBeVisible();
  await page.getByRole('button', { name: 'Programar movimiento' }).click();
  const form = page.getByRole('dialog', { name: 'Programar movimiento' });
  await form.getByLabel('Descripción').fill('Alquiler');
  await form.getByLabel(/^Monto/).fill('1800');
  await form.getByLabel('Categoría').selectOption({ label: 'Vivienda / Alquiler' });
  // Left to be confirmed by hand, so the day it falls on does not depend on the background process.
  await form.getByRole('checkbox').uncheck();
  await form.getByRole('button', { name: 'Programar' }).click();
  await expect(page.getByRole('status')).toHaveText('«Alquiler» programado: cada mes.');

  // It starts today, so it is already waiting to be registered, and counts in what is still to be paid.
  const today = page.locator('.panel').first();
  await expect(today).toContainText('Alquiler');
  await expect(page.getByRole('list', { name: 'Cifras del mes' })).toContainText('S/ 1,800.00');
  await page.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('«Alquiler» registrado.');
  await expect(page.getByRole('list', { name: 'Cifras del mes' })).toContainText('S/ 3,200.00');

  // Next month it is there again, only expected.
  await page.getByRole('button', { name: 'Mes siguiente' }).click();
  await expect(page.locator('.pill.is-planned', { hasText: 'Alquiler' })).toBeVisible();

  // The rent goes up: what was registered stays, and the month to come shows the new amount.
  const rules = page.getByRole('list', { name: 'Movimientos programados' });
  await rules.getByRole('button', { name: 'Editar' }).click();
  const edit = page.getByRole('dialog', { name: 'Editar programado' });
  await expect(edit.getByLabel('Descripción')).toHaveValue('Alquiler');
  await edit.getByLabel(/^Monto/).fill('1950');
  await edit.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByRole('status')).toHaveText('«Alquiler» actualizado.');
  await expect(page.getByRole('list', { name: 'Cifras del mes' })).toContainText('S/ 1,950.00');
  await page.getByRole('button', { name: 'Mes anterior' }).click();
  await expect(page.getByRole('list', { name: 'Cifras del mes' })).toContainText('S/ 3,200.00');
  await page.getByRole('button', { name: 'Mes siguiente' }).click();

  await rules.getByRole('button', { name: 'Pausar' }).click();
  await expect(page.getByRole('status')).toHaveText('«Alquiler» en pausa.');
  await expect(page.locator('.pill', { hasText: 'Alquiler' })).toHaveCount(0);

  // A salary paid twice a month falls on the 15th and on the last day.
  await page.getByRole('button', { name: 'Programar movimiento' }).click();
  await form.getByRole('button', { name: 'Ingreso' }).click();
  await form.getByLabel('Descripción').fill('Sueldo');
  await form.getByLabel(/^Monto/).fill('2000');
  await form.getByLabel('Categoría').selectOption({ index: 1 });
  await form.getByLabel('Se repite').selectOption({ label: 'Cada quincena' });
  await expect(form.getByText('Cae el 15 y el último día de cada mes')).toBeVisible();
  await form.getByRole('button', { name: 'Programar' }).click();
  await expect(page.getByRole('status')).toHaveText('«Sueldo» programado: cada quincena.');
  await page.getByRole('button', { name: 'Mes siguiente' }).click();
  await expect(page.locator('.pill.is-planned', { hasText: 'Sueldo' })).toHaveCount(2);
});
