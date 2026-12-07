'use strict';

const express = require('express');
const { esUuid } = require('../permisos');
const { conTope, avisarSiTopa } = require('../tope-de-listado');

const NOTA_MINIMA = 70;
const LIMITE_CUADRO = 2000;
const NIVELES = Object.freeze([
  [90, 'EXCELENCIA'],
  [80, 'DISTINCION'],
  [NOTA_MINIMA, 'SATISFACTORIO'],
  [0, 'EN_RIESGO']
]);

const privado = (res) => res.set('Cache-Control', 'no-store');
const redondear = (n) => Math.round(n * 100) / 100;

function nivelDe(indice) {
  if (indice === null) return null;
  return NIVELES.find(([minimo]) => indice >= minimo)[1];
}

function resumir(clases) {
  const uv = clases.reduce((s, c) => s + c.unidades_valorativas, 0);
  const ponderado = clases.reduce((s, c) => s + c.nota_final * c.unidades_valorativas, 0);
  const aprobadas = clases.filter((c) => c.nota_final >= NOTA_MINIMA);
  const indice = uv ? redondear(ponderado / uv) : null;
  return {
    indice,
    nivel: nivelDe(indice),
    clases: clases.length,
    aprobadas: aprobadas.length,
    reprobadas: clases.length - aprobadas.length,
    uv_cursadas: uv,
    uv_aprobadas: aprobadas.reduce((s, c) => s + c.unidades_valorativas, 0)
  };
}

function indiceDelEstudiante(filas, hoy = new Date()) {
  const porPeriodo = new Map();
  for (const f of filas) {
    if (!porPeriodo.has(f.periodo_id)) {
      porPeriodo.set(f.periodo_id, {
        periodo_id: f.periodo_id, codigo: f.periodo_codigo, nombre: f.periodo_nombre,
        fecha_inicio: f.fecha_inicio, fecha_fin: f.fecha_fin, filas: []
      });
    }
    porPeriodo.get(f.periodo_id).filas.push(f);
  }
  const periodos = [...porPeriodo.values()]
    .sort((a, b) => String(a.fecha_inicio).localeCompare(String(b.fecha_inicio)) || String(a.codigo).localeCompare(String(b.codigo)));
  let acumuladas = [];
  const detalle = periodos.map((p) => {
    acumuladas = acumuladas.concat(p.filas);
    const clases = p.filas.map((f) => ({
      clase_id: f.clase_id, codigo_clase: f.codigo_clase, materia_codigo: f.materia_codigo, materia_nombre: f.materia_nombre,
      unidades_valorativas: f.unidades_valorativas, nota_final: f.nota_final, aprobado: f.nota_final >= NOTA_MINIMA
    })).sort((a, b) => a.materia_nombre.localeCompare(b.materia_nombre, 'es'));
    return {
      periodo_id: p.periodo_id, codigo: p.codigo, nombre: p.nombre, fecha_inicio: p.fecha_inicio, fecha_fin: p.fecha_fin,
      en_curso: new Date(`${p.fecha_fin}T23:59:59`) >= hoy,
      ...resumir(p.filas),
      indice_acumulado: resumir(acumuladas).indice,
      detalle: clases
    };
  });
  return { global: { ...resumir(filas), en_curso: detalle.some((p) => p.en_curso) }, periodos: detalle };
}

const NOTAS_DEL_ESTUDIANTE = `
  SELECT g.estudiante_id, c.id AS clase_id, c.codigo_clase, m.codigo AS materia_codigo, m.nombre AS materia_nombre,
         m.unidades_valorativas, g.nota_final::float AS nota_final,
         p.id AS periodo_id, p.codigo AS periodo_codigo, p.nombre AS periodo_nombre,
         to_char(p.fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio, to_char(p.fecha_fin, 'YYYY-MM-DD') AS fecha_fin
    FROM calificaciones g
    JOIN clases c ON c.id = g.clase_id
    JOIN materias m ON m.id = c.materia_id
    JOIN periodos_lectivos p ON p.id = c.periodo_id`;

