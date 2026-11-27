-- Canonical Jalali business-date validation (Borkowski / jalaali-js 2.0.1).
-- This domain is deliberately restricted to the product-supported positive
-- year range 0001..3177. Official holiday data is a separate versioned concern.

CREATE FUNCTION dr.jalali_is_leap_year(p_year INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
DECLARE
  breaks INTEGER[] := ARRAY[
    -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181,
    1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178
  ];
  previous_break INTEGER := breaks[1];
  current_break INTEGER;
  jump INTEGER := 0;
  year_offset INTEGER;
  adjusted INTEGER;
  leap INTEGER;
  index_value INTEGER;
BEGIN
  IF p_year < 1 OR p_year > 3177 THEN
    RETURN FALSE;
  END IF;

  FOR index_value IN 2..array_length(breaks, 1) LOOP
    current_break := breaks[index_value];
    jump := current_break - previous_break;
    IF p_year < current_break THEN
      EXIT;
    END IF;
    previous_break := current_break;
  END LOOP;

  year_offset := p_year - previous_break;
  adjusted := year_offset;
  IF jump - year_offset < 6 THEN
    adjusted := year_offset - jump + ((jump + 4) / 33) * 33;
  END IF;

  leap := ((adjusted + 1) % 33 - 1) % 4;
  IF leap = -1 THEN
    leap := 4;
  END IF;
  RETURN leap = 0;
END;
$$;

CREATE FUNCTION dr.jalali_date_is_valid(p_value TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
DECLARE
  parsed_year INTEGER;
  parsed_month INTEGER;
  parsed_day INTEGER;
  maximum_day INTEGER;
BEGIN
  -- Keep the raw value intact: an explicit cast to VARCHAR(10) can truncate.
  -- The domain therefore uses TEXT and this validator enforces exact ASCII width.
  IF char_length(p_value) <> 10 OR octet_length(p_value) <> 10
    OR p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}
    RETURN FALSE;
  END IF;

  parsed_year := substring(p_value FROM 1 FOR 4)::INTEGER;
  parsed_month := substring(p_value FROM 6 FOR 2)::INTEGER;
  parsed_day := substring(p_value FROM 9 FOR 2)::INTEGER;

  IF parsed_year < 1 OR parsed_year > 3177 OR parsed_month < 1 OR parsed_month > 12 THEN
    RETURN FALSE;
  END IF;

  IF parsed_month <= 6 THEN
    maximum_day := 31;
  ELSIF parsed_month <= 11 THEN
    maximum_day := 30;
  ELSIF dr.jalali_is_leap_year(parsed_year) THEN
    maximum_day := 30;
  ELSE
    maximum_day := 29;
  END IF;

  RETURN parsed_day BETWEEN 1 AND maximum_day;
END;
$$;

REVOKE ALL ON FUNCTION dr.jalali_is_leap_year(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.jalali_date_is_valid(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.jalali_is_leap_year(INTEGER) TO dr_host_runtime;
GRANT EXECUTE ON FUNCTION dr.jalali_date_is_valid(TEXT) TO dr_host_runtime;

CREATE DOMAIN dr.jalali_date AS TEXT COLLATE "C"
  CONSTRAINT jalali_date_valid CHECK (dr.jalali_date_is_valid(VALUE::TEXT));

REVOKE ALL ON TYPE dr.jalali_date FROM PUBLIC;
GRANT USAGE ON TYPE dr.jalali_date TO dr_host_runtime;
 THEN
    RETURN FALSE;
  END IF;

  parsed_year := substring(p_value FROM 1 FOR 4)::INTEGER;
  parsed_month := substring(p_value FROM 6 FOR 2)::INTEGER;
  parsed_day := substring(p_value FROM 9 FOR 2)::INTEGER;

  IF parsed_year < 1 OR parsed_year > 3177 OR parsed_month < 1 OR parsed_month > 12 THEN
    RETURN FALSE;
  END IF;

  IF parsed_month <= 6 THEN
    maximum_day := 31;
  ELSIF parsed_month <= 11 THEN
    maximum_day := 30;
  ELSIF dr.jalali_is_leap_year(parsed_year) THEN
    maximum_day := 30;
  ELSE
    maximum_day := 29;
  END IF;

  RETURN parsed_day BETWEEN 1 AND maximum_day;
END;
$$;

REVOKE ALL ON FUNCTION dr.jalali_is_leap_year(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION dr.jalali_date_is_valid(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dr.jalali_is_leap_year(INTEGER) TO dr_host_runtime;
GRANT EXECUTE ON FUNCTION dr.jalali_date_is_valid(TEXT) TO dr_host_runtime;

CREATE DOMAIN dr.jalali_date AS VARCHAR(10) COLLATE "C"
  CONSTRAINT jalali_date_valid CHECK (dr.jalali_date_is_valid(VALUE::TEXT));

REVOKE ALL ON TYPE dr.jalali_date FROM PUBLIC;
GRANT USAGE ON TYPE dr.jalali_date TO dr_host_runtime;
