-- Derive the stock balance projection exclusively from the append-only movement ledger.
-- Runtime may create a zero projection row, but only this SECURITY DEFINER trigger
-- can advance its quantity/version. This prevents a second write path from drifting
-- the balance away from the ledger.
CREATE FUNCTION dr.apply_inventory_movement_to_balance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, dr
AS $$
DECLARE
  item_is_active BOOLEAN;
  current_quantity NUMERIC(18,3);
  current_version BIGINT;
  next_quantity NUMERIC;
  active_manager BOOLEAN;
BEGIN
  SELECT i.is_active INTO item_is_active
  FROM dr.inventory_items i
  WHERE i.id = NEW.item_id
  -- Compatible with the FK's KEY SHARE lock, yet conflicts with another
  -- movement transaction's NO KEY UPDATE lock to serialize concurrent writes.
  FOR NO KEY UPDATE;

  IF NOT FOUND OR item_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Inventory item is missing or inactive.'
      USING ERRCODE = '23503', CONSTRAINT = 'inventory_movement_active_item_guard';
  END IF;

  IF NEW.movement_kind = 'correction' THEN
    SELECT (u.is_active AND u.is_manager) INTO active_manager
    FROM dr.users u WHERE u.user_id = NEW.actor_user_id;
    IF COALESCE(active_manager, FALSE) IS NOT TRUE THEN
      RAISE EXCEPTION 'Only an active Manager may record an inventory correction.'
        USING ERRCODE = '42501', CONSTRAINT = 'inventory_correction_manager_guard';
    END IF;
  END IF;

  SELECT b.current_quantity, b.source_movement_version
    INTO current_quantity, current_version
  FROM dr.inventory_balance_projections b
  WHERE b.item_id = NEW.item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory balance projection is missing.'
      USING ERRCODE = '23503', CONSTRAINT = 'inventory_balance_projection_required';
  END IF;

  IF NEW.movement_kind = 'opening'
    AND (current_version <> 0 OR EXISTS (
      SELECT 1 FROM dr.inventory_movements m
      WHERE m.item_id = NEW.item_id AND m.id <> NEW.id
    )) THEN
    RAISE EXCEPTION 'An inventory item can have only one initial opening movement.'
      USING ERRCODE = '23514', CONSTRAINT = 'inventory_opening_once_guard';
  END IF;

  next_quantity := current_quantity + NEW.signed_quantity;
  IF next_quantity < 0 THEN
    RAISE EXCEPTION 'Inventory movement would make the stock balance negative.'
      USING ERRCODE = '23514', CONSTRAINT = 'inventory_balance_nonnegative_guard';
  END IF;
  IF next_quantity > 999999999999999.999::numeric THEN
    RAISE EXCEPTION 'Inventory movement exceeds the NUMERIC(18,3) stock limit.'
      USING ERRCODE = '23514', CONSTRAINT = 'inventory_balance_upper_bound_guard';
  END IF;

  UPDATE dr.inventory_balance_projections
  SET current_quantity = next_quantity::NUMERIC(18,3),
      source_movement_version = current_version + 1,
      updated_at_utc = clock_timestamp()
  WHERE item_id = NEW.item_id;

  RETURN NEW;
END;
$$;

ALTER FUNCTION dr.apply_inventory_movement_to_balance() OWNER TO dr_host_migrator;
REVOKE ALL ON FUNCTION dr.apply_inventory_movement_to_balance() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.apply_inventory_movement_to_balance() TO dr_host_runtime;

CREATE TRIGGER inventory_movement_updates_balance_projection
  AFTER INSERT ON dr.inventory_movements
  FOR EACH ROW EXECUTE FUNCTION dr.apply_inventory_movement_to_balance();

-- Remove the direct Runtime write path to the derived projection. Preserve only
-- creation of a default-zero row; the trigger updates it as dr_host_migrator.
REVOKE INSERT, UPDATE ON TABLE dr.inventory_balance_projections FROM PUBLIC, dr_host_runtime;
REVOKE INSERT (item_id, current_quantity, source_movement_version, updated_at_utc),
       UPDATE (current_quantity, source_movement_version, updated_at_utc)
  ON TABLE dr.inventory_balance_projections FROM dr_host_runtime;
GRANT INSERT (item_id) ON TABLE dr.inventory_balance_projections TO dr_host_runtime;
