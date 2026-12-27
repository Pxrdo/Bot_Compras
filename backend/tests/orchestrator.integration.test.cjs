'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createBackendRuntime } = require('../main.cjs');
const { TASK_STATUSES } = require('../orchestration/TaskOrchestrator.cjs');
const { PAYMENT_STATUSES } = require('../adapters/payment/PaymentAdapter.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function generateValidVisa(seed) {
  const base15 = `453912${String(seed).padStart(9, '0')}`;
  let sum = 0;
  let shouldDouble = true;
  for (let i = base15.length - 1; i >= 0; i -= 1) {
    let d = Number(base15[i]);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return `${base15}${checkDigit}`;
}

async function waitUntil(predicateFn, timeoutMs = 10000, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicateFn()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timeout esperando condicion despues de ${timeoutMs}ms`);
}

test('TaskOrchestrator integracion: 25 cuentas concurrentes, reintentos, presupuesto e idempotencia', async () => {
  const dir = makeTempDir('appbot-e2e-');
  const transientTracker = new Map();
  let peakRunning = 0;

  const runtime = createBackendRuntime({
    baseDir: dir,
    simulationOptions: {
      defaultLatencyMs: 12,
      defaultUnitPriceMxn: 1000,
      scenarioResolver: ({ stage, task, attemptCount }) => {
        // Simula error transitorio en el primer poll de las cuentas 0 y 1 para validar RetryPolicy
        if (stage === 'availability' && task?.profileEmail?.startsWith('acct0@') && attemptCount === 1) {
          if (!transientTracker.has(task.id)) {
            transientTracker.set(task.id, true);
            return { transientError: { code: 'SIM_TEMP_503', message: 'Error 503 temporal' } };
          }
        }
        if (stage === 'payment' && task?.profileEmail === 'acct2@example.com') {
          return { paymentOutcome: { status: PAYMENT_STATUSES.PENDING_3DS, code: '3ds_required' } };
        }
        if (stage === 'payment' && task?.profileEmail === 'acct3@example.com') {
          return { paymentOutcome: { status: PAYMENT_STATUSES.DECLINED, code: 'do_not_honor' } };
        }
        return { available: true, paymentOutcome: { status: PAYMENT_STATUSES.APPROVED } };
      },
    },
  });

  try {
    await runtime.settingsDao.update({
      executionMode: 'simulation',
      maxConcurrency: 8,
      maxRetries: 3,
      baseBackoffMs: 50,
      maxBackoffMs: 150,
      pollIntervalMs: 50,
      globalBudgetLimitMxn: 50000,
      perAccountBudgetLimitMxn: 3000,
      maxUnitsPerProduct: 2,
      desktopNotifications: false,
    });

    runtime.orchestrator.on('engine:metrics', (metrics) => {
      if (metrics.runningCount > peakRunning) {
        peakRunning = metrics.runningCount;
      }
    });

    const banks = ['BBVA', 'SANTANDER', 'SCOTIABANK', 'NU'];
    const profileIds = [];

    for (let i = 0; i < 25; i += 1) {
      const card = await runtime.cardService.create({
        alias: `Card ${i}`,
        bankCode: banks[i % banks.length],
        holderName: `Titular ${i}`,
        pan: generateValidVisa(1000 + i),
        expMonth: '12',
        expYear: '2029',
        cvv: String(100 + (i % 899)),
        cvvMode: i % 2 === 0 ? 'tokenized' : 'fixed',
      });

      const profile = await runtime.profileService.create({
        name: `Cuenta ${i}`,
        email: `acct${i}@example.com`,
        rfc: `LESB0305${String((i % 28) + 1).padStart(2, '0')}AB${i % 10}`,
        shippingAddress: {
          firstName: 'Usuario',
          lastName: `Test${i}`,
          address1: `Calle ${i} #123`,
          city: 'Atlixco',
          state: 'Puebla',
          postalCode: '74200',
          phone: `22210000${String(i).padStart(2, '0')}`,
        },
        cardId: card.id,
      });

      profileIds.push(profile.id);
    }

    const batch = await runtime.orchestrator.createBatchTasks({
      profileIds,
      productName: 'Monster High Collector Drop',
      productUrl: 'https://creations.mattel.com/products/monster-high-draculaura',
      quantity: 1,
      unitPriceMxn: 1000,
    });
    assert.equal(batch.created.length, 25);
    assert.equal(batch.errors.length, 0);

    // Pre-calentamiento en lote
    const warmupRes = await runtime.orchestrator.warmupTasks(batch.created.slice(0, 5).map((t) => t.id));
    assert.equal(warmupRes[0].warmed.length, 5);

    // Disparo concurrente de las 25 tareas
    await runtime.orchestrator.startAllIdle();

    await waitUntil(() => {
      const status = runtime.orchestrator.getEngineStatus();
      const tasks = runtime.orchestrator.listTasks();
      const done = tasks.every((t) =>
        [TASK_STATUSES.COMPLETED, TASK_STATUSES.PENDING_3DS, TASK_STATUSES.DECLINED, TASK_STATUSES.FAILED].includes(t.status)
      );
      return status.runningCount === 0 && status.queuedCount === 0 && done;
    }, 15000);

    const finalTasks = runtime.orchestrator.listTasks();
    const completed = finalTasks.filter((t) => t.status === TASK_STATUSES.COMPLETED);
    const pending3ds = finalTasks.filter((t) => t.status === TASK_STATUSES.PENDING_3DS);
    const declined = finalTasks.filter((t) => t.status === TASK_STATUSES.DECLINED);

    assert.equal(completed.length, 23);
    assert.equal(pending3ds.length, 1);
    assert.equal(declined.length, 1);
    assert.ok(peakRunning > 1 && peakRunning <= 8, `Concurrencia esperada entre 2 y 8, fue ${peakRunning}`);

    // Verificar persistencia de ordenes (23 aprobadas + 1 pending_3ds = 24 ordenes)
    const persistedOrders = runtime.orderDao.findAll();
    assert.equal(persistedOrders.length, 24);

    // Verificar proteccion de idempotencia: re-ejecutar una tarea ya completada NO crea orden duplicada
    const alreadyDoneTask = completed[0];
    await runtime.orchestrator.startTask(alreadyDoneTask.id);
    await waitUntil(() => {
      const st = runtime.orchestrator.getEngineStatus();
      const t = runtime.orchestrator.getTask(alreadyDoneTask.id);
      return st.runningCount === 0 && st.queuedCount === 0 && t.status === TASK_STATUSES.COMPLETED;
    }, 5000);
    assert.equal(runtime.orderDao.findAll().length, 24);

    // Verificar bloqueo por limite de presupuesto global
    await runtime.settingsDao.update({ globalBudgetLimitMxn: 24500 });
    const extraTask = await runtime.orchestrator.createTask({
      profileId: profileIds[0],
      productName: 'Segundo Drop',
      productUrl: 'https://creations.mattel.com/products/second-drop',
      quantity: 1,
      unitPriceMxn: 1000,
    });
    await runtime.orchestrator.startTask(extraTask.id);
    await waitUntil(() => runtime.orchestrator.getTask(extraTask.id).status === TASK_STATUSES.FAILED, 5000);
    assert.match(runtime.orchestrator.getTask(extraTask.id).lastError, /Presupuesto global excedido/i);

    // Verificar scheduler por hora
    const scheduledTask = await runtime.orchestrator.createTask({
      profileId: profileIds[1],
      productName: 'Scheduled Drop',
      productUrl: 'https://creations.mattel.com/products/scheduled-drop',
      quantity: 1,
      unitPriceMxn: 400,
      scheduledAt: new Date(Date.now() + 1000).toISOString(),
    });
    await runtime.settingsDao.update({ globalBudgetLimitMxn: 60000, warmupLeadSeconds: 0 });
    await runtime.orchestrator.startTask(scheduledTask.id);
    assert.equal(runtime.orchestrator.getTask(scheduledTask.id).status, TASK_STATUSES.SCHEDULED);

    await waitUntil(() => runtime.orchestrator.getTask(scheduledTask.id).status === TASK_STATUSES.COMPLETED, 5000);
    assert.ok(runtime.orchestrator.getTask(scheduledTask.id).orderId);
  } finally {
    await runtime.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});