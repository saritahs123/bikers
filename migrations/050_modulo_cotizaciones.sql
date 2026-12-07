-- ============================================================================
-- MIGRATION: 050_modulo_cotizaciones.sql
-- VERSION: Fase 02.1.1 (Blindaje Final de Revisión Externa)
-- MODULE: Cotizaciones (Presupuestos Comerciales y Estimaciones de Taller)
-- TRANSACTION MODEL:
--   Este script NO incluye BEGIN/COMMIT internos porque migrationCore.js
--   envuelve la ejecución completa y el registro en admin.schema_migrations
--   dentro de una única transacción atómica (BEGIN ... COMMIT / ROLLBACK).
--   Para ejecución manual directa en psql, utilizar: psql --single-transaction (-1).
-- PRECAUCIÓN: No ejecutar sin autorización expresa del propietario del proyecto.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. BLOQUE PREVENTIVO DE PREVALIDACIÓN E IDEMPOTENCIA ESTRUCTURAL
--    - Verifica ausencia de colisiones en admin.codigo_sistema (ID 17, COTIZACION, COT).
--    - Verifica integridad y firma esperada de admin.provisionar_codigos_sistema_empresa.
--    - Verifica compatibilidad estructural si alguna tabla ya existiera parcialmente.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_col RECORD;
    v_fn_def TEXT;
    v_fn_secdef BOOLEAN;
    v_fn_config TEXT[];
    v_tbl TEXT;
    v_expected_tables TEXT[] := ARRAY[
        'estado_cotizacion',
        'cotizaciones',
        'cotizacion_detalle',
        'cotizacion_historial',
        'cotizacion_conversion'
    ];
    v_missing_cols INTEGER;
BEGIN
    -- 0.1 Validar que ID 17, tipo COTIZACION y prefijo COT no presenten conflictos
    SELECT empresa_id, codigo_sistema_id, tipo_transaccion, prefijo, es_catalogo
    INTO v_col
    FROM admin.codigo_sistema
    WHERE (codigo_sistema_id = 17 AND UPPER(TRIM(tipo_transaccion)) <> 'COTIZACION')
       OR (UPPER(TRIM(tipo_transaccion)) = 'COTIZACION' AND codigo_sistema_id <> 17)
       OR (UPPER(TRIM(prefijo)) = 'COT' AND UPPER(TRIM(tipo_transaccion)) <> 'COTIZACION')
       OR (UPPER(TRIM(tipo_transaccion)) = 'COTIZACION' AND (es_catalogo IS TRUE OR UPPER(TRIM(prefijo)) <> 'COT'))
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION
            '[BLOQUEO MIGRACIÓN 050] Conflicto en admin.codigo_sistema: empresa_id=%, codigo_sistema_id=%, tipo_transaccion=%, prefijo=%, es_catalogo=%. No se permite aprovisionar ID 17 / COTIZACION.',
            v_col.empresa_id, v_col.codigo_sistema_id, v_col.tipo_transaccion, v_col.prefijo, v_col.es_catalogo;
    END IF;

    -- 0.2 Validar existencia y atributos esperados de provisionar_codigos_sistema_empresa(integer)
    SELECT pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    INTO v_fn_def, v_fn_secdef, v_fn_config
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'admin'
      AND p.proname = 'provisionar_codigos_sistema_empresa'
      AND pg_get_function_identity_arguments(p.oid) = 'p_empresa_id integer';

    IF v_fn_def IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO MIGRACIÓN 050] No existe la función esperada admin.provisionar_codigos_sistema_empresa(integer).';
    END IF;

    IF v_fn_secdef IS TRUE OR v_fn_config IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO MIGRACIÓN 050] Atributos de seguridad inesperados en admin.provisionar_codigos_sistema_empresa (prosecdef=%, proconfig=%). Abortando para no alterar atributos.', v_fn_secdef, v_fn_config;
    END IF;

    IF v_fn_def NOT LIKE '%ENTRADA_INVENTARIO%'
       OR v_fn_def NOT LIKE '%DEVOLUCION_REPUESTO_TALLER%' THEN
        RAISE EXCEPTION '[BLOQUEO MIGRACIÓN 050] La definición actual de admin.provisionar_codigos_sistema_empresa no contiene los numeradores base esperados. Abortando para evitar sobrescritura inesperada.';
    END IF;

    -- 0.3 Verificar compatibilidad si alguna tabla de Cotizaciones ya existe previamente
    FOREACH v_tbl IN ARRAY v_expected_tables LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.tables
            WHERE table_schema = 'admin' AND table_name = v_tbl
        ) THEN
            IF v_tbl = 'cotizaciones' THEN
                SELECT COUNT(*) INTO v_missing_cols
                FROM (VALUES ('cotizacion_id'), ('empresa_id'), ('codigo_cotizacion'), ('cliente_id'), ('estado_cotizacion_id'), ('base_imponible'), ('impuesto_total'), ('total')) AS req(col)
                WHERE NOT EXISTS (
                    SELECT 1 FROM information_schema.columns c
                    WHERE c.table_schema = 'admin' AND c.table_name = 'cotizaciones' AND c.column_name = req.col
                );
                IF v_missing_cols > 0 THEN
                    RAISE EXCEPTION '[BLOQUEO MIGRACIÓN 050] La tabla preexistente admin.cotizaciones es incompatible (% columnas faltantes).', v_missing_cols;
                END IF;
            ELSIF v_tbl = 'cotizacion_historial' THEN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'admin' AND table_name = 'cotizacion_historial' AND column_name = 'origen_actor'
                ) THEN
                    RAISE EXCEPTION '[BLOQUEO MIGRACIÓN 050] La tabla preexistente admin.cotizacion_historial es incompatible (falta origen_actor).';
                END IF;
            END IF;
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 1. TABLA: admin.estado_cotizacion (Catálogo de Estados Comerciales)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin.estado_cotizacion (
    estado_cotizacion_id SERIAL PRIMARY KEY,
    codigo VARCHAR(30) NOT NULL,
    nombre VARCHAR(50) NOT NULL,
    descripcion VARCHAR(255),
    color_badge VARCHAR(20) NOT NULL DEFAULT 'slate',
    orden_visual INTEGER NOT NULL DEFAULT 0,
    activo BOOLEAN NOT NULL DEFAULT true,
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT uq_estado_cotizacion_codigo UNIQUE (codigo)
);

