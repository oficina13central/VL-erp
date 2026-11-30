-- ERP CHAZARRETA v1.1 - Esquema PostgreSQL Completo con RLS y RPCs Atómicos
-- ADVERTENCIA: Este script reinicia la base de datos desde cero.
-- Para actualizar una base existente sin perder datos, use supabase_migration_v1.1.sql.

-- ==========================================
-- 1. LIMPIEZA DE ESTRUCTURA PREVIA
-- ==========================================
DROP TABLE IF EXISTS brands CASCADE;
DROP TABLE IF EXISTS categories CASCADE;
DROP TABLE IF EXISTS credit_note_items CASCADE;
DROP TABLE IF EXISTS credit_notes CASCADE;
DROP TABLE IF EXISTS payment_receipts CASCADE;
DROP TABLE IF EXISTS cash_sessions CASCADE;
DROP TABLE IF EXISTS order_items CASCADE;
DROP TABLE IF EXISTS orders CASCADE;
DROP TABLE IF EXISTS product_prices CASCADE;
DROP TABLE IF EXISTS customers CASCADE;
DROP TABLE IF EXISTS products CASCADE;
DROP TABLE IF EXISTS price_history CASCADE;
DROP TABLE IF EXISTS price_update_jobs CASCADE;
DROP TABLE IF EXISTS archived_price_lists CASCADE;
DROP TABLE IF EXISTS price_lists CASCADE;
DROP TABLE IF EXISTS users CASCADE;
DROP TABLE IF EXISTS audit_logs CASCADE;
DROP TABLE IF EXISTS gate_entries CASCADE;

-- ==========================================
-- 2. DEFINICIÓN DE TABLAS
-- ==========================================

-- Usuarios del sistema (vinculados por email a Supabase Auth)
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    is_approved BOOLEAN DEFAULT FALSE,
    phone TEXT,
    address TEXT,
    cuit TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Marcas y Categorías Maestras
