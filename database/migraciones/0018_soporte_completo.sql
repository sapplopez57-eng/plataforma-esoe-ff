CREATE TYPE prioridad_soporte AS ENUM ('BAJA', 'MEDIA', 'ALTA', 'URGENTE');

CREATE FUNCTION plazo_de_atencion(p prioridad_soporte) RETURNS interval
    LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
    SELECT CASE p
        WHEN 'URGENTE' THEN interval '4 hours'
        WHEN 'ALTA' THEN interval '24 hours'
        WHEN 'MEDIA' THEN interval '72 hours'
        ELSE interval '120 hours'
    END
$$;

ALTER TABLE solicitudes_soporte
    ADD COLUMN prioridad prioridad_soporte NOT NULL DEFAULT 'MEDIA',
    ADD COLUMN vence_en TIMESTAMPTZ,
    ADD COLUMN asignada_a UUID REFERENCES usuarios(id),
    ADD COLUMN primera_respuesta_en TIMESTAMPTZ,
    ADD COLUMN satisfaccion SMALLINT CHECK (satisfaccion >= 1 AND satisfaccion <= 5),
    ADD COLUMN comentario_satisfaccion VARCHAR(1000),
    ADD COLUMN valorada_en TIMESTAMPTZ;

ALTER TABLE solicitudes_soporte DISABLE TRIGGER solicitudes_soporte_actualizada_en;

UPDATE solicitudes_soporte s
   SET vence_en = s.creada_en + plazo_de_atencion(s.prioridad),
       primera_respuesta_en = (
           SELECT min(m.creado_en) FROM mensajes_soporte m
            WHERE m.solicitud_id = s.id AND NOT m.del_sistema
              AND m.autor_id IS DISTINCT FROM s.solicitante_id);

ALTER TABLE solicitudes_soporte ENABLE TRIGGER solicitudes_soporte_actualizada_en;

ALTER TABLE solicitudes_soporte
    ALTER COLUMN vence_en SET NOT NULL,
    ADD CONSTRAINT solicitudes_soporte_valoracion_completa CHECK ((satisfaccion IS NULL) = (valorada_en IS NULL)),
    ADD CONSTRAINT solicitudes_soporte_comentario_con_valoracion CHECK (
        comentario_satisfaccion IS NULL OR satisfaccion IS NOT NULL),
    ADD CONSTRAINT solicitudes_soporte_valorada_resuelta CHECK (
        satisfaccion IS NULL OR estado IN ('RESUELTA', 'CERRADA'));

CREATE INDEX solicitudes_soporte_por_asignado ON solicitudes_soporte (asignada_a) WHERE asignada_a IS NOT NULL;
CREATE INDEX solicitudes_soporte_vencimiento ON solicitudes_soporte (institucion_id, vence_en)
    WHERE estado IN ('ABIERTA', 'EN_PROCESO');

CREATE FUNCTION fijar_vencimiento_soporte() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    NEW.vence_en := NEW.creada_en + plazo_de_atencion(NEW.prioridad);
    RETURN NEW;
END;
$$;

CREATE TRIGGER solicitudes_soporte_vencimiento
    BEFORE INSERT OR UPDATE OF prioridad, creada_en ON solicitudes_soporte
    FOR EACH ROW EXECUTE FUNCTION fijar_vencimiento_soporte();

CREATE FUNCTION exigir_responsable_administrativo() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    valido BOOLEAN;
BEGIN
    IF NEW.asignada_a IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT u.rol = 'ADMIN' AND u.activo AND (u.institucion_id = NEW.institucion_id OR u.es_root)
      INTO valido
      FROM usuarios u WHERE u.id = NEW.asignada_a;
    IF valido IS NOT TRUE THEN
        RAISE EXCEPTION 'La solicitud solo se asigna a personal administrativo activo de la institucion.'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER solicitudes_soporte_responsable
    BEFORE INSERT OR UPDATE OF asignada_a ON solicitudes_soporte
    FOR EACH ROW EXECUTE FUNCTION exigir_responsable_administrativo();

CREATE FUNCTION anotar_primera_respuesta() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NOT NEW.del_sistema THEN
        UPDATE solicitudes_soporte
           SET primera_respuesta_en = NEW.creado_en
         WHERE id = NEW.solicitud_id
           AND primera_respuesta_en IS NULL
           AND solicitante_id IS DISTINCT FROM NEW.autor_id;
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER mensajes_soporte_primera_respuesta
    AFTER INSERT ON mensajes_soporte
    FOR EACH ROW EXECUTE FUNCTION anotar_primera_respuesta();

CREATE TABLE lecturas_soporte (
    solicitud_id UUID NOT NULL,
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    leida_hasta TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (solicitud_id, usuario_id),
    CONSTRAINT lecturas_soporte_solicitud_id_fkey FOREIGN KEY (solicitud_id, institucion_id)
        REFERENCES solicitudes_soporte (id, institucion_id) ON DELETE CASCADE
);

CREATE INDEX lecturas_soporte_por_usuario ON lecturas_soporte (usuario_id);

REVOKE EXECUTE ON FUNCTION plazo_de_atencion(prioridad_soporte), fijar_vencimiento_soporte(),
    exigir_responsable_administrativo(), anotar_primera_respuesta() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'esoe_app') THEN
    GRANT SELECT, INSERT, UPDATE ON lecturas_soporte TO esoe_app;
    GRANT EXECUTE ON FUNCTION plazo_de_atencion(prioridad_soporte), fijar_vencimiento_soporte(),
        exigir_responsable_administrativo(), anotar_primera_respuesta() TO esoe_app;
  END IF;
END
$$;
