'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const JsonStore = require('../dao/JsonStore.cjs');
const OrderDao = require('../dao/OrderDao.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('JsonStore: soporta 30 mutaciones concurrentes sin perdida de datos', async () => {
  const dir = makeTempDir('appbot-store-');
  try {
    const store = new JsonStore(path.join(dir, 'concurrent.json'), []);
    await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        store.enqueueMutation((items) => {
          items.push({ seq: i + 1 });
          return items;
        })
      )
    );

    const saved = store.readSync();
    assert.equal(saved.length, 30);
    const uniqueSeq = new Set(saved.map((x) => x.seq));
    assert.equal(uniqueSeq.size, 30);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('JsonStore: se recupera automaticamente desde .bak si el JSON principal se corrompe', () => {
  const dir = makeTempDir('appbot-bak-');
  try {
    const filePath = path.join(dir, 'state.json');
    const store = new JsonStore(filePath, []);
    store.writeSync([{ id: 'v1' }]);
    store.writeSync([{ id: 'v2' }]);

    // Corromper archivo principal manualmente
    fs.writeFileSync(filePath, '{corrupted_json', 'utf8');

    const recovered = store.readSync();
    assert.equal(Array.isArray(recovered), true);
    assert.equal(recovered[0].id, 'v1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OrderDao: calcula gasto por cuenta y global solo sobre ordenes aprobadas', async () => {
  const dir = makeTempDir('appbot-orderdao-');
  try {
    const orderDao = new OrderDao(dir);
    await orderDao.insert({ idempotencyKey: 'k1', profileId: 'p1', paymentStatus: 'approved', totalAmount: 1500 });
    await orderDao.insert({ idempotencyKey: 'k2', profileId: 'p1', paymentStatus: 'declined', totalAmount: 9999 });
    await orderDao.insert({ idempotencyKey: 'k3', profileId: 'p2', paymentStatus: 'approved', totalAmount: 2000 });

    assert.equal(orderDao.getTotalSpentByAccount('p1'), 1500);
    assert.equal(orderDao.getGlobalSpent(), 3500);
    assert.equal(orderDao.findByIdempotencyKey('k1')?.totalAmount, 1500);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});