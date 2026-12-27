'use strict';

class AppError extends Error {
  constructor(message, { code = 'APP_ERROR', statusCode = 500, retryable = false, details = null } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = Boolean(retryable);
    this.details = details;
    Error.captureStackTrace?.(this, this.constructor);
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      statusCode: this.statusCode,
      retryable: this.retryable,
      details: this.details,
    };
  }
}

class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
      retryable: false,
      details,
    });
  }
}

class ConflictError extends AppError {
  constructor(message, details = null) {
    super(message, {
      code: 'CONFLICT_ERROR',
      statusCode: 409,
      retryable: false,
      details,
    });
  }
}

class NotFoundError extends AppError {
  constructor(message, details = null) {
    super(message, {
      code: 'NOT_FOUND',
      statusCode: 404,
      retryable: false,
      details,
    });
  }
}

class BudgetExceededError extends AppError {
  constructor(message, details = null) {
    super(message, {
      code: 'BUDGET_EXCEEDED',
      statusCode: 422,
      retryable: false,
      details,
    });
  }
}

class PaymentError extends AppError {
  constructor(message, { code = 'PAYMENT_ERROR', retryable = false, paymentStatus = 'declined', details = null } = {}) {
    super(message, {
      code,
      statusCode: 402,
      retryable,
      details: { ...(details || {}), paymentStatus },
    });
    this.paymentStatus = paymentStatus;
  }
}

class CommerceError extends AppError {
  constructor(message, { code = 'COMMERCE_ERROR', retryable = true, stage = 'unknown', details = null } = {}) {
    super(message, {
      code,
      statusCode: 502,
      retryable,
      details: { ...(details || {}), stage },
    });
    this.stage = stage;
  }
}

module.exports = {
  AppError,
  ValidationError,
  ConflictError,
  NotFoundError,
  BudgetExceededError,
  PaymentError,
  CommerceError,
};