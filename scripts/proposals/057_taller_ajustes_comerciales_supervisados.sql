-- ============================================================================
-- PROPUESTA — MIGRATION 057 (PENDIENTE DE APROBACIÓN EXPLÍCITA DEL PROPIETARIO)
-- UBICACIÓN ACTUAL: scripts/proposals/057_taller_ajustes_comerciales_supervisados.sql
-- DESCRIPCIÓN (FASE 09.3 — OPCIÓN B: AJUSTES COMERCIALES SUPERVISADOS DE TALLER):
--   1. Registra permiso RBAC granular bajo módulo TALLER:
--      - TALLER_AJUSTE_COMERCIAL (/workshop/actions/commercial-adjustment, tipo='ACCION')
--      Inicialmente habilitado solo para Administrador General y Administrador de Empresa.
--   2. Extiende admin.orden_servicios y admin.orden_productos con columnas de alcance
--      y descuento efectivo prorrateado (excluida_alcance, cantidad_ajustada,
--      descuento_manual_ajustado, descuento_nivel_ajustado, motivo_ajuste_cotizacion,
--      usuario_ajuste_id, fecha_ajuste) conservando intactas todas las columnas *_cotizado.
--   3. Crea la tabla independiente append-only admin.orden_trabajo_ajuste_comercial
--      con integridad multiempresa, trazabilidad por línea y auditoría de usuario/importes.
--   4. Evoluciona admin.fn_trg_ot_linea_cotizada_guard() preservando la inmutabilidad
--      absoluta de las líneas cotizadas originales (054) y exigiendo flujo supervisado
--      transaccional (app.taller_ajuste_supervisado='AUTHORIZED') únicamente para ajustar
--      cantidades ejecutadas/excluidas y sus importes prorrateados.
-- MODELO TRANSACCIONAL: Compatible con migrationCore.js (sin BEGIN/COMMIT propios).
-- ============================================================================

DO $$
DECLARE
    v_mig54 TEXT;
    v_mig55 TEXT;
    v_mig56 TEXT;
    v_mig57 TEXT;
    v_mod_taller_id INTEGER;
    v_role_admin_gen INTEGER;
    v_role_admin_emp INTEGER;
    v_existing_screen INTEGER;
BEGIN
    SELECT status INTO v_mig54 FROM admin.schema_migrations WHERE sequence_number = 54 AND status IN ('APPLIED', 'BASELINE');
    SELECT status INTO v_mig55 FROM admin.schema_migrations WHERE sequence_number = 55 AND status IN ('APPLIED', 'BASELINE');
    SELECT status INTO v_mig56 FROM admin.schema_migrations WHERE sequence_number = 56 AND status IN ('APPLIED', 'BASELINE');

    IF v_mig54 IS NULL OR v_mig55 IS NULL OR v_mig56 IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 057] Requiere migraciones 054, 055 y 056 aplicadas/baseline (54=%, 55=%, 56=%).',
            COALESCE(v_mig54, 'AUSENTE'), COALESCE(v_mig55, 'AUSENTE'), COALESCE(v_mig56, 'AUSENTE');
    END IF;

    SELECT status INTO v_mig57 FROM admin.schema_migrations WHERE sequence_number = 57;
    IF v_mig57 IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO 057] La secuencia 57 ya figura registrada en admin.schema_migrations (%).', v_mig57;
    END IF;

    SELECT modulo_sistema_id INTO v_mod_taller_id
    FROM admin.modulo_sistema
    WHERE UPPER(codigo) = 'TALLER' AND estado = 'ACTIVO'
    LIMIT 1;
    IF v_mod_taller_id IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 057] Falta módulo activo TALLER en admin.modulo_sistema.';
    END IF;

    SELECT COUNT(*)::int INTO v_existing_screen
    FROM admin.pantalla_sistema
    WHERE UPPER(codigo) = 'TALLER_AJUSTE_COMERCIAL'
       OR ruta = '/workshop/actions/commercial-adjustment';
    IF v_existing_screen > 0 THEN
        RAISE EXCEPTION '[BLOQUEO 057] Ya existe la acción TALLER_AJUSTE_COMERCIAL en admin.pantalla_sistema.';
    END IF;

    IF to_regclass('admin.orden_trabajo_ajuste_comercial') IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO 057] Ya existe la tabla admin.orden_trabajo_ajuste_comercial.';
    END IF;

    SELECT rol_funcional_id INTO v_role_admin_gen
    FROM admin.rol_funcional
    WHERE UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) = 'ADMINISTRADOR GENERAL'
      AND estado = 'ACTIVO';

    SELECT rol_funcional_id INTO v_role_admin_emp
    FROM admin.rol_funcional
    WHERE UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) = 'ADMINISTRADOR DE EMPRESA'
      AND estado = 'ACTIVO';

    IF v_role_admin_gen IS NULL OR v_role_admin_emp IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 057] Faltan roles nominales activos requeridos (AdminGeneral=%, AdminEmpresa=%).',
            v_role_admin_gen, v_role_admin_emp;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. ACCIÓN RBAC SUPERVISADA EN MÓDULO TALLER (Fail-Closed por defecto)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_mod_taller_id INTEGER;
    v_scr_ajuste_id INTEGER;
    v_next_orden INTEGER;
    v_role RECORD;
    v_norm_role TEXT;
    v_allow BOOLEAN;
    v_max_p INTEGER;
    v_seq_p BIGINT;
    v_max_mp INTEGER;
    v_seq_mp BIGINT;
