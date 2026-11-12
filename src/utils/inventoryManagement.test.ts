import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryItem, InventoryTransaction } from '../types';
import { createInventoryCsv, filterInventoryItems, filterInventoryTransactions, hasDuplicateInventoryName, normalizeInventoryText } from './inventoryManagement';

const item = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'item-1', name: 'کامپوزیت A3', category: 'consumables', categoryLabel: 'مواد مصرفی',
  quantity: 5, alertThreshold: 2, unit: 'عدد', status: 'normal', ...overrides,
});
const transaction = (overrides: Partial<InventoryTransaction> = {}): InventoryTransaction => ({
  id: 'tx-1', itemId: 'item-1', itemName: 'کامپوزیت A3', type: 'in',
  quantity: 2, dateJalali: '1405/08/20', description: 'خرید', createdBy: 'مدیر', ...overrides,
});

test('normalizes Persian/Arabic names and rejects duplicate active inventory labels', () => {
  assert.equal(normalizeInventoryText('  كيت  A3  '), 'کیت a3');
  assert.equal(hasDuplicateInventoryName([item({ name: 'کامپوزیت  A3' })], ' کامپوزیت A3 '), true);
  assert.equal(hasDuplicateInventoryName([item({ name: 'کیت A3' })], 'كيت A3'), true);
  assert.equal(hasDuplicateInventoryName([item({ name: 'کیت A3' })], 'کیت A3', 'item-1'), false);
  assert.equal(hasDuplicateInventoryName([item({ name: 'کیت A3', isActive: false })], 'کیت A3'), false);
});

test('filters active inventory by category and normalized text', () => {
  const items = [item(), item({ id: 'item-2', name: 'آمالگام', category: 'tools', categoryLabel: 'ابزار و تجهیزات' }), item({ id: 'item-3', name: 'کیت قدیمی', isActive: false })];
  assert.deepEqual(filterInventoryItems(items, '', 'all').map(entry => entry.id), ['item-1', 'item-2']);
  assert.deepEqual(filterInventoryItems(items, 'آمالگام', 'tools').map(entry => entry.id), ['item-2']);
  assert.deepEqual(filterInventoryItems(items, 'کامپوزیت', 'tools'), []);
});

test('filters and sorts inventory transactions by type and Jalali date', () => {
  const entries = [
    transaction({ id: 'tx-20', dateJalali: '۱۴۰۵/۰۸/۲۰', type: 'in' }),
    transaction({ id: 'tx-18', dateJalali: '1405/08/18', type: 'out', description: 'مصرف' }),
    transaction({ id: 'tx-19', dateJalali: '1405/08/19', type: 'in', description: 'خرید جدید' }),
  ];
  assert.deepEqual(filterInventoryTransactions(entries, '', 'in', 'newest').map(entry => entry.id), ['tx-20', 'tx-19']);
  assert.deepEqual(filterInventoryTransactions(entries, 'مصرف', 'all', 'oldest').map(entry => entry.id), ['tx-18']);
  assert.deepEqual(filterInventoryTransactions(entries, '', 'all', 'oldest').map(entry => entry.id), ['tx-18', 'tx-19', 'tx-20']);
});

test('creates UTF-8 CSV with proper escaping and spreadsheet formula protection', () => {
  const csv = createInventoryCsv([['نام کالا', 'شرح'], ['کیت "آزمایشی"', '=HYPERLINK("https://bad.example")']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"کیت ""آزمایشی"""'));
  assert.ok(csv.includes('"\'=HYPERLINK'));
});
