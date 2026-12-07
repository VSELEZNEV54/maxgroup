import assert from 'node:assert/strict';
import test from 'node:test';
import { observe, payload, recordResponse } from './worker.ts';

const origin = 'https://www.maxgroupvl.ru';

test('пакет учитывает публикацию, снятие, переезд и повторный запуск', () => {
  const state: Parameters<typeof observe>[0] = { origin, publications: null, pending: {} };
  assert.equal(observe(state, { '/': 'home', '/old/': 'article', '/lot/': 'current' }), true);
  assert.deepEqual(state.pending, {});
  const moved = { '/': 'home', '/new/': 'article', '/publish/': 'new' };
  observe(state, moved);
  assert.deepEqual(Object.fromEntries(Object.entries(state.pending).map(([path, event]) => [path, event.version])),
    { '/old/': null, '/lot/': null, '/new/': 'article', '/publish/': 'new' });
  assert.equal(observe(state, moved), false);
  observe(state, { ...moved, '/lot/': 'current' });
  assert.equal(state.pending['/lot/'], undefined);
  assert.deepEqual(payload(origin, 'test-only', ['/новая/']), {
    host: 'www.maxgroupvl.ru', key: 'test-only', keyLocation: origin + '/test-only.txt',
    urlList: [origin + '/%D0%BD%D0%BE%D0%B2%D0%B0%D1%8F/'],
  });
});

test('временные сбои имеют предел попыток, постоянные останавливают очередь', () => {
  const event = { before: null, version: 'new', attempts: 0, retryAt: 0 };
  recordResponse(event, 429, '600', 1000);
  assert.equal(event.retryAt, 601000);
  recordResponse(event, 503, null, 601000);
  assert.equal(event.retryAt, 721000);
  recordResponse(event, 0, null, 721000);
  assert.equal(event.attempts, 3);
  recordResponse(event, 500, null, 961000);
  recordResponse(event, 500, null, 1441000);
  assert.equal(event.retryAt, null);
  for (const status of [400, 403, 422]) {
    const error = { before: null, version: 'next', attempts: 0, retryAt: 0 };
    recordResponse(error, status, null, 0);
    assert.equal(error.retryAt, null);
  }
});
