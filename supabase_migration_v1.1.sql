-- ERP CHAZARRETA v1.1 - Migración NO destructiva para bases de datos existentes
-- Ejecutar en Supabase SQL Editor sin borrar datos previos.

-- 1. Columnas faltantes
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS cuit TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS group_id TEXT DEFAULT '';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS customer_type TEXT DEFAULT 'DISTRIBUIDOR';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS tax_condition TEXT DEFAULT 'CONSUMIDOR_FINAL';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS document_type TEXT DEFAULT 'COMANDA';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS document_number TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE TABLE IF NOT EXISTS document_sequences (
    doc_type TEXT PRIMARY KEY,
    last_number INTEGER DEFAULT 0
);

-- 2. Índices de rendimiento
CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_order_id ON credit_notes(order_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_customer_id ON credit_notes(customer_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_customer_id ON payment_receipts(customer_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_created_at ON payment_receipts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customers_price_list_id ON customers(price_list_id);

-- 3. Funciones de seguridad y RPCs atómicos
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
  ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
  RETURNING * INTO v_inserted;

  RETURN v_inserted;
END;
$$;

DROP FUNCTION IF EXISTS public.create_order_atomic(TEXT, TEXT, TEXT, DECIMAL, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, UUID, JSONB);
DROP FUNCTION IF EXISTS public.create_order_atomic(TEXT, TEXT, TEXT, DECIMAL, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, UUID, JSONB, TEXT, TEXT, TEXT);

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

  -- Available credit = sum(pending orders net) - current balance (which is negative)
  -- Actually, if customer has unpaid orders AND negative balance, we only apply up to ABS(balance)
  -- or more accurately: credit available = GREATEST(0, total_unpaid_orders - balance) when balance < total_unpaid_orders!
  -- Wait: if balance is -10000 and there are no unpaid orders, nothing to apply.
  -- If a new order of 25000 was dispatched, balance became +15000, while order unpaid is 25000!
  -- Notice: total_unpaid_orders (25000) - balance (15000) = 10000 of unallocated credit!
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

-- 4. Habilitar RLS y políticas
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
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

DROP POLICY IF EXISTS "users_select_own_or_admin" ON users;
CREATE POLICY "users_select_own_or_admin" ON users FOR SELECT
  USING (lower(email) = lower(COALESCE(auth.jwt() ->> 'email', '')) OR public.is_admin_user());
DROP POLICY IF EXISTS "users_admin_insert" ON users;
CREATE POLICY "users_admin_insert" ON users FOR INSERT WITH CHECK (public.is_admin_user());
DROP POLICY IF EXISTS "users_admin_update" ON users;
CREATE POLICY "users_admin_update" ON users FOR UPDATE USING (public.is_admin_user());
DROP POLICY IF EXISTS "users_admin_delete" ON users;
CREATE POLICY "users_admin_delete" ON users FOR DELETE USING (public.is_admin_user());

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'price_lists', 'products', 'product_prices', 'price_history',
    'price_update_jobs', 'archived_price_lists', 'customers', 'orders',
    'order_items', 'credit_notes', 'credit_note_items', 'payment_receipts',
    'gate_entries', 'audit_logs', 'cash_sessions', 'document_sequences'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "approved_all_%s" ON %I', t, t);
    EXECUTE format('CREATE POLICY "approved_all_%s" ON %I FOR ALL USING (public.is_approved_user()) WITH CHECK (public.is_approved_user())', t, t);
  END LOOP;
END $$;
