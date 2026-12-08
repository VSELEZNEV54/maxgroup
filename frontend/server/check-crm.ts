import { verifyBitrixAccess, verifyCrmConfiguration } from './crm.ts';

try {
  if (process.argv.includes('--bitrix-read-only')) {
    await verifyBitrixAccess();
    console.log('Битрикс24 подтвердил доступ к полям и поиску лидов.');
  } else {
    const targets = verifyCrmConfiguration();
    console.log(targets.length ? `Настройки CRM проверены (${targets.join(', ')})` : 'Доставка в CRM выключена');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Проверьте настройки CRM');
  process.exitCode = 1;
}