BEGIN
    SELECT modulo_sistema_id INTO v_mod_taller_id
    FROM admin.modulo_sistema
    WHERE UPPER(codigo) = 'TALLER' AND estado = 'ACTIVO'
    LIMIT 1;

    SELECT COALESCE(MAX(pantalla_id), 0) INTO v_max_p FROM admin.pantalla_sistema;
    SELECT last_value INTO v_seq_p FROM admin.pantalla_sistema_pantalla_id_seq;
    IF v_seq_p < v_max_p THEN
        PERFORM setval('admin.pantalla_sistema_pantalla_id_seq', v_max_p, true);
    END IF;

    SELECT COALESCE(MAX(matriz_pantalla_id), 0) INTO v_max_mp FROM admin.matriz_acceso_pantalla;
    SELECT last_value INTO v_seq_mp FROM admin.matriz_acceso_pantalla_matriz_pantalla_id_seq;
    IF v_seq_mp < v_max_mp THEN
        PERFORM setval('admin.matriz_acceso_pantalla_matriz_pantalla_id_seq', v_max_mp, true);
    END IF;

    SELECT COALESCE(MAX(orden), 0) + 1 INTO v_next_orden
    FROM admin.pantalla_sistema
    WHERE modulo_sistema_id = v_mod_taller_id;

    INSERT INTO admin.pantalla_sistema (
        modulo_sistema_id, codigo, nombre, ruta, tipo, orden, activo, fecha_creacion, fecha_actualizacion
    ) VALUES (
        v_mod_taller_id,
        'TALLER_AJUSTE_COMERCIAL',
        'Ajustar alcance comercial en orden de trabajo',
        '/workshop/actions/commercial-adjustment',
        'ACCION',
        v_next_orden,
        true,
        clock_timestamp(),
        clock_timestamp()
    )
    RETURNING pantalla_id INTO v_scr_ajuste_id;

    FOR v_role IN SELECT rol_funcional_id, nombre FROM admin.rol_funcional ORDER BY rol_funcional_id LOOP
        v_norm_role := UPPER(TRIM(TRANSLATE(COALESCE(v_role.nombre, ''), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')));
        v_allow := v_norm_role IN (
            'ADMINISTRADOR GENERAL',
            'ADMINISTRADOR DE EMPRESA'
        );

        INSERT INTO admin.matriz_acceso_pantalla (
            rol_funcional_id, pantalla_id,
            puede_ver, puede_crear, puede_editar, puede_inactivar,
            puede_exportar, puede_importar, puede_aprobar, puede_asignar,
            puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
            estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_role.rol_funcional_id,
            v_scr_ajuste_id,
            v_allow, v_allow, v_allow,
            false, false, false, v_allow,
            false, false, false, false, false,
            'ACTIVO',
            clock_timestamp(),
            clock_timestamp()
        );
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 2. EXTENSIÓN DE ALCANCE SUPERVISADO EN orden_servicios Y orden_productos
-- ----------------------------------------------------------------------------
ALTER TABLE admin.orden_servicios
    ADD COLUMN excluida_alcance BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN cantidad_ajustada NUMERIC(10,2),
    ADD COLUMN descuento_manual_ajustado NUMERIC(12,2),
    ADD COLUMN descuento_nivel_ajustado NUMERIC(12,2),
    ADD COLUMN motivo_ajuste_cotizacion TEXT,
    ADD COLUMN usuario_ajuste_id INTEGER REFERENCES admin.usuario(usuario_id) ON DELETE RESTRICT,
    ADD COLUMN fecha_ajuste TIMESTAMPTZ;

ALTER TABLE admin.orden_servicios
    ADD CONSTRAINT chk_os_ajuste_integridad CHECK (
        (
            excluida_alcance = false
            AND cantidad_ajustada IS NULL
            AND descuento_manual_ajustado IS NULL
            AND descuento_nivel_ajustado IS NULL
        )
        OR
        (
            origen_cotizacion = true
            AND excluida_alcance = false
            AND cantidad_ajustada IS NOT NULL
            AND cantidad_ajustada > 0
            AND cantidad_ajustada <= cantidad_cotizada
            AND descuento_manual_ajustado IS NOT NULL
            AND descuento_manual_ajustado >= 0
            AND descuento_nivel_ajustado IS NOT NULL
            AND descuento_nivel_ajustado >= 0
        )
        OR
        (
            origen_cotizacion = true
            AND excluida_alcance = true
            AND cantidad_ajustada = 0
            AND descuento_manual_ajustado = 0
            AND descuento_nivel_ajustado = 0
        )
    );

CREATE INDEX idx_orden_servicios_cotizada_alcance
    ON admin.orden_servicios (orden_trabajo_id, excluida_alcance)
    WHERE origen_cotizacion = true;

ALTER TABLE admin.orden_productos
    ADD COLUMN excluida_alcance BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN cantidad_ajustada NUMERIC(10,2),
    ADD COLUMN descuento_manual_ajustado NUMERIC(12,2),
    ADD COLUMN descuento_nivel_ajustado NUMERIC(12,2),
    ADD COLUMN motivo_ajuste_cotizacion TEXT,
    ADD COLUMN usuario_ajuste_id INTEGER REFERENCES admin.usuario(usuario_id) ON DELETE RESTRICT,
    ADD COLUMN fecha_ajuste TIMESTAMPTZ;

ALTER TABLE admin.orden_productos
    ADD CONSTRAINT chk_op_ajuste_integridad CHECK (
        (
            excluida_alcance = false
            AND cantidad_ajustada IS NULL
            AND descuento_manual_ajustado IS NULL
            AND descuento_nivel_ajustado IS NULL
        )
        OR
        (
            origen_cotizacion = true
            AND excluida_alcance = false
            AND cantidad_ajustada IS NOT NULL
            AND cantidad_ajustada > 0
            AND cantidad_ajustada <= cantidad_cotizada
            AND descuento_manual_ajustado IS NOT NULL
            AND descuento_manual_ajustado >= 0
            AND descuento_nivel_ajustado IS NOT NULL
            AND descuento_nivel_ajustado >= 0
        )
        OR
        (
            origen_cotizacion = true
            AND excluida_alcance = true
            AND cantidad_ajustada = 0
            AND descuento_manual_ajustado = 0
            AND descuento_nivel_ajustado = 0
        )
    ),
    ADD CONSTRAINT chk_op_no_consumido_y_excluido CHECK (
        NOT (utilizado = true AND excluida_alcance = true)
    );

CREATE INDEX idx_orden_productos_cotizada_alcance
    ON admin.orden_productos (orden_trabajo_id, excluida_alcance, utilizado)
    WHERE origen_cotizacion = true;

-- ----------------------------------------------------------------------------
-- 3. BITÁCORA INMUTABLE DE AJUSTES COMERCIALES POR LÍNEA
-- ----------------------------------------------------------------------------
CREATE TABLE admin.orden_trabajo_ajuste_comercial (
    ajuste_comercial_id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES admin.empresa(empresa_id) ON DELETE RESTRICT,
    orden_trabajo_id INTEGER NOT NULL REFERENCES admin.ordenes_trabajo(orden_trabajo_id) ON DELETE RESTRICT,
    cotizacion_id INTEGER NOT NULL REFERENCES admin.cotizaciones(cotizacion_id) ON DELETE RESTRICT,
    cotizacion_detalle_id INTEGER NOT NULL REFERENCES admin.cotizacion_detalle(cotizacion_detalle_id) ON DELETE RESTRICT,
    tipo_linea VARCHAR(16) NOT NULL,
    orden_servicio_id INTEGER REFERENCES admin.orden_servicios(orden_servicio_id) ON DELETE RESTRICT,
    orden_producto_id INTEGER REFERENCES admin.orden_productos(orden_producto_id) ON DELETE RESTRICT,
    tipo_ajuste VARCHAR(32) NOT NULL,
    cantidad_cotizada NUMERIC(10,2) NOT NULL,
    cantidad_anterior NUMERIC(10,2) NOT NULL,
    cantidad_nueva NUMERIC(10,2) NOT NULL,
    delta_cantidad NUMERIC(10,2) NOT NULL,
    reserva_liberada NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    importe_original_cotizado NUMERIC(12,2) NOT NULL,
    importe_anterior NUMERIC(12,2) NOT NULL,
    importe_ajustado NUMERIC(12,2) NOT NULL,
    motivo TEXT NOT NULL,
    usuario_autorizacion_id INTEGER NOT NULL REFERENCES admin.usuario(usuario_id) ON DELETE RESTRICT,
    fecha_ajuste TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    ip_origen VARCHAR(64),
    metadatos JSONB,

    CONSTRAINT chk_ot_ajuste_tipo_linea
        CHECK (tipo_linea IN ('SERVICIO', 'PRODUCTO')),
    CONSTRAINT chk_ot_ajuste_target_linea
        CHECK (
            (tipo_linea = 'SERVICIO' AND orden_servicio_id IS NOT NULL AND orden_producto_id IS NULL)
            OR
            (tipo_linea = 'PRODUCTO' AND orden_producto_id IS NOT NULL AND orden_servicio_id IS NULL)
        ),
    CONSTRAINT chk_ot_ajuste_tipo_ajuste
        CHECK (tipo_ajuste IN ('EXCLUSION_TOTAL', 'EXCLUSION_PARCIAL', 'RESTAURACION_ALCANCE')),
    CONSTRAINT chk_ot_ajuste_cantidades
        CHECK (
            cantidad_cotizada > 0
            AND cantidad_anterior >= 0
            AND cantidad_nueva >= 0
            AND cantidad_nueva <= cantidad_cotizada
            AND delta_cantidad = (cantidad_nueva - cantidad_anterior)
            AND reserva_liberada >= 0
        ),
    CONSTRAINT chk_ot_ajuste_importes
        CHECK (
            importe_original_cotizado >= 0
            AND importe_anterior >= 0
            AND importe_ajustado >= 0
        ),
    CONSTRAINT chk_ot_ajuste_motivo_len
        CHECK (char_length(btrim(motivo)) BETWEEN 5 AND 1000)
);

CREATE INDEX idx_ot_ajuste_comercial_orden
    ON admin.orden_trabajo_ajuste_comercial (empresa_id, orden_trabajo_id, fecha_ajuste DESC, ajuste_comercial_id DESC);

CREATE INDEX idx_ot_ajuste_comercial_detalle
    ON admin.orden_trabajo_ajuste_comercial (cotizacion_detalle_id, fecha_ajuste DESC);

CREATE OR REPLACE FUNCTION admin.fn_trg_ajuste_comercial_integridad()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_ot_empresa_id INTEGER;
    v_ot_cot_id INTEGER;
    v_det_cot_id INTEGER;
    v_line_ot_id INTEGER;
    v_line_det_id INTEGER;
    v_line_origen BOOLEAN;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        RAISE EXCEPTION '[INMUTABILIDAD 057] El registro histórico de ajustes comerciales (%) es append-only y no puede alterarse ni eliminarse.', OLD.ajuste_comercial_id
            USING ERRCODE = 'P0001';
    END IF;

    SELECT c.empresa_id, ot.origen_cotizacion_id
    INTO v_ot_empresa_id, v_ot_cot_id
    FROM admin.ordenes_trabajo ot
    JOIN admin.clientes c ON c.cliente_id = ot.cliente_id
    WHERE ot.orden_trabajo_id = NEW.orden_trabajo_id;

    IF v_ot_empresa_id IS NULL OR v_ot_empresa_id IS DISTINCT FROM NEW.empresa_id THEN
        RAISE EXCEPTION '[INTEGRIDAD 057] La orden de trabajo % no pertenece a la empresa %.', NEW.orden_trabajo_id, NEW.empresa_id
            USING ERRCODE = 'P0001';
    END IF;

    IF v_ot_cot_id IS NULL OR v_ot_cot_id IS DISTINCT FROM NEW.cotizacion_id THEN
        RAISE EXCEPTION '[INTEGRIDAD 057] La orden % no está vinculada a la cotización %.', NEW.orden_trabajo_id, NEW.cotizacion_id
            USING ERRCODE = 'P0001';
    END IF;

    SELECT cotizacion_id INTO v_det_cot_id
    FROM admin.cotizacion_detalle
    WHERE cotizacion_detalle_id = NEW.cotizacion_detalle_id;

    IF v_det_cot_id IS DISTINCT FROM NEW.cotizacion_id THEN
        RAISE EXCEPTION '[INTEGRIDAD 057] El detalle cotizado % no pertenece a la cotización %.', NEW.cotizacion_detalle_id, NEW.cotizacion_id
            USING ERRCODE = 'P0001';
    END IF;

    IF NEW.tipo_linea = 'SERVICIO' THEN
        SELECT orden_trabajo_id, cotizacion_detalle_id, origen_cotizacion
        INTO v_line_ot_id, v_line_det_id, v_line_origen
        FROM admin.orden_servicios
        WHERE orden_servicio_id = NEW.orden_servicio_id;
    ELSE
        SELECT orden_trabajo_id, cotizacion_detalle_id, origen_cotizacion
        INTO v_line_ot_id, v_line_det_id, v_line_origen
        FROM admin.orden_productos
        WHERE orden_producto_id = NEW.orden_producto_id;
    END IF;

    IF v_line_ot_id IS DISTINCT FROM NEW.orden_trabajo_id
       OR v_line_origen IS DISTINCT FROM true
       OR v_line_det_id IS DISTINCT FROM NEW.cotizacion_detalle_id THEN
        RAISE EXCEPTION '[INTEGRIDAD 057] La línea de taller ajustada no corresponde al detalle cotizado de la orden %.', NEW.orden_trabajo_id
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_ot_ajuste_comercial_integridad
    BEFORE INSERT OR UPDATE OR DELETE ON admin.orden_trabajo_ajuste_comercial
    FOR EACH ROW
    EXECUTE FUNCTION admin.fn_trg_ajuste_comercial_integridad();

-- ----------------------------------------------------------------------------
-- 4. EVOLUCIÓN DEL TRIGGER 054 CONSERVANDO INMUTABILIDAD DE DATOS ORIGINALES
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin.fn_trg_ot_linea_cotizada_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_ot_cot_id INTEGER;
    v_det_cot_id INTEGER;
    v_supervisado BOOLEAN;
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
        v_supervisado := COALESCE(current_setting('app.taller_ajuste_supervisado', true), '') = 'AUTHORIZED';

        IF TG_TABLE_NAME = 'orden_servicios' THEN
            -- Campos históricos de cotización SIEMPRE inmutables (sin excepción alguna)
            IF NEW.orden_trabajo_id IS DISTINCT FROM OLD.orden_trabajo_id
               OR NEW.tipo_servicio_id IS DISTINCT FROM OLD.tipo_servicio_id
               OR NEW.precio_unitario IS DISTINCT FROM OLD.precio_unitario
               OR NEW.activo IS DISTINCT FROM OLD.activo
               OR NEW.cotizacion_detalle_id IS DISTINCT FROM OLD.cotizacion_detalle_id
               OR NEW.origen_cotizacion IS DISTINCT FROM OLD.origen_cotizacion
               OR NEW.descuento_manual_cotizado IS DISTINCT FROM OLD.descuento_manual_cotizado
               OR NEW.descuento_nivel_cotizado IS DISTINCT FROM OLD.descuento_nivel_cotizado
               OR NEW.precio_unitario_cotizado IS DISTINCT FROM OLD.precio_unitario_cotizado
               OR NEW.cantidad_cotizada IS DISTINCT FROM OLD.cantidad_cotizada THEN
                RAISE EXCEPTION '[INMUTABILIDAD 054] Las condiciones comerciales originales de un servicio cotizado (%) no pueden alterarse en la orden.', OLD.orden_servicio_id
                    USING ERRCODE = 'P0001';
            END IF;

            IF NEW.cantidad IS DISTINCT FROM OLD.cantidad
               OR NEW.porcentaje_descuento IS DISTINCT FROM OLD.porcentaje_descuento
               OR NEW.valor_descuento IS DISTINCT FROM OLD.valor_descuento
               OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
               OR NEW.excluida_alcance IS DISTINCT FROM OLD.excluida_alcance
               OR NEW.cantidad_ajustada IS DISTINCT FROM OLD.cantidad_ajustada
               OR NEW.descuento_manual_ajustado IS DISTINCT FROM OLD.descuento_manual_ajustado
               OR NEW.descuento_nivel_ajustado IS DISTINCT FROM OLD.descuento_nivel_ajustado
               OR NEW.motivo_ajuste_cotizacion IS DISTINCT FROM OLD.motivo_ajuste_cotizacion
               OR NEW.usuario_ajuste_id IS DISTINCT FROM OLD.usuario_ajuste_id
               OR NEW.fecha_ajuste IS DISTINCT FROM OLD.fecha_ajuste THEN
                IF NOT v_supervisado THEN
                    RAISE EXCEPTION '[INMUTABILIDAD 054] Las condiciones comerciales de un servicio cotizado (%) solo pueden ajustarse mediante el flujo comercial supervisado autorizado.', OLD.orden_servicio_id
                        USING ERRCODE = 'P0001';
                END IF;
                IF NEW.cantidad < 0 OR NEW.cantidad > OLD.cantidad_cotizada
                   OR NEW.motivo_ajuste_cotizacion IS NULL OR char_length(btrim(NEW.motivo_ajuste_cotizacion)) < 5
                   OR NEW.usuario_ajuste_id IS NULL THEN
                    RAISE EXCEPTION '[INTEGRIDAD 057] El ajuste supervisado del servicio cotizado (%) requiere cantidad válida y motivo obligatorio.', OLD.orden_servicio_id
                        USING ERRCODE = 'P0001';
                END IF;
            END IF;
        ELSIF TG_TABLE_NAME = 'orden_productos' THEN
            IF NEW.orden_trabajo_id IS DISTINCT FROM OLD.orden_trabajo_id
               OR NEW.producto_id IS DISTINCT FROM OLD.producto_id
               OR NEW.almacen_id IS DISTINCT FROM OLD.almacen_id
               OR NEW.precio_unitario IS DISTINCT FROM OLD.precio_unitario
               OR NEW.cotizacion_detalle_id IS DISTINCT FROM OLD.cotizacion_detalle_id
               OR NEW.origen_cotizacion IS DISTINCT FROM OLD.origen_cotizacion
               OR NEW.descuento_manual_cotizado IS DISTINCT FROM OLD.descuento_manual_cotizado
               OR NEW.descuento_nivel_cotizado IS DISTINCT FROM OLD.descuento_nivel_cotizado
               OR NEW.precio_unitario_cotizado IS DISTINCT FROM OLD.precio_unitario_cotizado
               OR NEW.cantidad_cotizada IS DISTINCT FROM OLD.cantidad_cotizada THEN
                RAISE EXCEPTION '[INMUTABILIDAD 054] Las condiciones comerciales originales de un producto cotizado (%) no pueden alterarse en la orden.', OLD.orden_producto_id
                    USING ERRCODE = 'P0001';
            END IF;

            IF (NEW.excluida_alcance = true OR OLD.excluida_alcance = true) AND NEW.utilizado = true THEN
                RAISE EXCEPTION '[BLOQUEO 057] No está permitido consumir ni mantener consumido un producto cotizado excluido del alcance (%).', OLD.orden_producto_id
                    USING ERRCODE = 'P0001';
            END IF;

            IF NEW.cantidad IS DISTINCT FROM OLD.cantidad
               OR NEW.porcentaje_descuento IS DISTINCT FROM OLD.porcentaje_descuento
               OR NEW.valor_descuento IS DISTINCT FROM OLD.valor_descuento
               OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
               OR NEW.excluida_alcance IS DISTINCT FROM OLD.excluida_alcance
               OR NEW.cantidad_ajustada IS DISTINCT FROM OLD.cantidad_ajustada
               OR NEW.descuento_manual_ajustado IS DISTINCT FROM OLD.descuento_manual_ajustado
               OR NEW.descuento_nivel_ajustado IS DISTINCT FROM OLD.descuento_nivel_ajustado
               OR NEW.motivo_ajuste_cotizacion IS DISTINCT FROM OLD.motivo_ajuste_cotizacion
               OR NEW.usuario_ajuste_id IS DISTINCT FROM OLD.usuario_ajuste_id
               OR NEW.fecha_ajuste IS DISTINCT FROM OLD.fecha_ajuste THEN
                IF NOT v_supervisado THEN
                    RAISE EXCEPTION '[INMUTABILIDAD 054] Las condiciones comerciales de un producto cotizado (%) solo pueden ajustarse mediante el flujo comercial supervisado autorizado.', OLD.orden_producto_id
                        USING ERRCODE = 'P0001';
                END IF;
                IF OLD.utilizado = true THEN
                    RAISE EXCEPTION '[BLOQUEO 057] El repuesto cotizado (%) ya fue consumido. Revierta el consumo autorizado antes de excluir o ajustar.', OLD.orden_producto_id
                        USING ERRCODE = 'P0001';
                END IF;
                IF NEW.cantidad < 0 OR NEW.cantidad > OLD.cantidad_cotizada
                   OR NEW.motivo_ajuste_cotizacion IS NULL OR char_length(btrim(NEW.motivo_ajuste_cotizacion)) < 5
                   OR NEW.usuario_ajuste_id IS NULL THEN
                    RAISE EXCEPTION '[INTEGRIDAD 057] El ajuste supervisado del producto cotizado (%) requiere cantidad válida y motivo obligatorio.', OLD.orden_producto_id
                        USING ERRCODE = 'P0001';
                END IF;
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

COMMENT ON TABLE admin.orden_trabajo_ajuste_comercial IS
    'Bitácora inmutable (append-only) de ajustes comerciales supervisados de Taller (Opción B) sobre líneas originadas en cotización.';
