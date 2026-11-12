import test from 'node:test';
import assert from 'node:assert/strict';
import { getWorkDayForCurrentDate } from './workDay';
import { WorkDay } from '../types';

const closedPreviousDay: WorkDay = {
  dateJalali: '۱۴۰۵/۰۸/۲۰',
  isOpen: false,
  openedAtJalali: '۱۴۰۵/۰۸/۲۰ - ۰۸:۰۰',
  closedAtJalali: '۱۴۰۵/۰۸/۲۰ - ۲۰:۰۰',
  closedBy: 'مدیر',
  snapshot: {
    appointmentsCount: 4,
    treatmentsCount: 3,
    grossRevenue: 120000,
    cashCollected: 50000,
    posCollected: 70000,
    expensesTotal: 10000,
    inventoryChanges: 2,
  },
};

test('opens a fresh workday when the saved workday belongs to an earlier Jalali date', () => {
  const next = getWorkDayForCurrentDate(closedPreviousDay, '۱۴۰۵/۰۸/۲۱', '۰۸:۱۵');
  assert.equal(next.dateJalali, '۱۴۰۵/۰۸/۲۱');
  assert.equal(next.isOpen, true);
  assert.equal(next.openedAtJalali, '۱۴۰۵/۰۸/۲۱ - ۰۸:۱۵');
  assert.equal(next.closedAtJalali, undefined);
  assert.deepEqual(next.snapshot, {
    appointmentsCount: 0, treatmentsCount: 0, grossRevenue: 0, insuranceCollected: 0,
    cashCollected: 0, posCollected: 0, expensesTotal: 0, inventoryChanges: 0,
  });
  assert.equal(closedPreviousDay.isOpen, false, 'previous saved record is not mutated');
});

test('does not reopen a workday closed on the current Jalali date', () => {
  const sameDate = getWorkDayForCurrentDate(closedPreviousDay, '1405/08/20', '۲۱:۰۰');
  assert.equal(sameDate, closedPreviousDay);
  assert.equal(sameDate.isOpen, false);
});

test('normalizes Persian and Latin date digits before deciding whether rollover is needed', () => {
  const openToday: WorkDay = { ...closedPreviousDay, dateJalali: '۱۴۰۵/۰۸/۲۰', isOpen: true };
  assert.equal(getWorkDayForCurrentDate(openToday, '1405/08/20', '09:00'), openToday);
});


test('does not let a previous date closure block the new day before state rollover completes', async () => {
  const { isWorkDayOpenForDate } = await import('./workDay');
  assert.equal(isWorkDayOpenForDate(closedPreviousDay, '۱۴۰۵/۰۸/۲۱'), true);
  assert.equal(isWorkDayOpenForDate(closedPreviousDay, '1405/08/20'), false);
  assert.equal(isWorkDayOpenForDate({ ...closedPreviousDay, isOpen: true }, '1405/08/20'), true);
});
