import { verifyCrmConfiguration } from './crm.ts';

try {
  const targets = verifyCrmConfiguration();
  console.log(targets.length ? `Настройки CRM проверены (${targets.join(', ')})` : 'Доставка в CRM выключена');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Проверьте настройки CRM');
  process.exitCode = 1;
}
