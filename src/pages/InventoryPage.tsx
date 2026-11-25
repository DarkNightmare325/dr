/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Package,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpLeft,
  Plus,
  History,
  CheckCircle2,
  X,
  Search,
  Edit2,
  Trash2,
  Download,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { toPersianDigits } from '../utils/jalali';
import { parseInventoryCountInput } from '../utils/financialValidation';
import { InventoryItem, InventoryTransaction } from '../types';
import { hasPermission } from '../utils/authorization';
import { createInventoryCsv, filterInventoryItems, InventoryCategoryFilter, InventoryTransactionSort, InventoryTransactionTypeFilter } from '../utils/inventoryManagement';

export const InventoryPage: React.FC = () => {
  const { inventory, queryInventoryTransactions, addInventoryItem, updateInventoryItem, deactivateInventoryItem, recordStockMovement, currentUser } = useClinic();
  const canManageInventory = hasPermission(currentUser, 'manage_inventory');
  const canCreateInventory = canManageInventory || hasPermission(currentUser, 'create_inventory_items');
  const canEditInventory = canManageInventory || hasPermission(currentUser, 'edit_inventory_items');
  const canDeleteInventory = canManageInventory || hasPermission(currentUser, 'delete_inventory_items');
  const canAdjustInventory = canManageInventory || hasPermission(currentUser, 'adjust_inventory');
  const canReadInventoryCatalogue = hasPermission(currentUser, 'view_inventory') || canManageInventory ||
    hasPermission(currentUser, 'export_inventory') || canCreateInventory || hasPermission(currentUser, 'edit_inventory_items') ||
    hasPermission(currentUser, 'delete_inventory_items') || hasPermission(currentUser, 'adjust_inventory') ||
    hasPermission(currentUser, 'view_accounting');
  const canExportInventory = hasPermission(currentUser, 'export_inventory') && canReadInventoryCatalogue;
  const canViewInventoryTransactions = canManageInventory ||
    hasPermission(currentUser, 'view_inventory_transactions') ||
    hasPermission(currentUser, 'adjust_inventory') ||
    hasPermission(currentUser, 'view_accounting');
  const [activeTab, setActiveTab] = useState<'all' | 'low' | 'depleted' | 'transactions'>(() =>
    !canReadInventoryCatalogue && canViewInventoryTransactions ? 'transactions' : 'all'
  );
  const [itemSearch, setItemSearch] = useState('');
  const [itemCategoryFilter, setItemCategoryFilter] = useState<InventoryCategoryFilter>('all');
  const [transactionSearch, setTransactionSearch] = useState('');
  const [transactionTypeFilter, setTransactionTypeFilter] = useState<InventoryTransactionTypeFilter>('all');
  const [transactionSort, setTransactionSort] = useState<InventoryTransactionSort>('newest');
  const [transactionRows, setTransactionRows] = useState<InventoryTransaction[]>([]);
  const [transactionTotal, setTransactionTotal] = useState(0);
  const [transactionNextCursor, setTransactionNextCursor] = useState<number | null>(null);
  const [transactionHasMore, setTransactionHasMore] = useState(false);
  const [transactionLoading, setTransactionLoading] = useState(false);
  const [transactionError, setTransactionError] = useState('');
  const transactionRequestRef = useRef(0);

  // Movement Modal
  const [selectedItemForTx, setSelectedItemForTx] = useState<InventoryItem | null>(null);
  const [txType, setTxType] = useState<'in' | 'out'>('in');
  const [txQty, setTxQty] = useState('');
  const [txDesc, setTxDesc] = useState('');

  // New Item Modal
  const [isNewItemModalOpen, setIsNewItemModalOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [newItemName, setNewItemName] = useState('');
  const [newItemCategory, setNewItemCategory] = useState<'consumables' | 'tools'>('consumables');
  const [newItemQty, setNewItemQty] = useState('');
  const [newItemThreshold, setNewItemThreshold] = useState('3');
  const [newItemUnit, setNewItemUnit] = useState('عدد');

  const activeInventory = inventory.filter((item) => item.isActive !== false);
  const lowStockItems = activeInventory.filter((item) => item.status === 'low');
  const depletedItems = activeInventory.filter((item) => item.status === 'depleted');
  const baseDisplayedItems = activeTab === 'low' ? lowStockItems : activeTab === 'depleted' ? depletedItems : activeInventory;
  const displayedItems = filterInventoryItems(baseDisplayedItems, itemSearch, itemCategoryFilter);
  useEffect(() => {
    if (activeTab !== 'transactions' || !canViewInventoryTransactions) return;
    const requestId = ++transactionRequestRef.current;
    let active = true;
    setTransactionLoading(true);
    setTransactionError('');
    queryInventoryTransactions({
      query: transactionSearch, type: transactionTypeFilter, sort: transactionSort,
      limit: 100, cursor: null,
    }).then(page => {
      if (!active || requestId !== transactionRequestRef.current) return;
      setTransactionRows(page.records);
      setTransactionTotal(page.total);
      setTransactionNextCursor(page.nextCursor);
      setTransactionHasMore(page.hasMore);
    }).catch(error => {
      if (!active || requestId !== transactionRequestRef.current) return;
      setTransactionRows([]);
      setTransactionTotal(0);
      setTransactionNextCursor(null);
      setTransactionHasMore(false);
      setTransactionError(error instanceof Error ? error.message : 'دریافت تاریخچه گردش انبار ناموفق بود.');
    }).finally(() => {
      if (active && requestId === transactionRequestRef.current) setTransactionLoading(false);
    });
    return () => { active = false; };
  }, [activeTab, canViewInventoryTransactions, transactionSearch, transactionTypeFilter, transactionSort, queryInventoryTransactions]);

  const loadMoreTransactions = async () => {
    if (transactionLoading || !transactionHasMore || transactionNextCursor === null) return;
    const requestId = ++transactionRequestRef.current;
    setTransactionLoading(true);
    setTransactionError('');
    try {
      const page = await queryInventoryTransactions({
        query: transactionSearch, type: transactionTypeFilter, sort: transactionSort,
        limit: 100, cursor: transactionNextCursor,
      });
      if (requestId !== transactionRequestRef.current) return;
      setTransactionRows(previous => [...previous, ...page.records].slice(-500));
      setTransactionTotal(page.total);
      setTransactionNextCursor(page.nextCursor);
      setTransactionHasMore(page.hasMore);
    } catch (error) {
      if (requestId === transactionRequestRef.current) setTransactionError(error instanceof Error ? error.message : 'دریافت صفحه بعدی گردش انبار ناموفق بود.');
    } finally {
      if (requestId === transactionRequestRef.current) setTransactionLoading(false);
    }
  };

  const handleStockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItemForTx) return;
    const qty = parseInventoryCountInput(txQty, { allowZero: false });
    if (qty === null) {
      alert('لطفاً تعداد معتبر را وارد کنید.');
      return;
    }

    const success = recordStockMovement(
      selectedItemForTx.id,
      txType,
      qty,
      txDesc || (txType === 'in' ? 'ورود به انبار' : 'خروج از انبار')
    );

    if (!success) {
      alert('ثبت گردش انبار انجام نشد؛ روز کاری ممکن است بسته باشد، کالا یافت نشود یا موجودی کافی نباشد.');
      return;
    }

    alert('تراکنش انبار با موفقیت ثبت شد.');
    setSelectedItemForTx(null);
    setTxQty('');
    setTxDesc('');
  };

  const resetItemForm = () => {
    setEditingItemId(null); setNewItemName(''); setNewItemCategory('consumables');
    setNewItemQty(''); setNewItemThreshold('3'); setNewItemUnit('عدد');
  };

  const openEditItem = (item: InventoryItem) => {
    setEditingItemId(item.id); setNewItemName(item.name); setNewItemCategory(item.category);
    setNewItemQty(String(item.quantity)); setNewItemThreshold(String(item.alertThreshold));
    setNewItemUnit(item.unit); setIsNewItemModalOpen(true);
  };

  const handleDeactivateItem = (item: InventoryItem) => {
    if (!window.confirm(`کالای «${item.name}» از فهرست فعال انبار خارج شود؟ سوابق گردش آن حفظ خواهد شد.`)) return;
    if (!deactivateInventoryItem(item.id)) {
      alert('غیرفعال‌سازی کالا انجام نشد؛ مجوز یا وضعیت کالا را بررسی کنید.');
      return;
    }
    alert('کالا غیرفعال شد و سوابق کاردکس آن حفظ شد.');
  };

  const downloadCurrentCsv = async () => {
    try {
      let rows: (string | number | null | undefined)[][];
      if (activeTab === 'transactions') {
        const transactionCsvRows: (string | number | null | undefined)[][] = [
          ['تاریخ', 'نام کالا', 'نوع گردش', 'تعداد', 'شرح', 'ثبت‌کننده'],
        ];
        let cursor: number | null = null;
        let hasMore = true;
        while (hasMore) {
          const page = await queryInventoryTransactions({
            query: transactionSearch,
            type: transactionTypeFilter,
            sort: transactionSort,
            limit: 200,
            cursor,
          });
          transactionCsvRows.push(...page.records.map(tx => [
            tx.dateJalali, tx.itemName, tx.type === 'in' ? 'ورود' : 'خروج',
            tx.quantity, tx.description, tx.createdBy,
          ]));
          if (!page.records.length) break;
          if (page.nextCursor === cursor && page.hasMore) {
            throw new Error('صفحه‌بندی خروجی گردش انبار متوقف شد.');
          }
          cursor = page.nextCursor;
          hasMore = page.hasMore;
        }
        rows = transactionCsvRows;
      } else {
        rows = [
          ['نام کالا', 'دسته‌بندی', 'موجودی', 'حد هشدار', 'واحد', 'وضعیت'],
          ...displayedItems.map(item => [
            item.name, item.categoryLabel, item.quantity, item.alertThreshold, item.unit, item.status,
          ]),
        ];
      }
      const blob = new Blob([createInventoryCsv(rows)], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = activeTab === 'transactions' ? 'inventory-transactions.csv' : 'inventory-items.csv';
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'ساخت خروجی انبار ناموفق بود.');
    }
  };

  const handleCreateItemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemName.trim()) { alert('نام کالا الزامی است.'); return; }
    const alertThreshold = parseInventoryCountInput(newItemThreshold, { allowZero: true, emptyValue: 3 });
    if (alertThreshold === null) { alert('حد هشدار باید عدد صحیحِ غیرمنفی و معتبر باشد.'); return; }
    const categoryLabel = newItemCategory === 'consumables' ? 'مواد مصرفی' : 'ابزار و تجهیزات';
    const unit = newItemUnit.trim() || 'عدد';
    if (editingItemId) {
      const updated = updateInventoryItem(editingItemId, { name: newItemName, category: newItemCategory, categoryLabel, alertThreshold, unit });
      if (!updated) { alert('ویرایش کالا انجام نشد؛ نام تکراری، مجوز یا اطلاعات ورودی را بررسی کنید.'); return; }
      alert('اطلاعات کالا با موفقیت ویرایش شد. موجودی فقط از مسیر گردش انبار تغییر می‌کند.');
    } else {
      const initialQuantity = parseInventoryCountInput(newItemQty, { allowZero: true, emptyValue: 0 });
      if (initialQuantity === null) { alert('موجودی اولیه باید عدد صحیحِ غیرمنفی و معتبر باشد.'); return; }
      const added = addInventoryItem({ name: newItemName, category: newItemCategory, categoryLabel, quantity: initialQuantity, alertThreshold, unit });
      if (!added) { alert('ثبت کالا انجام نشد؛ نام تکراری، مجوز یا اطلاعات ورودی را بررسی کنید.'); return; }
      alert('کالای جدید با موفقیت به انبار اضافه شد.');
    }
    setIsNewItemModalOpen(false); resetItemForm();
  };

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">مدیریت انبار، کاردکس و موجودی ملزومات</h2>
          <p className="text-xs text-[#B9B8C8]">
            کنترل لحظه‌ای مواد مصرفی، آستانه هشدار کسری و جلوگیری از منفی شدن موجودی
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
        {canExportInventory && <button type="button" onClick={downloadCurrentCsv} className="h-10 px-4 bg-[#343644] hover:bg-[#3D4050] text-[#B9B8C8] text-xs font-semibold rounded-xl flex items-center gap-2 border border-[#3D4050]"><Download size={15} /> خروجی CSV</button>}
        {canCreateInventory && <button
          onClick={() => { resetItemForm(); setIsNewItemModalOpen(true); }}
          className="h-10 px-5 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-bold rounded-xl flex items-center gap-2 shadow-md shadow-[#59A7F5]/20 cursor-pointer"
        >
          <Plus size={16} />
          <span>افزودن کالای جدید</span>
        </button>}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div
          onClick={() => setActiveTab('all')}
          className="bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] rounded-2xl p-4 flex items-center justify-between cursor-pointer transition-colors"
        >
          <div>
            <span className="text-xs text-[#85869A]">کل اقلام ثبت شده انبار</span>
            <div className="text-xl font-bold text-[#F4F3F8] mt-1 tabular-nums">
              {toPersianDigits(activeInventory.length)} قلم کالا
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#2B2D39] text-[#59A7F5] flex items-center justify-center">
            <Package size={20} />
          </div>
        </div>

        <div
          onClick={() => setActiveTab('low')}
          className="bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] rounded-2xl p-4 flex items-center justify-between cursor-pointer transition-colors"
        >
          <div>
            <span className="text-xs text-[#F5B544] font-medium">اقلام رو به اتمام (کمتر از حد هشدار)</span>
            <div className="text-xl font-bold text-[#F5B544] mt-1 tabular-nums">
              {toPersianDigits(lowStockItems.length)} قلم نیازمند سفارش
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#F5B544]/15 text-[#F5B544] flex items-center justify-center">
            <AlertTriangle size={20} />
          </div>
        </div>

        <div
          onClick={() => setActiveTab('depleted')}
          className="bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] rounded-2xl p-4 flex items-center justify-between cursor-pointer transition-colors"
        >
          <div>
            <span className="text-xs text-[#EF5B6B] font-medium">اقلام ناموجود (موجودی صفر)</span>
            <div className="text-xl font-bold text-[#EF5B6B] mt-1 tabular-nums">
              {toPersianDigits(depletedItems.length)} قلم اتمام یافته
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#EF5B6B]/15 text-[#EF5B6B] flex items-center justify-center">
            <AlertTriangle size={20} />
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-[#30323E] pb-2 text-xs font-medium">
        <button
          onClick={() => setActiveTab('all')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'all' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          همه کالاها ({toPersianDigits(activeInventory.length)})
        </button>
        <button
          onClick={() => setActiveTab('low')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'low' ? 'bg-[#352746] text-[#F5B544] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          هشدار کسری موجودی ({toPersianDigits(lowStockItems.length)})
        </button>
        <button
          onClick={() => setActiveTab('depleted')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'depleted' ? 'bg-[#352746] text-[#EF5B6B] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          ناموجودها ({toPersianDigits(depletedItems.length)})
        </button>
        {canViewInventoryTransactions && <button
          type="button"
          onClick={() => setActiveTab('transactions')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'transactions' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          تاریخچه گردش کالا (کاردکس)
        </button>}
      </div>

      {/* Items Table */}
      {activeTab !== 'transactions' || !canViewInventoryTransactions ? (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
          <div className="mb-4 flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1"><input type="search" value={itemSearch} onChange={(event) => setItemSearch(event.target.value)} placeholder="جستجوی نام کالا، دسته‌بندی یا واحد..." className="w-full h-9 bg-[#343644] border border-[#3D4050] rounded-lg px-3 pr-9 text-xs text-[#F4F3F8]" /><Search size={14} className="absolute right-3 top-3 text-[#85869A]" /></div>
            <select value={itemCategoryFilter} onChange={(event) => setItemCategoryFilter(event.target.value as InventoryCategoryFilter)} className="h-9 bg-[#343644] border border-[#3D4050] rounded-lg px-3 text-xs text-[#F4F3F8]"><option value="all">همه دسته‌بندی‌ها</option><option value="consumables">مواد مصرفی</option><option value="tools">ابزار و تجهیزات</option></select>
          </div>
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">نام قلم کالا</th>
                  <th className="py-2.5">دسته‌بندی</th>
                  <th className="py-2.5">موجودی فعلی</th>
                  <th className="py-2.5">حداقل آستانه هشدار</th>
                  <th className="py-2.5">وضعیت انبار</th>
                  {canAdjustInventory && <th className="py-2.5 text-center">ثبت ورود / خروج</th>}
                  {(canEditInventory || canDeleteInventory) && <th className="py-2.5 text-center">مدیریت</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {displayedItems.map((item) => (
                  <tr key={item.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-bold text-[#F4F3F8]">{item.name}</td>
                    <td className="py-3 text-[#B9B8C8]">{item.categoryLabel}</td>
                    <td className="py-3">
                      <span className={`font-bold tabular-nums text-sm ${
                        item.quantity <= 0 ? 'text-[#EF5B6B]' : item.quantity <= item.alertThreshold ? 'text-[#F5B544]' : 'text-[#2EC4A6]'
                      }`}>
                        {toPersianDigits(item.quantity)} {item.unit}
                      </span>
                    </td>
                    <td className="py-3 tabular-nums text-[#85869A]">{toPersianDigits(item.alertThreshold)} {item.unit}</td>
                    <td className="py-3">
                      {item.status === 'normal' && (
                        <span className="px-2 py-0.5 rounded-md bg-[#2EC4A6]/20 text-[#2EC4A6] text-[11px] font-semibold">موجودی کافی</span>
                      )}
                      {item.status === 'low' && (
                        <span className="px-2 py-0.5 rounded-md bg-[#F5B544]/20 text-[#F5B544] text-[11px] font-semibold">رو به اتمام</span>
                      )}
                      {item.status === 'depleted' && (
                        <span className="px-2 py-0.5 rounded-md bg-[#EF5B6B]/20 text-[#EF5B6B] text-[11px] font-semibold">ناموجود</span>
                      )}
                    </td>
                    {canAdjustInventory && <td className="py-3 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <button type="button" onClick={() => { setSelectedItemForTx(item); setTxType('in'); }} className="px-2.5 py-1 rounded-lg bg-[#2EC4A6]/20 hover:bg-[#2EC4A6]/30 text-[#2EC4A6] font-semibold flex items-center gap-1"><ArrowDownRight size={13} /><span>ورود</span></button>
                        <button type="button" onClick={() => { setSelectedItemForTx(item); setTxType('out'); }} className="px-2.5 py-1 rounded-lg bg-[#EF5B6B]/20 hover:bg-[#EF5B6B]/30 text-[#EF5B6B] font-semibold flex items-center gap-1"><ArrowUpLeft size={13} /><span>خروج</span></button>
                      </div>
                    </td>}
                    {(canEditInventory || canDeleteInventory) && <td className="py-3 text-center"><div className="flex items-center justify-center gap-2">
                      {canEditInventory && <button type="button" onClick={() => openEditItem(item)} title="ویرایش کالا" aria-label={`ویرایش ${item.name}`} className="text-[#B9B8C8] hover:text-[#59A7F5]"><Edit2 size={15} /></button>}
                      {canDeleteInventory && <button type="button" onClick={() => handleDeactivateItem(item)} title="غیرفعال‌سازی با حفظ سوابق" aria-label={`غیرفعال‌سازی ${item.name}`} className="text-[#B9B8C8] hover:text-[#EF5B6B]"><Trash2 size={15} /></button>}
                    </div></td>}
                  </tr>
                ))}
                {displayedItems.length === 0 && <tr><td colSpan={5 + (canAdjustInventory ? 1 : 0) + (canEditInventory || canDeleteInventory ? 1 : 0)} className="py-8 text-center text-[#85869A]">کالایی مطابق جستجو و فیلتر پیدا نشد.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Transactions Log */
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
          <div className="mb-4 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input type="search" value={transactionSearch} onChange={(event) => setTransactionSearch(event.target.value)} placeholder="جستجوی کالا، شرح یا ثبت‌کننده..." className="h-9 bg-[#343644] border border-[#3D4050] rounded-lg px-3 text-xs text-[#F4F3F8]" />
            <select value={transactionTypeFilter} onChange={(event) => setTransactionTypeFilter(event.target.value as InventoryTransactionTypeFilter)} className="h-9 bg-[#343644] border border-[#3D4050] rounded-lg px-3 text-xs text-[#F4F3F8]"><option value="all">همه گردش‌ها</option><option value="in">ورود به انبار</option><option value="out">خروج از انبار</option></select>
            <select value={transactionSort} onChange={(event) => setTransactionSort(event.target.value as InventoryTransactionSort)} className="h-9 bg-[#343644] border border-[#3D4050] rounded-lg px-3 text-xs text-[#F4F3F8]"><option value="newest">جدیدترین ابتدا</option><option value="oldest">قدیمی‌ترین ابتدا</option></select>
          </div>
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">تاریخ</th>
                  <th className="py-2.5">نام کالا</th>
                  <th className="py-2.5">نوع گردش</th>
                  <th className="py-2.5">تعداد / مقدار</th>
                  <th className="py-2.5">شرح و علت جابجایی</th>
                  <th className="py-2.5">کاربر ثبت‌کننده</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {transactionRows.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 tabular-nums">{toPersianDigits(tx.dateJalali)}</td>
                    <td className="py-3 font-bold text-[#F4F3F8]">{tx.itemName}</td>
                    <td className="py-3">
                      <span className={`px-2 py-0.5 rounded-md font-semibold text-[10px] ${
                        tx.type === 'in' ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-[#EF5B6B]/20 text-[#EF5B6B]'
                      }`}>
                        {tx.type === 'in' ? 'ورود به انبار' : 'خروج از انبار'}
                      </span>
                    </td>
                    <td className="py-3 font-bold tabular-nums">{toPersianDigits(tx.quantity)}</td>
                    <td className="py-3 text-[#B9B8C8]">{tx.description}</td>
                    <td className="py-3 text-[#85869A]">{tx.createdBy}</td>
                  </tr>
                ))}
                {transactionRows.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-[#85869A]">{transactionLoading ? 'در حال دریافت گردش‌ها…' : 'گردشی مطابق فیلترها پیدا نشد.'}</td></tr>}
              </tbody>
            </table>
          </div>
          {transactionError && <p role="alert" className="mt-3 text-xs text-rose-300">{transactionError}</p>}
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-[11px] text-[#85869A]">
              نمایش {toPersianDigits(transactionRows.length)} از {toPersianDigits(transactionTotal)} گردش
            </span>
            {transactionHasMore && <button type="button" disabled={transactionLoading} onClick={() => void loadMoreTransactions()}
              className="h-9 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-4 text-xs font-bold text-[#D8D7E1] disabled:opacity-50">
              {transactionLoading ? 'در حال دریافت…' : 'نمایش موارد بیشتر'}
            </button>}
          </div>
        </div>
      )}

      {/* STOCK MOVEMENT MODAL */}
      {selectedItemForTx && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                {txType === 'in' ? 'ثبت ورود کالا به انبار' : 'ثبت خروج کالا از انبار'}
              </h3>
              <button onClick={() => setSelectedItemForTx(null)} className="text-[#85869A] hover:text-[#F4F3F8]">✕</button>
            </div>

            <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E] space-y-1">
              <span className="text-[#85869A]">کالای انتخابی:</span>
              <div className="font-bold text-[#F4F3F8] text-sm">{selectedItemForTx.name}</div>
              <div className="text-[#B9B8C8]">
                موجودی فعلی: <strong className="text-[#2EC4A6] tabular-nums">{toPersianDigits(selectedItemForTx.quantity)} {selectedItemForTx.unit}</strong>
              </div>
            </div>

            <form onSubmit={handleStockSubmit} className="space-y-4">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">نوع تراکنش</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTxType('in')}
                    className={`py-2 rounded-xl font-bold border transition-colors ${
                      txType === 'in' ? 'bg-[#2EC4A6] text-[#171821] border-[#2EC4A6]' : 'bg-[#343644] text-[#B9B8C8] border-[#3D4050]'
                    }`}
                  >
                    ورود به انبار (+)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTxType('out')}
                    className={`py-2 rounded-xl font-bold border transition-colors ${
                      txType === 'out' ? 'bg-[#EF5B6B] text-white border-[#EF5B6B]' : 'bg-[#343644] text-[#B9B8C8] border-[#3D4050]'
                    }`}
                  >
                    خروج از انبار (-)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تعداد ({selectedItemForTx.unit}) *</label>
                <input
                  type="number"
                  value={txQty}
                  onChange={(e) => setTxQty(e.target.value)}
                  placeholder="مثلاً: ۵"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">شرح یا بابت جابجایی</label>
                <input
                  type="text"
                  value={txDesc}
                  onChange={(e) => setTxDesc(e.target.value)}
                  placeholder="مثال: خرید از شرکت پخش یا تحویل به یونیت ۲"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setSelectedItemForTx(null)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8]"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold"
                >
                  ثبت گردش کالا
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* NEW ITEM MODAL */}
      {isNewItemModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">{editingItemId ? 'ویرایش اطلاعات کالا' : 'تعریف کالای جدید در انبار'}</h3>
              <button onClick={() => setIsNewItemModalOpen(false)} className="text-[#85869A] hover:text-[#F4F3F8]">✕</button>
            </div>

            <form onSubmit={handleCreateItemSubmit} className="space-y-4">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">نام کالا / مواد مصرفی *</label>
                <input
                  type="text"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder="مثلاً: کامپوزیت توکویاما شید A3"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">دسته‌بندی</label>
                <select
                  value={newItemCategory}
                  onChange={(e) => setNewItemCategory(e.target.value as any)}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="consumables">مواد مصرفی</option>
                  <option value="tools">ابزار و تجهیزات</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">{editingItemId ? 'موجودی فعلی (فقط از گردش انبار تغییر می‌کند)' : 'موجودی اولیه'}</label>
                  {editingItemId ? <div className="h-10 flex items-center px-3 rounded-xl bg-[#171821] border border-[#30323E] text-[#B9B8C8]">{toPersianDigits(newItemQty)}</div> : <input type="number" min="0" step="1" value={newItemQty} onChange={(e) => setNewItemQty(e.target.value)} placeholder="۰" className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" />}
                </div>
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">واحد سنجش</label>
                  <input
                    type="text"
                    value={newItemUnit}
                    onChange={(e) => setNewItemUnit(e.target.value)}
                    placeholder="بسته، عدد، قوطی"
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">حداقل آستانه هشدار کسری</label>
                <input
                  type="number"
                  value={newItemThreshold}
                  onChange={(e) => setNewItemThreshold(e.target.value)}
                  placeholder="۳"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsNewItemModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8]"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold"
                >
                  {editingItemId ? 'ذخیره تغییرات کالا' : 'ذخیره در انبار'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
