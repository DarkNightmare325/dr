-- Inventory catalogue, immutable movement ledger and rebuildable stock projection.
-- All stock quantities use exact NUMERIC(18,3); no JavaScript floating-point arithmetic
-- participates in stock calculations.
CREATE TABLE dr.inventory_items (
  id UUID PRIMARY KEY,
  item_code TEXT UNIQUE,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 200),
  normalized_name TEXT NOT NULL CHECK (length(btrim(normalized_name)) BETWEEN 2 AND 200),
  category_code TEXT NOT NULL CHECK (length(btrim(category_code)) BETWEEN 1 AND 80),
  category_label_snapshot TEXT CHECK (category_label_snapshot IS NULL OR length(btrim(category_label_snapshot)) BETWEEN 1 AND 120),
  unit_code TEXT NOT NULL CHECK (length(btrim(unit_code)) BETWEEN 1 AND 40),
  reorder_threshold NUMERIC(18,3) NOT NULL DEFAULT 0 CHECK (reorder_threshold >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  legacy_last_restocked_jalali dr.jalali_date,
  CHECK (item_code IS NULL OR length(btrim(item_code)) BETWEEN 1 AND 80)
);
CREATE INDEX inventory_items_name_idx ON dr.inventory_items (normalized_name, id);
CREATE INDEX inventory_items_category_idx ON dr.inventory_items (category_code, normalized_name, id)
  WHERE is_active = TRUE;

CREATE TABLE dr.inventory_movements (
  id UUID PRIMARY KEY,
  item_id UUID NOT NULL REFERENCES dr.inventory_items(id) ON DELETE RESTRICT,
  movement_kind TEXT NOT NULL CHECK (movement_kind IN ('opening','inbound','outbound','correction')),
  quantity NUMERIC(18,3) NOT NULL CHECK (quantity > 0),
  signed_quantity NUMERIC(18,3) NOT NULL CHECK (signed_quantity <> 0),
  movement_date_jalali dr.jalali_date NOT NULL,
  local_time TIME,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  actor_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  actor_label_snapshot TEXT CHECK (actor_label_snapshot IS NULL OR length(btrim(actor_label_snapshot)) BETWEEN 1 AND 160),
  source_idempotency_key UUID NOT NULL UNIQUE,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (
    (movement_kind IN ('opening','inbound') AND signed_quantity = quantity)
    OR (movement_kind = 'outbound' AND signed_quantity = -quantity)
    OR (movement_kind = 'correction' AND abs(signed_quantity) = quantity)
  )
);
CREATE INDEX inventory_movements_item_date_idx
  ON dr.inventory_movements (item_id, movement_date_jalali DESC, id DESC);
CREATE INDEX inventory_movements_date_idx
  ON dr.inventory_movements (movement_date_jalali DESC, id DESC);

CREATE TABLE dr.inventory_balance_projections (
  item_id UUID PRIMARY KEY REFERENCES dr.inventory_items(id) ON DELETE RESTRICT,
  current_quantity NUMERIC(18,3) NOT NULL DEFAULT 0 CHECK (current_quantity >= 0),
  source_movement_version BIGINT NOT NULL DEFAULT 0 CHECK (source_movement_version >= 0),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION dr.prevent_inventory_movement_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Inventory movements are append-only; post a compensating movement.'
    USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER inventory_movements_append_only
  BEFORE UPDATE OR DELETE ON dr.inventory_movements
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_inventory_movement_mutation();

REVOKE ALL PRIVILEGES ON TABLE
  dr.inventory_items, dr.inventory_movements, dr.inventory_balance_projections
FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE
  dr.inventory_items, dr.inventory_movements, dr.inventory_balance_projections
TO dr_host_runtime;
GRANT INSERT (
  id, item_code, name, normalized_name, category_code, category_label_snapshot,
  unit_code, reorder_threshold, is_active, created_by_user_id, created_at_utc,
  updated_at_utc, legacy_last_restocked_jalali
) ON TABLE dr.inventory_items TO dr_host_runtime;
GRANT UPDATE (
  item_code, name, normalized_name, category_code, category_label_snapshot,
  unit_code, reorder_threshold, is_active, updated_at_utc
) ON TABLE dr.inventory_items TO dr_host_runtime;
GRANT INSERT (
  id, item_id, movement_kind, quantity, signed_quantity, movement_date_jalali,
  local_time, reason, actor_user_id, actor_label_snapshot, source_idempotency_key, created_at_utc
) ON TABLE dr.inventory_movements TO dr_host_runtime;
GRANT INSERT (
  item_id, current_quantity, source_movement_version, updated_at_utc
) ON TABLE dr.inventory_balance_projections TO dr_host_runtime;
GRANT UPDATE (
  current_quantity, source_movement_version, updated_at_utc
) ON TABLE dr.inventory_balance_projections TO dr_host_runtime;