COMMENT ON TABLE admin.estado_cotizacion IS 'Catálogo formal de estados para el ciclo de vida de cotizaciones en RideLab RD';
COMMENT ON COLUMN admin.estado_cotizacion.codigo IS 'Código mnemotécnico inmutable del estado (BORRADOR, EMITIDA, APROBADA, RECHAZADA, VENCIDA, CONVERTIDA, ANULADA)';

-- Inserción idempotente sin sobrescribir configuraciones preexistentes personalizadas
INSERT INTO admin.estado_cotizacion (codigo, nombre, descripcion, color_badge, orden_visual, activo)
VALUES
    ('BORRADOR',   'Borrador',   'Cotización en preparación; no emitida formalmente ni comunicada al cliente', 'slate',   1, true),
    ('EMITIDA',    'Emitida',    'Cotización formalmente emitida y comunicada al cliente, con período de vigencia activo', 'blue',    2, true),
    ('APROBADA',   'Aprobada',   'Cotización aceptada por el cliente y autorizada para su ejecución comercial', 'emerald', 3, true),
    ('RECHAZADA',  'Rechazada',  'Cotización desestimada o no aceptada por el cliente', 'rose',    4, true),
    ('VENCIDA',    'Vencida',    'Cotización que superó su fecha límite de vigencia sin haber sido aprobada', 'amber',   5, true),
    ('CONVERTIDA', 'Convertida', 'Cotización aprobada procesada y convertida en Factura u Orden de Trabajo', 'purple',  6, true),
    ('ANULADA',    'Anulada',    'Cotización cancelada o dejada sin efecto por decisión administrativa', 'red',     7, true)
ON CONFLICT (codigo) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. TABLA: admin.cotizaciones (Cabecera Principal de Cotización)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin.cotizaciones (
    cotizacion_id SERIAL PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES admin.empresa(empresa_id),
    codigo_cotizacion VARCHAR(50),
    cliente_id INTEGER NOT NULL REFERENCES admin.clientes(cliente_id),
    bicicleta_id INTEGER REFERENCES admin.bicicletas(bicicleta_id),
    estado_cotizacion_id INTEGER NOT NULL REFERENCES admin.estado_cotizacion(estado_cotizacion_id),

    -- Control de fechas y vigencia (Zona horaria America/Santo_Domingo)
    fecha_emision TIMESTAMPTZ,
    fecha_vencimiento TIMESTAMPTZ,
    dias_vigencia INTEGER NOT NULL DEFAULT 15,

    -- Desglose monetario (Valores finitos obligatorios; rechazo explícito de NaN/Infinity)
    subtotal_bruto NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_manual NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_nivel NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    base_imponible NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    porciento_impuesto NUMERIC(5,2) NOT NULL DEFAULT 18.00,
    impuesto_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    total NUMERIC(14,2) NOT NULL DEFAULT 0.00,

    -- Trazabilidad histórica de nivel de cliente al preparar/emitir la cotización
    nivel_cliente_id INTEGER REFERENCES admin.nivel_cliente(nivel_cliente_id),
    porciento_descuento_servicio NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    porciento_descuento_producto NUMERIC(5,2) NOT NULL DEFAULT 0.00,

    -- Snapshot inmutable de datos comerciales
    snapshot_cliente JSONB,
    snapshot_empresa JSONB,

    -- Condiciones y notas
    terminos_condiciones TEXT,
    observaciones_cliente TEXT,
    nota_interna TEXT,

    -- Auditoría y ciclo de vida
    activo BOOLEAN NOT NULL DEFAULT true,
    usuario_creacion INTEGER NOT NULL REFERENCES admin.usuario(usuario_id),
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    usuario_modificacion INTEGER REFERENCES admin.usuario(usuario_id),
    fecha_modificacion TIMESTAMPTZ,

    -- Restricciones de unicidad multitenant, fechas y coherencia monetaria exacta
    CONSTRAINT uq_cotizaciones_empresa_id_cotizacion_id UNIQUE (empresa_id, cotizacion_id),
    CONSTRAINT uq_cotizaciones_empresa_codigo UNIQUE (empresa_id, codigo_cotizacion),
    CONSTRAINT chk_cotizaciones_vigencia CHECK (dias_vigencia > 0 AND dias_vigencia <= 180),
    CONSTRAINT chk_cotizaciones_fechas CHECK (
        (fecha_emision IS NULL AND fecha_vencimiento IS NULL)
        OR
        (fecha_emision IS NOT NULL AND fecha_vencimiento IS NOT NULL AND fecha_vencimiento > fecha_emision)
    ),
    -- < 'Infinity'::numeric en PostgreSQL rechaza tanto 'NaN'::numeric como 'Infinity'::numeric
    CONSTRAINT chk_cotizaciones_importes_finitos_positivos CHECK (
        subtotal_bruto >= 0 AND subtotal_bruto < 'Infinity'::numeric
        AND descuento_manual >= 0 AND descuento_manual < 'Infinity'::numeric
        AND descuento_nivel >= 0 AND descuento_nivel < 'Infinity'::numeric
        AND descuento_total >= 0 AND descuento_total < 'Infinity'::numeric
        AND base_imponible >= 0 AND base_imponible < 'Infinity'::numeric
        AND impuesto_total >= 0 AND impuesto_total < 'Infinity'::numeric
        AND total >= 0 AND total < 'Infinity'::numeric
    ),
    CONSTRAINT chk_cotizaciones_descuento_composicion CHECK (
        descuento_total = ROUND(descuento_manual + descuento_nivel, 2)
    ),
    CONSTRAINT chk_cotizaciones_descuento_tope CHECK (
        descuento_total <= subtotal_bruto
    ),
    CONSTRAINT chk_cotizaciones_base_imponible CHECK (
        base_imponible = ROUND(subtotal_bruto - descuento_total, 2)
    ),
    CONSTRAINT chk_cotizaciones_porciento_impuesto CHECK (
        porciento_impuesto >= 0 AND porciento_impuesto <= 100
    ),
    CONSTRAINT chk_cotizaciones_impuesto_calculo CHECK (
        impuesto_total = ROUND(base_imponible * (porciento_impuesto / 100.0), 2)
    ),
    CONSTRAINT chk_cotizaciones_porciento_descuentos CHECK (
        porciento_descuento_servicio >= 0 AND porciento_descuento_servicio <= 100
        AND porciento_descuento_producto >= 0 AND porciento_descuento_producto <= 100
    ),
    CONSTRAINT chk_cotizaciones_total CHECK (
        total = ROUND(base_imponible + impuesto_total, 2)
    )
);