function crearRutasDeIndice({ auth, db, permisos, registro }) {
  const rutas = express.Router();
  if (!db) return rutas;

  const { resolverVinculo, exigirEstudiantePropio } = permisos;
  const conSesion = [auth.exigirSesion, resolverVinculo];

  rutas.get('/estudiantes/:id/indice', ...conSesion, exigirEstudiantePropio('id'), async (req, res, next) => {
    try {
      const { rows: [estudiante] } = await db.consultar(
        `SELECT e.id, e.codigo_alumno, e.nombres, e.apellidos, e.estado, pr.codigo AS promocion_codigo, pr.nombre AS promocion_nombre
           FROM estudiantes e JOIN promociones pr ON pr.id = e.promocion_id WHERE e.id = $1`, [req.params.id]);
      const { rows } = await db.consultar(
        `${NOTAS_DEL_ESTUDIANTE} WHERE g.estudiante_id = $1 AND c.institucion_id = $2`, [req.params.id, req.vinculo.institucionId]);
      privado(res).json({ estudiante, nota_minima: NOTA_MINIMA, ...indiceDelEstudiante(rows) });
    } catch (error) {
      next(error);
    }
  });

  rutas.get('/indices', ...conSesion, async (req, res, next) => {
    const { rol } = req.identidad;
    if (rol === 'ESTUDIANTE') return res.status(403).json({ error: 'El cuadro de indices es para docentes y administracion.', codigo: 'NO_ES_SUYO' });
    const { promocion_id: promocionId, periodo_id: periodoId } = req.query;
    const campos = {};
    if (promocionId !== undefined && !esUuid(promocionId)) campos.promocion_id = 'Debe ser un identificador valido.';
    if (periodoId !== undefined && !esUuid(periodoId)) campos.periodo_id = 'Debe ser un identificador valido.';
    if (Object.keys(campos).length) return res.status(422).json({ error: 'Hay datos que corregir.', campos });
    try {
      const parametros = [req.vinculo.institucionId];
      const filtros = ['e.institucion_id = $1', "e.estado <> 'BAJA'"];
      if (promocionId) {
        parametros.push(promocionId);
        filtros.push(`e.promocion_id = $${parametros.length}`);
      }
      if (rol === 'CATEDRATICO') {
        parametros.push(req.vinculo.referenciaId);
        filtros.push(`EXISTS (SELECT 1 FROM clases cc WHERE cc.promocion_id = e.promocion_id AND cc.catedratico_id = $${parametros.length} AND cc.activa)`);
      }
      const { rows: estudiantes } = await db.consultar(conTope(
        `SELECT e.id, e.codigo_alumno, e.nombres, e.apellidos, pr.codigo AS promocion_codigo
           FROM estudiantes e JOIN promociones pr ON pr.id = e.promocion_id
          WHERE ${filtros.join(' AND ')}
          ORDER BY e.apellidos, e.nombres`, LIMITE_CUADRO), parametros);
      avisarSiTopa(req.registro || registro, estudiantes, 'cuadro_de_indices', LIMITE_CUADRO);
      const { rows: notas } = estudiantes.length ? await db.consultar(
        `${NOTAS_DEL_ESTUDIANTE} WHERE g.estudiante_id = ANY($1::uuid[]) AND c.institucion_id = $2`,
        [estudiantes.map((e) => e.id), req.vinculo.institucionId]) : { rows: [] };
      const porEstudiante = new Map(estudiantes.map((e) => [e.id, []]));
      notas.forEach((n) => porEstudiante.get(n.estudiante_id).push(n));
      const filas = estudiantes.map((e) => {
        const todas = porEstudiante.get(e.id);
        const delPeriodo = periodoId ? todas.filter((n) => n.periodo_id === periodoId) : null;
        const global = resumir(todas);
        return { estudiante: e, global, periodo: delPeriodo ? resumir(delPeriodo) : null };
      });
      const criterio = (f) => (periodoId ? f.periodo.indice : f.global.indice);
      const conIndice = filas.filter((f) => criterio(f) !== null)
        .sort((a, b) => criterio(b) - criterio(a) || b.global.uv_aprobadas - a.global.uv_aprobadas);
      let posicion = 0;
      let anterior = null;
      conIndice.forEach((f, i) => {
        if (criterio(f) !== anterior) posicion = i + 1;
        anterior = criterio(f);
        f.posicion = posicion;
      });
      const sinIndice = filas.filter((f) => criterio(f) === null).map((f) => ({ ...f, posicion: null }));
      const valores = conIndice.map(criterio);
      privado(res).json({
        nota_minima: NOTA_MINIMA,
        resumen: {
          estudiantes: filas.length,
          con_indice: valores.length,
          promedio: valores.length ? redondear(valores.reduce((s, v) => s + v, 0) / valores.length) : null,
          en_riesgo: valores.filter((v) => v < NOTA_MINIMA).length,
          excelencia: valores.filter((v) => v >= 90).length
        },
        indices: [...conIndice, ...sinIndice]
      });
    } catch (error) {
      next(error);
    }
  });

  return rutas;
}

module.exports = { crearRutasDeIndice, indiceDelEstudiante, resumir, nivelDe, NOTA_MINIMA };
