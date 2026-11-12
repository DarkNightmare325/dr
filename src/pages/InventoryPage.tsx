/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Package,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpLeft,
  Plus,
  History,
  CheckCircle2,
  X,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { toPersianDigits } from '../utils/jalali';
import { parseInventoryCountInput } from '../utils/financialValidation';
import { InventoryItem } from '../types';

export const InventoryPage: React.FC = () => {
  const { inventory, inventoryTransactions, addInventoryItem, recordStockMovement } = useClinic();
  const [activeTab, setActiveTab] = useState<'all' | 'low' | 'depleted' | 'transactions'>('all');

  // Movement Modal
  const [selectedItemForTx, setSelectedItemForTx] = useState<InventoryItem | null>(null);
  const [txType, setTxType] = useState<'in' | 'out'>('in');
  const [txQty, setTxQty] = useState('');
  const [txDesc, setTxDesc] = useState('');

  // New Item Modal
  const [isNewItemModalOpen, setIsNewItemModalOpen] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [newItemCategory, setNewItemCategory] = useState<'consumables' | 'tools'>('consumables');
  const [newItemQty, setNewItemQty] = useState('');
  const [newItemThreshold, setNewItemThreshold] = useState('3');
  const [newItemUnit, setNewItemUnit] = useState('عدد');

  const lowStockItems = inventory.filter((i) => i.status === 'low');
  const depletedItems = inventory.filter((i) => i.status === 'depleted');

  const displayedItems =
    activeTab === 'low'
      ? lowStockItems
      : activeTab === 'depleted'
      ? depletedItems
      : inventory;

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

  const handleCreateItemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemName.trim()) {
      alert('نام کالا الزامی است.');
      return;
    }
    const initialQuantity = parseInventoryCountInput(newItemQty, { allowZero: true, emptyValue: 0 });
    const alertThreshold = parseInventoryCountInput(newItemThreshold, { allowZero: true, emptyValue: 3 });
    if (initialQuantity === null || alertThreshold === null) {
      alert('موجودی اولیه و حد هشدار باید عدد صحیحِ غیرمنفی و در محدوده مجاز باشند.');
      return;
    }
    const added = addInventoryItem({
      name: newItemName,
      category: newItemCategory,
      categoryLabel: newItemCategory === 'consumables' ? 'مواد مصرفی' : 'ابزار و تجهیزات',
      quantity: initialQuantity,
      alertThreshold,
      unit: newItemUnit || 'عدد',
    });
    if (!added) {
      alert('ثبت کالا انجام نشد؛ مجوز مدیریت انبار یا اطلاعات ورودی را بررسی کنید.');
      return;
    }
    alert('کالای جدید با موفقیت به انبار اضافه شد.');
    setIsNewItemModalOpen(false);
    setNewItemName('');
    setNewItemQty('');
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

        <button
          onClick={() => setIsNewItemModalOpen(true)}
          className="h-10 px-5 bg-[#8B5CF6] hover:bg-[#9B70FA] text-white text-xs font-bold rounded-xl flex items-center gap-2 shadow-md shadow-[#8B5CF6]/20 cursor-pointer"
        >
          <Plus size={16} />
          <span>افزودن کالای جدید</span>
        </button>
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
              {toPersianDigits(inventory.length)} قلم کالا
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#352746] text-[#8B5CF6] flex items-center justify-center">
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
          همه کالاها ({toPersianDigits(inventory.length)})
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
        <button
          onClick={() => setActiveTab('transactions')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'transactions' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          تاریخچه گردش کالا (کاردکس)
        </button>
      </div>

      {/* Items Table */}
      {activeTab !== 'transactions' ? (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">نام قلم کالا</th>
                  <th className="py-2.5">دسته‌بندی</th>
                  <th className="py-2.5">موجودی فعلی</th>
                  <th className="py-2.5">حداقل آستانه هشدار</th>
                  <th className="py-2.5">وضعیت انبار</th>
                  <th className="py-2.5 text-center">ثبت ورود / خروج</th>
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
                    <td className="py-3 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          onClick={() => {
                            setSelectedItemForTx(item);
                            setTxType('in');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#2EC4A6]/20 hover:bg-[#2EC4A6]/30 text-[#2EC4A6] font-semibold flex items-center gap-1"
                        >
                          <ArrowDownRight size={13} />
                          <span>ورود</span>
                        </button>
                        <button
                          onClick={() => {
                            setSelectedItemForTx(item);
                            setTxType('out');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#EF5B6B]/20 hover:bg-[#EF5B6B]/30 text-[#EF5B6B] font-semibold flex items-center gap-1"
                        >
                          <ArrowUpLeft size={13} />
                          <span>خروج</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Transactions Log */
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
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
                {inventoryTransactions.map((tx) => (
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
              </tbody>
            </table>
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
                  className="h-10 px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white font-bold"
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
              <h3 className="text-sm font-bold text-[#F4F3F8]">تعریف کالای جدید در انبار</h3>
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
                  <label className="block text-[#B9B8C8] mb-1 font-medium">موجودی اولیه</label>
                  <input
                    type="number"
                    value={newItemQty}
                    onChange={(e) => setNewItemQty(e.target.value)}
                    placeholder="۰"
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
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
                  className="h-10 px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white font-bold"
                >
                  ذخیره در انبار
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
