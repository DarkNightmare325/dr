-- Append-only reconciliation history for insurer remittances with missing or corrected business dates.
CREATE TABLE dr.insurer_settlement_date_reconciliations (
  id UUID PRIMARY KEY,
  settlement_id UUID NOT NULL REFERENCES dr.insurer_settlements(id) ON DELETE RESTRICT,
  payment_date_jalali dr.jalali_date NOT NULL,
  payment_date_gregorian DATE NOT NULL,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  actor_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  actor_label_snapshot TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX insurer_settlement_date_reconciliation_latest_idx
  ON dr.insurer_settlement_date_reconciliations (settlement_id, created_at_utc DESC, id DESC);

CREATE FUNCTION dr.prevent_insurer_settlement_date_reconciliation_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'INSURER_SETTLEMENT_DATE_RECONCILIATION_IS_APPEND_ONLY' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER insurer_settlement_date_reconciliation_append_only
  BEFORE UPDATE OR DELETE ON dr.insurer_settlement_date_reconciliations
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_insurer_settlement_date_reconciliation_mutation();

REVOKE ALL PRIVILEGES ON TABLE dr.insurer_settlement_date_reconciliations FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.insurer_settlement_date_reconciliations TO dr_host_runtime;
GRANT INSERT (
  id, settlement_id, payment_date_jalali, payment_date_gregorian,
  reason, actor_user_id, actor_label_snapshot, created_at_utc
) ON TABLE dr.insurer_settlement_date_reconciliations TO dr_host_runtime;

INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('finance.insurer_payment.date.reconcile',
  'ثبت یا اصلاح تاریخ واقعی دریافت تسویه بیمه با دلیل و سابقه غیرقابل‌حذف — Reconcile an insurer settlement business date.',
  TRUE, 'v0.9')
ON CONFLICT (permission_id) DO NOTHING;