CREATE TABLE brands (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Listas de Precios
CREATE TABLE price_lists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    is_default BOOLEAN DEFAULT FALSE,
    base_list_id TEXT REFERENCES price_lists(id) ON DELETE SET NULL,
    markup_percentage DECIMAL(7,2) DEFAULT 0,
    rounding_step INTEGER DEFAULT 10,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Productos
CREATE TABLE products (
    id TEXT PRIMARY KEY,
    sku TEXT,
    name TEXT NOT NULL,
    brand TEXT,
    category TEXT,
    barcode TEXT,
    unit TEXT DEFAULT 'UN',
    units_per_pack INTEGER DEFAULT 1,
    cost_price DECIMAL(12,2) DEFAULT 0,
    tax_rate DECIMAL(5,2) DEFAULT 21.00,
    is_active BOOLEAN DEFAULT TRUE,
    bonus_enabled BOOLEAN DEFAULT TRUE,
    bonus_threshold INTEGER DEFAULT 20,
    bonus_percentage INTEGER DEFAULT 10,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Precios por Producto y Lista
CREATE TABLE product_prices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
    price_list_id TEXT REFERENCES price_lists(id) ON DELETE CASCADE,
    price DECIMAL(12,2) NOT NULL,
    UNIQUE(product_id, price_list_id)
);

-- Historial de Precios
CREATE TABLE price_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    price_list_id TEXT REFERENCES price_lists(id) ON DELETE CASCADE,
    product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
    price DECIMAL(12,2) NOT NULL,
    old_price DECIMAL(12,2),
    new_price DECIMAL(12,2),
    changed_by TEXT,
    reason TEXT DEFAULT 'MANUAL',
    effective_date TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Trabajos de actualización de precios programados
CREATE TABLE price_update_jobs (
    id TEXT PRIMARY KEY,
    price_list_id TEXT REFERENCES price_lists(id) ON DELETE CASCADE,
    category TEXT,
    brand TEXT,
    operation TEXT NOT NULL, -- 'PERCENTAGE' | 'FIXED'
    value DECIMAL(12,2) NOT NULL,
    round_step INTEGER DEFAULT 10,
    created_by TEXT,
    status TEXT DEFAULT 'PENDING', -- 'PENDING' | 'COMPLETED' | 'CANCELLED'
    scheduled_for TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Historial de Listas de Precios (Copias de Seguridad)
CREATE TABLE archived_price_lists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    original_list_id TEXT REFERENCES price_lists(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    valid_from TIMESTAMP WITH TIME ZONE NOT NULL,
    prices_snapshot JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Clientes
CREATE TABLE customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    group_id TEXT DEFAULT '',
    customer_type TEXT DEFAULT 'DISTRIBUIDOR',
    tax_condition TEXT DEFAULT 'CONSUMIDOR_FINAL',
    price_list_id TEXT REFERENCES price_lists(id),
    balance DECIMAL(12,2) DEFAULT 0,
    is_blocked BOOLEAN DEFAULT FALSE,
    credit_limit DECIMAL(12,2) DEFAULT NULL,
    address TEXT,
    phone TEXT,
    cuit TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Secuencias de Comprobantes
CREATE TABLE document_sequences (
    doc_type TEXT PRIMARY KEY,
    last_number INTEGER DEFAULT 0
);

-- Comandas / Pedidos / Remitos / Facturas
CREATE TABLE orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
    customer_name TEXT,
    status TEXT DEFAULT 'PENDING',
    document_type TEXT DEFAULT 'COMANDA',
    document_number TEXT,
    notes TEXT,
    total_amount DECIMAL(12,2) DEFAULT 0,
    paid_amount DECIMAL(12,2) DEFAULT 0,
    signature_url TEXT,
    delivery_date TIMESTAMP WITH TIME ZONE,
    is_correction BOOLEAN DEFAULT FALSE,
    replaced_order_id UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Items de Comanda
CREATE TABLE order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
    product_id TEXT REFERENCES products(id),
    quantity INTEGER NOT NULL,
    bonus_quantity INTEGER DEFAULT 0,
    unit_price DECIMAL(12,2) NOT NULL
);

-- Notas de Crédito
CREATE TABLE credit_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
    customer_id TEXT REFERENCES customers(id) ON DELETE CASCADE,
    customer_name TEXT,
    total_amount DECIMAL(12,2) NOT NULL,
    reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Items de Nota de Crédito
CREATE TABLE credit_note_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    credit_note_id UUID REFERENCES credit_notes(id) ON DELETE CASCADE,
    product_id TEXT REFERENCES products(id),
    quantity INTEGER NOT NULL,
    unit_price DECIMAL(12,2) NOT NULL,
    total DECIMAL(12,2) NOT NULL
);

-- Comprobantes de Pago / Recibos
CREATE TABLE payment_receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id TEXT REFERENCES customers(id) ON DELETE CASCADE,
    customer_name TEXT,
    amount DECIMAL(12,2) NOT NULL,
    cash_amount DECIMAL(12,2) DEFAULT 0,
    transfer_amount DECIMAL(12,2) DEFAULT 0,
    iva_boletas_amount DECIMAL(12,2) DEFAULT 0,
    payment_mode TEXT, -- 'FIFO' | 'MANUAL'
    order_ids JSONB, -- Array de IDs de comandas afectadas
    collected_by TEXT,
    details JSONB, -- Detalle de imputación por comanda
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Ingresos de Portería
CREATE TABLE gate_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id TEXT REFERENCES customers(id),
    customer_name TEXT,
    status TEXT DEFAULT 'PENDING', -- 'PENDING' | 'VALIDATED' | 'CONVERTED'
    items JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Logs de Auditoría
CREATE TABLE audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    user_id TEXT,
    action TEXT,
    target_id TEXT,
    old_value TEXT,
    new_value TEXT
);

