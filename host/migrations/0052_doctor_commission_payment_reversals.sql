-- Append-only correction/reversal support for doctor commission payments.
ALTER TABLE dr.doctor_commission_payments
  DROP CONSTRAINT doctor_commission_payments_payment_model_check,
  ADD CONSTRAINT doctor_commission_payments_payment_model_check
    CHECK (payment_model IN ('legacy_single_rate','bucket_allocated','reversal')),
  ADD COLUMN reversal_reason TEXT
    CHECK (reversal_reason IS NULL OR length(btrim(reversal_reason)) BETWEEN 1 AND 500),
  ADD CONSTRAINT doctor_commission_reversal_reason_model_check
    CHECK ((payment_model = 'reversal' AND reversal_reason IS NOT NULL)
      OR (payment_model <> 'reversal' AND reversal_reason IS NULL));

CREATE INDEX doctor_commission_reversal_lookup_idx
  ON dr.doctor_commission_payment_allocations (reverses_allocation_id)
  WHERE reverses_allocation_id IS NOT NULL;

INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('payroll.doctor.commission.reverse',
  'ثبت برگشت تمام یا بخشی از پرداخت پورسانت پزشک با دلیل و ارجاع به تخصیص اصلی — Reverse a doctor commission payment allocation.',
  TRUE, 'v0.9')
ON CONFLICT (permission_id) DO NOTHING;
