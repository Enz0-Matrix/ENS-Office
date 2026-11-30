// SPDX-License-Identifier: AGPL-3.0-or-later
// Ограничение ожидания (src/timeout.ts): зависший вызов отклоняется по времени, быстрый — проходит, ошибка пробрасывается.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { withTimeout, CLIPBOARD_READ_TIMEOUT_MS } = require(path.join(process.env.ENS_TIMEOUT_DIST, 'timeout.js'));

const never = () => new Promise(() => {});
const later = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));

test('зависший вызов отклоняется по времени с понятным сообщением', async () => {
  const t0 = Date.now();
  await assert.rejects(withTimeout(never(), 80, 'чтение буфера'), /чтение буфера: нет ответа за 80 мс/);
  assert.ok(Date.now() - t0 < 400, 'не дольше, чем нужно');
});

test('быстрый вызов возвращает значение', async () => {
  assert.equal(await withTimeout(later(10, 'ok'), 500), 'ok');
});

test('ошибка исходного вызова пробрасывается как есть, не как «нет ответа»', async () => {
  const e = new Error('NotAllowedError');
  await assert.rejects(withTimeout(Promise.reject(e), 500), (x) => x === e);
});

test('поздний ответ после истечения времени ничего не ломает', async () => {
  await assert.rejects(withTimeout(later(120, 'поздно'), 30), /нет ответа/);
  await later(200); // исходное обещание завершилось позже: необработанных ошибок нет
});

test('значение по умолчанию для чтения буфера — полсекунды', () => {
  assert.equal(CLIPBOARD_READ_TIMEOUT_MS, 500);
});