COMMENT ON TABLE admin.cotizaciones IS 'Cabecera de cotizaciones comerciales de productos y servicios para clientes';
COMMENT ON COLUMN admin.cotizaciones.codigo_cotizacion IS 'Código correlativo formal generado por admin.generar_codigo_sistema (COT-empresa_id-YYYYMM-consecutivo); nulo en BORRADOR';
COMMENT ON COLUMN admin.cotizaciones.fecha_emision IS 'Fecha efectiva de emisión; nulo mientras permanece en BORRADOR';
COMMENT ON COLUMN admin.cotizaciones.fecha_vencimiento IS 'Fecha límite de vigencia comercial calculada al emitir; nulo en BORRADOR';

-- ----------------------------------------------------------------------------
-- 3. TABLA: admin.cotizacion_detalle (Líneas con Integridad Multiempresa)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin.cotizacion_detalle (
    cotizacion_detalle_id SERIAL PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES admin.empresa(empresa_id),
    cotizacion_id INTEGER NOT NULL,
    tipo_linea VARCHAR(20) NOT NULL,
    producto_id INTEGER REFERENCES admin.productos(producto_id),
    tipo_servicio_id INTEGER REFERENCES admin.tipo_servicio(tipo_servicio_id),
    almacen_id INTEGER REFERENCES admin.almacenes(almacen_id),
    codigo VARCHAR(50) NOT NULL,
    descripcion VARCHAR(255) NOT NULL,
    cantidad NUMERIC(12,2) NOT NULL DEFAULT 1.00,
    precio_unitario NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    costo_unitario NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    importe_bruto NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_manual NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_nivel NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    descuento_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    subtotal_neto NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    orden_visual INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT fk_cotizacion_detalle_empresa_cotizacion
        FOREIGN KEY (empresa_id, cotizacion_id)
        REFERENCES admin.cotizaciones(empresa_id, cotizacion_id)
        ON DELETE CASCADE,

    CONSTRAINT chk_cotizacion_detalle_tipo_linea
        CHECK (tipo_linea IN ('PRODUCTO', 'SERVICIO')),
    CONSTRAINT chk_cotizacion_detalle_item_coherencia
        CHECK (
            (tipo_linea = 'PRODUCTO' AND producto_id IS NOT NULL AND tipo_servicio_id IS NULL)
            OR
            (tipo_linea = 'SERVICIO' AND tipo_servicio_id IS NOT NULL AND producto_id IS NULL AND almacen_id IS NULL)
        ),
    -- < 'Infinity'::numeric rechaza tanto 'NaN' como 'Infinity'
    CONSTRAINT chk_cotizacion_detalle_cantidad
        CHECK (cantidad > 0 AND cantidad < 'Infinity'::numeric),
    CONSTRAINT chk_cotizacion_detalle_precios
        CHECK (
            precio_unitario >= 0 AND precio_unitario < 'Infinity'::numeric
            AND costo_unitario >= 0 AND costo_unitario < 'Infinity'::numeric
        ),
    CONSTRAINT chk_cotizacion_detalle_importe_bruto
        CHECK (
            importe_bruto >= 0 AND importe_bruto < 'Infinity'::numeric
            AND importe_bruto = ROUND(cantidad * precio_unitario, 2)
        ),
    CONSTRAINT chk_cotizacion_detalle_descuentos
        CHECK (
            descuento_manual >= 0 AND descuento_manual < 'Infinity'::numeric
            AND descuento_nivel >= 0 AND descuento_nivel < 'Infinity'::numeric
            AND descuento_total >= 0 AND descuento_total < 'Infinity'::numeric
            AND descuento_total = ROUND(descuento_manual + descuento_nivel, 2)
            AND descuento_total <= importe_bruto
        ),
    CONSTRAINT chk_cotizacion_detalle_subtotal_neto
        CHECK (
            subtotal_neto >= 0 AND subtotal_neto < 'Infinity'::numeric
            AND subtotal_neto = ROUND(importe_bruto - descuento_total, 2)
        )
);

COMMENT ON TABLE admin.cotizacion_detalle IS 'Líneas históricas detalladas de productos y servicios cotizados con snapshot de precios y descuentos';
COMMENT ON COLUMN admin.cotizacion_detalle.costo_unitario IS 'Costo de referencia histórico; su exposición en API/UI está sujeta a RBAC';

-- ----------------------------------------------------------------------------
-- 4. TABLA: admin.cotizacion_historial (Bitácora Inmutable con Actor de Sistema)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin.cotizacion_historial (
    cotizacion_historial_id SERIAL PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES admin.empresa(empresa_id),
    cotizacion_id INTEGER NOT NULL,
    estado_anterior_id INTEGER REFERENCES admin.estado_cotizacion(estado_cotizacion_id),
    estado_nuevo_id INTEGER NOT NULL REFERENCES admin.estado_cotizacion(estado_cotizacion_id),
    tipo_evento VARCHAR(50) NOT NULL,
    origen_actor VARCHAR(20) NOT NULL DEFAULT 'USUARIO',
    usuario_id INTEGER REFERENCES admin.usuario(usuario_id),
    fecha_evento TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    motivo VARCHAR(255),
    observaciones TEXT,
    metadatos JSONB,

    CONSTRAINT fk_cotizacion_historial_empresa_cotizacion
        FOREIGN KEY (empresa_id, cotizacion_id)
        REFERENCES admin.cotizaciones(empresa_id, cotizacion_id)
        ON DELETE RESTRICT,
    CONSTRAINT chk_cotizacion_historial_actor CHECK (
        (origen_actor = 'USUARIO' AND usuario_id IS NOT NULL)
        OR
        (origen_actor = 'SISTEMA' AND usuario_id IS NULL)
    )
);

