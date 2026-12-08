CREATE TYPE alcance_evento AS ENUM ('PERSONAL', 'CLASE', 'INSTITUCION');
CREATE TYPE tipo_evento AS ENUM ('CLASE', 'EXAMEN', 'ENTREGA', 'REUNION', 'ACTIVIDAD', 'FERIADO', 'RECORDATORIO');

CREATE TABLE eventos_calendario (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    creado_por UUID NOT NULL REFERENCES usuarios(id),
    alcance alcance_evento NOT NULL DEFAULT 'PERSONAL',
    clase_id UUID,
    tipo tipo_evento NOT NULL DEFAULT 'ACTIVIDAD',
    titulo VARCHAR(150) NOT NULL CHECK (length(btrim(titulo)) > 0),
    descripcion TEXT CHECK (descripcion IS NULL OR length(descripcion) <= 2000),
    lugar VARCHAR(150),
    inicia_en TIMESTAMPTZ NOT NULL,
    termina_en TIMESTAMPTZ,
    todo_el_dia BOOLEAN NOT NULL DEFAULT FALSE,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT eventos_calendario_id_institucion_key UNIQUE (id, institucion_id),
    CONSTRAINT eventos_calendario_clase_id_fkey FOREIGN KEY (clase_id, institucion_id)
        REFERENCES clases (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT eventos_calendario_alcance_clase CHECK ((alcance = 'CLASE') = (clase_id IS NOT NULL)),
    CONSTRAINT eventos_calendario_orden CHECK (termina_en IS NULL OR termina_en >= inicia_en),
    CONSTRAINT eventos_calendario_duracion CHECK (termina_en IS NULL OR termina_en - inicia_en <= interval '31 days')
);

CREATE INDEX eventos_calendario_por_fecha ON eventos_calendario (institucion_id, inicia_en);
CREATE INDEX eventos_calendario_por_clase ON eventos_calendario (clase_id, inicia_en) WHERE clase_id IS NOT NULL;
CREATE INDEX eventos_calendario_personales ON eventos_calendario (creado_por, inicia_en) WHERE alcance = 'PERSONAL';

CREATE TABLE recordatorios_calendario (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    evento_id UUID,
    tarea_id UUID,
    minutos_antes INTEGER NOT NULL CHECK (minutos_antes >= 0 AND minutos_antes <= 40320),
    avisar_en TIMESTAMPTZ NOT NULL,
    descartado_en TIMESTAMPTZ,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT recordatorios_calendario_evento_id_fkey FOREIGN KEY (evento_id, institucion_id)
        REFERENCES eventos_calendario (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT recordatorios_calendario_tarea_id_fkey FOREIGN KEY (tarea_id, institucion_id)
        REFERENCES tareas (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT recordatorios_calendario_un_origen CHECK (num_nonnulls(evento_id, tarea_id) = 1)
);

CREATE UNIQUE INDEX recordatorios_calendario_evento_unico ON recordatorios_calendario (usuario_id, evento_id, minutos_antes)
    WHERE evento_id IS NOT NULL;
CREATE UNIQUE INDEX recordatorios_calendario_tarea_unico ON recordatorios_calendario (usuario_id, tarea_id, minutos_antes)
    WHERE tarea_id IS NOT NULL;
CREATE INDEX recordatorios_calendario_pendientes ON recordatorios_calendario (usuario_id, avisar_en)
    WHERE descartado_en IS NULL;

CREATE FUNCTION calcular_aviso_de_recordatorio() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    momento TIMESTAMPTZ;
BEGIN
    IF NEW.evento_id IS NOT NULL THEN
        SELECT inicia_en INTO momento FROM eventos_calendario WHERE id = NEW.evento_id;
    ELSE
        SELECT fecha_entrega INTO momento FROM tareas WHERE id = NEW.tarea_id;
    END IF;
    IF momento IS NULL THEN
        RAISE EXCEPTION 'El recordatorio debe apuntar a un evento o una tarea existente.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    NEW.avisar_en := momento - make_interval(mins => NEW.minutos_antes);
    RETURN NEW;
END;
$$;

CREATE TRIGGER recordatorios_calendario_aviso
    BEFORE INSERT OR UPDATE OF minutos_antes, evento_id, tarea_id ON recordatorios_calendario
    FOR EACH ROW EXECUTE FUNCTION calcular_aviso_de_recordatorio();

CREATE FUNCTION mover_recordatorios_de_evento() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE recordatorios_calendario
       SET avisar_en = NEW.inicia_en - make_interval(mins => minutos_antes),
           descartado_en = CASE WHEN NEW.inicia_en > OLD.inicia_en THEN NULL ELSE descartado_en END
     WHERE evento_id = NEW.id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER eventos_calendario_mueve_recordatorios
    AFTER UPDATE OF inicia_en ON eventos_calendario
    FOR EACH ROW WHEN (OLD.inicia_en IS DISTINCT FROM NEW.inicia_en)
    EXECUTE FUNCTION mover_recordatorios_de_evento();

CREATE FUNCTION mover_recordatorios_de_tarea() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE recordatorios_calendario
       SET avisar_en = NEW.fecha_entrega - make_interval(mins => minutos_antes),
           descartado_en = CASE WHEN NEW.fecha_entrega > OLD.fecha_entrega THEN NULL ELSE descartado_en END
     WHERE tarea_id = NEW.id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER tareas_mueve_recordatorios
    AFTER UPDATE OF fecha_entrega ON tareas
    FOR EACH ROW WHEN (OLD.fecha_entrega IS DISTINCT FROM NEW.fecha_entrega)
    EXECUTE FUNCTION mover_recordatorios_de_tarea();

CREATE FUNCTION tocar_evento_calendario() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    NEW.actualizado_en := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER eventos_calendario_actualizado_en
    BEFORE UPDATE ON eventos_calendario
    FOR EACH ROW EXECUTE FUNCTION tocar_evento_calendario();

REVOKE EXECUTE ON FUNCTION calcular_aviso_de_recordatorio(), mover_recordatorios_de_evento(),
    mover_recordatorios_de_tarea(), tocar_evento_calendario() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'esoe_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON eventos_calendario, recordatorios_calendario TO esoe_app;
    GRANT EXECUTE ON FUNCTION calcular_aviso_de_recordatorio(), mover_recordatorios_de_evento(),
        mover_recordatorios_de_tarea(), tocar_evento_calendario() TO esoe_app;
  END IF;
END
$$;
