-- ============================================================================
-- PROPUESTA — MIGRATION 054 (PENDIENTE DE APROBACIÓN DEFINITIVA PARA BIKERS_DBTEST)
-- UBICACIÓN ACTUAL: scripts/proposals/054_cotizaciones_conversion_trazabilidad_y_taller.sql
-- DESCRIPCIÓN (FASE 07.2):
--   1. Extiende admin.cotizacion_conversion con idempotency_key y payload_hash
--      persistentes para garantizar replay seguro y rechazo 409 ante payloads distintos.
--   2. Agrega trazabilidad e inmutabilidad de origen cotizado en admin.facturas y
--      admin.detalle_factura (origen_cotizacion_id, porciento_impuesto,
--      importes_congelados, cotizacion_detalle_id, descuento_manual, descuento_nivel).
--   3. Agrega trazabilidad de origen e importes aprobados por línea en Taller
--      (admin.ordenes_trabajo, admin.orden_servicios, admin.orden_productos) para
--      diferenciar líneas originalmente cotizadas de trabajos adicionales y evitar
--      doble descuento o reemplazo de precios al facturar posteriormente la OT.
--   4. Protege mediante trigger las condiciones comerciales de líneas con
--      origen_cotizacion = true sin afectar órdenes normales ni adicionales.
-- MODELO TRANSACCIONAL: Compatible con migrationCore.js (sin BEGIN/COMMIT propios).
-- ============================================================================

DO $$
DECLARE
    v_mig50 TEXT;
    v_mig51 TEXT;
    v_mig52 TEXT;
    v_mig53 TEXT;
    v_mig54 TEXT;
    v_col_exists BOOLEAN;
BEGIN
    SELECT status INTO v_mig50 FROM admin.schema_migrations WHERE migration_id = '050_modulo_cotizaciones.sql';
    SELECT status INTO v_mig51 FROM admin.schema_migrations WHERE migration_id = '051_rbac_modulo_cotizaciones.sql';
    SELECT status INTO v_mig52 FROM admin.schema_migrations WHERE migration_id = '052_cotizaciones_correo_permisos_y_auditoria.sql';
    SELECT status INTO v_mig53 FROM admin.schema_migrations WHERE sequence_number = 53 AND status = 'APPLIED';
    IF v_mig50 IS DISTINCT FROM 'APPLIED' OR v_mig51 IS DISTINCT FROM 'APPLIED' OR v_mig52 IS DISTINCT FROM 'APPLIED' OR v_mig53 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[BLOQUEO 054] Requiere migraciones 050, 051, 052 y 053 APPLIED (50=%, 51=%, 52=%, 53=%).',
            v_mig50, v_mig51, v_mig52, v_mig53;
    END IF;

    SELECT status INTO v_mig54 FROM admin.schema_migrations WHERE sequence_number = 54;
    IF v_mig54 IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO 054] La secuencia 54 ya existe en admin.schema_migrations (%).', v_mig54;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'admin'
          AND (
            (table_name = 'cotizacion_conversion' AND column_name IN ('idempotency_key', 'payload_hash'))
            OR (table_name = 'facturas' AND column_name IN ('origen_cotizacion_id', 'importes_congelados'))
            OR (table_name = 'ordenes_trabajo' AND column_name = 'origen_cotizacion_id')
            OR (table_name IN ('orden_servicios', 'orden_productos') AND column_name IN ('origen_cotizacion', 'cotizacion_detalle_id'))
          )
    ) INTO v_col_exists;
    IF v_col_exists THEN
        RAISE EXCEPTION '[BLOQUEO 054] Ya existen columnas estructurales de 054 previamente; aborte y verifique.';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. IDEMPOTENCIA DISTRIBUIDA EN admin.cotizacion_conversion
-- ----------------------------------------------------------------------------
ALTER TABLE admin.cotizacion_conversion
    ADD COLUMN idempotency_key VARCHAR(128),
    ADD COLUMN payload_hash CHAR(64);

ALTER TABLE admin.cotizacion_conversion
    ADD CONSTRAINT uq_cotizacion_conversion_empresa_idem
        UNIQUE (empresa_id, cotizacion_id, idempotency_key),
    ADD CONSTRAINT chk_cotizacion_conversion_idem_fmt
        CHECK (idempotency_key IS NULL OR (char_length(idempotency_key) BETWEEN 8 AND 128 AND idempotency_key ~ '^[A-Za-z0-9._:-]+$')),
    ADD CONSTRAINT chk_cotizacion_conversion_hash_sha256
        CHECK (payload_hash IS NULL OR payload_hash ~ '^[a-f0-9]{64}$');

