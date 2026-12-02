CREATE TYPE nivel_academico AS ENUM ('PREGRADO', 'ESPECIALIZACION', 'MAESTRIA', 'DIPLOMADO');
CREATE TYPE modalidad_plan AS ENUM ('PRESENCIAL', 'VIRTUAL', 'HIBRIDA');

CREATE TABLE planeaciones (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    clase_id UUID NOT NULL UNIQUE,
    nivel nivel_academico NOT NULL DEFAULT 'PREGRADO',
    modalidad modalidad_plan NOT NULL DEFAULT 'PRESENCIAL',
    total_horas INTEGER NOT NULL DEFAULT 1 CHECK (total_horas >= 1 AND total_horas <= 2000),
    creditos INTEGER NOT NULL DEFAULT 0 CHECK (creditos >= 0 AND creditos <= 60),
    proposito TEXT,
    competencias TEXT,
    resultados_aprendizaje TEXT,
    metodologia TEXT,
    politica_evaluacion TEXT,
    bibliografia_basica TEXT,
    bibliografia_complementaria TEXT,
    publicada BOOLEAN NOT NULL DEFAULT FALSE,
    creada_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actualizada_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT planeaciones_id_institucion_key UNIQUE (id, institucion_id),
    CONSTRAINT planeaciones_clase_id_fkey FOREIGN KEY (clase_id, institucion_id)
        REFERENCES clases (id, institucion_id) ON DELETE CASCADE
);

CREATE TABLE planeacion_sesiones (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    planeacion_id UUID NOT NULL,
    orden INTEGER NOT NULL CHECK (orden >= 1 AND orden <= 200),
    semana INTEGER NOT NULL CHECK (semana >= 1 AND semana <= 80),
    tema VARCHAR(200) NOT NULL,
    resultado_esperado TEXT,
    horas INTEGER NOT NULL DEFAULT 1 CHECK (horas >= 1 AND horas <= 40),
    actividades TEXT,
    evaluacion VARCHAR(200),
    ponderacion NUMERIC(5,2) CHECK (ponderacion IS NULL OR (ponderacion >= 0 AND ponderacion <= 100)),
    creada_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT planeacion_sesiones_id_institucion_key UNIQUE (id, institucion_id),
    CONSTRAINT planeacion_sesiones_orden_key UNIQUE (planeacion_id, orden),
    CONSTRAINT planeacion_sesiones_planeacion_id_fkey FOREIGN KEY (planeacion_id, institucion_id)
        REFERENCES planeaciones (id, institucion_id) ON DELETE CASCADE
);

CREATE INDEX planeacion_sesiones_planeacion_idx ON planeacion_sesiones (planeacion_id, orden);

CREATE FUNCTION tocar_planeacion() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    NEW.actualizada_en := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER planeaciones_actualizada_en
    BEFORE UPDATE ON planeaciones
    FOR EACH ROW EXECUTE FUNCTION tocar_planeacion();

CREATE FUNCTION exigir_ponderacion_total() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    suma NUMERIC(6,2);
BEGIN
    SELECT COALESCE(SUM(ponderacion), 0) INTO suma
      FROM planeacion_sesiones
     WHERE planeacion_id = NEW.planeacion_id
       AND id <> NEW.id;
    IF suma + COALESCE(NEW.ponderacion, 0) > 100 THEN
        RAISE EXCEPTION 'La ponderacion total de la planeacion no puede superar 100 por ciento.'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER planeacion_sesiones_ponderacion_total
    BEFORE INSERT OR UPDATE OF ponderacion, planeacion_id ON planeacion_sesiones
    FOR EACH ROW EXECUTE FUNCTION exigir_ponderacion_total();