COMMENT ON TABLE admin.cotizacion_historial IS 'Historial cronológico estrictamente inmutable (append-only); soporta eventos humanos (USUARIO) y automáticos (SISTEMA sin suplantar administradores)';

CREATE OR REPLACE FUNCTION admin.fn_trg_cotizacion_historial_inmutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION
        'La tabla admin.cotizacion_historial es estrictamente inmutable (append-only); operación % rechazada.',
        TG_OP
        USING ERRCODE = 'P0001';
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'admin'
          AND c.relname = 'cotizacion_historial'
          AND t.tgname = 'trg_cotizacion_historial_inmutable'
    ) THEN
        CREATE TRIGGER trg_cotizacion_historial_inmutable
        BEFORE UPDATE OR DELETE ON admin.cotizacion_historial
        FOR EACH ROW
        EXECUTE FUNCTION admin.fn_trg_cotizacion_historial_inmutable();
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. TABLA: admin.cotizacion_conversion (Conversión Única 1:1 Protegida)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin.cotizacion_conversion (
    cotizacion_conversion_id SERIAL PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES admin.empresa(empresa_id),
    cotizacion_id INTEGER NOT NULL,
    tipo_conversion VARCHAR(30) NOT NULL,
    factura_id INTEGER REFERENCES admin.facturas(factura_id) ON DELETE RESTRICT,
    orden_trabajo_id INTEGER REFERENCES admin.ordenes_trabajo(orden_trabajo_id) ON DELETE RESTRICT,
    usuario_conversion INTEGER NOT NULL REFERENCES admin.usuario(usuario_id),
    fecha_conversion TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    observaciones TEXT,

    CONSTRAINT fk_cotizacion_conversion_empresa_cotizacion
        FOREIGN KEY (empresa_id, cotizacion_id)
        REFERENCES admin.cotizaciones(empresa_id, cotizacion_id)
        ON DELETE RESTRICT,
    CONSTRAINT uq_cotizacion_conversion_cotizacion UNIQUE (cotizacion_id),
    CONSTRAINT uq_cotizacion_conversion_factura UNIQUE (factura_id),
    CONSTRAINT uq_cotizacion_conversion_orden UNIQUE (orden_trabajo_id),
    CONSTRAINT chk_cotizacion_conversion_tipo CHECK (
        (tipo_conversion = 'FACTURA' AND factura_id IS NOT NULL AND orden_trabajo_id IS NULL)
        OR
        (tipo_conversion = 'ORDEN_TRABAJO' AND orden_trabajo_id IS NOT NULL AND factura_id IS NULL)
    )
);

COMMENT ON TABLE admin.cotizacion_conversion IS 'Registro atómico e inmutable 1:1 de conversión de cotización aprobada hacia Factura u Orden de Trabajo';

-- ----------------------------------------------------------------------------
-- 6. TRIGGERS DE PROTECCIÓN DE CICLO DE VIDA, INMUTABILIDAD E INTEGRIDAD MULTIEMPRESA
-- ----------------------------------------------------------------------------

-- 6.1 Protección de admin.cotizaciones:
--     * Valida alcance multitenant cliente->empresa y bicicleta->cliente.
--     * Protege contenido comercial de cotizaciones emitidas (solo BORRADOR editable).
--     * Valida matriz de transiciones, vigencia al aprobar/convertir, líneas >= 1 y sumatoria al emitir.
CREATE OR REPLACE FUNCTION admin.fn_trg_cotizaciones_proteccion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_old_codigo VARCHAR(30);
    v_new_codigo VARCHAR(30);
    v_cliente_empresa INTEGER;
    v_bici_cliente INTEGER;
    v_line_count INTEGER;
    v_sum_bruto NUMERIC(14,2);
    v_sum_desc_man NUMERIC(14,2);
    v_sum_desc_niv NUMERIC(14,2);
    v_conv_exists BOOLEAN;
    v_transicion_valida BOOLEAN := false;