-- Sesiones de Caja
CREATE TABLE cash_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    opened_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    closed_at TIMESTAMP WITH TIME ZONE,
    opened_by TEXT NOT NULL,
    closed_by TEXT,
    initial_cash DECIMAL(12,2) DEFAULT 0,
    final_cash_reported DECIMAL(12,2),
    expected_cash DECIMAL(12,2),
    total_cash_payments DECIMAL(12,2) DEFAULT 0,
    total_transfer_payments DECIMAL(12,2) DEFAULT 0,
    total_iva_boletas_payments DECIMAL(12,2) DEFAULT 0,
    notes TEXT
);

-- ==========================================
-- 3. ÍNDICES DE RENDIMIENTO
-- ==========================================
CREATE INDEX idx_orders_customer_id ON orders(customer_id);
CREATE INDEX idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_order_items_order_id ON order_items(order_id);
CREATE INDEX idx_credit_notes_order_id ON credit_notes(order_id);
CREATE INDEX idx_credit_notes_customer_id ON credit_notes(customer_id);
CREATE INDEX idx_payment_receipts_customer_id ON payment_receipts(customer_id);
CREATE INDEX idx_payment_receipts_created_at ON payment_receipts(created_at DESC);
CREATE INDEX idx_customers_price_list_id ON customers(price_list_id);

-- ==========================================
-- 4. FUNCIONES DE SEGURIDAD (RLS) Y TRANSACCIONES ATÓMICAS
-- ==========================================

CREATE OR REPLACE FUNCTION public.is_approved_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE lower(email) = lower(COALESCE(auth.jwt() ->> 'email', ''))
      AND is_approved = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE lower(email) = lower(COALESCE(auth.jwt() ->> 'email', ''))
      AND is_approved = TRUE
      AND role = 'ADMINISTRADOR'
  );
$$;

CREATE OR REPLACE FUNCTION public.register_user_profile(
  p_email TEXT,
  p_name TEXT,
  p_role TEXT,
  p_phone TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_cuit TEXT DEFAULT NULL
)
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_count INTEGER;
  v_final_role TEXT;
  v_is_approved BOOLEAN;
  v_inserted public.users;
