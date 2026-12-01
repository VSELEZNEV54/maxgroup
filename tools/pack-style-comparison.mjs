// Добавляет отдельную страницу сравнения к статическому выпуску GitHub Pages.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/lib/core.mjs';

const release = join(ROOT, 'dist.nosync');
const next = join(ROOT, 'frontend', '.next');
const comparison = join(release, 'sravnenie-stiley');
const home = readFileSync(join(release, 'index.html'), 'utf8');
const body = /<body class="([^"]*)">/;
if (!body.test(home) || !home.includes('class="logo__brand"')) {
  throw new Error('В статической главной отсутствуют варианты оформления.');
}

const frame = home.replace(body, (_, classes) => {
  const standard = classes.split(' ').filter(name => name !== 'home-brand-preview').join(' ');
  return `<body class="${standard}" data-home-style-view="">`;
});
const frameDir = join(comparison, 'glavnaya');
mkdirSync(frameDir, { recursive: true });
writeFileSync(join(frameDir, 'index.html'), frame);
cpSync(join(next, 'server', 'pages', 'sravnenie-stiley.html'), join(comparison, 'index.html'));
cpSync(join(next, 'static'), join(release, '_next', 'static'), { recursive: true });
