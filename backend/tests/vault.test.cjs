'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { CardVault, isValidLuhn, detectCardBrand } = require('../services/CardVault.cjs');
const { ValidationError } = require('../services/ValidationError.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('CardVault: valida Luhn y deteccion de marcas de tarjeta', () => {
  assert.equal(isValidLuhn('4111111111111111'), true);
  assert.equal(isValidLuhn('5555555555554444'), true);
  assert.equal(isValidLuhn('4111111111111112'), false);
  assert.equal(detectCardBrand('4111111111111111'), 'Visa');
  assert.equal(detectCardBrand('5555555555554444'), 'Mastercard');
  assert.equal(detectCardBrand('378282246310005'), 'Amex');
});

test('CardVault: cifra con AES-256-GCM, detecta manipulacion y rota llave maestra', () => {
  const dir = makeTempDir('appbot-vault-');
  try {
    const vault = new CardVault({ storageDir: dir });
    const secret = { pan: '4111111111111111', cvv: '842', gatewayToken: null };
    const envelope = vault.encryptSecret(secret);

    assert.equal(envelope.alg, 'aes-256-gcm');
    assert.equal(envelope.v, 2);
    assert.ok(!JSON.stringify(envelope).includes('4111111111111111'));
    assert.deepEqual(vault.decryptSecret(envelope), secret);

    // Manipular authTag debe fallar la verificacion de integridad
    const tampered = {
      ...envelope,
      tag: Buffer.from('0000000000000000').toString('base64'),
    };
    assert.throws(() => vault.decryptSecret(tampered), ValidationError);

    // Rotacion de llave maestra re-cifra los sobres y mantiene legibilidad
    const fpBefore = vault.fingerprintCard(secret.pan);
    const rotated = vault.rotateMasterKey([{ id: 'card_1', encryptedSecret: envelope }]);
    assert.equal(rotated.length, 1);
    assert.notEqual(rotated[0].fingerprint, fpBefore);
    assert.deepEqual(vault.decryptSecret(rotated[0].encryptedSecret), secret);

    // El sobre antiguo ya no debe descifrar con la nueva llave
    assert.throws(() => vault.decryptSecret(envelope), ValidationError);

    vault.destroy();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});