BEGIN
  SELECT count(*) INTO v_user_count FROM public.users;
  IF v_user_count = 0 THEN
    v_final_role := 'ADMINISTRADOR';
    v_is_approved := TRUE;
  ELSE
    v_final_role := p_role;
    v_is_approved := FALSE;
  END IF;

  INSERT INTO public.users (email, name, role, is_approved, phone, address, cuit)
  VALUES (lower(trim(p_email)), p_name, v_final_role, v_is_approved, p_phone, p_address, p_cuit)
  RETURNING * INTO v_inserted;

  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_customer_id TEXT,
  p_customer_name TEXT,
  p_status TEXT,
  p_total_amount DECIMAL,
  p_created_at TIMESTAMPTZ,
  p_delivery_date TIMESTAMPTZ,
  p_is_correction BOOLEAN,
  p_replaced_order_id UUID,
  p_items JSONB,
  p_document_type TEXT DEFAULT 'COMANDA',
  p_document_number TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id UUID;
  v_doc_type TEXT := COALESCE(p_document_type, 'COMANDA');
  v_doc_number TEXT := p_document_number;
  v_seq INTEGER;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Acceso no autorizado';
  END IF;

  IF v_doc_number IS NULL OR trim(v_doc_number) = '' THEN
    INSERT INTO public.document_sequences (doc_type, last_number)
    VALUES (v_doc_type, 1)
    ON CONFLICT (doc_type) DO UPDATE
      SET last_number = public.document_sequences.last_number + 1
    RETURNING last_number INTO v_seq;

    v_doc_number := '0001-' || lpad(v_seq::text, 8, '0');
  END IF;

  INSERT INTO public.orders (
    customer_id, customer_name, status, total_amount, paid_amount,
    created_at, delivery_date, is_correction, replaced_order_id,
    document_type, document_number, notes
  )
  VALUES (
    p_customer_id, p_customer_name, p_status, p_total_amount, 0,
    COALESCE(p_created_at, NOW()), p_delivery_date, COALESCE(p_is_correction, FALSE), p_replaced_order_id,
    v_doc_type, v_doc_number, p_notes
  )
  RETURNING id INTO v_order_id;

  INSERT INTO public.order_items (order_id, product_id, quantity, bonus_quantity, unit_price)
  SELECT
    v_order_id,
    item->>'productId',
    (item->>'quantity')::INTEGER,
    COALESCE((item->>'bonusQuantity')::INTEGER, 0),
    (item->>'unitPrice')::DECIMAL
  FROM jsonb_array_elements(p_items) AS item;

  IF p_status = 'DISPATCHED' AND p_customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET balance = COALESCE(balance, 0) + p_total_amount
    WHERE id = p_customer_id;
  END IF;

  RETURN jsonb_build_object('id', v_order_id, 'documentNumber', v_doc_number);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_order_atomic(
  p_order_id UUID,
  p_status TEXT,
  p_signature_url TEXT,
  p_total_amount DECIMAL,
  p_paid_amount DECIMAL,
  p_delivery_date TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.orders;
  v_delta DECIMAL := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Acceso no autorizado';
  END IF;

  SELECT * INTO v_old FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido no encontrado: %', p_order_id;
  END IF;

  UPDATE public.orders
  SET status = p_status,
      signature_url = p_signature_url,
      total_amount = p_total_amount,
      paid_amount = p_paid_amount,
      delivery_date = p_delivery_date
  WHERE id = p_order_id;

  IF v_old.status IN ('PENDING', 'CANCELLED') AND p_status = 'DISPATCHED' THEN
    v_delta := p_total_amount;
  ELSIF v_old.status = 'DISPATCHED' AND p_status = 'CANCELLED' THEN
    v_delta := -v_old.total_amount;
  ELSIF v_old.status = 'DISPATCHED' AND p_status = 'DISPATCHED' AND v_old.total_amount <> p_total_amount THEN
    v_delta := p_total_amount - v_old.total_amount;
  END IF;

  IF v_delta <> 0 AND v_old.customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET balance = COALESCE(balance, 0) + v_delta
    WHERE id = v_old.customer_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_credit_note_atomic(
  p_order_id UUID,
  p_customer_id TEXT,
  p_customer_name TEXT,
  p_total_amount DECIMAL,
  p_reason TEXT,
  p_created_at TIMESTAMPTZ,
  p_items JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cn_id UUID;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Acceso no autorizado';
  END IF;

  INSERT INTO public.credit_notes (order_id, customer_id, customer_name, total_amount, reason, created_at)
  VALUES (p_order_id, p_customer_id, p_customer_name, p_total_amount, p_reason, COALESCE(p_created_at, NOW()))
  RETURNING id INTO v_cn_id;

  INSERT INTO public.credit_note_items (credit_note_id, product_id, quantity, unit_price, total)
  SELECT
    v_cn_id,
    item->>'productId',
    (item->>'quantity')::INTEGER,
    (item->>'unitPrice')::DECIMAL,
    (item->>'total')::DECIMAL
  FROM jsonb_array_elements(p_items) AS item;

  IF p_customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET balance = COALESCE(balance, 0) - p_total_amount
    WHERE id = p_customer_id;
  END IF;

  RETURN v_cn_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.process_payment_atomic(
  p_customer_id TEXT,
  p_customer_name TEXT,
  p_amount DECIMAL,
  p_cash_amount DECIMAL,
  p_transfer_amount DECIMAL,
  p_iva_boletas_amount DECIMAL,
  p_payment_mode TEXT,
  p_collected_by TEXT,
  p_order_ids UUID[],
  p_amount_to_impute DECIMAL
)
RETURNS public.payment_receipts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pool DECIMAL := p_amount_to_impute;
  v_oid UUID;
  v_order public.orders;
  v_remaining DECIMAL;
  v_cn_total DECIMAL;
  v_applied DECIMAL;
  v_new_paid DECIMAL;
  v_next_status TEXT;
  v_details JSONB := '[]'::jsonb;
  v_receipt public.payment_receipts;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Acceso no autorizado';
  END IF;

  FOREACH v_oid IN ARRAY p_order_ids LOOP
    EXIT WHEN v_pool <= 0;

    SELECT * INTO v_order FROM public.orders WHERE id = v_oid FOR UPDATE;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT COALESCE(SUM(total_amount), 0) INTO v_cn_total FROM public.credit_notes WHERE order_id = v_oid;
    v_remaining := GREATEST(0, v_order.total_amount - COALESCE(v_order.paid_amount, 0) - v_cn_total);
    IF v_remaining <= 0 THEN
      CONTINUE;
    END IF;

    IF v_pool >= v_remaining THEN
      v_next_status := 'PAID_FULL';
      v_applied := v_remaining;
      v_new_paid := COALESCE(v_order.paid_amount, 0) + v_remaining;
      v_pool := v_pool - v_remaining;
    ELSE
      v_next_status := 'PAID_PARTIAL';
      v_applied := v_pool;
      v_new_paid := COALESCE(v_order.paid_amount, 0) + v_pool;
      v_pool := 0;
    END IF;

    UPDATE public.orders
    SET status = v_next_status,
        paid_amount = v_new_paid
    WHERE id = v_oid;

    v_details := v_details || jsonb_build_array(jsonb_build_object(
      'orderId', v_oid::text,
      'amountApplied', v_applied,
      'remainingBefore', v_remaining,
      'remainingAfter', GREATEST(0, v_order.total_amount - v_new_paid - v_cn_total)
    ));
  END LOOP;

  UPDATE public.customers
  SET balance = COALESCE(balance, 0) - p_amount_to_impute
  WHERE id = p_customer_id;

  INSERT INTO public.payment_receipts (
    customer_id, customer_name, amount, cash_amount, transfer_amount,
    iva_boletas_amount, payment_mode, order_ids, collected_by, details, created_at
  )
  VALUES (
    p_customer_id, p_customer_name, p_amount, p_cash_amount, p_transfer_amount,
    COALESCE(p_iva_boletas_amount, 0), p_payment_mode, to_jsonb(p_order_ids),
    p_collected_by, v_details, NOW()
  )
  RETURNING * INTO v_receipt;

  RETURN v_receipt;
END;
$$;

CREATE OR REPLACE FUNCTION public.void_payment_atomic(
  p_receipt_id UUID,
  p_voided_by TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_receipt public.payment_receipts;
  v_detail JSONB;
  v_oid UUID;
  v_applied DECIMAL;
  v_order public.orders;
  v_new_paid DECIMAL;
  v_next_status TEXT;
  v_amount_to_revert DECIMAL;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Acceso no autorizado';
  END IF;

  SELECT * INTO v_receipt FROM public.payment_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recibo no encontrado: %', p_receipt_id;
  END IF;

  IF v_receipt.details IS NOT NULL AND jsonb_array_length(v_receipt.details) > 0 THEN
    FOR v_detail IN SELECT * FROM jsonb_array_elements(v_receipt.details) LOOP
      v_oid := (v_detail->>'orderId')::UUID;
      v_applied := (v_detail->>'amountApplied')::DECIMAL;
      SELECT * INTO v_order FROM public.orders WHERE id = v_oid FOR UPDATE;
      IF FOUND THEN
        v_new_paid := GREATEST(0, COALESCE(v_order.paid_amount, 0) - v_applied);
        IF v_new_paid = 0 THEN
          v_next_status := 'DISPATCHED';
        ELSIF v_new_paid < v_order.total_amount THEN
          v_next_status := 'PAID_PARTIAL';
        ELSE
          v_next_status := v_order.status;
        END IF;
        UPDATE public.orders SET status = v_next_status, paid_amount = v_new_paid WHERE id = v_oid;
      END IF;
    END LOOP;
  ELSIF v_receipt.order_ids IS NOT NULL AND jsonb_array_length(v_receipt.order_ids) > 0 THEN
    FOR v_oid IN SELECT (value #>> '{}')::UUID FROM jsonb_array_elements(v_receipt.order_ids) LOOP
      UPDATE public.orders SET status = 'DISPATCHED', paid_amount = 0 WHERE id = v_oid;
    END LOOP;
  END IF;

  v_amount_to_revert := COALESCE(v_receipt.amount, 0) - COALESCE(v_receipt.iva_boletas_amount, 0);
  IF v_receipt.customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET balance = COALESCE(balance, 0) + v_amount_to_revert
    WHERE id = v_receipt.customer_id;
  END IF;

  DELETE FROM public.payment_receipts WHERE id = p_receipt_id;

  INSERT INTO public.audit_logs (user_id, action, target_id, old_value, new_value)
  VALUES (p_voided_by, 'VOID_PAYMENT', p_receipt_id::text, row_to_json(v_receipt)::text, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_credit_balance_atomic(
  p_customer_id TEXT
)
RETURNS DECIMAL
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer public.customers;
  v_credit_pool DECIMAL;
  v_order RECORD;
  v_cn_total DECIMAL;
  v_remaining DECIMAL;
  v_applied DECIMAL := 0;
  v_total_applied DECIMAL := 0;
  v_new_paid DECIMAL;
  v_next_status TEXT;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Acceso no autorizado';
  END IF;

  SELECT * INTO v_customer FROM public.customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(SUM(GREATEST(0, o.total_amount - COALESCE(o.paid_amount, 0) - COALESCE((SELECT SUM(cn.total_amount) FROM public.credit_notes cn WHERE cn.order_id = o.id), 0))), 0)
  INTO v_credit_pool
  FROM public.orders o
  WHERE o.customer_id = p_customer_id AND o.status IN ('DISPATCHED', 'PAID_PARTIAL');

  v_credit_pool := GREATEST(0, v_credit_pool - COALESCE(v_customer.balance, 0));
  IF v_credit_pool <= 0 THEN
    RETURN 0;
  END IF;

  FOR v_order IN
    SELECT * FROM public.orders
    WHERE customer_id = p_customer_id AND status IN ('DISPATCHED', 'PAID_PARTIAL')
    ORDER BY created_at ASC
    FOR UPDATE
  LOOP
    EXIT WHEN v_credit_pool <= 0;

    SELECT COALESCE(SUM(total_amount), 0) INTO v_cn_total FROM public.credit_notes WHERE order_id = v_order.id;
    v_remaining := GREATEST(0, v_order.total_amount - COALESCE(v_order.paid_amount, 0) - v_cn_total);
    CONTINUE WHEN v_remaining <= 0;

    IF v_credit_pool >= v_remaining THEN
      v_next_status := 'PAID_FULL';
      v_applied := v_remaining;
      v_new_paid := COALESCE(v_order.paid_amount, 0) + v_remaining;
      v_credit_pool := v_credit_pool - v_remaining;
    ELSE
      v_next_status := 'PAID_PARTIAL';
      v_applied := v_credit_pool;
      v_new_paid := COALESCE(v_order.paid_amount, 0) + v_credit_pool;
      v_credit_pool := 0;
    END IF;

    UPDATE public.orders SET status = v_next_status, paid_amount = v_new_paid WHERE id = v_order.id;
    v_total_applied := v_total_applied + v_applied;
  END LOOP;

  RETURN v_total_applied;
END;
$$;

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

    UPDATE public.price_update_jobs SET status = 'COMPLETED' WHERE id = v_job.id;
    v_processed := v_processed + 1;
  END LOOP;

  RETURN v_processed;
END;
$$;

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
    p_new_list_id, p_name, p_description, TRUE, FALSE,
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

-- ==========================================
-- 5. POLÍTICAS RLS (ROW LEVEL SECURITY)
-- ==========================================
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_update_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE archived_price_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_note_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gate_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_sequences ENABLE ROW LEVEL SECURITY;

-- Políticas de users
CREATE POLICY "users_select_own_or_admin" ON users FOR SELECT
  USING (lower(email) = lower(COALESCE(auth.jwt() ->> 'email', '')) OR public.is_admin_user());
CREATE POLICY "users_admin_insert" ON users FOR INSERT
  WITH CHECK (public.is_admin_user());
CREATE POLICY "users_admin_update" ON users FOR UPDATE
  USING (public.is_admin_user());
CREATE POLICY "users_admin_delete" ON users FOR DELETE
  USING (public.is_admin_user());

-- Políticas para tablas operativas (requieren usuario aprobado y autenticado)
CREATE POLICY "approved_all_brands" ON brands FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_categories" ON categories FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_price_lists" ON price_lists FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_products" ON products FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_product_prices" ON product_prices FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_price_history" ON price_history FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_price_update_jobs" ON price_update_jobs FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_archived_price_lists" ON archived_price_lists FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_customers" ON customers FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_orders" ON orders FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_order_items" ON order_items FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_credit_notes" ON credit_notes FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_credit_note_items" ON credit_note_items FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_payment_receipts" ON payment_receipts FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_gate_entries" ON gate_entries FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_audit_logs" ON audit_logs FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_cash_sessions" ON cash_sessions FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());
CREATE POLICY "approved_all_document_sequences" ON document_sequences FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user());

-- ==========================================
-- 6. CARGA DE DATOS MAESTROS (SEEDING)
-- ==========================================
INSERT INTO brands (id, name, is_active, sort_order) VALUES
('b-fornarina', 'La Fornarina', TRUE, 1),
('b-villecco', 'Villecco', TRUE, 2);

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
('cat-panaderia', 'PANADERIA', TRUE, 11);

INSERT INTO price_lists (id, name, description, is_active, is_default) VALUES
('l1', 'Distribuidores', 'Precio para canales de distribución externos', TRUE, TRUE),
('l2', 'Supermercados', 'Grandes superficies y cadenas', TRUE, FALSE),
('l3', 'Sucursales', 'Venta directa en locales propios', TRUE, FALSE);

INSERT INTO products (id, name, brand, category, bonus_enabled) VALUES
('p1', 'Pan de Molde Blanco', 'La Fornarina', 'Panificados', true),
('p2', 'Pan de Molde Salvado', 'La Fornarina', 'Panificados', true),
('p3', 'Grisines Tradicionales', 'Villecco', 'Snacks', false),
('p4', 'Pepas de Membrillo', 'Villecco', 'Dulces', true);

INSERT INTO product_prices (product_id, price_list_id, price) VALUES
('p1', 'l1', 1080), ('p1', 'l2', 1150), ('p1', 'l3', 1200),
('p2', 'l1', 1215), ('p2', 'l2', 1280), ('p2', 'l3', 1350),
('p3', 'l1', 765),  ('p3', 'l2', 810),  ('p3', 'l3', 850),
('p4', 'l1', 990),  ('p4', 'l2', 1050), ('p4', 'l3', 1100);

INSERT INTO customers (id, name, price_list_id, balance, is_blocked) VALUES
('c1', 'Distribuidora Norte', 'l1', 45000, false),
('c2', 'Sucursal Centro', 'l3', 0, false),
('c3', 'Coto / Carrefour', 'l2', 120000, false);
