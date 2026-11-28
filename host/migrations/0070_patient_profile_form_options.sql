INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('patient.form_options.view', 'مشاهده گزینه‌های فرم پرونده بیمار — Read active education, marital-status and acquaintance choices.', TRUE, 'v1.0')
ON CONFLICT (permission_id) DO NOTHING;
UPDATE dr.permission_catalogue SET assignable = FALSE WHERE permission_id IN ('clinic.options.add', 'clinic.options.edit');
CREATE TABLE dr.patient_profile_options (
  option_set TEXT NOT NULL CHECK (option_set IN ('education', 'marital_status', 'acquaintance')),
  option_value TEXT NOT NULL CHECK (length(btrim(option_value)) BETWEEN 1 AND 200 AND option_value = btrim(option_value) AND option_value !~ '[[:cntrl:]]'),
  option_key TEXT GENERATED ALWAYS AS (lower(option_value)) STORED,
  sort_order INTEGER NOT NULL CHECK (sort_order BETWEEN 0 AND 100000),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (option_set, option_key)
);
CREATE INDEX patient_profile_options_active_order_idx ON dr.patient_profile_options (option_set, is_active, sort_order, option_key);
INSERT INTO dr.patient_profile_options (option_set, option_value, sort_order, is_active) VALUES
  ('education', 'زیر دیپلم', 10, TRUE), ('education', 'دیپلم', 20, TRUE),
  ('education', 'کاردانی', 30, TRUE), ('education', 'کارشناسی', 40, TRUE),
  ('education', 'کارشناسی ارشد', 50, TRUE), ('education', 'دکتری', 60, TRUE),
  ('marital_status', 'مجرد', 10, TRUE), ('marital_status', 'متأهل', 20, TRUE),
  ('marital_status', 'مطلقه', 30, TRUE), ('marital_status', 'همسر فوت‌شده', 40, TRUE),
  ('acquaintance', 'معرفی بیمار', 10, TRUE), ('acquaintance', 'جست‌وجوی اینترنتی', 20, TRUE),
  ('acquaintance', 'شبکه‌های اجتماعی', 30, TRUE), ('acquaintance', 'تبلیغات', 40, TRUE),
  ('acquaintance', 'مراجعه حضوری', 50, TRUE), ('acquaintance', 'سایر', 60, TRUE)
ON CONFLICT (option_set, option_key) DO NOTHING;
REVOKE ALL PRIVILEGES ON TABLE dr.patient_profile_options FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.patient_profile_options TO dr_host_runtime;
GRANT INSERT (option_set, option_value, sort_order, is_active) ON TABLE dr.patient_profile_options TO dr_host_runtime;
GRANT UPDATE (option_value, sort_order, is_active, updated_at_utc) ON TABLE dr.patient_profile_options TO dr_host_runtime;
