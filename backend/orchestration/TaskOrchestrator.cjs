'use strict';

const EventEmitter = require('events');
const {
  ValidationError,
  ConflictError,
  NotFoundError,
  BudgetExceededError,
} = require('../services/ValidationError.cjs');
const { PAYMENT_STATUSES } = require('../adapters/payment/PaymentAdapter.cjs');
const { abortableSleep } = require('./RetryPolicy.cjs');

const TASK_STATUSES = Object.freeze({
  IDLE: 'idle',
  QUEUED: 'queued',
  SCHEDULED: 'scheduled',
  WARMING: 'warming',
  MONITORING: 'monitoring',
  CHECKING_OUT: 'checking_out',
  COMPLETED: 'completed',
  PENDING_PAYMENT: 'pending_payment',
  PENDING_3DS: 'pending_3ds',
  DECLINED: 'declined',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

const ACTIVE_STATUSES = new Set([
  TASK_STATUSES.QUEUED,
  TASK_STATUSES.SCHEDULED,
  TASK_STATUSES.WARMING,
  TASK_STATUSES.MONITORING,
  TASK_STATUSES.CHECKING_OUT,
]);

class TaskOrchestrator extends EventEmitter {
  constructor({
    taskDao,
    orderDao,
    historyDao,
    settingsDao,
    profileService,
    cardService,
    proxyService,
    notificationService,
    commerceAdapters,
    paymentCoordinator,
    lockManager,
    budgetGuard,
    retryPolicy,
    warmupManager,
    scheduler,
    logger = null,
  }) {
    super();
    if (!taskDao || !orderDao || !historyDao || !settingsDao || !profileService || !paymentCoordinator) {
      throw new ValidationError('TaskOrchestrator requiere DAOs, servicios y paymentCoordinator.');
    }

    this.taskDao = taskDao;
    this.orderDao = orderDao;
    this.historyDao = historyDao;
    this.settingsDao = settingsDao;
    this.profileService = profileService;
    this.cardService = cardService;
    this.proxyService = proxyService;
    this.notificationService = notificationService;
    this.commerceAdapters = commerceAdapters || {};
    this.paymentCoordinator = paymentCoordinator;
    this.lockManager = lockManager;
    this.budgetGuard = budgetGuard;
    this.retryPolicy = retryPolicy;
    this.warmupManager = warmupManager;
    this.scheduler = scheduler;
    this.logger = logger;

    this.pendingQueue = [];
    this.runningTasks = new Map(); // taskId -> { abortController, promise }
  }

  _resolveAdapter(mode) {
    const adapter = this.commerceAdapters[mode];
    if (!adapter) {
      throw new ValidationError(`Modo de ejecución no soportado: "${mode}".`);
    }
    return adapter;
  }

  _emitMetrics() {
    this.emit('engine:metrics', this.getEngineStatus());
  }

  async _updateTaskState(taskId, patch) {
    const updated = await this.taskDao.update(taskId, patch);
    if (updated) {
      this.emit('task:updated', updated);
    }
    return updated;
  }

  listTasks() {
    return this.taskDao.findAll();
  }

  getTask(taskId) {
    return this.taskDao.findById(taskId);
  }

  async createTask(payload = {}) {
    const profile = this.profileService.getById(payload.profileId);
    if (!profile) {
      throw new NotFoundError(`Perfil no encontrado: ${payload.profileId}`);
    }

    const productUrl = String(payload.productUrl || '').trim();
    try {
      const parsed = new URL(productUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Protocolo inválido');
      }
    } catch {
      throw new ValidationError('productUrl debe ser una URL http/https válida.');
    }

    const quantity = Number(payload.quantity || 1);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new ValidationError('quantity debe ser un entero >= 1.');
    }

    const effectiveCardId = payload.cardId || profile.cardId;
    if (!effectiveCardId) {
      throw new ValidationError('La tarea o el perfil deben tener una tarjeta asignada.');
    }
    if (this.cardService && !this.cardService.getById(effectiveCardId)) {
      throw new NotFoundError(`Tarjeta asignada no encontrada: ${effectiveCardId}`);
    }

    let scheduledAt = null;
    if (payload.scheduledAt) {
      const parsedTs = Date.parse(payload.scheduledAt);
      if (!Number.isFinite(parsedTs)) {
        throw new ValidationError('scheduledAt debe ser una fecha ISO válida.');
      }
      scheduledAt = new Date(parsedTs).toISOString();
    }

    const mode = payload.mode || null;
    if (mode && !this.commerceAdapters[mode]) {
      throw new ValidationError(`Modo inválido en tarea: ${mode}`);
    }

    const created = await this.taskDao.insert({
      profileId: profile.id,
      profileEmail: profile.email,
      productName: String(payload.productName || 'Producto objetivo').trim(),
      productUrl,
      variantId: payload.variantId ? String(payload.variantId).trim() : null,
      quantity,
      unitPriceMxn: payload.unitPriceMxn ? Number(payload.unitPriceMxn) : null,
      shippingMethod: String(payload.shippingMethod || 'standard').trim(),
      cardId: payload.cardId || null,
      fallbackCardId: payload.fallbackCardId || null,
      proxyId: payload.proxyId || null,
      mode,
      scheduledAt,
      maxAvailabilityPolls: Number(payload.maxAvailabilityPolls || 30),
      status: TASK_STATUSES.IDLE,
      statusMessage: 'Lista para ejecutar',
      orderId: null,
      confirmationCode: null,
      paymentStatus: null,
      actionUrl: null,
      lastError: null,
      attempts: 0,
    });

    this.emit('task:updated', created);
    this._emitMetrics();
    return created;
  }

  async createBatchTasks({
    profileIds = [],
    productUrl,
    productName = 'Drop Objetivo',
    variantId = null,
    quantity = 1,
    unitPriceMxn = null,
    shippingMethod = 'standard',
    scheduledAt = null,
    mode = null,
    maxAvailabilityPolls = 30,
  } = {}) {
    if (!Array.isArray(profileIds) || profileIds.length === 0) {
      throw new ValidationError('createBatchTasks requiere al menos un profileId.');
    }

    const created = [];
    const errors = [];

    for (const profileId of profileIds) {
      try {
        const task = await this.createTask({
          profileId,
          productUrl,
          productName,
          variantId,
          quantity,
          unitPriceMxn,
          shippingMethod,
          scheduledAt,
          mode,
          maxAvailabilityPolls,
        });
        created.push(task);
      } catch (err) {
        errors.push({ profileId, error: err.message });
      }
    }

    return { created, errors };
  }

  async updateTask(taskId, patch = {}) {
    const existing = this.taskDao.findById(taskId);
    if (!existing) {
      throw new NotFoundError(`Tarea no encontrada: ${taskId}`);
    }
    if (this.runningTasks.has(taskId)) {
      throw new ConflictError('No se puede editar una tarea mientras está en ejecución.');
    }

    const allowedPatch = {};
    const editableFields = [
      'productName',
      'productUrl',
      'variantId',
      'quantity',
      'unitPriceMxn',
      'shippingMethod',
      'cardId',
      'fallbackCardId',
      'proxyId',
      'mode',
      'scheduledAt',
      'maxAvailabilityPolls',
    ];
    for (const field of editableFields) {
      if (patch[field] !== undefined) {
        allowedPatch[field] = patch[field];
      }
    }

    const updated = await this._updateTaskState(taskId, allowedPatch);
    return updated;
  }

  async deleteTask(taskId) {
    const existing = this.taskDao.findById(taskId);
    if (!existing) {
      throw new NotFoundError(`Tarea no encontrada: ${taskId}`);
    }
    if (this.runningTasks.has(taskId)) {
      throw new ConflictError('Detén la tarea antes de eliminarla.');
    }
    this.scheduler.cancel(taskId);
    this.pendingQueue = this.pendingQueue.filter((id) => id !== taskId);
    const removed = await this.taskDao.remove(taskId);
    this._emitMetrics();
    return removed;
  }

  async startTask(taskId, { ignoreSchedule = false } = {}) {
    const task = this.taskDao.findById(taskId);
    if (!task) {
      throw new NotFoundError(`Tarea no encontrada: ${taskId}`);
    }
    if (this.runningTasks.has(taskId) || this.pendingQueue.includes(taskId)) {
      return task;
    }

    const settings = this.settingsDao.get();
    if (!ignoreSchedule && task.scheduledAt && Date.parse(task.scheduledAt) > Date.now() + 500) {
      this.scheduler.schedule({
        taskId,
        runAt: task.scheduledAt,
        warmupLeadSeconds: settings.warmupLeadSeconds,
        onWarmup: async (id) => {
          await this._warmupSingleTask(id);
        },
        onTrigger: async (id) => {
          await this._enqueueTask(id);
        },
      });

      const scheduledTask = await this._updateTaskState(taskId, {
        status: TASK_STATUSES.SCHEDULED,
        statusMessage: `Programada para ${task.scheduledAt}`,
        lastError: null,
      });
      this._emitMetrics();
      return scheduledTask;
    }

    return this._enqueueTask(taskId);
  }

  async startTasks(taskIds = [], options = {}) {
    const started = [];
    const errors = [];
    for (const taskId of taskIds) {
      try {
        const updated = await this.startTask(taskId, options);
        started.push(updated);
      } catch (err) {
        errors.push({ taskId, error: err.message });
      }
    }
    return { started, errors };
  }

  async startAllIdle(options = {}) {
    const candidates = this.taskDao.findAll((t) =>
      [TASK_STATUSES.IDLE, TASK_STATUSES.FAILED, TASK_STATUSES.DECLINED, TASK_STATUSES.CANCELLED].includes(t.status)
    );
    return this.startTasks(
      candidates.map((t) => t.id),
      options
    );
  }

  async stopTask(taskId) {
    this.scheduler.cancel(taskId);
    this.pendingQueue = this.pendingQueue.filter((id) => id !== taskId);

    const running = this.runningTasks.get(taskId);
    if (running) {
      running.abortController.abort();
      await running.promise.catch(() => {});
    }

    const existing = this.taskDao.findById(taskId);
    if (existing && ACTIVE_STATUSES.has(existing.status)) {
      await this._updateTaskState(taskId, {
        status: TASK_STATUSES.CANCELLED,
        statusMessage: 'Detenida por el usuario',
      });
    }

    this._emitMetrics();
    return this.taskDao.findById(taskId);
  }

  async stopAll() {
    this.scheduler.cancelAll();
    const queuedIds = this.pendingQueue.splice(0, this.pendingQueue.length);
    for (const qId of queuedIds) {
      await this._updateTaskState(qId, {
        status: TASK_STATUSES.CANCELLED,
        statusMessage: 'Cola detenida por el usuario',
      });
    }

    const activePromises = [];
    for (const [, running] of this.runningTasks.entries()) {
      running.abortController.abort();
      activePromises.push(running.promise.catch(() => {}));
    }
    await Promise.allSettled(activePromises);
    await this.warmupManager.closeAll();
    this._emitMetrics();
    return this.getEngineStatus();
  }

  async warmupTasks(taskIds = []) {
    const settings = this.settingsDao.get();
    const tasks = taskIds
      .map((id) => this.taskDao.findById(id))
      .filter(Boolean);

    const byMode = new Map();
    for (const task of tasks) {
      const mode = task.mode || settings.executionMode;
      if (!byMode.has(mode)) byMode.set(mode, []);
      const profile = this.profileService.getRuntimeProfile(task.profileId);
      const proxy = this.proxyService.getConnectionConfig(task.proxyId || profile.proxyId);
      byMode.get(mode).push({ profile, proxy, targetUrl: task.productUrl });
    }

    const results = [];
    for (const [mode, items] of byMode.entries()) {
      const adapter = this._resolveAdapter(mode);
      const res = await this.warmupManager.warmupBatch({
        adapter,
        items,
        settings,
        concurrency: Math.min(5, Number(settings.maxConcurrency || 5)),
      });
      results.push({ mode, ...res });
    }

    this._emitMetrics();
    return results;
  }

  async _warmupSingleTask(taskId) {
    const task = this.taskDao.findById(taskId);
    if (!task) return;
    const settings = this.settingsDao.get();
    const mode = task.mode || settings.executionMode;
    const adapter = this._resolveAdapter(mode);
    const profile = this.profileService.getRuntimeProfile(task.profileId);
    const proxy = this.proxyService.getConnectionConfig(task.proxyId || profile.proxyId);

    await this._updateTaskState(taskId, {
      status: TASK_STATUSES.WARMING,
      statusMessage: 'Pre-calentando sesión antes del lanzamiento',
    });

    const session = await this.warmupManager.acquireSession({
      adapter,
      profile,
      proxy,
      settings,
      warmupUrl: task.productUrl,
    });
    await this.warmupManager.releaseSession(session.sessionKey, { close: false });
  }

  async _enqueueTask(taskId) {
    if (this.runningTasks.has(taskId) || this.pendingQueue.includes(taskId)) {
      return this.taskDao.findById(taskId);
    }

    this.pendingQueue.push(taskId);
    const updated = await this._updateTaskState(taskId, {
      status: TASK_STATUSES.QUEUED,
      statusMessage: 'En cola de ejecución',
      lastError: null,
    });
    this._drainQueue();
    this._emitMetrics();
    return updated;
  }

  _drainQueue() {
    const settings = this.settingsDao.get();
    const maxConcurrency = Math.max(1, Number(settings.maxConcurrency || 10));

    while (this.runningTasks.size < maxConcurrency && this.pendingQueue.length > 0) {
      const nextTaskId = this.pendingQueue.shift();
      if (!nextTaskId || this.runningTasks.has(nextTaskId)) continue;

      const abortController = new AbortController();
      const promise = this._executeTaskPipeline(nextTaskId, abortController)
        .catch((err) => {
          this.logger?.error('TaskOrchestrator', 'unhandled_pipeline_error', {
            taskId: nextTaskId,
            error: err.message,
          });
        })
        .finally(() => {
          this.runningTasks.delete(nextTaskId);
          this._emitMetrics();
          setImmediate(() => this._drainQueue());
        });

      this.runningTasks.set(nextTaskId, { abortController, promise });
    }
  }

  async _executeTaskPipeline(taskId, abortController) {
    const signal = abortController.signal;
    const startedAtMs = Date.now();
    const task = this.taskDao.findById(taskId);
    if (!task) return;

    const settings = this.settingsDao.get();
    const mode = task.mode || settings.executionMode;
    const adapter = this._resolveAdapter(mode);

    let idempotencyKey = null;
    let lockAcquired = false;
    let reservationId = null;
    let session = null;
    let profile = null;

    try {
      profile = this.profileService.getRuntimeProfile(task.profileId);
      const proxy = this.proxyService.getConnectionConfig(task.proxyId || profile.proxyId);

      idempotencyKey = this.lockManager.buildKey({
        taskId: task.id,
        profileId: profile.id,
        productUrl: task.productUrl,
        variantId: task.variantId,
      });

      const lockResult = await this.lockManager.acquire({
        taskId: task.id,
        idempotencyKey,
        profileId: profile.id,
        productKey: `${task.productUrl}#${task.variantId || 'default'}`,
      });

      if (!lockResult.acquired) {
        const existingStatus = lockResult.existingOrder?.paymentStatus || lockResult.existingRecord?.status;
        const mappedTaskStatus =
          existingStatus === PAYMENT_STATUSES.APPROVED
            ? TASK_STATUSES.COMPLETED
            : existingStatus === PAYMENT_STATUSES.PENDING_3DS
              ? TASK_STATUSES.PENDING_3DS
              : TASK_STATUSES.PENDING_PAYMENT;

        await this._updateTaskState(task.id, {
          status: mappedTaskStatus,
          statusMessage: 'Compra ya registrada previamente (protección anti-duplicados activa)',
          orderId: lockResult.existingOrder?.orderId || lockResult.existingRecord?.orderId || task.orderId,
          paymentStatus: existingStatus,
        });
        return;
      }

      lockAcquired = true;

      await this._updateTaskState(task.id, {
        status: TASK_STATUSES.WARMING,
        statusMessage: 'Preparando sesión de comercio',
      });

      session = await this.retryPolicy.execute(
        () =>
          this.warmupManager.acquireSession({
            adapter,
            profile,
            proxy,
            settings,
            warmupUrl: task.productUrl,
          }),
        {
          signal,
          maxRetries: settings.maxRetries,
          baseBackoffMs: settings.baseBackoffMs,
          maxBackoffMs: settings.maxBackoffMs,
          context: { taskId: task.id, stage: 'session_warmup' },
        }
      );

      // Fase de monitoreo de disponibilidad
      await this._updateTaskState(task.id, {
        status: TASK_STATUSES.MONITORING,
        statusMessage: 'Monitoreando disponibilidad del producto',
      });

      const maxPolls = Math.max(1, Number(task.maxAvailabilityPolls || 30));
      let availability = null;
      for (let poll = 1; poll <= maxPolls; poll += 1) {
        if (signal.aborted) {
          const abortErr = new Error('Tarea cancelada durante monitoreo.');
          abortErr.name = 'AbortError';
          abortErr.code = 'TASK_CANCELLED';
          throw abortErr;
        }

        availability = await this.retryPolicy.execute(
          () =>
            adapter.checkAvailability(session, {
              productUrl: task.productUrl,
              variantId: task.variantId,
              quantity: task.quantity,
              task,
            }),
          {
            signal,
            maxRetries: settings.maxRetries,
            baseBackoffMs: settings.baseBackoffMs,
            maxBackoffMs: settings.maxBackoffMs,
            context: { taskId: task.id, stage: 'availability', poll },
          }
        );

        if (availability.available) {
          break;
        }

        await this._updateTaskState(task.id, {
          statusMessage: `Sin stock (verificación ${poll}/${maxPolls})`,
          attempts: poll,
        });

        if (poll < maxPolls) {
          await abortableSleep(Number(settings.pollIntervalMs || 1200), signal);
        }
      }

      if (!availability || !availability.available) {
        await this.lockManager.markOutcome(idempotencyKey, {
          status: 'out_of_stock',
          reason: 'Agotado tras máximo de verificaciones',
        });
        await this._updateTaskState(task.id, {
          status: TASK_STATUSES.FAILED,
          statusMessage: 'Producto no disponible tras límite de monitoreo',
          lastError: 'OUT_OF_STOCK',
        });
        await this.historyDao.append({
          taskId: task.id,
          profileId: profile.id,
          profileEmail: profile.email,
          productName: task.productName,
          mode,
          status: 'failed',
          paymentStatus: null,
          reason: 'Producto sin disponibilidad',
          durationMs: Date.now() - startedAtMs,
        });
        return;
      }

      const estimatedTotalMxn = Number((availability.unitPriceMxn * task.quantity).toFixed(2));
      reservationId = this.budgetGuard.reserve({
        taskId: task.id,
        profileId: profile.id,
        productUrl: task.productUrl,
        variantId: availability.variantId,
        amountMxn: estimatedTotalMxn,
        quantity: task.quantity,
      });

      await this._updateTaskState(task.id, {
        status: TASK_STATUSES.CHECKING_OUT,
        statusMessage: `Ejecutando checkout ($${estimatedTotalMxn.toFixed(2)} MXN)`,
      });

      const checkoutResult = await this.retryPolicy.execute(
        () =>
          adapter.executeCheckout(session, {
            task: { ...task, variantId: availability.variantId },
            profile,
            paymentContext: this.paymentCoordinator,
            idempotencyKey,
          }),
        {
          signal,
          maxRetries: settings.maxRetries,
          baseBackoffMs: settings.baseBackoffMs,
          maxBackoffMs: settings.maxBackoffMs,
          context: { taskId: task.id, stage: 'checkout' },
          onRetry: async ({ attempt, maxRetries, delayMs }) => {
            await this._updateTaskState(task.id, {
              statusMessage: `Reintentando checkout (${attempt}/${maxRetries}) en ${delayMs}ms`,
              attempts: attempt,
            });
          },
        }
      );

      await this._handleCheckoutOutcome({
        task,
        profile,
        availability,
        checkoutResult,
        idempotencyKey,
        reservationId,
        startedAtMs,
        mode,
      });
      reservationId = null; // Ya fue committed o released en _handleCheckoutOutcome
    } catch (err) {
      if (err.name === 'AbortError' || err.code === 'TASK_CANCELLED') {
        if (idempotencyKey) {
          await this.lockManager.markOutcome(idempotencyKey, { status: 'cancelled', reason: err.message });
        }
        await this._updateTaskState(task.id, {
          status: TASK_STATUSES.CANCELLED,
          statusMessage: 'Tarea cancelada',
        });
      } else {
        if (idempotencyKey) {
          await this.lockManager.markOutcome(idempotencyKey, { status: 'failed', reason: err.message });
        }
        await this._updateTaskState(task.id, {
          status: TASK_STATUSES.FAILED,
          statusMessage: err instanceof BudgetExceededError ? 'Bloqueada por límite de presupuesto' : 'Error en ejecución',
          lastError: err.message,
        });
        await this.historyDao.append({
          taskId: task.id,
          profileId: profile?.id || task.profileId,
          profileEmail: profile?.email || task.profileEmail,
          productName: task.productName,
          mode,
          status: 'failed',
          paymentStatus: null,
          reason: err.message,
          errorCode: err.code || err.name,
          durationMs: Date.now() - startedAtMs,
        });
        await this.notificationService?.notify({
          type: 'task_failed',
          severity: 'error',
          title: `Error en tarea (${task.productName})`,
          message: err.message,
          meta: { taskId: task.id, profileId: task.profileId, code: err.code || err.name },
        });
      }
    } finally {
      if (reservationId) {
        this.budgetGuard.release(reservationId);
      }
      if (session) {
        await this.warmupManager.releaseSession(session.sessionKey, { close: false });
      }
      if (lockAcquired) {
        this.lockManager.release({ taskId: task.id, idempotencyKey });
      }
    }
  }

  async _handleCheckoutOutcome({
    task,
    profile,
    availability,
    checkoutResult,
    idempotencyKey,
    reservationId,
    startedAtMs,
    mode,
  }) {
    const durationMs = Date.now() - startedAtMs;
    const status = checkoutResult.paymentStatus;

    if (
      status === PAYMENT_STATUSES.APPROVED ||
      status === PAYMENT_STATUSES.PENDING ||
      status === PAYMENT_STATUSES.PENDING_3DS
    ) {
      const persistedOrder = await this.orderDao.insert({
        idempotencyKey,
        taskId: task.id,
        profileId: profile.id,
        profileEmail: profile.email,
        rfc: profile.rfc,
        productName: availability.productTitle || task.productName,
        productUrl: task.productUrl,
        variantId: availability.variantId,
        quantity: task.quantity,
        totalAmount: checkoutResult.totalAmount,
        currency: checkoutResult.currency,
        shippingMethod: checkoutResult.shippingMethod,
        mode,
        orderId: checkoutResult.orderId,
        confirmationCode: checkoutResult.confirmationCode,
        paymentStatus: status,
        bankCode: checkoutResult.bankCode,
        cardUsedId: checkoutResult.cardUsedId,
        cardLast4: checkoutResult.cardLast4,
        fallbackUsed: checkoutResult.fallbackUsed,
        transactionId: checkoutResult.transactionId,
        authCode: checkoutResult.authCode,
        actionUrl: checkoutResult.actionUrl,
        receiptUrl: checkoutResult.receiptUrl,
        attempts: checkoutResult.attempts,
      });

      this.budgetGuard.commit(reservationId);
      await this.lockManager.markOutcome(idempotencyKey, {
        status,
        orderId: persistedOrder.orderId || persistedOrder.id,
        reason: checkoutResult.reason,
      });

      const taskStatus =
        status === PAYMENT_STATUSES.APPROVED
          ? TASK_STATUSES.COMPLETED
          : status === PAYMENT_STATUSES.PENDING_3DS
            ? TASK_STATUSES.PENDING_3DS
            : TASK_STATUSES.PENDING_PAYMENT;

      const message =
        status === PAYMENT_STATUSES.APPROVED
          ? `Orden confirmada ${persistedOrder.orderId || ''}`.trim()
          : status === PAYMENT_STATUSES.PENDING_3DS
            ? 'Requiere verificación 3D Secure'
            : 'Pago pendiente de confirmación bancaria';

      await this._updateTaskState(task.id, {
        status: taskStatus,
        statusMessage: message,
        orderId: persistedOrder.orderId,
        confirmationCode: persistedOrder.confirmationCode,
        paymentStatus: status,
        actionUrl: persistedOrder.actionUrl,
        lastError: null,
      });

      await this.historyDao.append({
        taskId: task.id,
        orderRecordId: persistedOrder.id,
        orderId: persistedOrder.orderId,
        profileId: profile.id,
        profileEmail: profile.email,
        productName: persistedOrder.productName,
        mode,
        status: taskStatus,
        paymentStatus: status,
        totalAmount: persistedOrder.totalAmount,
        bankCode: persistedOrder.bankCode,
        cardLast4: persistedOrder.cardLast4,
        fallbackUsed: persistedOrder.fallbackUsed,
        reason: checkoutResult.reason,
        durationMs,
      });

      await this.notificationService?.notify({
        type: status === PAYMENT_STATUSES.APPROVED ? 'order_confirmed' : 'payment_pending',
        severity: status === PAYMENT_STATUSES.APPROVED ? 'success' : 'warning',
        title:
          status === PAYMENT_STATUSES.APPROVED
            ? `Compra aprobada: ${persistedOrder.productName}`
            : `Atención en pago: ${persistedOrder.productName}`,
        message: `${profile.email} • ${message} (${persistedOrder.bankCode} •••• ${persistedOrder.cardLast4})`,
        meta: {
          taskId: task.id,
          orderId: persistedOrder.orderId,
          paymentStatus: status,
          totalAmount: persistedOrder.totalAmount,
        },
      });
      return;
    }

    // Pago rechazado
    this.budgetGuard.release(reservationId);
    await this.lockManager.markOutcome(idempotencyKey, {
      status: PAYMENT_STATUSES.DECLINED,
      reason: checkoutResult.reason,
    });

    await this._updateTaskState(task.id, {
      status: TASK_STATUSES.DECLINED,
      statusMessage: checkoutResult.reason || 'Pago rechazado',
      paymentStatus: PAYMENT_STATUSES.DECLINED,
      lastError: checkoutResult.reason || 'PAYMENT_DECLINED',
    });

    await this.historyDao.append({
      taskId: task.id,
      profileId: profile.id,
      profileEmail: profile.email,
      productName: availability.productTitle || task.productName,
      mode,
      status: TASK_STATUSES.DECLINED,
      paymentStatus: PAYMENT_STATUSES.DECLINED,
      totalAmount: checkoutResult.totalAmount,
      bankCode: checkoutResult.bankCode,
      cardLast4: checkoutResult.cardLast4,
      fallbackUsed: checkoutResult.fallbackUsed,
      reason: checkoutResult.reason,
      durationMs,
    });

    await this.notificationService?.notify({
      type: 'payment_declined',
      severity: 'error',
      title: `Pago rechazado: ${task.productName}`,
      message: `${profile.email} • ${checkoutResult.reason || 'Transacción declinada'}`,
      meta: {
        taskId: task.id,
        bankCode: checkoutResult.bankCode,
        cardLast4: checkoutResult.cardLast4,
      },
    });
  }

  getEngineStatus() {
    const settings = this.settingsDao.get();
    return {
      executionMode: settings.executionMode,
      runningCount: this.runningTasks.size,
      queuedCount: this.pendingQueue.length,
      scheduledCount: this.scheduler.getScheduled().length,
      maxConcurrency: Number(settings.maxConcurrency || 10),
      memory: this.warmupManager.getMemoryStats(),
      budget: this.budgetGuard.getSnapshot(),
      locks: this.lockManager.getStatus(),
      scheduledTasks: this.scheduler.getScheduled(),
    };
  }

  async shutdown() {
    await this.stopAll();
    await Promise.allSettled(
      Object.values(this.commerceAdapters).map((adapter) => adapter.closeAll?.())
    );
  }
}

module.exports = {
  TaskOrchestrator,
  TASK_STATUSES,
};