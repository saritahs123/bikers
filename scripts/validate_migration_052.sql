-- ============================================================================
-- VALIDACIÓN POST-MIGRACIÓN BLOQUEANTE: validate_migration_052.sql
-- MODULE: Cotizaciones (Verificación integral de propuesta 052)
-- ============================================================================

DO $$
DECLARE
    v_tbl REGCLASS;
    v_seq REGCLASS;
    v_owner TEXT;
    v_cot_owner TEXT;
    v_fk_cnt INTEGER;
    v_chk_cnt INTEGER;
    v_idx_cnt INTEGER;
    v_trg_cnt INTEGER;
    v_mod_cot_id INTEGER;
    v_scr_email_id INTEGER;
    v_roles_cnt INTEGER;
    v_mp_cnt INTEGER;
    v_allow_cnt INTEGER;
    v_edit_cnt INTEGER;
    v_unauth_cnt INTEGER;
    v_screens_before_cnt INTEGER;
    v_mods_cnt INTEGER;
    v_mig52_status TEXT;
BEGIN
    v_tbl := to_regclass('admin.cotizacion_envio_email');
    v_seq := to_regclass('admin.cotizacion_envio_email_envio_email_id_seq');
    IF v_tbl IS NULL OR v_seq IS NULL THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Falta admin.cotizacion_envio_email o su secuencia.';
    END IF;

    SELECT pg_get_userbyid(relowner) INTO v_owner FROM pg_class WHERE oid = v_tbl;
    SELECT pg_get_userbyid(relowner) INTO v_cot_owner FROM pg_class WHERE oid = 'admin.cotizaciones'::regclass;
    IF v_owner IS DISTINCT FROM v_cot_owner THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Propietario divergente (% vs %).', v_owner, v_cot_owner;
    END IF;

    SELECT COUNT(*) INTO v_fk_cnt FROM pg_constraint WHERE conrelid = v_tbl AND contype = 'f';
    SELECT COUNT(*) INTO v_chk_cnt FROM pg_constraint WHERE conrelid = v_tbl AND contype = 'c';
    IF v_fk_cnt < 4 OR v_chk_cnt < 9 THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Faltan restricciones estructurales (FK=%, CHECK=%).', v_fk_cnt, v_chk_cnt;
    END IF;

    SELECT COUNT(*) INTO v_idx_cnt
    FROM pg_indexes
    WHERE schemaname = 'admin'
      AND tablename = 'cotizacion_envio_email'
      AND indexname IN (
          'uq_cotizacion_envio_email_idempotency',
          'uq_cotizacion_envio_email_correlation',
          'uq_cotizacion_envio_en_vuelo',
          'idx_cotizacion_envio_email_lookup',
          'idx_cotizacion_envio_email_conciliacion'
      );
    IF v_idx_cnt < 5 THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Índices requeridos incompletos (encontrados: % de 5).', v_idx_cnt;
    END IF;

    SELECT COUNT(*) INTO v_trg_cnt
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.oid = v_tbl AND NOT t.tgisinternal AND t.tgname = 'trg_cotizacion_envio_email_guard';
    IF v_trg_cnt <> 1 THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Trigger trg_cotizacion_envio_email_guard ausente.';
    END IF;

    -- Verificar acción RBAC oculta e integrada sin sobrescribir pantallas previas
    SELECT modulo_sistema_id INTO v_mod_cot_id FROM admin.modulo_sistema WHERE codigo = 'COTIZACIONES' AND estado = 'ACTIVO';
    SELECT pantalla_id INTO v_scr_email_id
    FROM admin.pantalla_sistema
    WHERE modulo_sistema_id = v_mod_cot_id
      AND codigo = 'COTIZACIONES_ENVIAR_CORREO'
      AND tipo = 'ACCION'
      AND ruta = '/quotes/actions/send-email'
      AND activo = true;
    IF v_scr_email_id IS NULL THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Acción COTIZACIONES_ENVIAR_CORREO mal registrada o inactiva.';
    END IF;

    SELECT COUNT(*) INTO v_roles_cnt FROM admin.rol_funcional;
    SELECT COUNT(*) INTO v_mp_cnt FROM admin.matriz_acceso_pantalla WHERE pantalla_id = v_scr_email_id;
    IF v_mp_cnt <> v_roles_cnt THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Cobertura incompleta en matriz_acceso_pantalla (% de %).', v_mp_cnt, v_roles_cnt;
    END IF;

    SELECT COUNT(*) INTO v_allow_cnt
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE mp.pantalla_id = v_scr_email_id
      AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) IN (
          'ADMINISTRADOR GENERAL', 'ADMINISTRADOR DE EMPRESA', 'SUPERVISOR COMERCIAL'
      )
      AND mp.puede_ver = true AND mp.puede_crear = true;
    IF v_allow_cnt <> 3 THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Solo los 3 roles autorizados deben tener permiso de envío (encontrados: %).', v_allow_cnt;
    END IF;

    SELECT COUNT(*) INTO v_edit_cnt
    FROM admin.matriz_acceso_pantalla
    WHERE pantalla_id = v_scr_email_id AND puede_editar = true;
    IF v_edit_cnt > 0 THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Modificación de destinatario debe permanecer denegada para todos inicialmente.';
    END IF;

    SELECT COUNT(*) INTO v_unauth_cnt
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE mp.pantalla_id = v_scr_email_id
      AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) NOT IN (
          'ADMINISTRADOR GENERAL', 'ADMINISTRADOR DE EMPRESA', 'SUPERVISOR COMERCIAL'
      )
      AND (mp.puede_ver OR mp.puede_crear OR mp.puede_editar OR mp.puede_exportar OR mp.puede_aprobar);
    IF v_unauth_cnt > 0 THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Roles no autorizados poseen permisos sobre COTIZACIONES_ENVIAR_CORREO.';
    END IF;

    -- Conservación de pantallas previas de COTIZACIONES (4 previas + 1 nueva = 5) y 19 módulos
    SELECT COUNT(*) INTO v_screens_before_cnt
    FROM admin.pantalla_sistema
    WHERE modulo_sistema_id = v_mod_cot_id
      AND codigo IN ('COTIZACIONES_CREAR','COTIZACIONES_CONSULTA','COTIZACIONES_REPORTE','COTIZACIONES_DETALLE','COTIZACIONES_ENVIAR_CORREO')
      AND activo = true;
    SELECT COUNT(*) INTO v_mods_cnt FROM admin.modulo_sistema;
    IF v_screens_before_cnt <> 5 OR v_mods_cnt <> 19 THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Discrepancia en conservación de catálogo (pantallas=%, módulos=%).', v_screens_before_cnt, v_mods_cnt;
    END IF;

    SELECT status INTO v_mig52_status
    FROM admin.schema_migrations
    WHERE sequence_number = 52 AND status = 'APPLIED';
    IF v_mig52_status IS NULL THEN
        RAISE EXCEPTION '[VALIDACIÓN 052 FALLIDA] Registro sequence_number=52 en admin.schema_migrations no figura como APPLIED.';
    END IF;

    RAISE NOTICE '[VALIDACIÓN 052 OK] Integridad estructural, estados, privilegios mínimos y matriz RBAC confirmados.';
END $$;
