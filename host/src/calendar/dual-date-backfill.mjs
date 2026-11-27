import { jalaliToGregorianIsoDate } from './jalali-date.mjs';

const BACKFILL_LOCK_KEY = '7341902612';

const DATE_PAIRS = Object.freeze([
  { table: 'dr.patients', id: 'id', jalali: 'birth_date_jalali', gregorian: 'birth_date_gregorian' },
  { table: 'dr.patients', id: 'id', jalali: 'registration_date_jalali', gregorian: 'registration_date_gregorian' },
  { table: 'dr.treatment_events', id: 'id', jalali: 'service_date_jalali', gregorian: 'service_date_gregorian' },
  { table: 'dr.treatment_clinical_versions', id: 'id', jalali: 'service_date_jalali', gregorian: 'service_date_gregorian' },
  { table: 'dr.clinic_service_tariff_versions', id: 'id', jalali: 'effective_from_jalali', gregorian: 'effective_from_gregorian' },
  { table: 'dr.clinic_service_tariff_versions', id: 'id', jalali: 'effective_to_jalali', gregorian: 'effective_to_gregorian' },
  { table: 'dr.insurance_contracts', id: 'id', jalali: 'effective_from_jalali', gregorian: 'effective_from_gregorian' },
  { table: 'dr.insurance_contracts', id: 'id', jalali: 'expiry_date_jalali', gregorian: 'expiry_date_gregorian' },
  { table: 'dr.tariff_versions', id: 'id', jalali: 'effective_from_jalali', gregorian: 'effective_from_gregorian' },
  { table: 'dr.tariff_versions', id: 'id', jalali: 'effective_to_jalali', gregorian: 'effective_to_gregorian' },
  { table: 'dr.patient_insurance_referrals', id: 'id', jalali: 'issued_date_jalali', gregorian: 'issued_date_gregorian' },
  { table: 'dr.patient_insurance_referrals', id: 'id', jalali: 'expiry_date_jalali', gregorian: 'expiry_date_gregorian' },
]);

/**
 * Backfills only missing Gregorian equivalents. Jalali values are never rewritten.
 * Runs before the Host starts accepting requests and is safe to repeat.
 */
export async function backfillDualCalendarDates(pool) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('A PostgreSQL pool is required.');
  const client = await pool.connect();
  const counts = {};
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [BACKFILL_LOCK_KEY]);
    for (const pair of DATE_PAIRS) {
      const selected = await client.query(
        'SELECT ' + pair.id + '::text AS id, ' + pair.jalali + '::text AS jalali ' +
        'FROM ' + pair.table + ' WHERE ' + pair.jalali + ' IS NOT NULL AND ' +
        pair.gregorian + ' IS NULL ORDER BY ' + pair.id,
      );
      let updated = 0;
      for (const row of selected.rows) {
        const gregorian = jalaliToGregorianIsoDate(row.jalali);
        const result = await client.query(
          'UPDATE ' + pair.table + ' SET ' + pair.gregorian + ' = $2::date ' +
          'WHERE ' + pair.id + ' = $1::uuid AND ' + pair.gregorian + ' IS NULL',
          [row.id, gregorian],
        );
        updated += result.rowCount;
      }
      counts[pair.table + '.' + pair.jalali] = updated;
    }
    await client.query('COMMIT');
    return Object.freeze(counts);
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* Preserve the conversion error. */ }
    throw error;
  } finally {
    client.release();
  }
}
