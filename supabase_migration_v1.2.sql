-- ERP CHAZARRETA v1.2 - Profesionalización de Catálogo y Listas de Precios
-- Migración NO destructiva para bases de datos existentes.
-- Ejecutar en Supabase SQL Editor.

-- ==========================================
-- 1. TABLAS MAESTRAS: MARCAS Y CATEGORÍAS
-- ==========================================
CREATE TABLE IF NOT EXISTS brands (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "approved_all_brands" ON brands;
CREATE POLICY "approved_all_brands" ON brands
  FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());

DROP POLICY IF EXISTS "approved_all_categories" ON categories;
CREATE POLICY "approved_all_categories" ON categories
  FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());

INSERT INTO brands (id, name, is_active, sort_order) VALUES
  ('b-fornarina', 'La Fornarina', TRUE, 1),
  ('b-villecco', 'Villecco', TRUE, 2)
ON CONFLICT (name) DO NOTHING;

INSERT INTO categories (id, name, is_active, sort_order) VALUES
  ('cat-especialidades', 'ESPECIALIDADES', TRUE, 1),
  ('cat-saludables', 'PANES SALUDABLES', TRUE, 2),
  ('cat-galleteria', 'GALLETERIA', TRUE, 3),
  ('cat-miga', 'MIGA FRACCIONADO', TRUE, 4),
  ('cat-prepizzas', 'PREPIZZAS', TRUE, 5),
  ('cat-moldes', 'MOLDES', TRUE, 6),
  ('cat-pandulce', 'PAN DULCE', TRUE, 7),
  ('cat-panrallado', 'PAN RALLADO', TRUE, 8),
  ('cat-parrilleros', 'PARRILLEROS', TRUE, 9),
  ('cat-tostadas', 'TOSTADAS', TRUE, 10),
  ('cat-panaderia', 'PANADERIA', TRUE, 11)
ON CONFLICT (name) DO NOTHING;

-- ==========================================
-- 2. NUEVAS COLUMNAS EN CATÁLOGO Y PRECIOS
-- ==========================================
ALTER TABLE products ADD COLUMN IF NOT EXISTS sku TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS unit TEXT DEFAULT 'UN';
ALTER TABLE products ADD COLUMN IF NOT EXISTS units_per_pack INTEGER DEFAULT 1;
ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_price DECIMAL(12,2) DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(5,2) DEFAULT 21.00;
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;

ALTER TABLE price_lists ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
ALTER TABLE price_lists ADD COLUMN IF NOT EXISTS is_default BOOLEAN DEFAULT FALSE;
ALTER TABLE price_lists ADD COLUMN IF NOT EXISTS base_list_id TEXT REFERENCES price_lists(id) ON DELETE SET NULL;
ALTER TABLE price_lists ADD COLUMN IF NOT EXISTS markup_percentage DECIMAL(7,2) DEFAULT 0;
ALTER TABLE price_lists ADD COLUMN IF NOT EXISTS rounding_step INTEGER DEFAULT 10;

-- Garantizar que haya al menos una lista por defecto si no existe ninguna marcada
UPDATE price_lists
SET is_default = TRUE
WHERE id = (SELECT id FROM price_lists ORDER BY created_at ASC LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM price_lists WHERE is_default = TRUE);

ALTER TABLE price_history ADD COLUMN IF NOT EXISTS old_price DECIMAL(12,2);
ALTER TABLE price_history ADD COLUMN IF NOT EXISTS new_price DECIMAL(12,2);
ALTER TABLE price_history ADD COLUMN IF NOT EXISTS changed_by TEXT;
ALTER TABLE price_history ADD COLUMN IF NOT EXISTS reason TEXT DEFAULT 'MANUAL';

ALTER TABLE price_update_jobs ADD COLUMN IF NOT EXISTS round_step INTEGER DEFAULT 10;
ALTER TABLE price_update_jobs ADD COLUMN IF NOT EXISTS created_by TEXT;

-- Índices de rendimiento
CREATE INDEX IF NOT EXISTS idx_products_is_active ON products(is_active);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
CREATE INDEX IF NOT EXISTS idx_price_lists_base_list ON price_lists(base_list_id);
CREATE INDEX IF NOT EXISTS idx_price_history_list_date ON price_history(price_list_id, effective_date DESC);

