'use strict';

const crypto = require('crypto');
const EventEmitter = require('events');
const { sanitizeValue } = require('./StructuredLogger.cjs');

function resolveElectronNotification() {
  try {
    const electron = require('electron');
    if (electron && electron.Notification && electron.Notification.isSupported()) {
      return electron.Notification;
    }
  } catch {
    return null;
  }
  return null;
}

class NotificationService extends EventEmitter {
  constructor({ settingsDao, logger = null, maxBuffer = 100, electronNotificationCtor = null } = {}) {
    super();
    this.settingsDao = settingsDao;
    this.logger = logger;
    this.maxBuffer = maxBuffer;
    this.electronNotificationCtor = electronNotificationCtor || resolveElectronNotification();
    this.buffer = [];
  }

  async notify({ type = 'system', severity = 'info', title, message, meta = {} } = {}) {
    const record = {
      id: crypto.randomUUID(),
      ts: new Date().toISOString(),
      type,
      severity,
      title: String(title || 'AppBot'),
      message: String(message || ''),
      meta: sanitizeValue(meta),
    };

    this.buffer.unshift(record);
    if (this.buffer.length > this.maxBuffer) {
      this.buffer.length = this.maxBuffer;
    }

    this.emit('notification', record);

    const settings = this.settingsDao ? this.settingsDao.get() : { desktopNotifications: false, webhookUrl: '' };

    if (settings.desktopNotifications && this.electronNotificationCtor) {
      try {
        const nativeNotif = new this.electronNotificationCtor({
          title: record.title,
          body: record.message,
          silent: severity === 'info',
        });
        nativeNotif.show();
      } catch (err) {
        this.logger?.warn('NotificationService', 'desktop_notification_failed', { error: err.message });
      }
    }

    if (settings.webhookUrl && /^https?:\/\//i.test(settings.webhookUrl) && typeof fetch === 'function') {
      this._sendWebhook(settings.webhookUrl, record).catch((err) => {
        this.logger?.warn('NotificationService', 'webhook_delivery_failed', { error: err.message });
      });
    }

    return record;
  }

  async _sendWebhook(webhookUrl, record) {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: `[${record.severity.toUpperCase()}] ${record.title}: ${record.message}`,
        event: record,
      }),
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      throw new Error(`Webhook HTTP ${response.status}`);
    }
  }

  getRecent(limit = 50) {
    const safeLimit = Math.max(1, Math.min(limit, this.maxBuffer));
    return this.buffer.slice(0, safeLimit);
  }
}

module.exports = NotificationService;