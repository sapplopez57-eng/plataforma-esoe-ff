'use strict';

const express = require('express');
const { reglas, validarConEsquema } = require('./validacion');
const { esUuid } = require('../permisos');
const { conTope, avisarSiTopa } = require('../tope-de-listado');

const NIVELES = ['PREGRADO', 'ESPECIALIZACION', 'MAESTRIA', 'DIPLOMADO'];
const MODALIDADES = ['PRESENCIAL', 'VIRTUAL', 'HIBRIDA'];

const LECTURA_PLANEACION = `id, clase_id, nivel, modalidad, total_horas, creditos, proposito,
  competencias, resultados_aprendizaje, metodologia, politica_evaluacion,
  bibliografia_basica, bibliografia_complementaria, publicada, creada_en, actualizada_en`;
const LECTURA_SESION = `id, planeacion_id, orden, semana, tema, resultado_esperado, horas,
  actividades, evaluacion, ponderacion`;

const COLUMNAS = {
  planeacion: ['nivel', 'modalidad', 'total_horas', 'creditos', 'proposito', 'competencias',
    'resultados_aprendizaje', 'metodologia', 'politica_evaluacion',
    'bibliografia_basica', 'bibliografia_complementaria', 'publicada'],
  sesion: ['orden', 'semana', 'tema', 'resultado_esperado', 'horas', 'actividades', 'evaluacion', 'ponderacion']
};

const largo = (max, { obligatorio = false } = {}) => reglas.texto(max, { obligatorio });

const ponderacion = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'Debe ser un numero.';
  if (v < 0 || v > 100) return 'Debe estar entre 0 y 100.';
  if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-9) return 'Admite hasta dos decimales.';
  return null;
};

const ESQUEMAS = {
  planeacion: {
    campos: {
      nivel: reglas.opcion(NIVELES), modalidad: reglas.opcion(MODALIDADES),
      total_horas: reglas.entero(1, 2000), creditos: reglas.entero(0, 60),
      proposito: largo(4000), competencias: largo(4000), resultados_aprendizaje: largo(4000),
      metodologia: largo(4000), politica_evaluacion: largo(4000),
      bibliografia_basica: largo(4000), bibliografia_complementaria: largo(4000),
      publicada: reglas.booleano
    },
    obligatorios: ['nivel', 'modalidad', 'total_horas'],
    cruzadas: () => {}
  },
  sesion: {
    campos: {
      orden: reglas.entero(1, 200), semana: reglas.entero(1, 80), tema: reglas.texto(200),
      resultado_esperado: largo(2000), horas: reglas.entero(1, 40),
      actividades: largo(2000), evaluacion: largo(200), ponderacion
    },
    obligatorios: ['orden', 'semana', 'tema'],
    cruzadas: () => {}
  }
};

const SIN_PERMISO = 'No tiene permiso para consultar este recurso.';
const NO_EXISTE = { planeacion: 'La planeacion no existe.', sesion: 'Sesion no encontrada.' };
const privado = (res) => res.set('Cache-Control', 'no-store');

function validar(tipo, cuerpo, opciones) {
  return validarConEsquema(ESQUEMAS[tipo], cuerpo, opciones);
}

function rechazar(res, campos) {
  return res.status(422).json({ error: 'Hay datos que corregir.', campos });
}

function columnasPresentes(tipo, datos) {
  return COLUMNAS[tipo].filter((c) => Object.prototype.hasOwnProperty.call(datos, c));
}

function traducirError(error) {
  const restriccion = String(error?.constraint || '');
  if (error?.code === '23505' && restriccion === 'planeacion_sesiones_orden_key') {
    return [409, { error: 'Ese numero de sesion ya esta ocupado.', campos: { orden: 'Ya esta ocupado.' } }];
  }
  if (error?.code === '23514' && /ponderacion total/i.test(String(error.message))) {
    return [422, { error: 'La ponderacion total no puede superar 100 por ciento.', campos: { ponderacion: 'Supera el 100 por ciento.' } }];
  }
  return null;
}

