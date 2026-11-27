-- Clinic-entered insurers, contracts and immutable tariff version history.
-- No insurer, contract, tariff version or tariff line is seeded.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('insurance.insurer.create', 'تعریف بیمه‌گر جدید — Add a clinic-managed insurer; fresh installs start with an empty insurer directory.', TRUE, 'v0.4')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.insurers (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  normalized_name TEXT NOT NULL UNIQUE CHECK (length(normalized_name) BETWEEN 1 AND 160),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  legacy_cap_amount_rial BIGINT CHECK (legacy_cap_amount_rial IS NULL OR legacy_cap_amount_rial >= 0),
  created_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE dr.insurance_contracts (
  id UUID PRIMARY KEY,
  insurer_id UUID NOT NULL REFERENCES dr.insurers(id) ON DELETE RESTRICT,
  contract_number TEXT,
  effective_from_jalali dr.jalali_date NOT NULL,
  expiry_date_jalali dr.jalali_date NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  notes TEXT,
  created_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (expiry_date_jalali >= effective_from_jalali)
);
CREATE INDEX insurance_contracts_insurer_status_idx ON dr.insurance_contracts (insurer_id, status, effective_from_jalali DESC);

CREATE TABLE dr.insurance_contract_term_versions (
  id UUID PRIMARY KEY,
  contract_id UUID NOT NULL REFERENCES dr.insurance_contracts(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  effective_from_jalali dr.jalali_date NOT NULL,
  effective_to_jalali dr.jalali_date,
  terms_snapshot JSONB NOT NULL CHECK (jsonb_typeof(terms_snapshot) = 'object'),
  actor_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  reason TEXT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (contract_id, version_number),
  CHECK (effective_to_jalali IS NULL OR effective_to_jalali >= effective_from_jalali)
);

CREATE TABLE dr.tariff_versions (
  id UUID PRIMARY KEY,
  insurer_id UUID NOT NULL REFERENCES dr.insurers(id) ON DELETE RESTRICT,
  contract_id UUID REFERENCES dr.insurance_contracts(id) ON DELETE RESTRICT,
  version_label TEXT NOT NULL CHECK (length(btrim(version_label)) BETWEEN 1 AND 120),
  version_order INTEGER NOT NULL CHECK (version_order > 0),
  effective_from_jalali dr.jalali_date,
  effective_to_jalali dr.jalali_date,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'inactive')),
  created_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  activated_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  activated_at_utc TIMESTAMPTZ,
  deactivated_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  deactivated_at_utc TIMESTAMPTZ,
  UNIQUE (insurer_id, version_order),
  CHECK (effective_to_jalali IS NULL OR effective_from_jalali IS NULL OR effective_to_jalali >= effective_from_jalali),
  CHECK ((status = 'active' AND activated_at_utc IS NOT NULL) OR status <> 'active')
);
CREATE UNIQUE INDEX tariff_versions_one_active_per_insurer_idx ON dr.tariff_versions (insurer_id) WHERE status = 'active';

CREATE TABLE dr.tariff_lines (
  id UUID PRIMARY KEY,
  tariff_version_id UUID NOT NULL REFERENCES dr.tariff_versions(id) ON DELETE RESTRICT,
  tariff_type TEXT NOT NULL CHECK (length(btrim(tariff_type)) BETWEEN 1 AND 80),
  service_code TEXT NOT NULL CHECK (length(btrim(service_code)) BETWEEN 1 AND 80),
  service_name TEXT NOT NULL CHECK (length(btrim(service_name)) BETWEEN 1 AND 240),
  free_price_rial BIGINT CHECK (free_price_rial IS NULL OR free_price_rial >= 0),
  contract_price_rial BIGINT CHECK (contract_price_rial IS NULL OR contract_price_rial >= 0),
  insurer_share_rial BIGINT CHECK (insurer_share_rial IS NULL OR insurer_share_rial >= 0),
  insurer_share_percent NUMERIC(5,2) CHECK (insurer_share_percent IS NULL OR insurer_share_percent BETWEEN 0 AND 100),
  patient_share_rial BIGINT CHECK (patient_share_rial IS NULL OR patient_share_rial >= 0),
  patient_share_percent NUMERIC(5,2) CHECK (patient_share_percent IS NULL OR patient_share_percent BETWEEN 0 AND 100),
  line_metadata TEXT,
  created_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tariff_version_id, tariff_type, service_code)
);

REVOKE ALL PRIVILEGES ON TABLE dr.insurers, dr.insurance_contracts, dr.insurance_contract_term_versions, dr.tariff_versions, dr.tariff_lines FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.insurers, dr.insurance_contracts, dr.insurance_contract_term_versions, dr.tariff_versions, dr.tariff_lines TO dr_host_runtime;
GRANT INSERT (id, name, normalized_name, notes, status, legacy_cap_amount_rial, created_by_user_id, created_at_utc, updated_at_utc)
  ON TABLE dr.insurers TO dr_host_runtime;
GRANT INSERT (id, insurer_id, contract_number, effective_from_jalali, expiry_date_jalali, status, notes, created_by_user_id, created_at_utc, updated_at_utc)
  ON TABLE dr.insurance_contracts TO dr_host_runtime;
GRANT INSERT (id, contract_id, version_number, effective_from_jalali, effective_to_jalali, terms_snapshot, actor_user_id, reason, created_at_utc)
  ON TABLE dr.insurance_contract_term_versions TO dr_host_runtime;
GRANT INSERT (id, insurer_id, contract_id, version_label, version_order, effective_from_jalali, effective_to_jalali, status, created_by_user_id, created_at_utc)
  ON TABLE dr.tariff_versions TO dr_host_runtime;
GRANT UPDATE (status, activated_by_user_id, activated_at_utc, deactivated_by_user_id, deactivated_at_utc)
  ON TABLE dr.tariff_versions TO dr_host_runtime;
GRANT INSERT (id, tariff_version_id, tariff_type, service_code, service_name, free_price_rial, contract_price_rial, insurer_share_rial, insurer_share_percent, patient_share_rial, patient_share_percent, line_metadata, created_by_user_id, created_at_utc, updated_at_utc)
  ON TABLE dr.tariff_lines TO dr_host_runtime;
