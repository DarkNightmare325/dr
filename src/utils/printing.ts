/**
 * Central print entry point for every clinic document and report.
 * Only one explicitly selected .print-surface is made visible to Chromium's
 * print compositor; the rest of the Electron application stays hidden.
 */
export const printElement = (selector: string): boolean => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;

  const target = document.querySelector<HTMLElement>(selector);
  if (!target || !target.classList.contains('print-surface')) return false;

  document.querySelectorAll<HTMLElement>('[data-print-active="true"]').forEach((element) => {
    element.removeAttribute('data-print-active');
  });

  const cleanup = () => {
    target.removeAttribute('data-print-active');
    window.removeEventListener('afterprint', cleanup);
  };

  target.setAttribute('data-print-active', 'true');
  window.addEventListener('afterprint', cleanup);

  try {
    window.print();
    return true;
  } catch (error) {
    cleanup();
    throw error;
  }
};
