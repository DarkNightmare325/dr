import { WorkDay } from '../types';
import { toEnglishDigits } from './jalali';

export function getWorkDayForCurrentDate(previous: WorkDay, today: string, currentTime: string): WorkDay {
  if (toEnglishDigits(previous.dateJalali).trim() === toEnglishDigits(today).trim()) return previous;

  return {
    dateJalali: today,
    isOpen: true,
    openedAtJalali: `${today} - ${currentTime}`,
    snapshot: {
      appointmentsCount: 0,
      treatmentsCount: 0,
      grossRevenue: 0,
      insuranceCollected: 0,
      cashCollected: 0,
      posCollected: 0,
      expensesTotal: 0,
      inventoryChanges: 0,
    },
  };
}

/** Treat a previous-date closure as a new open day even before React's rollover tick runs. */
export function isWorkDayOpenForDate(workDay: WorkDay, today: string): boolean {
  return workDay.isOpen || toEnglishDigits(workDay.dateJalali).trim() !== toEnglishDigits(today).trim();
}
