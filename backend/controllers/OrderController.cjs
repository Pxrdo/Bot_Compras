'use strict';

const { registerControllerMap } = require('./ipc.cjs');

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildOrdersCsv(orders) {
  const headers = [
    'createdAt',
    'orderId',
    'confirmationCode',
    'paymentStatus',
    'mode',
    'profileEmail',
    'rfc',
    'productName',
    'quantity',
    'totalAmount',
    'currency',
    'bankCode',
    'cardLast4',
    'fallbackUsed',
    'shippingMethod',
  ];

  const rows = orders.map((order) => headers.map((h) => escapeCsvCell(order[h])).join(','));
  return [headers.join(','), ...rows].join('\n');
}

function registerOrderController(ipcMain, { orderDao, logger = null }) {
  registerControllerMap(
    ipcMain,
    {
      'orders:list': (_event, filter = {}) => {
        const all = orderDao.findAll();
        return all
          .filter((o) => {
            if (filter?.paymentStatus && o.paymentStatus !== filter.paymentStatus) return false;
            if (filter?.profileId && o.profileId !== filter.profileId) return false;
            if (filter?.mode && o.mode !== filter.mode) return false;
            return true;
          })
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      },
      'orders:summary': () => {
        const all = orderDao.findAll();
        const summary = {
          totalOrders: all.length,
          approvedCount: 0,
          pendingCount: 0,
          pending3dsCount: 0,
          declinedCount: 0,
          approvedAmountMxn: 0,
          fallbackUsedCount: 0,
        };
        for (const order of all) {
          if (order.paymentStatus === 'approved') {
            summary.approvedCount += 1;
            summary.approvedAmountMxn += Number(order.totalAmount || 0);
          } else if (order.paymentStatus === 'pending') {
            summary.pendingCount += 1;
          } else if (order.paymentStatus === 'pending_3ds') {
            summary.pending3dsCount += 1;
          } else {
            summary.declinedCount += 1;
          }
          if (order.fallbackUsed) summary.fallbackUsedCount += 1;
        }
        summary.approvedAmountMxn = Number(summary.approvedAmountMxn.toFixed(2));
        return summary;
      },
      'orders:export-csv': () => {
        const all = orderDao
          .findAll()
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        return {
          filename: `orders-${new Date().toISOString().slice(0, 10)}.csv`,
          content: buildOrdersCsv(all),
          count: all.length,
        };
      },
    },
    { logger }
  );
}

module.exports = registerOrderController;