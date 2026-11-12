import { InventoryItem, InventoryTransaction } from '../types';
import { toEnglishDigits } from './jalali';

export type InventoryCategoryFilter = 'all' | InventoryItem['category'];
export type InventoryTransactionTypeFilter = 'all' | InventoryTransaction['type'];
export type InventoryTransactionSort = 'newest' | 'oldest';

export function normalizeInventoryText(value: string): string {
  return toEnglishDigits(String(value ?? ''))
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\s+/g, ' ').trim().toLocaleLowerCase('fa-IR');
}

export function hasDuplicateInventoryName(inventory: readonly InventoryItem[], name: string, excludeId?: string): boolean {
  const normalized = normalizeInventoryText(name);
  if (!normalized) return false;
  return inventory.some(item => item.id !== excludeId && item.isActive !== false && normalizeInventoryText(item.name) === normalized);
}

export function filterInventoryItems(inventory: readonly InventoryItem[], query: string, category: InventoryCategoryFilter = 'all'): InventoryItem[] {
  const q = normalizeInventoryText(query);
  return inventory.filter(item =>
    item.isActive !== false &&
    (category === 'all' || item.category === category) &&
    (!q || [item.name, item.categoryLabel, item.unit].some(value => normalizeInventoryText(value || '').includes(q))),
  );
}

export function filterInventoryTransactions(
  transactions: readonly InventoryTransaction[],
  query: string,
  type: InventoryTransactionTypeFilter = 'all',
  sort: InventoryTransactionSort = 'newest',
): InventoryTransaction[] {
  const q = normalizeInventoryText(query);
  return transactions.filter(entry =>
    (type === 'all' || entry.type === type) &&
    (!q || [entry.itemName, entry.description, entry.createdBy].some(value => normalizeInventoryText(value || '').includes(q))),
  ).slice().sort((a, b) => {
    const order = toEnglishDigits(a.dateJalali || '').localeCompare(toEnglishDigits(b.dateJalali || ''));
    if (order) return sort === 'newest' ? -order : order;
    return sort === 'newest' ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id);
  });
}

function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[\s]*[=+@\-]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

export function createInventoryCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}