BEGIN
    IF TG_OP = 'DELETE' THEN
        SELECT codigo INTO v_old_codigo
        FROM admin.estado_cotizacion
        WHERE estado_cotizacion_id = OLD.estado_cotizacion_id;

        IF v_old_codigo <> 'BORRADOR' THEN
            RAISE EXCEPTION 'No se permite eliminar una cotización en estado %. Solo los borradores no emitidos pueden eliminarse.', v_old_codigo
                USING ERRCODE = 'P0001';
        END IF;
        RETURN OLD;
    END IF;

    -- Obtener código del nuevo estado
    SELECT codigo INTO v_new_codigo
    FROM admin.estado_cotizacion
    WHERE estado_cotizacion_id = NEW.estado_cotizacion_id;

    IF v_new_codigo IS NULL THEN
        RAISE EXCEPTION 'El estado_cotizacion_id % no existe.', NEW.estado_cotizacion_id;
    END IF;

    -- Validar relación multitenant cliente -> empresa y bicicleta -> cliente
    IF TG_OP = 'INSERT' OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id THEN
        SELECT empresa_id INTO v_cliente_empresa
        FROM admin.clientes
        WHERE cliente_id = NEW.cliente_id;

        IF v_cliente_empresa IS DISTINCT FROM NEW.empresa_id THEN
            RAISE EXCEPTION 'Integridad multitenant violada: el cliente % no pertenece a la empresa %.', NEW.cliente_id, NEW.empresa_id
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF NEW.bicicleta_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.bicicleta_id IS DISTINCT FROM OLD.bicicleta_id OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id) THEN
        SELECT cliente_id INTO v_bici_cliente
        FROM admin.bicicletas
        WHERE bicicleta_id = NEW.bicicleta_id;

        IF v_bici_cliente IS DISTINCT FROM NEW.cliente_id THEN
            RAISE EXCEPTION 'Integridad relacional violada: la bicicleta % no pertenece al cliente %.', NEW.bicicleta_id, NEW.cliente_id
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF v_new_codigo <> 'BORRADOR' THEN
            RAISE EXCEPTION 'Toda cotización debe crearse inicialmente en estado BORRADOR (recibido: %).', v_new_codigo
                USING ERRCODE = 'P0001';
        END IF;
        IF NEW.codigo_cotizacion IS NOT NULL OR NEW.fecha_emision IS NOT NULL OR NEW.fecha_vencimiento IS NOT NULL THEN
            RAISE EXCEPTION 'En estado BORRADOR, codigo_cotizacion, fecha_emision y fecha_vencimiento deben ser NULL.'
                USING ERRCODE = 'P0001';
        END IF;
        RETURN NEW;
    END IF;

    -- TG_OP = 'UPDATE'
    SELECT codigo INTO v_old_codigo
    FROM admin.estado_cotizacion
    WHERE estado_cotizacion_id = OLD.estado_cotizacion_id;

    -- Validar matriz oficial de transiciones
    v_transicion_valida := (
        (v_old_codigo = v_new_codigo)
        OR (v_old_codigo = 'BORRADOR' AND v_new_codigo IN ('EMITIDA', 'ANULADA'))
        OR (v_old_codigo = 'EMITIDA'  AND v_new_codigo IN ('APROBADA', 'RECHAZADA', 'VENCIDA', 'ANULADA'))
        OR (v_old_codigo = 'APROBADA' AND v_new_codigo IN ('CONVERTIDA', 'ANULADA'))
    );

    IF NOT v_transicion_valida THEN
        RAISE EXCEPTION 'Transición de estado no permitida: % -> %.', v_old_codigo, v_new_codigo
            USING ERRCODE = 'P0001';
    END IF;

    -- Reglas para cotizaciones ya emitidas (v_old_codigo <> 'BORRADOR')
    IF v_old_codigo <> 'BORRADOR' THEN
        IF (NEW.empresa_id IS DISTINCT FROM OLD.empresa_id)
           OR (NEW.cliente_id IS DISTINCT FROM OLD.cliente_id)
           OR (NEW.bicicleta_id IS DISTINCT FROM OLD.bicicleta_id)
           OR (NEW.codigo_cotizacion IS DISTINCT FROM OLD.codigo_cotizacion)
           OR (NEW.fecha_emision IS DISTINCT FROM OLD.fecha_emision)
           OR (NEW.fecha_vencimiento IS DISTINCT FROM OLD.fecha_vencimiento)
           OR (NEW.dias_vigencia IS DISTINCT FROM OLD.dias_vigencia)
           OR (NEW.subtotal_bruto IS DISTINCT FROM OLD.subtotal_bruto)
           OR (NEW.descuento_manual IS DISTINCT FROM OLD.descuento_manual)
           OR (NEW.descuento_nivel IS DISTINCT FROM OLD.descuento_nivel)
           OR (NEW.descuento_total IS DISTINCT FROM OLD.descuento_total)
           OR (NEW.base_imponible IS DISTINCT FROM OLD.base_imponible)
           OR (NEW.porciento_impuesto IS DISTINCT FROM OLD.porciento_impuesto)
           OR (NEW.impuesto_total IS DISTINCT FROM OLD.impuesto_total)
           OR (NEW.total IS DISTINCT FROM OLD.total)
           OR (NEW.nivel_cliente_id IS DISTINCT FROM OLD.nivel_cliente_id)
           OR (NEW.porciento_descuento_servicio IS DISTINCT FROM OLD.porciento_descuento_servicio)
           OR (NEW.porciento_descuento_producto IS DISTINCT FROM OLD.porciento_descuento_producto)
           OR (NEW.snapshot_cliente IS DISTINCT FROM OLD.snapshot_cliente)
           OR (NEW.snapshot_empresa IS DISTINCT FROM OLD.snapshot_empresa)
           OR (NEW.terminos_condiciones IS DISTINCT FROM OLD.terminos_condiciones)
           OR (NEW.observaciones_cliente IS DISTINCT FROM OLD.observaciones_cliente)
           OR (NEW.usuario_creacion IS DISTINCT FROM OLD.usuario_creacion)
           OR (NEW.fecha_creacion IS DISTINCT FROM OLD.fecha_creacion) THEN
            RAISE EXCEPTION 'Inmutabilidad comercial: no se permite modificar datos comerciales de una cotización en estado %.', v_old_codigo
                USING ERRCODE = 'P0001';
        END IF;
    ELSE
        -- Si aún era BORRADOR y permanece en BORRADOR o se anula directo desde BORRADOR
        IF v_new_codigo IN ('BORRADOR', 'ANULADA') THEN
            IF NEW.codigo_cotizacion IS NOT NULL OR NEW.fecha_emision IS NOT NULL OR NEW.fecha_vencimiento IS NOT NULL THEN
                RAISE EXCEPTION 'Una cotización en % sin emisión previa no debe tener código ni fechas de emisión/vencimiento.', v_new_codigo
                    USING ERRCODE = 'P0001';
            END IF;
        END IF;

        -- Reglas al emitir desde BORRADOR -> EMITIDA
        IF v_new_codigo = 'EMITIDA' THEN
            IF NEW.codigo_cotizacion IS NULL OR NEW.fecha_emision IS NULL OR NEW.fecha_vencimiento IS NULL
               OR NEW.snapshot_cliente IS NULL OR NEW.snapshot_empresa IS NULL THEN
                RAISE EXCEPTION 'Para emitir una cotización son obligatorios codigo_cotizacion, fecha_emision, fecha_vencimiento, snapshot_cliente y snapshot_empresa.'
                    USING ERRCODE = 'P0001';
            END IF;

            -- Bloquear filas de detalle contra modificaciones concurrentes durante la emisión
            PERFORM 1
            FROM admin.cotizacion_detalle
            WHERE empresa_id = NEW.empresa_id AND cotizacion_id = NEW.cotizacion_id
            FOR UPDATE;

            SELECT COUNT(*),
                   COALESCE(SUM(importe_bruto), 0.00),
                   COALESCE(SUM(descuento_manual), 0.00),
                   COALESCE(SUM(descuento_nivel), 0.00)
            INTO v_line_count, v_sum_bruto, v_sum_desc_man, v_sum_desc_niv
            FROM admin.cotizacion_detalle
            WHERE empresa_id = NEW.empresa_id AND cotizacion_id = NEW.cotizacion_id;

            IF v_line_count < 1 THEN
                RAISE EXCEPTION 'No se puede emitir una cotización sin al menos una línea de producto o servicio.'
                    USING ERRCODE = 'P0001';
            END IF;

            IF NEW.subtotal_bruto <> v_sum_bruto
               OR NEW.descuento_manual <> v_sum_desc_man
               OR NEW.descuento_nivel <> v_sum_desc_niv THEN
                RAISE EXCEPTION 'Descuadre contable al emitir: la cabecera (% / % / %) no coincide con la sumatoria de detalles (% / % / %).',
                    NEW.subtotal_bruto, NEW.descuento_manual, NEW.descuento_nivel,
                    v_sum_bruto, v_sum_desc_man, v_sum_desc_niv
                    USING ERRCODE = 'P0001';
            END IF;
        END IF;
    END IF;

    -- No aprobar si está vencida
    IF v_old_codigo = 'EMITIDA' AND v_new_codigo = 'APROBADA' THEN
        IF clock_timestamp() > NEW.fecha_vencimiento THEN
            RAISE EXCEPTION 'No se puede aprobar una cotización vencida (vencimiento: %).', NEW.fecha_vencimiento
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    -- CONVERTIDA exige vigencia activa y registro 1:1 en cotizacion_conversion
    IF v_old_codigo = 'APROBADA' AND v_new_codigo = 'CONVERTIDA' THEN
        IF clock_timestamp() > OLD.fecha_vencimiento THEN
            RAISE EXCEPTION 'No se puede convertir una cotización aprobada que ya excedió su vigencia (%). Debe duplicarse para emitir una nueva.', OLD.fecha_vencimiento
                USING ERRCODE = 'P0001';
        END IF;

        SELECT EXISTS (
            SELECT 1 FROM admin.cotizacion_conversion
            WHERE empresa_id = NEW.empresa_id AND cotizacion_id = NEW.cotizacion_id
        ) INTO v_conv_exists;

        IF NOT v_conv_exists THEN
            RAISE EXCEPTION 'No se puede marcar como CONVERTIDA sin un registro válido en admin.cotizacion_conversion.'
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'admin' AND c.relname = 'cotizaciones' AND t.tgname = 'trg_cotizaciones_proteccion'
    ) THEN
        CREATE TRIGGER trg_cotizaciones_proteccion
        BEFORE INSERT OR UPDATE OR DELETE ON admin.cotizaciones
        FOR EACH ROW
        EXECUTE FUNCTION admin.fn_trg_cotizaciones_proteccion();
    END IF;
