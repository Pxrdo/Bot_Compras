'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { StructuredLogger } = require('../services/StructuredLogger.cjs');
const { CardVault } = require('../services/CardVault.cjs');
const CardDao = require('../dao/CardDao.cjs');
const CardService = require('../services/CardService.cjs');
const { BankAdapterRegistry, PaymentExecutionCoordinator } = require('../adapters/payment/BankAdapters.cjs');
const { PAYMENT_STATUSES, CVV_MODES } = require('../adapters/payment/PaymentAdapter.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('BankAdapters: soporta BBVA, Santander, Scotiabank y Nu + fallback y redaccion de logs', async () => {
  const dir = makeTempDir('appbot-pay-');
  try {
    const logger = new StructuredLogger({ logDir: path.join(dir, 'logs') });
    const vault = new CardVault({ storageDir: path.join(dir, 'vault') });
    const registry = new BankAdapterRegistry({ logger });
    const cardService = new CardService({ cardDao: new CardDao(dir), cardVault: vault, bankRegistry: registry, logger });
    const coordinator = new PaymentExecutionCoordinator({ cardService, bankRegistry: registry, logger });

    assert.deepEqual(registry.listSupportedBanks(), ['BBVA', 'SANTANDER', 'SCOTIABANK', 'NU']);

    // Tarjeta de respaldo (Nu con CVV fijo)
    const nuBackup = await cardService.create({
      alias: 'Nu Respaldo',
      bankCode: 'NU',
      holderName: 'Uriel Leal',
      pan: '5555555555554444',
      expMonth: '11',
      expYear: '2029',
      cvv: '456',
      cvvMode: CVV_MODES.FIXED,
    });

    // Tarjeta principal (BBVA tokenizada) con respaldo Nu
    const bbvaPrimary = await cardService.create({
      alias: 'BBVA Digital',
      bankCode: 'BBVA',
      holderName: 'Uriel Leal',
      pan: '4111111111111111',
      expMonth: '10',
      expYear: '2029',
      cvv: '999',
      cvvMode: CVV_MODES.TOKENIZED,
      fallbackCardId: nuBackup.id,
    });

    // Escenario 1: BBVA rechaza por CVV expirado -> conmuta automaticamente a respaldo Nu y aprueba
    const fallbackResult = await coordinator.resolveCheckoutPayment({
      primaryCardId: bbvaPrimary.id,
      amountMxn: 1499,
      idempotencyKey: 'idem_fallback_case',
      submitAttemptFn: async ({ adapter, instruction, isFallback }) => {
        if (!isFallback) {
          assert.ok(instruction.tokenId);
          return adapter.authorizeSimulated({
            instruction,
            simulationOutcome: { status: PAYMENT_STATUSES.DECLINED, code: 'bbva_dynamic_cvv_expired' },
          });
        }
        return adapter.authorizeSimulated({
          instruction,
          simulationOutcome: { status: PAYMENT_STATUSES.APPROVED },
        });
      },
    });

    assert.equal(fallbackResult.paymentStatus, PAYMENT_STATUSES.APPROVED);
    assert.equal(fallbackResult.fallbackUsed, true);
    assert.equal(fallbackResult.bankCode, 'NU');
    assert.equal(fallbackResult.attempts.length, 2);

    // Escenario 2: Si el banco responde pending_3ds, NO debe ejecutar tarjeta de respaldo (anti-duplicado)
    const threeDsResult = await coordinator.resolveCheckoutPayment({
      primaryCardId: bbvaPrimary.id,
      amountMxn: 4500,
      idempotencyKey: 'idem_3ds_case',
      submitAttemptFn: async ({ adapter, instruction }) =>
        adapter.authorizeSimulated({
          instruction,
          simulationOutcome: { status: PAYMENT_STATUSES.PENDING_3DS, code: '3ds_challenge_required' },
        }),
    });

    assert.equal(threeDsResult.paymentStatus, PAYMENT_STATUSES.PENDING_3DS);
    assert.equal(threeDsResult.requiresAction, true);
    assert.equal(threeDsResult.fallbackUsed, false);
    assert.equal(threeDsResult.attempts.length, 1);

    // Escenario 3: Scotiabank pending tampoco intenta respaldo
    const scotia = await cardService.create({
      alias: 'Scotia',
      bankCode: 'SCOTIABANK',
      holderName: 'Uriel Leal',
      pan: '4000000000000002',
      expMonth: '09',
      expYear: '2029',
      cvv: '789',
      cvvMode: CVV_MODES.FIXED,
      fallbackCardId: nuBackup.id,
    });

    const pendingResult = await coordinator.resolveCheckoutPayment({
      primaryCardId: scotia.id,
      amountMxn: 1800,
      idempotencyKey: 'idem_pending_case',
      submitAttemptFn: async ({ adapter, instruction }) =>
        adapter.authorizeSimulated({
          instruction,
          simulationOutcome: { status: PAYMENT_STATUSES.PENDING, code: 'scotia_pending_verification' },
        }),
    });
    assert.equal(pendingResult.paymentStatus, PAYMENT_STATUSES.PENDING);
    assert.equal(pendingResult.attempts.length, 1);

    // Verificar que ningun PAN ni CVV aparecio en el archivo de logs JSONL
    const logContent = fs.readFileSync(path.join(dir, 'logs', 'app-bot.jsonl'), 'utf8');
    assert.equal(logContent.includes('4111111111111111'), false);
    assert.equal(logContent.includes('5555555555554444'), false);
    assert.equal(logContent.includes('"cvv"'), false);

    vault.destroy();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});