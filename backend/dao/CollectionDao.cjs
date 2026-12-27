'use strict';

const crypto = require('crypto');
const JsonStore = require('./JsonStore.cjs');

class CollectionDao {
  constructor(filePath) {
    this.store = new JsonStore(filePath, []);
  }

  findAll(predicate = null) {
    const items = this.store.readSync();
    return predicate ? items.filter(predicate) : items;
  }

  findById(id) {
    const items = this.store.readSync();
    return items.find((item) => item.id === id) || null;
  }

  async insert(record) {
    return this.store.enqueueMutation((items) => {
      const now = new Date().toISOString();
      const created = {
        ...record,
        id: record.id || crypto.randomUUID(),
        createdAt: record.createdAt || now,
        updatedAt: now,
      };
      items.push(created);
      return { nextState: items, returnValue: created };
    });
  }

  async update(id, patch) {
    return this.store.enqueueMutation((items) => {
      const idx = items.findIndex((item) => item.id === id);
      if (idx === -1) {
        return { nextState: items, returnValue: null };
      }
      const updated = {
        ...items[idx],
        ...patch,
        id: items[idx].id,
        createdAt: items[idx].createdAt,
        updatedAt: new Date().toISOString(),
      };
      items[idx] = updated;
      return { nextState: items, returnValue: updated };
    });
  }

  async upsert(id, record) {
    return this.store.enqueueMutation((items) => {
      const now = new Date().toISOString();
      const idx = items.findIndex((item) => item.id === id);
      if (idx === -1) {
        const created = {
          ...record,
          id,
          createdAt: record.createdAt || now,
          updatedAt: now,
        };
        items.push(created);
        return { nextState: items, returnValue: created };
      }
      const updated = {
        ...items[idx],
        ...record,
        id,
        createdAt: items[idx].createdAt,
        updatedAt: now,
      };
      items[idx] = updated;
      return { nextState: items, returnValue: updated };
    });
  }

  async remove(id) {
    return this.store.enqueueMutation((items) => {
      const idx = items.findIndex((item) => item.id === id);
      if (idx === -1) {
        return { nextState: items, returnValue: false };
      }
      items.splice(idx, 1);
      return { nextState: items, returnValue: true };
    });
  }

  async replaceAll(newItems) {
    return this.store.enqueueMutation(() => ({
      nextState: Array.isArray(newItems) ? newItems : [],
      returnValue: newItems,
    }));
  }
}

module.exports = CollectionDao;