END $$;

-- 6.2 Protección de admin.cotizacion_detalle:
--     * Impide INSERT/UPDATE/DELETE si la cotización padre no está en BORRADOR.
--     * Impide reasignar cotizacion_id o empresa_id para evadir restricciones.
--     * Valida producto->empresa, almacen->empresa y descuento_nivel por tipo de línea.
CREATE OR REPLACE FUNCTION admin.fn_trg_cotizacion_detalle_integridad()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_target_empresa INTEGER;
    v_target_cot_id INTEGER;
    v_estado_codigo VARCHAR(30);
    v_pct_serv NUMERIC(5,2);
    v_pct_prod NUMERIC(5,2);
    v_pct_aplica NUMERIC(5,2);
    v_base_linea NUMERIC(14,2);
    v_expected_desc_nivel NUMERIC(14,2);
    v_ent_empresa INTEGER;
BEGIN
    IF TG_OP = 'DELETE' THEN
        SELECT ec.codigo INTO v_estado_codigo
        FROM admin.cotizaciones c
        JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
        WHERE c.empresa_id = OLD.empresa_id AND c.cotizacion_id = OLD.cotizacion_id
        FOR SHARE OF c;

        IF v_estado_codigo IS DISTINCT FROM 'BORRADOR' THEN
            RAISE EXCEPTION 'Inmutabilidad de detalles: no se pueden eliminar líneas de una cotización en estado %.', COALESCE(v_estado_codigo, 'DESCONOCIDO')
                USING ERRCODE = 'P0001';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.cotizacion_id IS DISTINCT FROM OLD.cotizacion_id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id THEN
            RAISE EXCEPTION 'Prohibido reasignar una línea de detalle a otra cotización o empresa.'
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    v_target_empresa := NEW.empresa_id;
    v_target_cot_id := NEW.cotizacion_id;

    SELECT ec.codigo, c.porciento_descuento_servicio, c.porciento_descuento_producto
    INTO v_estado_codigo, v_pct_serv, v_pct_prod
    FROM admin.cotizaciones c
    JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
    WHERE c.empresa_id = v_target_empresa AND c.cotizacion_id = v_target_cot_id
    FOR SHARE OF c;

    IF v_estado_codigo IS DISTINCT FROM 'BORRADOR' THEN
        RAISE EXCEPTION 'Inmutabilidad de detalles: solo las cotizaciones en BORRADOR permiten % de líneas (estado actual: %).',
            TG_OP, COALESCE(v_estado_codigo, 'DESCONOCIDO')
            USING ERRCODE = 'P0001';
    END IF;

    -- Validar pertenencia multitenant de producto y almacén
    IF NEW.tipo_linea = 'PRODUCTO' THEN
        SELECT empresa_id INTO v_ent_empresa FROM admin.productos WHERE producto_id = NEW.producto_id;
        IF v_ent_empresa IS DISTINCT FROM NEW.empresa_id THEN
            RAISE EXCEPTION 'Integridad multitenant: el producto % no pertenece a la empresa %.', NEW.producto_id, NEW.empresa_id
                USING ERRCODE = 'P0001';
        END IF;

        IF NEW.almacen_id IS NOT NULL THEN
            SELECT empresa_id INTO v_ent_empresa FROM admin.almacenes WHERE almacen_id = NEW.almacen_id;
            IF v_ent_empresa IS DISTINCT FROM NEW.empresa_id THEN
                RAISE EXCEPTION 'Integridad multitenant: el almacén % no pertenece a la empresa %.', NEW.almacen_id, NEW.empresa_id
                    USING ERRCODE = 'P0001';
            END IF;
        END IF;
    END IF;

    -- Validar coherencia del descuento de nivel respecto al tipo de línea y porcentaje histórico
    v_pct_aplica := CASE WHEN NEW.tipo_linea = 'SERVICIO' THEN v_pct_serv ELSE v_pct_prod END;
    v_base_linea := GREATEST(0.00, ROUND(NEW.importe_bruto - NEW.descuento_manual, 2));
    v_expected_desc_nivel := LEAST(v_base_linea, ROUND(v_base_linea * (v_pct_aplica / 100.0), 2));

    IF NEW.descuento_nivel <> v_expected_desc_nivel THEN
        RAISE EXCEPTION 'Descuento de nivel inconsistente en línea (%): recibido %, esperado % para tasa % %%.',
            NEW.tipo_linea, NEW.descuento_nivel, v_expected_desc_nivel, v_pct_aplica
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'admin' AND c.relname = 'cotizacion_detalle' AND t.tgname = 'trg_cotizacion_detalle_integridad'
    ) THEN
        CREATE TRIGGER trg_cotizacion_detalle_integridad
        BEFORE INSERT OR UPDATE OR DELETE ON admin.cotizacion_detalle
        FOR EACH ROW
        EXECUTE FUNCTION admin.fn_trg_cotizacion_detalle_integridad();
    END IF;
