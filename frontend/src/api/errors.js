export class ApiError extends Error {
  constructor(message, { code = 'API_ERROR', statusCode = 500, retryable = false, details = null } = {}) {
    super(message || 'Error de comunicación con el backend.');
    this.name = 'ApiError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = Boolean(retryable);
    this.details = details;
  }
}