function crearRutasDePlaneacion({ auth, db, permisos }) {
  const rutas = express.Router();
  if (!db) return rutas;

  const { resolverVinculo, exigirClasePropia, exigirClaseVisible, imparteLaClase } = permisos;
  const conSesion = [auth.exigirSesion, resolverVinculo];
  const sobreLaClase = [...conSesion, exigirClasePropia('id')];
  const viendoLaClase = [...conSesion, exigirClaseVisible('id')];
  const soloLectura = (req) => req.identidad.rol === 'ESTUDIANTE';

  const DUENO = `SELECT p.institucion_id, p.clase_id
                   FROM planeacion_sesiones s JOIN planeaciones p ON p.id = s.planeacion_id
                  WHERE s.id = $1`;

  function exigirSesion2() {
    return async function guardianDeSesion(req, res, next) {
      try {
        const id = req.params.id;
        if (!esUuid(id)) return res.status(404).json({ error: NO_EXISTE.sesion });
        const { rows: [fila] } = await db.consultar(DUENO, [id]);
        if (!fila || fila.institucion_id !== req.vinculo.institucionId) {
          return res.status(404).json({ error: NO_EXISTE.sesion });
        }
        const { rol } = req.identidad;
        if (rol === 'ADMIN'
          || (rol === 'CATEDRATICO' && await imparteLaClase(req.vinculo.referenciaId, fila.clase_id))) {
          return next();
        }
        res.status(403).json({ error: SIN_PERMISO, codigo: 'NO_ES_SUYO' });
      } catch (error) {
        next(error);
      }
    };
  }

  async function planeacionDeLaClase(claseId) {
    const { rows } = await db.consultar(
      `SELECT ${LECTURA_PLANEACION} FROM planeaciones WHERE clase_id = $1`, [claseId]);
    return rows[0] || null;
  }

  rutas.get('/clases/:id/planeacion', ...viendoLaClase, async (req, res, next) => {
    try {
      const planeacion = await planeacionDeLaClase(req.params.id);
      if (!planeacion) return res.status(404).json({ error: NO_EXISTE.planeacion });
      if (soloLectura(req) && !planeacion.publicada) return res.status(404).json({ error: NO_EXISTE.planeacion });
      const { rows: sesiones } = await db.consultar(
        conTope(`SELECT ${LECTURA_SESION} FROM planeacion_sesiones WHERE planeacion_id = $1 ORDER BY orden`),
        [planeacion.id]);
      avisarSiTopa(req.registro, sesiones, 'sesiones de planeacion');
      privado(res).json({ planeacion, sesiones });
    } catch (error) {
      next(error);
    }
  });

  rutas.put('/clases/:id/planeacion', ...sobreLaClase, async (req, res, next) => {
    const { datos, campos } = validar('planeacion', req.body);
    if (Object.keys(campos).length) return rechazar(res, campos);
    const nombres = columnasPresentes('planeacion', datos);
    try {
      const { rows } = await db.consultar(
        `INSERT INTO planeaciones (institucion_id, clase_id, ${nombres.join(', ')})
         VALUES ($1, $2, ${nombres.map((_, i) => `$${i + 3}`).join(', ')})
         ON CONFLICT (clase_id) DO UPDATE
            SET ${nombres.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}
         RETURNING ${LECTURA_PLANEACION}, (xmax = 0) AS nuevo`,
        [req.vinculo.institucionId, req.params.id, ...nombres.map((c) => datos[c])]);
      const { nuevo, ...planeacion } = rows[0];
      privado(res).status(nuevo ? 201 : 200).json({ planeacion });
    } catch (error) {
      const traducido = traducirError(error);
      if (traducido) return res.status(traducido[0]).json(traducido[1]);
      next(error);
    }
  });

  rutas.delete('/clases/:id/planeacion', ...sobreLaClase, async (req, res, next) => {
    try {
      const { rowCount } = await db.consultar('DELETE FROM planeaciones WHERE clase_id = $1 AND institucion_id = $2',
        [req.params.id, req.vinculo.institucionId]);
      if (!rowCount) return res.status(404).json({ error: NO_EXISTE.planeacion });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/clases/:id/planeacion/sesiones', ...sobreLaClase, async (req, res, next) => {
    const { datos, campos } = validar('sesion', req.body);
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      const planeacion = await planeacionDeLaClase(req.params.id);
      if (!planeacion) return res.status(404).json({ error: NO_EXISTE.planeacion });
      const nombres = columnasPresentes('sesion', datos);
      const { rows } = await db.consultar(
        `INSERT INTO planeacion_sesiones (institucion_id, planeacion_id, ${nombres.join(', ')})
         VALUES ($1, $2, ${nombres.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING ${LECTURA_SESION}`,
        [req.vinculo.institucionId, planeacion.id, ...nombres.map((c) => datos[c])]);
      privado(res).status(201).json({ sesion: rows[0] });
    } catch (error) {
      const traducido = traducirError(error);
      if (traducido) return res.status(traducido[0]).json(traducido[1]);
      next(error);
    }
  });

  rutas.put('/planeacion-sesiones/:id', ...conSesion, exigirSesion2(), async (req, res, next) => {
    const { datos, campos } = validar('sesion', req.body, { parcial: true });
    if (Object.keys(campos).length) return rechazar(res, campos);
    const nombres = columnasPresentes('sesion', datos);
    if (!nombres.length) return rechazar(res, { _cuerpo: 'No hay nada que cambiar.' });
    try {
      const { rows } = await db.consultar(
        `UPDATE planeacion_sesiones SET ${nombres.map((c, i) => `${c} = $${i + 2}`).join(', ')}
          WHERE id = $1 RETURNING ${LECTURA_SESION}`,
        [req.params.id, ...nombres.map((c) => datos[c])]);
      privado(res).json({ sesion: rows[0] });
    } catch (error) {
      const traducido = traducirError(error);
      if (traducido) return res.status(traducido[0]).json(traducido[1]);
      next(error);
    }
  });

  rutas.delete('/planeacion-sesiones/:id', ...conSesion, exigirSesion2(), async (req, res, next) => {
    try {
      await db.consultar('DELETE FROM planeacion_sesiones WHERE id = $1', [req.params.id]);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return rutas;
}

module.exports = { crearRutasDePlaneacion };
