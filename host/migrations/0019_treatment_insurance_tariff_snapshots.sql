-- Link insurance-only treatment entries to the exact insurer and tariff line used.
ALTER TABLE dr.treatment_events
  ADD CONSTRAINT treatment_events_insurer_fk FOREIGN KEY (insurer_id) REFERENCES dr.insurers(id) ON DELETE RESTRICT,
  ADD COLUMN tariff_version_id UUID REFERENCES dr.tariff_versions(id) ON DELETE RESTRICT,
  ADD COLUMN tariff_line_id UUID REFERENCES dr.tariff_lines(id) ON DELETE RESTRICT,
  ADD COLUMN tariff_version_label_snapshot TEXT,
  ADD COLUMN tariff_type_snapshot TEXT,
  ADD COLUMN tariff_service_code_snapshot TEXT,
  ADD COLUMN tariff_service_name_snapshot TEXT,
  ADD COLUMN tariff_free_price_rial_snapshot BIGINT CHECK (tariff_free_price_rial_snapshot IS NULL OR tariff_free_price_rial_snapshot >= 0),
  ADD COLUMN tariff_contract_price_rial_snapshot BIGINT CHECK (tariff_contract_price_rial_snapshot IS NULL OR tariff_contract_price_rial_snapshot >= 0),
  ADD COLUMN tariff_insurer_share_rial_snapshot BIGINT CHECK (tariff_insurer_share_rial_snapshot IS NULL OR tariff_insurer_share_rial_snapshot >= 0),
  ADD COLUMN tariff_insurer_share_percent_snapshot NUMERIC(5,2) CHECK (tariff_insurer_share_percent_snapshot IS NULL OR tariff_insurer_share_percent_snapshot BETWEEN 0 AND 100),
  ADD COLUMN tariff_patient_share_rial_snapshot BIGINT CHECK (tariff_patient_share_rial_snapshot IS NULL OR tariff_patient_share_rial_snapshot >= 0),
  ADD COLUMN tariff_patient_share_percent_snapshot NUMERIC(5,2) CHECK (tariff_patient_share_percent_snapshot IS NULL OR tariff_patient_share_percent_snapshot BETWEEN 0 AND 100),
  ADD CONSTRAINT treatment_mode_d_requires_insurer_tariff CHECK (
    treatment_mode <> 'D' OR (insurer_id IS NOT NULL AND tariff_version_id IS NOT NULL AND tariff_line_id IS NOT NULL)
  ),
  ADD CONSTRAINT treatment_tariff_snapshot_complete CHECK (
    (tariff_line_id IS NULL AND tariff_version_id IS NULL) OR
    (tariff_line_id IS NOT NULL AND tariff_version_id IS NOT NULL AND tariff_version_label_snapshot IS NOT NULL
      AND tariff_type_snapshot IS NOT NULL AND tariff_service_code_snapshot IS NOT NULL
      AND tariff_service_name_snapshot IS NOT NULL)
  );

GRANT INSERT (
  tariff_version_id, tariff_line_id, tariff_version_label_snapshot, tariff_type_snapshot,
  tariff_service_code_snapshot, tariff_service_name_snapshot, tariff_free_price_rial_snapshot,
  tariff_contract_price_rial_snapshot, tariff_insurer_share_rial_snapshot,
  tariff_insurer_share_percent_snapshot, tariff_patient_share_rial_snapshot,
  tariff_patient_share_percent_snapshot
) ON TABLE dr.treatment_events TO dr_host_runtime;
