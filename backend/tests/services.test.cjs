'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const AuthService = require('../services/AuthService.cjs');
const CardService = require('../services/CardService.cjs');
const { ProxyService } = require('../services/ProxyService.cjs');
const ProfileService = require('../services/ProfileService.cjs');
const { CardVault } = require('../services/CardVault.cjs');
const CardDao = require('../dao/CardDao.cjs');
const ProxyDao = require('../dao/ProxyDao.cjs');
const ProfileDao = require('../dao/ProfileDao.cjs');
const { ValidationError, ConflictError } = require('../services/ValidationError.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('AuthService: login, verificacion de sesion, cambio de contrasena y logout', async () => {
  const dir = makeTempDir('appbot-auth-');
  try {
    const auth = new AuthService({ dataDir: dir, initialUsername: 'operator', initialPassword: 'InitialPassword1!' });
    const session = await auth.login({ username: 'operator', password: 'InitialPassword1!' });
    assert.ok(session.token);
    assert.equal(auth.verifySession(session.token).valid, true);

    await assert.rejects(
      () => auth.login({ username: 'operator', password: 'WrongPassword!' }),
      ValidationError
    );

    await auth.changePassword({
      username: 'operator',
      currentPassword: 'InitialPassword1!',
      newPassword: 'UpdatedPassword2!',
    });

    // Sesiones previas se revocan al cambiar contraseña
    assert.equal(auth.verifySession(session.token).valid, false);
    const session2 = await auth.login({ username: 'operator', password: 'UpdatedPassword2!' });
    assert.equal(auth.logout(session2.token), true);
    assert.equal(auth.verifySession(session2.token).valid, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ProfileService + ProxyService + CardService: validan RFC MX, importacion masiva y asignacion', async () => {
  const dir = makeTempDir('appbot-svc-');
  try {
    const vault = new CardVault({ storageDir: path.join(dir, 'vault') });
    const cardService = new CardService({ cardDao: new CardDao(dir), cardVault: vault });
    const proxyService = new ProxyService({ proxyDao: new ProxyDao(dir) });
    const profileService = new ProfileService({
      profileDao: new ProfileDao(dir),
      cardService,
      proxyService,
      cardVault: vault,
    });

    const card = await cardService.create({
      alias: 'Nu Principal',
      bankCode: 'NU',
      holderName: 'Uriel Leal',
      pan: '4111111111111111',
      expMonth: '12',
      expYear: '2029',
      cvv: '321',
      cvvMode: 'fixed',
    });

    const imported = await proxyService.importBulk('127.0.0.1:8080\nhttp://user1:pass1@127.0.0.1:8081');
    assert.equal(imported.created.length, 2);
    assert.equal(imported.errors.length, 0);

    const profile = await profileService.create({
      name: 'Cuenta 1',
      email: 'cuenta1@example.com',
      rfc: 'LESB030512ABC',
      shippingAddress: {
        firstName: 'Uriel',
        lastName: 'Leal',
        address1: 'Av. Reforma 100',
        city: 'Puebla',
        state: 'Puebla',
        postalCode: '74200',
        phone: '2221234567',
      },
      cardId: card.id,
      proxyId: imported.created[0].id,
      storeAccountPassword: 'MiPasswordTienda123',
    });

    assert.equal(profile.rfc, 'LESB030512ABC');
    assert.equal(profile.hasStoreCredentials, true);
    assert.equal(profile.storeAccountPassword, undefined);

    const runtimeProfile = profileService.getRuntimeProfile(profile.id);
    assert.equal(runtimeProfile.storeAccountPassword, 'MiPasswordTienda123');

    await assert.rejects(
      () =>
        profileService.create({
          email: 'cuenta1@example.com',
          rfc: 'LESB030512ABC',
          shippingAddress: profile.shippingAddress,
        }),
      ConflictError
    );

    await assert.rejects(
      () =>
        profileService.create({
          email: 'cuenta2@example.com',
          rfc: 'RFC_INVALIDO',
          shippingAddress: profile.shippingAddress,
        }),
      ValidationError
    );

    vault.destroy();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});