CREATE UNIQUE INDEX IF NOT EXISTS uq_cotizacion_conversion_empresa_idempotency_key
    ON admin.cotizacion_conversion (empresa_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. TRAZABILIDAD E IMPORTES CONGELADOS EN FACTURACIÓN
-- ----------------------------------------------------------------------------
ALTER TABLE admin.facturas
    ADD COLUMN origen_cotizacion_id INTEGER REFERENCES admin.cotizaciones(cotizacion_id) ON DELETE RESTRICT,
    ADD COLUMN porciento_impuesto NUMERIC(5,2),
    ADD COLUMN importes_congelados BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE admin.facturas
    ADD CONSTRAINT chk_facturas_porciento_impuesto
        CHECK (porciento_impuesto IS NULL OR (porciento_impuesto >= 0 AND porciento_impuesto <= 100));

CREATE INDEX idx_facturas_origen_cotizacion
    ON admin.facturas(origen_cotizacion_id)
    WHERE origen_cotizacion_id IS NOT NULL;

ALTER TABLE admin.detalle_factura
    ADD COLUMN cotizacion_detalle_id INTEGER REFERENCES admin.cotizacion_detalle(cotizacion_detalle_id) ON DELETE RESTRICT,
    ADD COLUMN origen_cotizacion BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN descuento_manual NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN descuento_nivel NUMERIC(12,2) NOT NULL DEFAULT 0.00;

ALTER TABLE admin.detalle_factura
    ADD CONSTRAINT chk_detalle_factura_descuentos_cot
        CHECK (descuento_manual >= 0 AND descuento_nivel >= 0);

CREATE INDEX idx_detalle_factura_cotizacion_detalle
    ON admin.detalle_factura(cotizacion_detalle_id)
    WHERE cotizacion_detalle_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. TRAZABILIDAD Y PRESERVACIÓN DE LÍNEAS EN TALLER
-- ----------------------------------------------------------------------------
ALTER TABLE admin.ordenes_trabajo
    ADD COLUMN origen_cotizacion_id INTEGER REFERENCES admin.cotizaciones(cotizacion_id) ON DELETE RESTRICT,
    ADD COLUMN cotizacion_codigo VARCHAR(50),
    ADD COLUMN nivel_cliente_cotizado_id INTEGER REFERENCES admin.nivel_cliente(nivel_cliente_id) ON DELETE RESTRICT,
    ADD COLUMN porciento_desc_servicio_cotizado NUMERIC(5,2),
    ADD COLUMN porciento_desc_producto_cotizado NUMERIC(5,2),
    ADD COLUMN porciento_impuesto_cotizado NUMERIC(5,2);

ALTER TABLE admin.ordenes_trabajo
    ADD CONSTRAINT uq_ordenes_trabajo_origen_cotizacion UNIQUE (origen_cotizacion_id),
    ADD CONSTRAINT chk_ot_cotizada_porcientos CHECK (
        (porciento_desc_servicio_cotizado IS NULL OR (porciento_desc_servicio_cotizado >= 0 AND porciento_desc_servicio_cotizado <= 100))
        AND (porciento_desc_producto_cotizado IS NULL OR (porciento_desc_producto_cotizado >= 0 AND porciento_desc_producto_cotizado <= 100))
        AND (porciento_impuesto_cotizado IS NULL OR (porciento_impuesto_cotizado >= 0 AND porciento_impuesto_cotizado <= 100))
    );

ALTER TABLE admin.orden_servicios
    ADD COLUMN cotizacion_detalle_id INTEGER REFERENCES admin.cotizacion_detalle(cotizacion_detalle_id) ON DELETE RESTRICT,
    ADD COLUMN origen_cotizacion BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN descuento_manual_cotizado NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN descuento_nivel_cotizado NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN precio_unitario_cotizado NUMERIC(12,2),
    ADD COLUMN cantidad_cotizada NUMERIC(10,2);

ALTER TABLE admin.orden_servicios
    ADD CONSTRAINT chk_orden_servicios_cot_integridad CHECK (
        (origen_cotizacion = false AND cotizacion_detalle_id IS NULL)
        OR
        (origen_cotizacion = true AND cotizacion_detalle_id IS NOT NULL AND precio_unitario_cotizado IS NOT NULL AND cantidad_cotizada IS NOT NULL AND descuento_manual_cotizado >= 0 AND descuento_nivel_cotizado >= 0)
    );

CREATE UNIQUE INDEX uq_orden_servicios_cotizacion_detalle
    ON admin.orden_servicios(orden_trabajo_id, cotizacion_detalle_id)
    WHERE cotizacion_detalle_id IS NOT NULL;

ALTER TABLE admin.orden_productos
    ADD COLUMN cotizacion_detalle_id INTEGER REFERENCES admin.cotizacion_detalle(cotizacion_detalle_id) ON DELETE RESTRICT,
    ADD COLUMN origen_cotizacion BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN descuento_manual_cotizado NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN descuento_nivel_cotizado NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN precio_unitario_cotizado NUMERIC(12,2),
    ADD COLUMN cantidad_cotizada NUMERIC(10,2);

ALTER TABLE admin.orden_productos
    ADD CONSTRAINT chk_orden_productos_cot_integridad CHECK (
        (origen_cotizacion = false AND cotizacion_detalle_id IS NULL)
        OR
        (origen_cotizacion = true AND cotizacion_detalle_id IS NOT NULL AND precio_unitario_cotizado IS NOT NULL AND cantidad_cotizada IS NOT NULL AND descuento_manual_cotizado >= 0 AND descuento_nivel_cotizado >= 0)
    );

CREATE UNIQUE INDEX uq_orden_productos_cotizacion_detalle
    ON admin.orden_productos(orden_trabajo_id, cotizacion_detalle_id)
    WHERE cotizacion_detalle_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 4. TRIGGERS DE INMUTABILIDAD COMERCIAL PARA LÍNEAS ORIGINADAS EN COTIZACIÓN
--    (No afecta líneas normales ni trabajos adicionales con origen_cotizacion=false)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin.fn_trg_ot_linea_cotizada_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_ot_cot_id INTEGER;
    v_det_cot_id INTEGER;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.origen_cotizacion = true THEN
            SELECT origen_cotizacion_id INTO v_ot_cot_id
            FROM admin.ordenes_trabajo
            WHERE orden_trabajo_id = NEW.orden_trabajo_id;

            SELECT cotizacion_id INTO v_det_cot_id
            FROM admin.cotizacion_detalle
            WHERE cotizacion_detalle_id = NEW.cotizacion_detalle_id;

            IF v_ot_cot_id IS NULL OR v_det_cot_id IS DISTINCT FROM v_ot_cot_id THEN
                RAISE EXCEPTION '[INTEGRIDAD 054] El detalle cotizado % no corresponde a la cotización origen de la orden %.',
                    NEW.cotizacion_detalle_id, NEW.orden_trabajo_id
                    USING ERRCODE = 'P0001';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF OLD.origen_cotizacion = true THEN
            RAISE EXCEPTION '[INMUTABILIDAD 054] No está permitido eliminar una línea de orden originada en una cotización aprobada.'
                USING ERRCODE = 'P0001';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.origen_cotizacion = true THEN
        IF TG_TABLE_NAME = 'orden_servicios' THEN
            IF NEW.orden_trabajo_id IS DISTINCT FROM OLD.orden_trabajo_id
               OR NEW.tipo_servicio_id IS DISTINCT FROM OLD.tipo_servicio_id
               OR NEW.cantidad IS DISTINCT FROM OLD.cantidad
               OR NEW.precio_unitario IS DISTINCT FROM OLD.precio_unitario
               OR NEW.porcentaje_descuento IS DISTINCT FROM OLD.porcentaje_descuento
               OR NEW.valor_descuento IS DISTINCT FROM OLD.valor_descuento
               OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
               OR NEW.activo IS DISTINCT FROM OLD.activo
               OR NEW.cotizacion_detalle_id IS DISTINCT FROM OLD.cotizacion_detalle_id
               OR NEW.origen_cotizacion IS DISTINCT FROM OLD.origen_cotizacion
               OR NEW.descuento_manual_cotizado IS DISTINCT FROM OLD.descuento_manual_cotizado
               OR NEW.descuento_nivel_cotizado IS DISTINCT FROM OLD.descuento_nivel_cotizado
               OR NEW.precio_unitario_cotizado IS DISTINCT FROM OLD.precio_unitario_cotizado
               OR NEW.cantidad_cotizada IS DISTINCT FROM OLD.cantidad_cotizada THEN
                RAISE EXCEPTION '[INMUTABILIDAD 054] Las condiciones comerciales de un servicio cotizado (%) no pueden alterarse en la orden.', OLD.orden_servicio_id
                    USING ERRCODE = 'P0001';
            END IF;
        ELSIF TG_TABLE_NAME = 'orden_productos' THEN
            IF NEW.orden_trabajo_id IS DISTINCT FROM OLD.orden_trabajo_id
               OR NEW.producto_id IS DISTINCT FROM OLD.producto_id
               OR NEW.almacen_id IS DISTINCT FROM OLD.almacen_id
               OR NEW.cantidad IS DISTINCT FROM OLD.cantidad
               OR NEW.precio_unitario IS DISTINCT FROM OLD.precio_unitario
               OR NEW.porcentaje_descuento IS DISTINCT FROM OLD.porcentaje_descuento
               OR NEW.valor_descuento IS DISTINCT FROM OLD.valor_descuento
               OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
               OR NEW.cotizacion_detalle_id IS DISTINCT FROM OLD.cotizacion_detalle_id
               OR NEW.origen_cotizacion IS DISTINCT FROM OLD.origen_cotizacion
               OR NEW.descuento_manual_cotizado IS DISTINCT FROM OLD.descuento_manual_cotizado
               OR NEW.descuento_nivel_cotizado IS DISTINCT FROM OLD.descuento_nivel_cotizado
               OR NEW.precio_unitario_cotizado IS DISTINCT FROM OLD.precio_unitario_cotizado
               OR NEW.cantidad_cotizada IS DISTINCT FROM OLD.cantidad_cotizada THEN
                RAISE EXCEPTION '[INMUTABILIDAD 054] Las condiciones comerciales de un producto cotizado (%) no pueden alterarse en la orden.', OLD.orden_producto_id
                    USING ERRCODE = 'P0001';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_orden_servicios_cotizada_guard
    BEFORE INSERT OR UPDATE OR DELETE ON admin.orden_servicios
    FOR EACH ROW
    EXECUTE FUNCTION admin.fn_trg_ot_linea_cotizada_guard();

CREATE TRIGGER trg_orden_productos_cotizada_guard
    BEFORE INSERT OR UPDATE OR DELETE ON admin.orden_productos
    FOR EACH ROW
    EXECUTE FUNCTION admin.fn_trg_ot_linea_cotizada_guard();

-- ----------------------------------------------------------------------------
-- 6. PROTECCIÓN EN BD DE FACTURAS CON IMPORTES CONGELADOS DE COTIZACIÓN
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin.fn_trg_facturas_cotizada_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' AND OLD.importes_congelados = true THEN
        RAISE EXCEPTION '[INMUTABILIDAD 054] No se permite eliminar una factura con importes congelados de cotización (%).', OLD.factura_id
            USING ERRCODE = 'P0001';
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.importes_congelados = true THEN
        IF NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
           OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id
           OR NEW.orden_trabajo_id IS DISTINCT FROM OLD.orden_trabajo_id
           OR NEW.origen_cotizacion_id IS DISTINCT FROM OLD.origen_cotizacion_id
           OR NEW.porciento_impuesto IS DISTINCT FROM OLD.porciento_impuesto
           OR NEW.importes_congelados IS DISTINCT FROM OLD.importes_congelados
           OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
           OR NEW.descuento IS DISTINCT FROM OLD.descuento
           OR NEW.descuento_total IS DISTINCT FROM OLD.descuento_total
           OR NEW.descuento_nivel IS DISTINCT FROM OLD.descuento_nivel
           OR NEW.descuento_servicio IS DISTINCT FROM OLD.descuento_servicio
           OR NEW.descuento_producto IS DISTINCT FROM OLD.descuento_producto
           OR NEW.impuesto IS DISTINCT FROM OLD.impuesto
           OR NEW.impuesto_total IS DISTINCT FROM OLD.impuesto_total
           OR NEW.total IS DISTINCT FROM OLD.total
           OR NEW.total_factura IS DISTINCT FROM OLD.total_factura THEN
            RAISE EXCEPTION '[INMUTABILIDAD 054] Los importes y referencias de una factura generada desde cotización (%) son inmutables.', OLD.factura_id
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_facturas_cotizada_guard
    BEFORE UPDATE OR DELETE ON admin.facturas
    FOR EACH ROW
    EXECUTE FUNCTION admin.fn_trg_facturas_cotizada_guard();