END $$;

-- 6.3 Protección e inmutabilidad de admin.cotizacion_conversion
CREATE OR REPLACE FUNCTION admin.fn_trg_cotizacion_conversion_integridad()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_estado_codigo VARCHAR(30);
    v_venc TIMESTAMPTZ;
    v_target_empresa INTEGER;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        RAISE EXCEPTION 'La tabla admin.cotizacion_conversion es inmutable para operaciones operativas (% rechazada).', TG_OP
            USING ERRCODE = 'P0001';
    END IF;

    SELECT ec.codigo, c.fecha_vencimiento
    INTO v_estado_codigo, v_venc
    FROM admin.cotizaciones c
    JOIN admin.estado_cotizacion ec ON ec.estado_cotizacion_id = c.estado_cotizacion_id
    WHERE c.empresa_id = NEW.empresa_id AND c.cotizacion_id = NEW.cotizacion_id;

    IF v_estado_codigo <> 'APROBADA' THEN
        RAISE EXCEPTION 'Solo se permite convertir cotizaciones en estado APROBADA (estado actual: %).', COALESCE(v_estado_codigo, 'DESCONOCIDO')
            USING ERRCODE = 'P0001';
    END IF;

    IF v_venc IS NULL OR clock_timestamp() > v_venc THEN
        RAISE EXCEPTION 'No se puede registrar conversión para una cotización vencida (%).', v_venc
            USING ERRCODE = 'P0001';
    END IF;

    IF NEW.tipo_conversion = 'FACTURA' THEN
        SELECT empresa_id INTO v_target_empresa FROM admin.facturas WHERE factura_id = NEW.factura_id;
        IF v_target_empresa IS DISTINCT FROM NEW.empresa_id THEN
            RAISE EXCEPTION 'Integridad multitenant: la factura % no pertenece a la empresa %.', NEW.factura_id, NEW.empresa_id
                USING ERRCODE = 'P0001';
        END IF;
    ELSIF NEW.tipo_conversion = 'ORDEN_TRABAJO' THEN
        SELECT c.empresa_id INTO v_target_empresa
        FROM admin.ordenes_trabajo ot
        JOIN admin.clientes c ON c.cliente_id = ot.cliente_id
        WHERE ot.orden_trabajo_id = NEW.orden_trabajo_id;

        IF v_target_empresa IS DISTINCT FROM NEW.empresa_id THEN
            RAISE EXCEPTION 'Integridad multitenant: la orden de trabajo % no pertenece a la empresa %.', NEW.orden_trabajo_id, NEW.empresa_id
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'admin' AND c.relname = 'cotizacion_conversion' AND t.tgname = 'trg_cotizacion_conversion_integridad'
    ) THEN
        CREATE TRIGGER trg_cotizacion_conversion_integridad
        BEFORE INSERT OR UPDATE OR DELETE ON admin.cotizacion_conversion
        FOR EACH ROW
        EXECUTE FUNCTION admin.fn_trg_cotizacion_conversion_integridad();
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. APROVISIONAMIENTO CANÓNICO DEL NUMERADOR 'COTIZACION' (ID 17 / 'COT')
--    - No ejecuta setval() ni nextval(): todos los códigos canónicos usan ID explícito
--      y setval() tiene efecto no transaccional riesgoso ante un eventual ROLLBACK.
--    - Preserva intacta admin.generar_codigo_sistema(p_empresa_id, p_codigo_sistema_id).
--    - Preserva 100% los numeradores previos de admin.provisionar_codigos_sistema_empresa.
-- ----------------------------------------------------------------------------
INSERT INTO admin.codigo_sistema (
    codigo_sistema_id,
    empresa_id,
    tipo_transaccion,
    prefijo,
    periodo,
    ultimo_numero,
    longitud_numero,
    activo,
    es_catalogo,
    fecha_creacion,
    fecha_actualizacion
)
SELECT
    17,
    e.empresa_id,
    'COTIZACION',
    'COT',
    TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo', 'YYYYMM'),
    0,
    6,
    true,
    false,
    clock_timestamp(),
    clock_timestamp()
FROM admin.empresa e
ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