-- ==========================================
-- 3. FUNCIONES HELPER Y RPCs ATÓMICOS
-- ==========================================
CREATE OR REPLACE FUNCTION public.round_price_step(p_value DECIMAL, p_step INTEGER)
RETURNS DECIMAL
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF p_value IS NULL OR p_value <= 0 THEN
    RETURN 0;
  END IF;
  IF p_step IS NULL OR p_step <= 0 THEN
    RETURN ROUND(p_value, 2);
  END IF;
  RETURN ROUND(p_value / p_step) * p_step;
END;
$$;

-- Recalcula listas derivadas cuando cambia la lista base (masivo o puntual)
CREATE OR REPLACE FUNCTION public.sync_derived_price_lists(
  p_base_list_id TEXT,
  p_changed_by TEXT DEFAULT 'SISTEMA',
  p_product_id TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_derived RECORD;
  v_row RECORD;
  v_new_price DECIMAL(12,2);
  v_old_price DECIMAL(12,2);
  v_updated_count INTEGER := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  FOR v_derived IN
    SELECT id, markup_percentage, rounding_step
    FROM public.price_lists
    WHERE base_list_id = p_base_list_id
      AND is_active = TRUE
  LOOP
    FOR v_row IN
      SELECT
        bp.product_id,
        bp.price AS base_price,
        COALESCE(dp.price, 0) AS current_derived_price
      FROM public.product_prices bp
      LEFT JOIN public.product_prices dp
        ON dp.product_id = bp.product_id AND dp.price_list_id = v_derived.id
      WHERE bp.price_list_id = p_base_list_id
        AND (p_product_id IS NULL OR bp.product_id = p_product_id)
    LOOP
      v_old_price := COALESCE(v_row.current_derived_price, 0);
      v_new_price := public.round_price_step(
        v_row.base_price * (1 + COALESCE(v_derived.markup_percentage, 0) / 100.0),
        COALESCE(v_derived.rounding_step, 10)
      );

      IF v_new_price <> v_old_price THEN
        INSERT INTO public.price_history (price_list_id, product_id, price, old_price, new_price, changed_by, reason, effective_date)
        VALUES (v_derived.id, v_row.product_id, v_old_price, v_old_price, v_new_price, p_changed_by, 'DERIVED_SYNC', NOW());

        INSERT INTO public.product_prices (product_id, price_list_id, price)
        VALUES (v_row.product_id, v_derived.id, v_new_price)
        ON CONFLICT (product_id, price_list_id)
        DO UPDATE SET price = EXCLUDED.price;

        v_updated_count := v_updated_count + 1;
      END IF;
    END LOOP;

    UPDATE public.price_lists SET updated_at = NOW() WHERE id = v_derived.id;
  END LOOP;

  RETURN v_updated_count;
END;
$$;

-- Actualización masiva atómica (con historial y propagación a listas derivadas)
CREATE OR REPLACE FUNCTION public.apply_massive_price_update(
  p_list_id TEXT,
  p_category TEXT DEFAULT NULL,
  p_brand TEXT DEFAULT NULL,
  p_operation TEXT DEFAULT 'PERCENTAGE',
  p_value DECIMAL DEFAULT 0,
  p_round_step INTEGER DEFAULT 10,
  p_changed_by TEXT DEFAULT 'SISTEMA',
  p_reason TEXT DEFAULT 'MASSIVE_UPDATE'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_list RECORD;
  v_prod RECORD;
  v_old_price DECIMAL(12,2);
  v_raw_price DECIMAL(12,2);
  v_new_price DECIMAL(12,2);
  v_updated_count INTEGER := 0;
  v_derived_count INTEGER := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  FOR v_list IN
    SELECT id FROM public.price_lists
    WHERE is_active = TRUE
      AND (p_list_id = 'ALL' OR id = p_list_id)
      -- Si es 'ALL', no aplicamos directo sobre listas derivadas para evitar doble aumento
      AND (p_list_id <> 'ALL' OR base_list_id IS NULL)
  LOOP
    FOR v_prod IN
      SELECT p.id, COALESCE(pp.price, 0) AS current_price
      FROM public.products p
      LEFT JOIN public.product_prices pp
        ON pp.product_id = p.id AND pp.price_list_id = v_list.id
      WHERE p.is_active = TRUE
        AND (p_category IS NULL OR p_category = 'ALL' OR p.category = p_category)
        AND (p_brand IS NULL OR p_brand = 'ALL' OR p.brand = p_brand)
    LOOP
      v_old_price := COALESCE(v_prod.current_price, 0);

      IF p_operation = 'PERCENTAGE' THEN
        v_raw_price := v_old_price * (1 + p_value / 100.0);
      ELSE
        v_raw_price := v_old_price + p_value;
      END IF;

      v_new_price := public.round_price_step(v_raw_price, p_round_step);

      IF v_new_price <> v_old_price THEN
        INSERT INTO public.price_history (price_list_id, product_id, price, old_price, new_price, changed_by, reason, effective_date)
        VALUES (v_list.id, v_prod.id, v_old_price, v_old_price, v_new_price, p_changed_by, p_reason, NOW());

        INSERT INTO public.product_prices (product_id, price_list_id, price)
        VALUES (v_prod.id, v_list.id, v_new_price)
        ON CONFLICT (product_id, price_list_id)
        DO UPDATE SET price = EXCLUDED.price;

        v_updated_count := v_updated_count + 1;
      END IF;
    END LOOP;

    UPDATE public.price_lists SET updated_at = NOW() WHERE id = v_list.id;
    v_derived_count := v_derived_count + public.sync_derived_price_lists(v_list.id, p_changed_by, NULL);
  END LOOP;

  RETURN jsonb_build_object(
    'updated_count', v_updated_count,
    'derived_updated_count', v_derived_count
  );
END;
$$;

-- Procesamiento seguro de jobs programados vencidos (evita doble ejecución concurrente)
CREATE OR REPLACE FUNCTION public.process_due_price_jobs(
  p_executed_by TEXT DEFAULT 'SISTEMA'
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job RECORD;
  v_processed INTEGER := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  FOR v_job IN
    SELECT * FROM public.price_update_jobs
    WHERE status = 'PENDING'
      AND scheduled_for <= NOW()
    ORDER BY scheduled_for ASC
    FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public.apply_massive_price_update(
      v_job.price_list_id,
      v_job.category,
      v_job.brand,
      v_job.operation,
      v_job.value,
      COALESCE(v_job.round_step, 10),
      COALESCE(v_job.created_by, p_executed_by),
      'SCHEDULED_JOB'
    );

    UPDATE public.price_update_jobs
    SET status = 'COMPLETED'
    WHERE id = v_job.id;

    v_processed := v_processed + 1;
  END LOOP;

  RETURN v_processed;
END;
$$;

-- Clonado / creación de lista derivada en una sola transacción
CREATE OR REPLACE FUNCTION public.clone_price_list(
  p_source_list_id TEXT,
  p_new_list_id TEXT,
  p_name TEXT,
  p_description TEXT DEFAULT '',
  p_is_derived BOOLEAN DEFAULT FALSE,
  p_markup_percentage DECIMAL DEFAULT 0,
  p_rounding_step INTEGER DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_copied INTEGER := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  INSERT INTO public.price_lists (
    id, name, description, is_active, is_default,
    base_list_id, markup_percentage, rounding_step, updated_at
  ) VALUES (
    p_new_list_id,
    p_name,
    p_description,
    TRUE,
    FALSE,
    CASE WHEN p_is_derived THEN p_source_list_id ELSE NULL END,
    COALESCE(p_markup_percentage, 0),
    COALESCE(p_rounding_step, 10),
    NOW()
  );

  INSERT INTO public.product_prices (product_id, price_list_id, price)
  SELECT
    p.id,
    p_new_list_id,
    public.round_price_step(
      COALESCE(pp.price, 0) * (1 + COALESCE(p_markup_percentage, 0) / 100.0),
      COALESCE(p_rounding_step, 10)
    )
  FROM public.products p
  LEFT JOIN public.product_prices pp
    ON pp.product_id = p.id AND pp.price_list_id = p_source_list_id;

  GET DIAGNOSTICS v_copied = ROW_COUNT;

  RETURN jsonb_build_object('list_id', p_new_list_id, 'copied_products', v_copied);
END;
$$;
