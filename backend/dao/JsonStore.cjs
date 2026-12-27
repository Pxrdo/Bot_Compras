'use strict';

const fs = require('fs');
const path = require('path');

function sleepSync(ms) {
  const shared = new SharedArrayBuffer(4);
  const view = new Int32Array(shared);
  Atomics.wait(view, 0, 0, ms);
}

class JsonStore {
  constructor(filePath, defaultValue = []) {
    this.filePath = filePath;
    this.backupPath = `${filePath}.bak`;
    this.defaultValue = defaultValue;
    this._writeQueue = Promise.resolve();

    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) {
      this._atomicWriteSync(this.defaultValue);
    }
  }

  _cloneDefault() {
    return JSON.parse(JSON.stringify(this.defaultValue));
  }

  _atomicWriteSync(data) {
    const serialized = JSON.stringify(data, null, 2);
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;

    const fd = fs.openSync(tmpPath, 'w', 0o600);
    try {
      fs.writeSync(fd, serialized, 0, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }

    if (fs.existsSync(this.filePath)) {
      try {
        fs.copyFileSync(this.filePath, this.backupPath);
      } catch {
        // Backup best-effort si existe bloqueo momentáneo externo
      }
    }

    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        fs.renameSync(tmpPath, this.filePath);
        return;
      } catch (err) {
        if ((err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < maxAttempts) {
          sleepSync(20 * attempt);
          continue;
        }
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
        throw err;
      }
    }
  }

  readSync() {
    try {
      const content = fs.readFileSync(this.filePath, 'utf8');
      return JSON.parse(content);
    } catch {
      if (fs.existsSync(this.backupPath)) {
        try {
          const backupContent = fs.readFileSync(this.backupPath, 'utf8');
          const parsed = JSON.parse(backupContent);
          this._atomicWriteSync(parsed);
          return parsed;
        } catch {
          return this._cloneDefault();
        }
      }
      return this._cloneDefault();
    }
  }

  writeSync(data) {
    this._atomicWriteSync(data);
    return data;
  }

  enqueueMutation(mutatorFn) {
    const run = async () => {
      const current = this.readSync();
      const result = await mutatorFn(current);
      if (result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'nextState')) {
        this._atomicWriteSync(result.nextState);
        return result.returnValue;
      }
      this._atomicWriteSync(result);
      return result;
    };

    const next = this._writeQueue.then(run, run);
    this._writeQueue = next.then(() => undefined, () => undefined);
    return next;
  }
}

module.exports = JsonStore;