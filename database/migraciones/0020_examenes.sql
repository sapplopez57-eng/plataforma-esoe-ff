CREATE TYPE destino_examen AS ENUM ('NINGUNO', 'PARCIAL_1', 'PARCIAL_2', 'PARCIAL_3', 'ACUMULATIVO');
CREATE TYPE tipo_pregunta AS ENUM ('OPCION_MULTIPLE', 'VERDADERO_FALSO', 'RESPUESTA_CORTA', 'DESARROLLO');
CREATE TYPE estado_intento AS ENUM ('EN_CURSO', 'ENTREGADO', 'CALIFICADO');

CREATE TABLE examenes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    clase_id UUID NOT NULL,
    creado_por UUID NOT NULL REFERENCES usuarios(id),
    titulo VARCHAR(150) NOT NULL CHECK (length(btrim(titulo)) > 0),
    instrucciones TEXT CHECK (instrucciones IS NULL OR length(instrucciones) <= 4000),
    disponible_desde TIMESTAMPTZ NOT NULL,
    disponible_hasta TIMESTAMPTZ NOT NULL,
    duracion_minutos INTEGER NOT NULL CHECK (duracion_minutos >= 1 AND duracion_minutos <= 600),
    intentos_permitidos INTEGER NOT NULL DEFAULT 1 CHECK (intentos_permitidos >= 1 AND intentos_permitidos <= 5),
    mezclar_preguntas BOOLEAN NOT NULL DEFAULT FALSE,
    mostrar_resultados BOOLEAN NOT NULL DEFAULT TRUE,
    destino destino_examen NOT NULL DEFAULT 'NINGUNO',
    publicado BOOLEAN NOT NULL DEFAULT FALSE,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT examenes_id_institucion_key UNIQUE (id, institucion_id),
    CONSTRAINT examenes_clase_id_fkey FOREIGN KEY (clase_id, institucion_id)
        REFERENCES clases (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT examenes_ventana CHECK (disponible_hasta > disponible_desde)
);

CREATE INDEX examenes_por_clase ON examenes (clase_id, disponible_desde);
CREATE INDEX examenes_por_fecha ON examenes (institucion_id, disponible_desde);
CREATE UNIQUE INDEX examenes_un_destino_por_clase ON examenes (clase_id, destino) WHERE destino <> 'NINGUNO';

