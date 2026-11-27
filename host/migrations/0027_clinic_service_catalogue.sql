-- Clinic-owned services and immutable, versioned non-insurance tariffs. No seeded catalogue data.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) VALUES
('clinic_service.create', 'ایجاد خدمت مطب — Create a clinic service.', TRUE, 'v0.6'),
('clinic_service.update', 'ویرایش مشخصات خدمت مطب — Update a clinic service.', TRUE, 'v0.6'),
('clinic_service.directory.view', 'مشاهده خدمات و تعرفه‌های مطب — View clinic services and tariffs.', TRUE, 'v0.6'),
('clinic_service.tariff_version.create', 'ایجاد نسخه تعرفه خدمت — Create a clinic tariff version.', TRUE, 'v0.6'),
('clinic_service.tariff_price.create', 'ثبت قیمت در نسخه تعرفه — Add a price to a draft tariff version.', TRUE, 'v0.6'),
('clinic_service.tariff_version.activate', 'فعال‌سازی نسخه تعرفه — Activate a clinic tariff version.', TRUE, 'v0.6')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.clinic_services (
  id UUID PRIMARY KEY,
  service_code TEXT NOT NULL CHECK (length(btrim(service_code)) BETWEEN 1 AND 80),
  normalized_code TEXT NOT NULL UNIQUE,
  service_name TEXT NOT NULL CHECK (length(btrim(service_name)) BETWEEN 1 AND 240),
  category TEXT CHECK (category IS NULL OR length(btrim(category)) BETWEEN 1 AND 100),
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  updated_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX clinic_services_name_idx ON dr.clinic_services (lower(service_name), id);

CREATE TABLE dr.clinic_service_tariff_versions (
  id UUID PRIMARY KEY,
  service_id UUID NOT NULL REFERENCES dr.clinic_services(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  version_label TEXT NOT NULL CHECK (length(btrim(version_label)) BETWEEN 1 AND 120),
  effective_from_jalali dr.jalali_date,
  effective_to_jalali dr.jalali_date,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  activated_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  activated_at_utc TIMESTAMPTZ,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_to_jalali IS NULL OR effective_from_jalali IS NULL OR effective_to_jalali >= effective_from_jalali),
  UNIQUE (service_id, version_number)
);
CREATE UNIQUE INDEX clinic_service_one_active_tariff_idx
  ON dr.clinic_service_tariff_versions(service_id) WHERE status = 'active';

CREATE TABLE dr.clinic_service_tariff_prices (
  id UUID PRIMARY KEY,
  tariff_version_id UUID NOT NULL REFERENCES dr.clinic_service_tariff_versions(id) ON DELETE RESTRICT,
  price_rial BIGINT NOT NULL CHECK (price_rial >= 0),
  price_label TEXT NOT NULL CHECK (length(btrim(price_label)) BETWEEN 1 AND 120),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tariff_version_id, price_label)
);

CREATE TABLE dr.clinic_service_tariff_events (
  id UUID PRIMARY KEY,
  service_id UUID NOT NULL REFERENCES dr.clinic_services(id) ON DELETE RESTRICT,
  tariff_version_id UUID NOT NULL REFERENCES dr.clinic_service_tariff_versions(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN ('activated','deactivated')),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  changed_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX clinic_service_tariff_events_service_idx
  ON dr.clinic_service_tariff_events(service_id, created_at_utc DESC);

REVOKE ALL PRIVILEGES ON TABLE dr.clinic_services, dr.clinic_service_tariff_versions,
  dr.clinic_service_tariff_prices, dr.clinic_service_tariff_events FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.clinic_services, dr.clinic_service_tariff_versions,
  dr.clinic_service_tariff_prices, dr.clinic_service_tariff_events TO dr_host_runtime;
GRANT INSERT (id, service_code, normalized_code, service_name, category, description, status, created_by_user_id, created_at_utc, updated_at_utc)
  ON TABLE dr.clinic_services TO dr_host_runtime;
GRANT UPDATE (service_name, category, description, status, updated_by_user_id, updated_at_utc)
  ON TABLE dr.clinic_services TO dr_host_runtime;
GRANT INSERT (id, service_id, version_number, version_label, effective_from_jalali, effective_to_jalali, status, created_by_user_id, created_at_utc)
  ON TABLE dr.clinic_service_tariff_versions TO dr_host_runtime;
GRANT UPDATE (status, activated_by_user_id, activated_at_utc)
  ON TABLE dr.clinic_service_tariff_versions TO dr_host_runtime;
GRANT INSERT (id, tariff_version_id, price_rial, price_label, created_by_user_id, created_at_utc)
  ON TABLE dr.clinic_service_tariff_prices TO dr_host_runtime;
GRANT INSERT (id, service_id, tariff_version_id, event_type, reason, changed_by_user_id, created_at_utc)
  ON TABLE dr.clinic_service_tariff_events TO dr_host_runtime;
