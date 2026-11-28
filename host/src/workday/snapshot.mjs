export const WORKDAY_SNAPSHOT_SQL = `
WITH insurer_settlement_business_dates AS (
  SELECT st.id, st.amount_rial, st.payment_method,
    COALESCE(reconciled.payment_date_jalali, st.payment_date_jalali) AS payment_date_jalali
  FROM dr.insurer_settlements st
  LEFT JOIN LATERAL (
    SELECT r.payment_date_jalali
    FROM dr.insurer_settlement_date_reconciliations r
    WHERE r.settlement_id = st.id
    ORDER BY r.created_at_utc DESC, r.id DESC
    LIMIT 1
  ) reconciled ON TRUE
), appointment_totals AS (
  SELECT
    COUNT(*)::bigint AS total_count,
    COUNT(*) FILTER (WHERE status = 'scheduled')::bigint AS scheduled_count,
    COUNT(*) FILTER (WHERE status = 'confirmed')::bigint AS confirmed_count,
    COUNT(*) FILTER (WHERE status = 'arrived')::bigint AS arrived_count,
    COUNT(*) FILTER (WHERE status = 'completed')::bigint AS completed_count,
    COUNT(*) FILTER (WHERE status = 'cancelled')::bigint AS cancelled_count,
    COUNT(*) FILTER (WHERE status = 'no_show')::bigint AS no_show_count
  FROM dr.appointments
  WHERE appointment_date_jalali = $1::dr.jalali_date AND archived_at_utc IS NULL
)
SELECT 'appointment_count'::text AS total_code, NULL::bigint AS amount_rial,
  total_count AS record_count, NULL::numeric(24,3) AS quantity_value
FROM appointment_totals

UNION ALL
SELECT 'appointment_scheduled_count', NULL::bigint, scheduled_count, NULL::numeric(24,3)
FROM appointment_totals

UNION ALL
SELECT 'appointment_confirmed_count', NULL::bigint, confirmed_count, NULL::numeric(24,3)
FROM appointment_totals

UNION ALL
SELECT 'appointment_arrived_count', NULL::bigint, arrived_count, NULL::numeric(24,3)
FROM appointment_totals

UNION ALL
SELECT 'appointment_completed_count', NULL::bigint, completed_count, NULL::numeric(24,3)
FROM appointment_totals

UNION ALL
SELECT 'appointment_cancelled_count', NULL::bigint, cancelled_count, NULL::numeric(24,3)
FROM appointment_totals

UNION ALL
SELECT 'appointment_no_show_count', NULL::bigint, no_show_count, NULL::numeric(24,3)
FROM appointment_totals

UNION ALL
SELECT 'performed_treatment_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events
WHERE service_date_jalali = $1::dr.jalali_date AND status = 'performed'

UNION ALL
SELECT 'performed_treatment_without_financial_snapshot_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events t
WHERE t.service_date_jalali = $1::dr.jalali_date AND t.status = 'performed'
  AND NOT EXISTS (SELECT 1 FROM dr.treatment_financial_snapshots fs WHERE fs.treatment_id = t.id)

UNION ALL
SELECT 'treatment_gross_amount_rial', COALESCE(SUM(fs.gross_amount_rial),0)::bigint,
  COUNT(fs.treatment_id)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events t
JOIN dr.treatment_financial_snapshots fs ON fs.treatment_id = t.id
WHERE t.service_date_jalali = $1::dr.jalali_date AND t.status = 'performed'

UNION ALL
SELECT 'treatment_patient_share_rial', COALESCE(SUM(fs.patient_share_after_discount_rial),0)::bigint,
  COUNT(fs.treatment_id)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events t
JOIN dr.treatment_financial_snapshots fs ON fs.treatment_id = t.id
WHERE t.service_date_jalali = $1::dr.jalali_date AND t.status = 'performed'

UNION ALL
SELECT 'treatment_insurer_share_rial', COALESCE(SUM(fs.insurer_share_rial),0)::bigint,
  COUNT(fs.treatment_id)::bigint, NULL::numeric(24,3)
FROM dr.treatment_events t
JOIN dr.treatment_financial_snapshots fs ON fs.treatment_id = t.id
WHERE t.service_date_jalali = $1::dr.jalali_date AND t.status = 'performed'

UNION ALL
SELECT 'patient_payment_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_amount_rial', COALESCE(SUM(e.amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_cash_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'cash')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_card_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'card')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_transfer_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'transfer')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'patient_payment_other_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'other')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'patient_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date


UNION ALL
SELECT 'installment_payment_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_payment_amount_rial', COALESCE(SUM(e.amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_payment_cash_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'cash')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_payment_card_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'card')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_payment_transfer_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'transfer')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_payment_other_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'other')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_payment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_downpayment_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_downpayment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_downpayment_amount_rial', COALESCE(SUM(e.amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_downpayment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_downpayment_cash_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'cash')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_downpayment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_downpayment_card_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'card')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_downpayment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_downpayment_transfer_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'transfer')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_downpayment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_downpayment_other_rial', COALESCE(SUM(e.amount_rial) FILTER (WHERE e.payment_method = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE e.payment_method = 'other')::bigint, NULL::numeric(24,3)
FROM dr.finance_ledger_entries e
WHERE e.entry_type = 'installment_downpayment'
  AND (e.created_at_utc AT TIME ZONE $3::text)::date = $2::date


UNION ALL
SELECT 'installment_receipt_reversal_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.patient_installment_payment_reversals r
WHERE (r.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_receipt_reversal_amount_rial', COALESCE(SUM(reversal.amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.patient_installment_payment_reversals r
JOIN dr.finance_ledger_entries reversal ON reversal.id = r.reversal_ledger_entry_id
WHERE (reversal.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_receipt_reversal_cash_rial', COALESCE(SUM(reversal.amount_rial) FILTER (WHERE original.payment_method = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE original.payment_method = 'cash')::bigint, NULL::numeric(24,3)
FROM dr.patient_installment_payment_reversals r
JOIN dr.finance_ledger_entries original ON original.id = r.original_ledger_entry_id
JOIN dr.finance_ledger_entries reversal ON reversal.id = r.reversal_ledger_entry_id
WHERE (reversal.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_receipt_reversal_card_rial', COALESCE(SUM(reversal.amount_rial) FILTER (WHERE original.payment_method = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE original.payment_method = 'card')::bigint, NULL::numeric(24,3)
FROM dr.patient_installment_payment_reversals r
JOIN dr.finance_ledger_entries original ON original.id = r.original_ledger_entry_id
JOIN dr.finance_ledger_entries reversal ON reversal.id = r.reversal_ledger_entry_id
WHERE (reversal.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_receipt_reversal_transfer_rial', COALESCE(SUM(reversal.amount_rial) FILTER (WHERE original.payment_method = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE original.payment_method = 'transfer')::bigint, NULL::numeric(24,3)
FROM dr.patient_installment_payment_reversals r
JOIN dr.finance_ledger_entries original ON original.id = r.original_ledger_entry_id
JOIN dr.finance_ledger_entries reversal ON reversal.id = r.reversal_ledger_entry_id
WHERE (reversal.created_at_utc AT TIME ZONE $3::text)::date = $2::date

UNION ALL
SELECT 'installment_receipt_reversal_other_rial', COALESCE(SUM(reversal.amount_rial) FILTER (WHERE original.payment_method = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE original.payment_method = 'other')::bigint, NULL::numeric(24,3)
FROM dr.patient_installment_payment_reversals r
JOIN dr.finance_ledger_entries original ON original.id = r.original_ledger_entry_id
JOIN dr.finance_ledger_entries reversal ON reversal.id = r.reversal_ledger_entry_id
WHERE (reversal.created_at_utc AT TIME ZONE $3::text)::date = $2::date


UNION ALL
SELECT 'insurer_receipt_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_amount_rial', COALESCE(SUM(amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_cash_rial', COALESCE(SUM(amount_rial) FILTER (WHERE payment_method = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE payment_method = 'cash')::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_card_rial', COALESCE(SUM(amount_rial) FILTER (WHERE payment_method = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE payment_method = 'card')::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_transfer_rial', COALESCE(SUM(amount_rial) FILTER (WHERE payment_method = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE payment_method = 'transfer')::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'insurer_receipt_other_rial', COALESCE(SUM(amount_rial) FILTER (WHERE payment_method = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE payment_method = 'other')::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'unassigned_legacy_insurer_settlement_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali IS NULL

UNION ALL
SELECT 'unassigned_legacy_insurer_settlement_amount_rial', COALESCE(SUM(amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM insurer_settlement_business_dates
WHERE payment_date_jalali IS NULL

UNION ALL
SELECT 'expense_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_amount_rial', COALESCE(SUM(amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_cash_rial', COALESCE(SUM(amount_rial) FILTER (WHERE method_code = 'cash'),0)::bigint,
  COUNT(*) FILTER (WHERE method_code = 'cash')::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_card_rial', COALESCE(SUM(amount_rial) FILTER (WHERE method_code = 'card'),0)::bigint,
  COUNT(*) FILTER (WHERE method_code = 'card')::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_transfer_rial', COALESCE(SUM(amount_rial) FILTER (WHERE method_code = 'transfer'),0)::bigint,
  COUNT(*) FILTER (WHERE method_code = 'transfer')::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_other_rial', COALESCE(SUM(amount_rial) FILTER (WHERE method_code = 'other'),0)::bigint,
  COUNT(*) FILTER (WHERE method_code = 'other')::bigint, NULL::numeric(24,3)
FROM dr.expenses
WHERE expense_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_reversal_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.expense_reversals
WHERE reversal_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'expense_reversal_amount_rial', COALESCE(SUM(amount_rial),0)::bigint,
  COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.expense_reversals
WHERE reversal_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_movement_count', NULL::bigint, COUNT(*)::bigint, NULL::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_opening_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(quantity) FILTER (WHERE movement_kind = 'opening'),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_inbound_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(quantity) FILTER (WHERE movement_kind = 'inbound'),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_outbound_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(quantity) FILTER (WHERE movement_kind = 'outbound'),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_correction_in_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(ABS(signed_quantity)) FILTER (WHERE movement_kind = 'correction' AND signed_quantity > 0),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date

UNION ALL
SELECT 'inventory_correction_out_quantity', NULL::bigint, NULL::bigint,
  COALESCE(SUM(ABS(signed_quantity)) FILTER (WHERE movement_kind = 'correction' AND signed_quantity < 0),0)::numeric(24,3)
FROM dr.inventory_movements
WHERE movement_date_jalali = $1::dr.jalali_date`;

export function serializeWorkdayTotals(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Workday snapshot rows must be an array.');
  return rows.map((row) => ({
    totalCode: row.total_code,
    amountRial: row.amount_rial == null ? null : String(row.amount_rial),
    recordCount: row.record_count == null ? null : String(row.record_count),
    quantity: row.quantity_value == null ? null : String(row.quantity_value),
  }));
}