CREATE TABLE preguntas_examen (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    examen_id UUID NOT NULL,
    orden INTEGER NOT NULL CHECK (orden >= 1 AND orden <= 200),
    tipo tipo_pregunta NOT NULL,
    enunciado TEXT NOT NULL CHECK (length(btrim(enunciado)) > 0 AND length(enunciado) <= 2000),
    opciones JSONB,
    respuesta_correcta JSONB,
    puntos NUMERIC(5,2) NOT NULL DEFAULT 1 CHECK (puntos > 0 AND puntos <= 100),
    CONSTRAINT preguntas_examen_id_institucion_key UNIQUE (id, institucion_id),
    CONSTRAINT preguntas_examen_orden_key UNIQUE (examen_id, orden),
    CONSTRAINT preguntas_examen_examen_id_fkey FOREIGN KEY (examen_id, institucion_id)
        REFERENCES examenes (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT preguntas_examen_forma CHECK (CASE tipo
        WHEN 'OPCION_MULTIPLE' THEN CASE
            WHEN jsonb_typeof(opciones) = 'array' AND jsonb_typeof(respuesta_correcta) = 'number' THEN
                jsonb_array_length(opciones) BETWEEN 2 AND 8
                AND (respuesta_correcta)::numeric = trunc((respuesta_correcta)::numeric)
                AND (respuesta_correcta)::numeric >= 0
                AND (respuesta_correcta)::numeric < jsonb_array_length(opciones)
            ELSE FALSE END
        WHEN 'VERDADERO_FALSO' THEN opciones IS NULL AND COALESCE(jsonb_typeof(respuesta_correcta) = 'boolean', FALSE)
        WHEN 'RESPUESTA_CORTA' THEN opciones IS NULL AND CASE
            WHEN jsonb_typeof(respuesta_correcta) = 'array' THEN jsonb_array_length(respuesta_correcta) BETWEEN 1 AND 10
            ELSE FALSE END
        ELSE opciones IS NULL AND respuesta_correcta IS NULL
    END)
);

CREATE TABLE intentos_examen (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    examen_id UUID NOT NULL,
    estudiante_id UUID NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
    numero INTEGER NOT NULL CHECK (numero >= 1 AND numero <= 5),
    estado estado_intento NOT NULL DEFAULT 'EN_CURSO',
    orden_preguntas UUID[] NOT NULL,
    iniciado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    vence_en TIMESTAMPTZ NOT NULL,
    entregado_en TIMESTAMPTZ,
    puntaje NUMERIC(6,2),
    puntaje_maximo NUMERIC(6,2),
    nota NUMERIC(5,2) CHECK (nota IS NULL OR (nota >= 0 AND nota <= 100)),
    CONSTRAINT intentos_examen_id_institucion_key UNIQUE (id, institucion_id),
    CONSTRAINT intentos_examen_numero_key UNIQUE (examen_id, estudiante_id, numero),
    CONSTRAINT intentos_examen_examen_id_fkey FOREIGN KEY (examen_id, institucion_id)
        REFERENCES examenes (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT intentos_examen_entrega CHECK ((estado = 'EN_CURSO') = (entregado_en IS NULL)),
    CONSTRAINT intentos_examen_calificado CHECK ((estado = 'CALIFICADO') = (nota IS NOT NULL)),
    CONSTRAINT intentos_examen_plazo CHECK (vence_en > iniciado_en)
);

CREATE UNIQUE INDEX intentos_examen_uno_en_curso ON intentos_examen (examen_id, estudiante_id) WHERE estado = 'EN_CURSO';
CREATE INDEX intentos_examen_por_estudiante ON intentos_examen (estudiante_id, examen_id);

CREATE TABLE respuestas_examen (
    intento_id UUID NOT NULL,
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    pregunta_id UUID NOT NULL,
    respuesta JSONB,
    correcta BOOLEAN,
    puntos_obtenidos NUMERIC(5,2) CHECK (puntos_obtenidos IS NULL OR puntos_obtenidos >= 0),
    comentario TEXT CHECK (comentario IS NULL OR length(comentario) <= 2000),
    respondida_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (intento_id, pregunta_id),
    CONSTRAINT respuestas_examen_intento_id_fkey FOREIGN KEY (intento_id, institucion_id)
        REFERENCES intentos_examen (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT respuestas_examen_pregunta_id_fkey FOREIGN KEY (pregunta_id, institucion_id)
        REFERENCES preguntas_examen (id, institucion_id) ON DELETE CASCADE
);

CREATE FUNCTION exigir_examen_sin_intentos() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    examen UUID;
BEGIN
    examen := CASE WHEN TG_OP = 'DELETE' THEN OLD.examen_id ELSE NEW.examen_id END;
    IF EXISTS (SELECT 1 FROM intentos_examen WHERE examen_id = examen) THEN
        RAISE EXCEPTION 'Las preguntas no cambian cuando el examen ya tiene intentos.'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER preguntas_examen_bloqueadas
    BEFORE INSERT OR UPDATE OR DELETE ON preguntas_examen
    FOR EACH ROW
    WHEN (pg_trigger_depth() = 0)
    EXECUTE FUNCTION exigir_examen_sin_intentos();

CREATE FUNCTION tocar_examen() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    NEW.actualizado_en := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER examenes_actualizado_en
    BEFORE UPDATE ON examenes
    FOR EACH ROW EXECUTE FUNCTION tocar_examen();

ALTER TABLE recordatorios_calendario
    ADD COLUMN examen_id UUID,
    ADD CONSTRAINT recordatorios_calendario_examen_id_fkey FOREIGN KEY (examen_id, institucion_id)
        REFERENCES examenes (id, institucion_id) ON DELETE CASCADE,
    DROP CONSTRAINT recordatorios_calendario_un_origen,
    ADD CONSTRAINT recordatorios_calendario_un_origen CHECK (num_nonnulls(evento_id, tarea_id, examen_id) = 1);

CREATE UNIQUE INDEX recordatorios_calendario_examen_unico ON recordatorios_calendario (usuario_id, examen_id, minutos_antes)
    WHERE examen_id IS NOT NULL;

CREATE OR REPLACE FUNCTION calcular_aviso_de_recordatorio() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    momento TIMESTAMPTZ;
BEGIN
    IF NEW.evento_id IS NOT NULL THEN
        SELECT inicia_en INTO momento FROM eventos_calendario WHERE id = NEW.evento_id;
    ELSIF NEW.tarea_id IS NOT NULL THEN
        SELECT fecha_entrega INTO momento FROM tareas WHERE id = NEW.tarea_id;
    ELSE
        SELECT disponible_desde INTO momento FROM examenes WHERE id = NEW.examen_id;
    END IF;
    IF momento IS NULL THEN
        RAISE EXCEPTION 'El recordatorio debe apuntar a un evento, una tarea o un examen existente.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    NEW.avisar_en := momento - make_interval(mins => NEW.minutos_antes);
    RETURN NEW;
END;
$$;

DROP TRIGGER recordatorios_calendario_aviso ON recordatorios_calendario;
CREATE TRIGGER recordatorios_calendario_aviso
    BEFORE INSERT OR UPDATE OF minutos_antes, evento_id, tarea_id, examen_id ON recordatorios_calendario
    FOR EACH ROW EXECUTE FUNCTION calcular_aviso_de_recordatorio();

CREATE FUNCTION mover_recordatorios_de_examen() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE recordatorios_calendario
       SET avisar_en = NEW.disponible_desde - make_interval(mins => minutos_antes),
           descartado_en = CASE WHEN NEW.disponible_desde > OLD.disponible_desde THEN NULL ELSE descartado_en END
     WHERE examen_id = NEW.id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER examenes_mueve_recordatorios
    AFTER UPDATE OF disponible_desde ON examenes
    FOR EACH ROW WHEN (OLD.disponible_desde IS DISTINCT FROM NEW.disponible_desde)
    EXECUTE FUNCTION mover_recordatorios_de_examen();

REVOKE EXECUTE ON FUNCTION exigir_examen_sin_intentos(), tocar_examen(), mover_recordatorios_de_examen(),
    calcular_aviso_de_recordatorio() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'esoe_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON examenes, preguntas_examen, respuestas_examen TO esoe_app;
    GRANT SELECT, INSERT, UPDATE ON intentos_examen TO esoe_app;
    GRANT EXECUTE ON FUNCTION exigir_examen_sin_intentos(), tocar_examen(), mover_recordatorios_de_examen(),
        calcular_aviso_de_recordatorio() TO esoe_app;
  END IF;
END
$$;
