CREATE TYPE categoria_soporte AS ENUM ('ACCESO', 'CALIFICACIONES', 'ASISTENCIA', 'AULA_VIRTUAL', 'PLATAFORMAS', 'OTRO');
CREATE TYPE estado_soporte AS ENUM ('ABIERTA', 'EN_PROCESO', 'RESUELTA', 'CERRADA');
CREATE TYPE origen_soporte AS ENUM ('PLATAFORMA', 'ASISTENTE', 'CONTROL_ASISTENCIA');

CREATE TABLE solicitudes_soporte (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    folio BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
    solicitante_id UUID NOT NULL REFERENCES usuarios(id),
    rol_solicitante rol_usuario NOT NULL,
    categoria categoria_soporte NOT NULL,
    origen origen_soporte NOT NULL DEFAULT 'PLATAFORMA',
    asunto VARCHAR(150) NOT NULL CHECK (length(btrim(asunto)) > 0),
    descripcion TEXT NOT NULL CHECK (length(btrim(descripcion)) > 0 AND length(descripcion) <= 4000),
    estado estado_soporte NOT NULL DEFAULT 'ABIERTA',
    clase_id UUID,
    detalle_asistencia_id UUID REFERENCES detalle_asistencia(id) ON DELETE SET NULL,
    estado_asistencia_registrado estado_asistencia,
    estado_asistencia_reclamado estado_asistencia,
    correccion_aplicada BOOLEAN NOT NULL DEFAULT FALSE,
    atendida_por UUID REFERENCES usuarios(id),
    creada_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actualizada_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resuelta_en TIMESTAMPTZ,
    CONSTRAINT solicitudes_soporte_id_institucion_key UNIQUE (id, institucion_id),
    CONSTRAINT solicitudes_soporte_clase_id_fkey FOREIGN KEY (clase_id, institucion_id)
        REFERENCES clases (id, institucion_id) ON DELETE SET NULL (clase_id),
    CONSTRAINT solicitudes_soporte_reclamo_completo CHECK (
        detalle_asistencia_id IS NULL
        OR (categoria = 'ASISTENCIA' AND clase_id IS NOT NULL
            AND estado_asistencia_reclamado IS NOT NULL AND estado_asistencia_registrado IS NOT NULL)),
    CONSTRAINT solicitudes_soporte_reclamo_solo_asistencia CHECK (
        estado_asistencia_reclamado IS NULL OR categoria = 'ASISTENCIA'),
    CONSTRAINT solicitudes_soporte_reclamo_distinto CHECK (
        estado_asistencia_reclamado IS DISTINCT FROM estado_asistencia_registrado
        OR estado_asistencia_reclamado IS NULL),
    CONSTRAINT solicitudes_soporte_correccion_resuelta CHECK (
        correccion_aplicada = FALSE OR estado IN ('RESUELTA', 'CERRADA')),
    CONSTRAINT solicitudes_soporte_resuelta_en CHECK (
        (estado IN ('RESUELTA', 'CERRADA')) = (resuelta_en IS NOT NULL))
);

CREATE INDEX solicitudes_soporte_bandeja ON solicitudes_soporte (institucion_id, estado, actualizada_en DESC);
CREATE INDEX solicitudes_soporte_por_solicitante ON solicitudes_soporte (solicitante_id, actualizada_en DESC);
CREATE INDEX solicitudes_soporte_por_clase ON solicitudes_soporte (clase_id) WHERE clase_id IS NOT NULL;
CREATE UNIQUE INDEX solicitudes_soporte_un_reclamo_abierto ON solicitudes_soporte (detalle_asistencia_id)
    WHERE detalle_asistencia_id IS NOT NULL AND estado IN ('ABIERTA', 'EN_PROCESO');

CREATE TABLE mensajes_soporte (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    solicitud_id UUID NOT NULL,
    autor_id UUID REFERENCES usuarios(id),
    autor_nombre VARCHAR(150) NOT NULL,
    autor_rol rol_usuario,
    cuerpo TEXT NOT NULL CHECK (length(btrim(cuerpo)) > 0 AND length(cuerpo) <= 4000),
    del_sistema BOOLEAN NOT NULL DEFAULT FALSE,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT mensajes_soporte_solicitud_id_fkey FOREIGN KEY (solicitud_id, institucion_id)
        REFERENCES solicitudes_soporte (id, institucion_id) ON DELETE CASCADE
);

CREATE INDEX mensajes_soporte_por_solicitud ON mensajes_soporte (solicitud_id, creado_en);

CREATE FUNCTION exigir_reclamo_de_la_clase() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    clase_del_registro UUID;
BEGIN
    IF NEW.detalle_asistencia_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT s.clase_id INTO clase_del_registro
      FROM detalle_asistencia d JOIN sesiones_asistencia s ON s.id = d.sesion_id
     WHERE d.id = NEW.detalle_asistencia_id;
    IF clase_del_registro IS DISTINCT FROM NEW.clase_id THEN
        RAISE EXCEPTION 'El registro de asistencia no pertenece a la clase de la solicitud.'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER solicitudes_soporte_reclamo_de_la_clase
    BEFORE INSERT OR UPDATE OF detalle_asistencia_id, clase_id ON solicitudes_soporte
    FOR EACH ROW EXECUTE FUNCTION exigir_reclamo_de_la_clase();

CREATE FUNCTION tocar_solicitud_soporte() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    NEW.actualizada_en := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER solicitudes_soporte_actualizada_en
    BEFORE UPDATE ON solicitudes_soporte
    FOR EACH ROW EXECUTE FUNCTION tocar_solicitud_soporte();

CREATE FUNCTION mensajes_soporte_inmutables() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    RAISE EXCEPTION 'Los mensajes de soporte no se modifican.' USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER mensajes_soporte_solo_crecen
    BEFORE UPDATE ON mensajes_soporte
    FOR EACH ROW EXECUTE FUNCTION mensajes_soporte_inmutables();

REVOKE EXECUTE ON FUNCTION exigir_reclamo_de_la_clase(), tocar_solicitud_soporte(), mensajes_soporte_inmutables() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'esoe_app') THEN
    GRANT SELECT, INSERT, UPDATE ON solicitudes_soporte TO esoe_app;
    GRANT SELECT, INSERT ON mensajes_soporte TO esoe_app;
    GRANT EXECUTE ON FUNCTION exigir_reclamo_de_la_clase(), tocar_solicitud_soporte(), mensajes_soporte_inmutables() TO esoe_app;
  END IF;
END
$$;