-- Actualiza exclusivamente incorporando ID 17 ('COTIZACION'), preservando exactamente
-- los numeradores existentes (5..10, 12, 13), SECURITY INVOKER y atributos originales.
CREATE OR REPLACE FUNCTION admin.provisionar_codigos_sistema_empresa(p_empresa_id integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_periodo_actual CHAR(6);
BEGIN
    v_periodo_actual := TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo', 'YYYYMM');

    -- 5: ENTRADA_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        5, p_empresa_id, 'ENTRADA_INVENTARIO', 'EI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 6: SALIDA_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        6, p_empresa_id, 'SALIDA_INVENTARIO', 'SI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 7: AJUSTE_POSITIVO_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        7, p_empresa_id, 'AJUSTE_POSITIVO_INVENTARIO', 'API', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 8: AJUSTE_NEGATIVO_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        8, p_empresa_id, 'AJUSTE_NEGATIVO_INVENTARIO', 'ANI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 9: TRANSFERENCIA_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        9, p_empresa_id, 'TRANSFERENCIA_INVENTARIO', 'TRFI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 10: INVENTARIO_INCIAL
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        10, p_empresa_id, 'INVENTARIO_INCIAL', 'INVI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 12: CONSUMO_REPUESTO_TALLER
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        12, p_empresa_id, 'CONSUMO_REPUESTO_TALLER', 'CRT', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 13: DEVOLUCION_REPUESTO_TALLER
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        13, p_empresa_id, 'DEVOLUCION_REPUESTO_TALLER', 'DRT', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 17: COTIZACION
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        17, p_empresa_id, 'COTIZACION', 'COT', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;
END;
$function$;

-- ----------------------------------------------------------------------------
-- 8. ÍNDICES DE RENDIMIENTO Y OPTIMIZACIÓN MULTITENANT
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_cotizaciones_empresa_estado
    ON admin.cotizaciones(empresa_id, estado_cotizacion_id);

CREATE INDEX IF NOT EXISTS idx_cotizaciones_empresa_cliente
    ON admin.cotizaciones(empresa_id, cliente_id);

CREATE INDEX IF NOT EXISTS idx_cotizaciones_empresa_fecha_emision
    ON admin.cotizaciones(empresa_id, fecha_emision DESC);

CREATE INDEX IF NOT EXISTS idx_cotizaciones_empresa_fecha_vencimiento
    ON admin.cotizaciones(empresa_id, fecha_vencimiento);

CREATE INDEX IF NOT EXISTS idx_cotizacion_detalle_cotizacion_id
    ON admin.cotizacion_detalle(cotizacion_id);

CREATE INDEX IF NOT EXISTS idx_cotizacion_detalle_empresa_cotizacion
    ON admin.cotizacion_detalle(empresa_id, cotizacion_id);

CREATE INDEX IF NOT EXISTS idx_cotizacion_historial_cotizacion
    ON admin.cotizacion_historial(cotizacion_id, fecha_evento DESC);

CREATE INDEX IF NOT EXISTS idx_cotizacion_conversion_empresa
    ON admin.cotizacion_conversion(empresa_id, fecha_conversion DESC);

-- ----------------------------------------------------------------------------
-- 9. PRIVILEGIOS POSTGRESQL DE MÍNIMO ACCESO EXCLUSIVOS SOBRE OBJETOS NUEVOS
--    - Sin ALL SEQUENCES IN SCHEMA admin.
--    - Roles operativos NO reciben USAGE sobre estado_cotizacion_estado_cotizacion_id_seq.
--    - Revoca explícitamente TRUNCATE/UPDATE/DELETE para roles no propietarios.
-- ----------------------------------------------------------------------------
REVOKE ALL ON
    admin.estado_cotizacion,
    admin.cotizaciones,
    admin.cotizacion_detalle,
    admin.cotizacion_historial,
    admin.cotizacion_conversion
FROM PUBLIC;

DO $$
DECLARE
    v_role_op TEXT;
BEGIN
    FOREACH v_role_op IN ARRAY ARRAY['biker', 'bikers_test'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role_op) THEN
            EXECUTE format('GRANT SELECT ON admin.estado_cotizacion TO %I', v_role_op);
            EXECUTE format('GRANT SELECT, INSERT, UPDATE ON admin.cotizaciones TO %I', v_role_op);
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON admin.cotizacion_detalle TO %I', v_role_op);
            EXECUTE format('GRANT SELECT, INSERT ON admin.cotizacion_historial TO %I', v_role_op);
            EXECUTE format('GRANT SELECT, INSERT ON admin.cotizacion_conversion TO %I', v_role_op);

            -- Si el rol no es propietario del objeto, revocar expresamente TRUNCATE/DELETE/UPDATE donde aplique
            IF v_role_op <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'admin.cotizacion_historial'::regclass) THEN
                EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON admin.cotizacion_historial FROM %I', v_role_op);
            END IF;
            IF v_role_op <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'admin.cotizacion_conversion'::regclass) THEN
                EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON admin.cotizacion_conversion FROM %I', v_role_op);
            END IF;

            -- Únicamente las 4 secuencias de tablas donde los roles operativos realizan INSERT
            EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE admin.cotizaciones_cotizacion_id_seq TO %I', v_role_op);
            EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE admin.cotizacion_detalle_cotizacion_detalle_id_seq TO %I', v_role_op);
            EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE admin.cotizacion_historial_cotizacion_historial_id_seq TO %I', v_role_op);
            EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE admin.cotizacion_conversion_cotizacion_conversion_id_seq TO %I', v_role_op);
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bikers_admin') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            admin.estado_cotizacion,
            admin.cotizaciones,
            admin.cotizacion_detalle,
            admin.cotizacion_historial,
            admin.cotizacion_conversion
        TO bikers_admin;

        GRANT USAGE, SELECT ON SEQUENCE
            admin.estado_cotizacion_estado_cotizacion_id_seq,
            admin.cotizaciones_cotizacion_id_seq,
            admin.cotizacion_detalle_cotizacion_detalle_id_seq,
            admin.cotizacion_historial_cotizacion_historial_id_seq,
            admin.cotizacion_conversion_cotizacion_conversion_id_seq
        TO bikers_admin;
    END IF;
END $$;
