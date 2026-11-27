-- Minimal relational patient identity and directory read model.
-- Patient writes and complete patient workflows are intentionally implemented later.

CREATE FUNCTION dr.normalize_patient_search_text(p_value TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $function$
  SELECT translate(
    lower(
      regexp_replace(
        replace(replace(replace(btrim(p_value), chr(8204), ''), chr(8206), ''), chr(8207), ''),
        '[[:space:]]+',
        ' ',
        'g'
      )
    ),
    'يك٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
    'یک01234567890123456789'
  );
$function$;

REVOKE ALL ON FUNCTION dr.normalize_patient_search_text(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.normalize_patient_search_text(TEXT) TO dr_host_runtime;

-- Minimal staff identity anchor for the primary-doctor foreign key.
-- HR profiles, accounts, compensation and payroll are separate future increments.
CREATE TABLE dr.staff_members (
  id UUID PRIMARY KEY,
  full_name TEXT NOT NULL CHECK (length(btrim(full_name)) BETWEEN 1 AND 160),
  national_id_normalized VARCHAR(10),
  phone TEXT,
  position_code TEXT NOT NULL CHECK (length(btrim(position_code)) BETWEEN 1 AND 80),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  start_date_jalali dr.jalali_date,
  notes TEXT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT staff_national_id_format CHECK (
    national_id_normalized IS NULL OR national_id_normalized ~ '^[0-9]{10}$'
  )
);

CREATE UNIQUE INDEX staff_national_id_unique_idx
  ON dr.staff_members (national_id_normalized)
  WHERE national_id_normalized IS NOT NULL;

REVOKE ALL PRIVILEGES ON TABLE dr.staff_members FROM PUBLIC, dr_host_runtime;

CREATE TABLE dr.patients (
  id UUID PRIMARY KEY,
  file_number BIGINT NOT NULL UNIQUE CHECK (file_number > 0),
  national_id_normalized VARCHAR(10) NOT NULL,
  first_name TEXT NOT NULL CHECK (length(btrim(first_name)) BETWEEN 1 AND 120),
  last_name TEXT NOT NULL CHECK (length(btrim(last_name)) BETWEEN 1 AND 120),
  father_name TEXT,
  birth_date_jalali dr.jalali_date,
  gender TEXT NOT NULL DEFAULT '' CHECK (gender IN ('مرد', 'زن', '')),
  phone TEXT,
  mobile TEXT NOT NULL DEFAULT '',
  address TEXT,
  organization_name TEXT,
  job TEXT,
  education TEXT,
  marital_status TEXT,
  acquaintance TEXT,
  referrer TEXT,
  primary_doctor_id UUID REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  imaging_handed_to_reception BOOLEAN NOT NULL DEFAULT FALSE,
  registration_date_jalali dr.jalali_date NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  first_name_normalized TEXT GENERATED ALWAYS AS (
    dr.normalize_patient_search_text(first_name)
  ) STORED,
  last_name_normalized TEXT GENERATED ALWAYS AS (
    dr.normalize_patient_search_text(last_name)
  ) STORED,
  mobile_search TEXT GENERATED ALWAYS AS (
    regexp_replace(dr.normalize_patient_search_text(mobile), '[^0-9]', '', 'g')
  ) STORED,
  phone_search TEXT GENERATED ALWAYS AS (
    regexp_replace(dr.normalize_patient_search_text(COALESCE(phone, '')), '[^0-9]', '', 'g')
  ) STORED,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT patient_national_id_format CHECK (national_id_normalized ~ '^[0-9]{10}
);

CREATE INDEX patients_directory_name_idx
  ON dr.patients (last_name_normalized, first_name_normalized, id);
CREATE INDEX patients_directory_name_reverse_idx
  ON dr.patients (first_name_normalized, last_name_normalized, id);
CREATE INDEX patients_directory_mobile_idx ON dr.patients (mobile_search);
CREATE INDEX patients_directory_phone_idx ON dr.patients (phone_search);

REVOKE ALL PRIVILEGES ON TABLE dr.patients FROM PUBLIC, dr_host_runtime;
GRANT SELECT (
  id,
  file_number,
  national_id_normalized,
  first_name,
  last_name,
  phone,
  mobile,
  registration_date_jalali,
  is_active,
  first_name_normalized,
  last_name_normalized,
  mobile_search,
  phone_search
) ON TABLE dr.patients TO dr_host_runtime;

-- The first file number is 1. Allocation will be transactional, never MAX + 1.
INSERT INTO dr.business_number_counters (counter_key, next_value)
VALUES ('patient_file_number', 1)
ON CONFLICT (counter_key) DO NOTHING;
),
  CONSTRAINT patients_national_id_unique UNIQUE (national_id_normalized)
);

CREATE UNIQUE INDEX patients_national_id_unique_idx
  ON dr.patients (national_id_normalized)
  WHERE national_id_normalized IS NOT NULL;

CREATE INDEX patients_directory_name_idx
  ON dr.patients (last_name_normalized, first_name_normalized, id);
CREATE INDEX patients_directory_name_reverse_idx
  ON dr.patients (first_name_normalized, last_name_normalized, id);
CREATE INDEX patients_directory_mobile_idx ON dr.patients (mobile_search);
CREATE INDEX patients_directory_phone_idx ON dr.patients (phone_search);

REVOKE ALL PRIVILEGES ON TABLE dr.patients FROM PUBLIC, dr_host_runtime;
GRANT SELECT (
  id,
  file_number,
  national_id_normalized,
  first_name,
  last_name,
  phone,
  mobile,
  registration_date_jalali,
  is_active,
  first_name_normalized,
  last_name_normalized,
  mobile_search,
  phone_search
) ON TABLE dr.patients TO dr_host_runtime;

-- The first file number is 1. Allocation will be transactional, never MAX + 1.
INSERT INTO dr.business_number_counters (counter_key, next_value)
VALUES ('patient_file_number', 1)
ON CONFLICT (counter_key) DO NOTHING;
