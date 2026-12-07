'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { esUuid } = require('../permisos');
const { crearActorAuditado } = require('../actor-auditado');
const { conTope } = require('../tope-de-listado');

const DESTINOS = Object.freeze(['NINGUNO', 'PARCIAL_1', 'PARCIAL_2', 'PARCIAL_3', 'ACUMULATIVO']);
const TIPOS_PREGUNTA = Object.freeze(['OPCION_MULTIPLE', 'VERDADERO_FALSO', 'RESPUESTA_CORTA', 'DESARROLLO']);
const COLUMNA_DE_DESTINO = Object.freeze({ PARCIAL_1: 'parcial_1', PARCIAL_2: 'parcial_2', PARCIAL_3: 'parcial_3', ACUMULATIVO: 'acumulativo' });
const ISO_CON_ZONA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const GRACIA_MS = 30000;
const LIMITE = 500;

const NO_EXISTE = { examen: 'Examen no encontrado.', pregunta: 'Pregunta no encontrada.', intento: 'Intento no encontrado.' };
const privado = (res) => res.set('Cache-Control', 'no-store');
const rechazar = (res, campos) => res.status(422).json({ error: 'Hay datos que corregir.', campos });
const presente = (c, k) => Object.prototype.hasOwnProperty.call(c, k);
const objeto = (c) => (c && typeof c === 'object' && !Array.isArray(c) ? c : {});

function instante(valor) {
  if (typeof valor !== 'string' || !ISO_CON_ZONA.test(valor)) return null;
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

function texto(valor, maximo, { obligatorio }) {
  if (valor === undefined || valor === null || valor === '') return obligatorio ? { error: 'Es obligatorio.' } : { valor: null };
  if (typeof valor !== 'string') return { error: 'Debe ser texto.' };
  const limpio = valor.replace(/\r\n/g, '\n').trim();
  if (!limpio) return obligatorio ? { error: 'Es obligatorio.' } : { valor: null };
  if (limpio.length > maximo) return { error: `Admite hasta ${maximo} caracteres.` };
  return { valor: limpio };
}

function validarExamen(cuerpo, { parcial = false } = {}) {
  const c = objeto(cuerpo);
  const datos = {};
  const campos = {};
  const tomar = (k, fn) => {
    if (!parcial || presente(c, k)) {
      const r = fn(c[k]);
      if (r.error) campos[k] = r.error;
      else if (r.valor !== undefined) datos[k] = r.valor;
    }
  };
  tomar('titulo', (v) => texto(v, 150, { obligatorio: true }));
  if (presente(c, 'instrucciones')) tomar('instrucciones', (v) => texto(v, 4000, { obligatorio: false }));
  tomar('disponible_desde', (v) => (instante(v) ? { valor: instante(v) } : { error: 'Debe ser una fecha y hora ISO 8601 con zona.' }));
  tomar('disponible_hasta', (v) => (instante(v) ? { valor: instante(v) } : { error: 'Debe ser una fecha y hora ISO 8601 con zona.' }));
  tomar('duracion_minutos', (v) => (Number.isInteger(v) && v >= 1 && v <= 600 ? { valor: v } : { error: 'Debe ser un entero de 1 a 600 minutos.' }));
  const opcional = (k, fn, defecto) => {
    if (presente(c, k)) tomar(k, fn);
    else if (!parcial) datos[k] = defecto;
  };
  opcional('intentos_permitidos', (v) => (Number.isInteger(v) && v >= 1 && v <= 5 ? { valor: v } : { error: 'Debe ser un entero de 1 a 5.' }), 1);
  const booleano = (v) => (typeof v === 'boolean' ? { valor: v } : { error: 'Debe ser verdadero o falso.' });
  opcional('mezclar_preguntas', booleano, false);
  opcional('mostrar_resultados', booleano, true);
  opcional('publicado', booleano, false);
  opcional('destino', (v) => (DESTINOS.includes(v) ? { valor: v } : { error: `Valor no admitido. Use: ${DESTINOS.join(', ')}.` }), 'NINGUNO');
  if (datos.disponible_desde && datos.disponible_hasta && datos.disponible_hasta <= datos.disponible_desde) {
    campos.disponible_hasta = 'Debe ser posterior a la apertura.';
  }
  if (parcial && !Object.keys(datos).length && !Object.keys(campos).length) campos._cuerpo = 'No hay nada que cambiar.';
  return { datos, campos };
}

function validarPregunta(cuerpo) {
  const c = objeto(cuerpo);
  const datos = {};
  const campos = {};
  if (!Number.isInteger(c.orden) || c.orden < 1 || c.orden > 200) campos.orden = 'Debe ser un entero de 1 a 200.';
  else datos.orden = c.orden;
  if (!TIPOS_PREGUNTA.includes(c.tipo)) campos.tipo = `Valor no admitido. Use: ${TIPOS_PREGUNTA.join(', ')}.`;
  else datos.tipo = c.tipo;
  const enunciado = texto(c.enunciado, 2000, { obligatorio: true });
  if (enunciado.error) campos.enunciado = enunciado.error;
  else datos.enunciado = enunciado.valor;
  if (typeof c.puntos !== 'number' || !Number.isFinite(c.puntos) || c.puntos <= 0 || c.puntos > 100
    || Math.abs(c.puntos * 100 - Math.round(c.puntos * 100)) > 1e-9) {
    campos.puntos = 'Debe ser mayor que 0 y hasta 100, con dos decimales como maximo.';
  } else datos.puntos = c.puntos;
  datos.opciones = null;
  datos.respuesta_correcta = null;
  if (datos.tipo === 'OPCION_MULTIPLE') {
    const opciones = Array.isArray(c.opciones) ? c.opciones.map((o) => (typeof o === 'string' ? o.trim() : '')) : null;
    if (!opciones || opciones.length < 2 || opciones.length > 8 || opciones.some((o) => !o || o.length > 300)
      || new Set(opciones.map((o) => o.toLowerCase())).size !== opciones.length) {
      campos.opciones = 'Entre 2 y 8 opciones distintas, de hasta 300 caracteres.';
    } else datos.opciones = opciones;
    if (!Number.isInteger(c.respuesta_correcta) || c.respuesta_correcta < 0 || (opciones && c.respuesta_correcta >= opciones.length)) {
      campos.respuesta_correcta = 'Indique el numero de la opcion correcta, empezando en 0.';
    } else datos.respuesta_correcta = c.respuesta_correcta;
  } else if (datos.tipo === 'VERDADERO_FALSO') {
    if (typeof c.respuesta_correcta !== 'boolean') campos.respuesta_correcta = 'Debe ser verdadero o falso.';
    else datos.respuesta_correcta = c.respuesta_correcta;
  } else if (datos.tipo === 'RESPUESTA_CORTA') {
    const aceptadas = Array.isArray(c.respuesta_correcta)
      ? c.respuesta_correcta.map((r) => (typeof r === 'string' ? r.trim() : '')) : null;
    if (!aceptadas || !aceptadas.length || aceptadas.length > 10 || aceptadas.some((r) => !r || r.length > 200)) {
      campos.respuesta_correcta = 'Entre 1 y 10 respuestas aceptadas, de hasta 200 caracteres.';
    } else datos.respuesta_correcta = aceptadas;
  }
  if (datos.tipo && datos.tipo !== 'OPCION_MULTIPLE' && c.opciones !== undefined && c.opciones !== null) {
    campos.opciones = 'Solo las preguntas de opcion multiple llevan opciones.';
  }
  if (datos.tipo === 'DESARROLLO' && c.respuesta_correcta !== undefined && c.respuesta_correcta !== null) {
    campos.respuesta_correcta = 'Las preguntas de desarrollo se califican a mano.';
  }
  return { datos, campos };
}

function normalizar(valor) {
  return String(valor).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function validarRespuesta(pregunta, respuesta) {
  if (respuesta === null) return null;
  switch (pregunta.tipo) {
    case 'OPCION_MULTIPLE':
      return Number.isInteger(respuesta) && respuesta >= 0 && respuesta < pregunta.opciones.length ? null : 'Elija una de las opciones.';
    case 'VERDADERO_FALSO':
      return typeof respuesta === 'boolean' ? null : 'Responda verdadero o falso.';
    case 'RESPUESTA_CORTA':
      return typeof respuesta === 'string' && respuesta.length <= 500 ? null : 'Escriba hasta 500 caracteres.';
    default:
      return typeof respuesta === 'string' && respuesta.length <= 10000 ? null : 'Escriba hasta 10000 caracteres.';
  }
}

function calificarRespuesta(pregunta, respuesta) {
  const puntos = Number(pregunta.puntos);
  const vacia = respuesta === null || respuesta === undefined || (typeof respuesta === 'string' && !respuesta.trim());
  if (vacia) return { correcta: false, puntos: 0 };
  switch (pregunta.tipo) {
    case 'OPCION_MULTIPLE':
    case 'VERDADERO_FALSO': {
      const correcta = respuesta === pregunta.respuesta_correcta;
      return { correcta, puntos: correcta ? puntos : 0 };
    }
    case 'RESPUESTA_CORTA': {
      const correcta = pregunta.respuesta_correcta.some((r) => normalizar(r) === normalizar(respuesta));
      return { correcta, puntos: correcta ? puntos : 0 };
    }
    default:
      return null;
  }
}

function notaDe(puntaje, maximo) {
  if (!maximo) return 0;
  return Math.round((puntaje / maximo) * 10000) / 100;
}

function mezclar(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

function ventanaDe(examen, ahora = Date.now()) {
  if (ahora < new Date(examen.disponible_desde).getTime()) return 'PROXIMO';
  if (ahora > new Date(examen.disponible_hasta).getTime()) return 'CERRADO';
  return 'ABIERTO';
}

const LECTURA_EXAMEN = `x.id, x.clase_id, x.titulo, x.instrucciones, x.disponible_desde, x.disponible_hasta, x.duracion_minutos,
  x.intentos_permitidos, x.mezclar_preguntas, x.mostrar_resultados, x.destino, x.publicado, x.creado_en, x.actualizado_en,
  c.codigo_clase, m.nombre AS materia_nombre, c.catedratico_id, c.promocion_id, c.institucion_id,
  (SELECT count(*)::int FROM preguntas_examen p WHERE p.examen_id = x.id) AS num_preguntas,
  (SELECT COALESCE(sum(p.puntos), 0)::float FROM preguntas_examen p WHERE p.examen_id = x.id) AS puntaje_total,
  (SELECT count(*)::int FROM intentos_examen i WHERE i.examen_id = x.id) AS num_intentos`;
const DESDE_EXAMEN = `FROM examenes x JOIN clases c ON c.id = x.clase_id LEFT JOIN materias m ON m.id = c.materia_id`;
const LECTURA_PREGUNTA = 'id, examen_id, orden, tipo, enunciado, opciones, respuesta_correcta, puntos::float AS puntos';
const LECTURA_INTENTO = `id, examen_id, estudiante_id, numero, estado, orden_preguntas, iniciado_en, vence_en, entregado_en,
  puntaje::float AS puntaje, puntaje_maximo::float AS puntaje_maximo, nota::float AS nota`;

function publicoDelExamen(x) {
  const visible = { ...x };
  delete visible.catedratico_id;
  delete visible.promocion_id;
  delete visible.institucion_id;
  return { ...visible, ventana: ventanaDe(x) };
}

function crearRutasDeExamenes({ auth, db, permisos }) {
  const rutas = express.Router();
  if (!db) return rutas;

  const { resolverVinculo, exigirClasePropia, exigirClaseVisible, imparteLaClase, estudianteEnLaClase } = permisos;
  const conSesion = [auth.exigirSesion, resolverVinculo];
  const comoUsuario = crearActorAuditado(db);

  async function leerExamen(id, consultar = db.consultar.bind(db)) {
    const { rows } = await consultar(`SELECT ${LECTURA_EXAMEN} ${DESDE_EXAMEN} WHERE x.id = $1`, [id]);
    return rows[0] || null;
  }

  async function papelAnte(req, examen) {
    if (!examen || examen.institucion_id !== req.vinculo.institucionId) return null;
    const { rol } = req.identidad;
    if (rol === 'ADMIN') return 'GESTOR';
    if (rol === 'CATEDRATICO' && await imparteLaClase(req.vinculo.referenciaId, examen.clase_id)) return 'GESTOR';
    if (rol === 'ESTUDIANTE' && examen.publicado && await estudianteEnLaClase(req.vinculo.referenciaId, examen.clase_id)) return 'ESTUDIANTE';
    return null;
  }

  function exigirExamen({ gestor }) {
    return async function guardianDeExamen(req, res, next) {
      try {
        if (!esUuid(req.params.id)) return res.status(404).json({ error: NO_EXISTE.examen });
        const examen = await leerExamen(req.params.id);
        const papel = await papelAnte(req, examen);
        if (!papel) return res.status(404).json({ error: NO_EXISTE.examen });
        if (gestor && papel !== 'GESTOR') return res.status(403).json({ error: 'Solo el titular o la administracion gestionan el examen.', codigo: 'NO_ES_SUYO' });
        req.examen = examen;
        req.papel = papel;
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  async function preguntasDe(examenId, consultar = db.consultar.bind(db)) {
    const { rows } = await consultar(`SELECT ${LECTURA_PREGUNTA} FROM preguntas_examen WHERE examen_id = $1 ORDER BY orden`, [examenId]);
    return rows;
  }

  async function sincronizarCalificacion(consultar, examen, estudianteId) {
    const columna = COLUMNA_DE_DESTINO[examen.destino];
    if (!columna) return;
    const { rows: [mejor] } = await consultar(
      `SELECT max(nota)::float AS nota FROM intentos_examen
        WHERE examen_id = $1 AND estudiante_id = $2 AND estado = 'CALIFICADO'`, [examen.id, estudianteId]);
    if (mejor.nota === null) return;
    await consultar("SELECT set_config('esoe.autor', $1, true)", [`examen:${examen.id}`]);
    await consultar(
      `INSERT INTO calificaciones (clase_id, estudiante_id, ${columna}) VALUES ($1, $2, $3)
       ON CONFLICT (clase_id, estudiante_id) DO UPDATE
          SET ${columna} = EXCLUDED.${columna}, actualizado_en = CURRENT_TIMESTAMP`,
      [examen.clase_id, estudianteId, mejor.nota]);
  }

  async function recalcular(consultar, intentoId, examen) {
    const { rows: [intento] } = await consultar(`SELECT ${LECTURA_INTENTO} FROM intentos_examen WHERE id = $1`, [intentoId]);
    const { rows: [suma] } = await consultar(
      `SELECT COALESCE(sum(p.puntos), 0)::float AS maximo,
              COALESCE(sum(r.puntos_obtenidos), 0)::float AS puntaje,
              count(*) FILTER (WHERE r.puntos_obtenidos IS NULL)::int AS pendientes
         FROM preguntas_examen p
         LEFT JOIN respuestas_examen r ON r.pregunta_id = p.id AND r.intento_id = $1
        WHERE p.examen_id = $2 AND p.id = ANY($3::uuid[])`, [intentoId, examen.id, intento.orden_preguntas]);
    const calificado = suma.pendientes === 0;
    await consultar(
      `UPDATE intentos_examen SET puntaje = $2, puntaje_maximo = $3, estado = $4, nota = $5 WHERE id = $1`,
      [intentoId, suma.puntaje, suma.maximo, calificado ? 'CALIFICADO' : 'ENTREGADO', calificado ? notaDe(suma.puntaje, suma.maximo) : null]);
    if (calificado) await sincronizarCalificacion(consultar, examen, intento.estudiante_id);
  }

  async function finalizar(consultar, intento, examen, entregadoEn) {
    const preguntas = await preguntasDe(examen.id, consultar);
    const { rows: respuestas } = await consultar('SELECT pregunta_id, respuesta FROM respuestas_examen WHERE intento_id = $1', [intento.id]);
    const porPregunta = new Map(respuestas.map((r) => [r.pregunta_id, r.respuesta]));
    for (const pregunta of preguntas.filter((p) => intento.orden_preguntas.includes(p.id))) {
      const respuesta = porPregunta.has(pregunta.id) ? porPregunta.get(pregunta.id) : null;
      const resultado = calificarRespuesta(pregunta, respuesta);
      await consultar(
        `INSERT INTO respuestas_examen (intento_id, institucion_id, pregunta_id, respuesta, correcta, puntos_obtenidos)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6)
         ON CONFLICT (intento_id, pregunta_id) DO UPDATE SET correcta = EXCLUDED.correcta, puntos_obtenidos = EXCLUDED.puntos_obtenidos`,
        [intento.id, examen.institucion_id, pregunta.id, JSON.stringify(respuesta), resultado ? resultado.correcta : null,
          resultado ? resultado.puntos : null]);
    }
    await consultar("UPDATE intentos_examen SET entregado_en = $2, estado = 'ENTREGADO' WHERE id = $1", [intento.id, entregadoEn]);
    await recalcular(consultar, intento.id, examen);
  }

  async function cerrarVencidos(filtro, valores) {
    const { rows } = await db.consultar(
      `SELECT id FROM intentos_examen WHERE estado = 'EN_CURSO' AND vence_en < CURRENT_TIMESTAMP - make_interval(secs => $1) AND ${filtro}`,
      [GRACIA_MS / 1000, ...valores]);
    for (const { id } of rows) {
      await db.transaccion(async (consultar) => {
        await consultar("SELECT set_config('esoe.autor', 'sistema:cierre-de-examenes', true)");
        const { rows: [intento] } = await consultar(
          `SELECT ${LECTURA_INTENTO} FROM intentos_examen WHERE id = $1 AND estado = 'EN_CURSO' FOR UPDATE SKIP LOCKED`, [id]);
        if (!intento) return;
        const examen = await leerExamen(intento.examen_id, consultar);
        await finalizar(consultar, intento, examen, intento.vence_en);
      });
    }
  }

  async function vistaDelIntento(req, intento, examen, papel) {
    const preguntas = await preguntasDe(examen.id);
    const { rows: respuestas } = await db.consultar(
      `SELECT pregunta_id, respuesta, correcta, puntos_obtenidos::float AS puntos_obtenidos, comentario
         FROM respuestas_examen WHERE intento_id = $1`, [intento.id]);
    const porPregunta = new Map(respuestas.map((r) => [r.pregunta_id, r]));
    const porId = new Map(preguntas.map((p) => [p.id, p]));
    const terminado = intento.estado !== 'EN_CURSO';
    const verResultados = papel === 'GESTOR' || (terminado && examen.mostrar_resultados);
    const verClaves = papel === 'GESTOR' || (verResultados && ventanaDe(examen) === 'CERRADO');
    const lista = intento.orden_preguntas.filter((id) => porId.has(id)).map((id, i) => {
      const p = porId.get(id);
      const r = porPregunta.get(id);
      return {
        id: p.id, numero: i + 1, tipo: p.tipo, enunciado: p.enunciado, opciones: p.opciones, puntos: p.puntos,
        respuesta: r ? r.respuesta : null,
        ...(verResultados ? { correcta: r ? r.correcta : null, puntos_obtenidos: r ? r.puntos_obtenidos : null, comentario: r ? r.comentario : null } : {}),
        ...(verClaves ? { respuesta_correcta: p.respuesta_correcta } : {})
      };
    });
    const restante = Math.max(0, Math.floor((new Date(intento.vence_en).getTime() - Date.now()) / 1000));
    const datos = { ...intento };
    delete datos.orden_preguntas;
    return {
      intento: {
        ...datos,
        segundos_restantes: terminado ? 0 : restante,
        ...(verResultados || papel === 'GESTOR' ? {} : { puntaje: null, nota: null, puntaje_maximo: null })
      },
      examen: publicoDelExamen(examen),
      preguntas: lista,
      resultados_visibles: verResultados,
      claves_visibles: verClaves
    };
  }

  async function intentoConPapel(req, id) {
    if (!esUuid(id)) return {};
    const { rows: [intento] } = await db.consultar(`SELECT ${LECTURA_INTENTO} FROM intentos_examen WHERE id = $1`, [id]);
    if (!intento) return {};
    const examen = await leerExamen(intento.examen_id);
    if (!examen || examen.institucion_id !== req.vinculo.institucionId) return {};
    const { rol } = req.identidad;
    if (rol === 'ESTUDIANTE') {
      return intento.estudiante_id === req.vinculo.referenciaId ? { intento, examen, papel: 'ESTUDIANTE' } : {};
    }
    const papel = await papelAnte(req, examen);
    return papel === 'GESTOR' ? { intento, examen, papel } : {};
  }

  rutas.get('/clases/:id/examenes', ...conSesion, exigirClaseVisible('id'), async (req, res, next) => {
    try {
      const esEstudiante = req.identidad.rol === 'ESTUDIANTE';
      if (esEstudiante) await cerrarVencidos('estudiante_id = $2', [req.vinculo.referenciaId]);
      const { rows } = await db.consultar(conTope(
        `SELECT ${LECTURA_EXAMEN} ${DESDE_EXAMEN} WHERE x.clase_id = $1 ${esEstudiante ? 'AND x.publicado' : ''}
          ORDER BY x.disponible_desde DESC`, LIMITE), [req.params.id]);
      let propios = [];
      let pendientes = [];
      if (esEstudiante && rows.length) {
        ({ rows: propios } = await db.consultar(
          `SELECT examen_id, count(*)::int AS usados, max(nota)::float AS mejor_nota,
                  (array_agg(id) FILTER (WHERE estado = 'EN_CURSO'))[1] AS en_curso,
                  bool_or(estado = 'ENTREGADO') AS en_revision
             FROM intentos_examen WHERE estudiante_id = $1 AND examen_id = ANY($2::uuid[]) GROUP BY examen_id`,
        [req.vinculo.referenciaId, rows.map((x) => x.id)]));
      } else if (rows.length) {
        ({ rows: pendientes } = await db.consultar(
          `SELECT examen_id, count(*) FILTER (WHERE estado = 'ENTREGADO')::int AS por_revisar,
                  count(DISTINCT estudiante_id)::int AS presentaron
             FROM intentos_examen WHERE examen_id = ANY($1::uuid[]) GROUP BY examen_id`, [rows.map((x) => x.id)]));
      }
      privado(res).json({
        examenes: rows.map((x) => {
          const base = publicoDelExamen(x);
          if (esEstudiante) {
            const mio = propios.find((p) => p.examen_id === x.id) || { usados: 0, mejor_nota: null, en_curso: null, en_revision: false };
            return {
              ...base,
              mis_intentos: { usados: mio.usados, mejor_nota: x.mostrar_resultados ? mio.mejor_nota : null, en_curso: mio.en_curso, en_revision: mio.en_revision },
              puede_iniciar: base.ventana === 'ABIERTO' && x.num_preguntas > 0 && (Boolean(mio.en_curso) || mio.usados < x.intentos_permitidos)
            };
          }
          const p = pendientes.find((q) => q.examen_id === x.id) || { por_revisar: 0, presentaron: 0 };
          return { ...base, por_revisar: p.por_revisar, presentaron: p.presentaron, bloqueado: x.num_intentos > 0 };
        })
      });
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/clases/:id/examenes', ...conSesion, exigirClasePropia('id'), async (req, res, next) => {
    const { datos, campos } = validarExamen(req.body);
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      const id = await comoUsuario(req, async (consultar) => {
        const { rows: [fila] } = await consultar(
          `INSERT INTO examenes (institucion_id, clase_id, creado_por, titulo, instrucciones, disponible_desde, disponible_hasta,
             duracion_minutos, intentos_permitidos, mezclar_preguntas, mostrar_resultados, destino, publicado)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
          [req.vinculo.institucionId, req.params.id, req.vinculo.usuarioLocalId, datos.titulo, datos.instrucciones ?? null,
            datos.disponible_desde.toISOString(), datos.disponible_hasta.toISOString(), datos.duracion_minutos,
            datos.intentos_permitidos, datos.mezclar_preguntas, datos.mostrar_resultados, datos.destino, datos.publicado]);
        return fila.id;
      });
      privado(res).status(201).json({ examen: publicoDelExamen(await leerExamen(id)), preguntas: [] });
    } catch (error) {
      if (error && error.code === '23505' && String(error.constraint) === 'examenes_un_destino_por_clase') {
        return res.status(409).json({ error: 'Otro examen de esta clase ya alimenta esa nota.', campos: { destino: 'Ya esta ocupado.' } });
      }
      next(error);
    }
  });

  rutas.get('/examenes/:id', ...conSesion, exigirExamen({ gestor: false }), async (req, res, next) => {
    try {
      const examen = publicoDelExamen(req.examen);
      if (req.papel === 'GESTOR') {
        return privado(res).json({ examen: { ...examen, bloqueado: req.examen.num_intentos > 0 }, preguntas: await preguntasDe(req.examen.id) });
      }
      await cerrarVencidos('examen_id = $2 AND estudiante_id = $3', [req.examen.id, req.vinculo.referenciaId]);
      const { rows: intentos } = await db.consultar(
        `SELECT id, numero, estado, iniciado_en, vence_en, entregado_en, nota::float AS nota FROM intentos_examen
          WHERE examen_id = $1 AND estudiante_id = $2 ORDER BY numero`, [req.examen.id, req.vinculo.referenciaId]);
      const enCurso = intentos.find((i) => i.estado === 'EN_CURSO');
      privado(res).json({
        examen,
        mis_intentos: intentos.map((i) => (req.examen.mostrar_resultados ? i : { ...i, nota: null })),
        puede_iniciar: examen.ventana === 'ABIERTO' && req.examen.num_preguntas > 0
          && (Boolean(enCurso) || intentos.length < req.examen.intentos_permitidos)
      });
    } catch (error) {
      next(error);
    }
  });

  rutas.put('/examenes/:id', ...conSesion, exigirExamen({ gestor: true }), async (req, res, next) => {
    const { datos, campos } = validarExamen(req.body, { parcial: true });
    if (Object.keys(campos).length) return rechazar(res, campos);
    const desde = datos.disponible_desde || new Date(req.examen.disponible_desde);
    const hasta = datos.disponible_hasta || new Date(req.examen.disponible_hasta);
    if (hasta <= desde) return rechazar(res, { disponible_hasta: 'Debe ser posterior a la apertura.' });
    if (req.examen.num_intentos > 0) {
      const bloqueados = ['duracion_minutos', 'mezclar_preguntas'].filter((k) => k in datos && datos[k] !== req.examen[k]);
      if (bloqueados.length) {
        return res.status(409).json({ error: 'Con intentos ya iniciados no cambia la duracion ni el orden de las preguntas.', campos: Object.fromEntries(bloqueados.map((k) => [k, 'Bloqueado.'])) });
      }
    }
    const columnas = Object.keys(datos);
    try {
      await comoUsuario(req, async (consultar) => {
        await consultar(
          `UPDATE examenes SET ${columnas.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
          [req.examen.id, ...columnas.map((k) => (datos[k] instanceof Date ? datos[k].toISOString() : datos[k]))]);
        const actualizado = await leerExamen(req.examen.id, consultar);
        if (datos.destino && datos.destino !== req.examen.destino && COLUMNA_DE_DESTINO[datos.destino]) {
          const { rows } = await consultar(
            "SELECT DISTINCT estudiante_id FROM intentos_examen WHERE examen_id = $1 AND estado = 'CALIFICADO'", [req.examen.id]);
          for (const { estudiante_id: estudianteId } of rows) await sincronizarCalificacion(consultar, actualizado, estudianteId);
        }
      });
      const examen = await leerExamen(req.examen.id);
      privado(res).json({ examen: { ...publicoDelExamen(examen), bloqueado: examen.num_intentos > 0 } });
    } catch (error) {
      if (error && error.code === '23505' && String(error.constraint) === 'examenes_un_destino_por_clase') {
        return res.status(409).json({ error: 'Otro examen de esta clase ya alimenta esa nota.', campos: { destino: 'Ya esta ocupado.' } });
      }
      next(error);
    }
  });

  rutas.delete('/examenes/:id', ...conSesion, exigirExamen({ gestor: true }), async (req, res, next) => {
    if (req.examen.num_intentos > 0) {
      return res.status(409).json({ error: 'El examen ya tiene intentos y forma parte del historial academico; despublíquelo en su lugar.', codigo: 'EXAMEN_CON_INTENTOS' });
    }
    try {
      await comoUsuario(req, (consultar) => consultar('DELETE FROM examenes WHERE id = $1', [req.examen.id]));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  function traducirPregunta(error, res) {
    if (error && error.code === '23505' && String(error.constraint) === 'preguntas_examen_orden_key') {
      res.status(409).json({ error: 'Ese numero de pregunta ya esta ocupado.', campos: { orden: 'Ya esta ocupado.' } });
      return true;
    }
    if (error && error.code === '23514' && /ya tiene intentos/.test(String(error.message))) {
      res.status(409).json({ error: 'Las preguntas no cambian cuando el examen ya tiene intentos.', codigo: 'EXAMEN_CON_INTENTOS' });
      return true;
    }
    return false;
  }

  rutas.post('/examenes/:id/preguntas', ...conSesion, exigirExamen({ gestor: true }), async (req, res, next) => {
    const { datos, campos } = validarPregunta(req.body);
    if (Object.keys(campos).length) return rechazar(res, campos);
    try {
      const { rows: [pregunta] } = await comoUsuario(req, (consultar) => consultar(
        `INSERT INTO preguntas_examen (institucion_id, examen_id, orden, tipo, enunciado, opciones, respuesta_correcta, puntos)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8) RETURNING ${LECTURA_PREGUNTA}`,
        [req.examen.institucion_id, req.examen.id, datos.orden, datos.tipo, datos.enunciado,
          datos.opciones === null ? null : JSON.stringify(datos.opciones),
          datos.respuesta_correcta === null ? null : JSON.stringify(datos.respuesta_correcta), datos.puntos]));
      privado(res).status(201).json({ pregunta });
    } catch (error) {
      if (traducirPregunta(error, res)) return;
      next(error);
    }
  });

  async function exigirPregunta(req, res) {
    if (!esUuid(req.params.id)) return res.status(404).json({ error: NO_EXISTE.pregunta }) && null;
    const { rows: [fila] } = await db.consultar('SELECT examen_id FROM preguntas_examen WHERE id = $1', [req.params.id]);
    const examen = fila ? await leerExamen(fila.examen_id) : null;
    const papel = await papelAnte(req, examen);
    if (!papel) return res.status(404).json({ error: NO_EXISTE.pregunta }) && null;
    if (papel !== 'GESTOR') return res.status(403).json({ error: 'Solo el titular o la administracion editan preguntas.', codigo: 'NO_ES_SUYO' }) && null;
    return examen;
  }

  rutas.put('/preguntas-examen/:id', ...conSesion, async (req, res, next) => {
    try {
      const examen = await exigirPregunta(req, res);
      if (!examen) return;
      const { datos, campos } = validarPregunta(req.body);
      if (Object.keys(campos).length) return rechazar(res, campos);
      const { rows: [pregunta] } = await comoUsuario(req, (consultar) => consultar(
        `UPDATE preguntas_examen SET orden = $2, tipo = $3, enunciado = $4, opciones = $5::jsonb, respuesta_correcta = $6::jsonb, puntos = $7
          WHERE id = $1 RETURNING ${LECTURA_PREGUNTA}`,
        [req.params.id, datos.orden, datos.tipo, datos.enunciado, datos.opciones === null ? null : JSON.stringify(datos.opciones),
          datos.respuesta_correcta === null ? null : JSON.stringify(datos.respuesta_correcta), datos.puntos]));
      privado(res).json({ pregunta });
    } catch (error) {
      if (traducirPregunta(error, res)) return;
      next(error);
    }
  });

  rutas.delete('/preguntas-examen/:id', ...conSesion, async (req, res, next) => {
    try {
      const examen = await exigirPregunta(req, res);
      if (!examen) return;
      await comoUsuario(req, (consultar) => consultar('DELETE FROM preguntas_examen WHERE id = $1', [req.params.id]));
      res.status(204).end();
    } catch (error) {
      if (traducirPregunta(error, res)) return;
      next(error);
    }
  });

  rutas.post('/examenes/:id/intentos', ...conSesion, exigirExamen({ gestor: false }), async (req, res, next) => {
    if (req.papel !== 'ESTUDIANTE') return res.status(403).json({ error: 'Solo los estudiantes de la clase presentan el examen.', codigo: 'NO_ES_SUYO' });
    const examen = req.examen;
    const ventana = ventanaDe(examen);
    if (ventana !== 'ABIERTO') {
      return res.status(409).json({ error: ventana === 'PROXIMO' ? 'El examen aun no esta disponible.' : 'El examen ya cerro.', codigo: `EXAMEN_${ventana}` });
    }
    if (!examen.num_preguntas) return res.status(409).json({ error: 'El examen todavia no tiene preguntas.', codigo: 'EXAMEN_VACIO' });
    try {
      await cerrarVencidos('examen_id = $2 AND estudiante_id = $3', [examen.id, req.vinculo.referenciaId]);
      const resultado = await comoUsuario(req, async (consultar) => {
        await consultar('SELECT pg_advisory_xact_lock(hashtext($1))', [`examen:${examen.id}:${req.vinculo.referenciaId}`]);
        const { rows: previos } = await consultar(
          `SELECT ${LECTURA_INTENTO} FROM intentos_examen WHERE examen_id = $1 AND estudiante_id = $2 ORDER BY numero`,
          [examen.id, req.vinculo.referenciaId]);
        const enCurso = previos.find((i) => i.estado === 'EN_CURSO');
        if (enCurso) return { intento: enCurso, nuevo: false };
        if (previos.length >= examen.intentos_permitidos) return { agotado: true };
        const preguntas = await preguntasDe(examen.id, consultar);
        const orden = examen.mezclar_preguntas ? mezclar(preguntas.map((p) => p.id)) : preguntas.map((p) => p.id);
        const { rows: [intento] } = await consultar(
          `INSERT INTO intentos_examen (institucion_id, examen_id, estudiante_id, numero, orden_preguntas, vence_en)
           VALUES ($1, $2, $3, $4, $5::uuid[], LEAST(CURRENT_TIMESTAMP + make_interval(mins => $6), $7::timestamptz))
           RETURNING ${LECTURA_INTENTO}`,
          [examen.institucion_id, examen.id, req.vinculo.referenciaId, previos.length + 1, orden, examen.duracion_minutos, examen.disponible_hasta]);
        return { intento, nuevo: true };
      });
      if (resultado.agotado) return res.status(409).json({ error: 'Ya uso todos los intentos permitidos.', codigo: 'SIN_INTENTOS' });
      privado(res).status(resultado.nuevo ? 201 : 200).json(await vistaDelIntento(req, resultado.intento, examen, 'ESTUDIANTE'));
    } catch (error) {
      next(error);
    }
  });

  rutas.get('/intentos-examen/:id', ...conSesion, async (req, res, next) => {
    try {
      let { intento, examen, papel } = await intentoConPapel(req, req.params.id);
      if (!intento) return res.status(404).json({ error: NO_EXISTE.intento });
      if (intento.estado === 'EN_CURSO' && new Date(intento.vence_en).getTime() + GRACIA_MS < Date.now()) {
        await cerrarVencidos('id = $2', [intento.id]);
        ({ intento, examen, papel } = await intentoConPapel(req, req.params.id));
      }
      privado(res).json(await vistaDelIntento(req, intento, examen, papel));
    } catch (error) {
      next(error);
    }
  });

  async function intentoAbiertoDelEstudiante(req, res) {
    const { intento, examen, papel } = await intentoConPapel(req, req.params.id);
    if (!intento) return res.status(404).json({ error: NO_EXISTE.intento }) && null;
    if (papel !== 'ESTUDIANTE') return res.status(403).json({ error: 'Solo quien presenta el examen responde.', codigo: 'NO_ES_SUYO' }) && null;
    if (intento.estado !== 'EN_CURSO') return res.status(409).json({ error: 'El intento ya fue entregado.', codigo: 'INTENTO_CERRADO' }) && null;
    if (new Date(intento.vence_en).getTime() + GRACIA_MS < Date.now()) {
      await cerrarVencidos('id = $2', [intento.id]);
      return res.status(409).json({ error: 'Se agoto el tiempo del examen; sus respuestas guardadas se entregaron.', codigo: 'TIEMPO_AGOTADO' }) && null;
    }
    return { intento, examen };
  }

  rutas.put('/intentos-examen/:id/respuestas', ...conSesion, async (req, res, next) => {
    try {
      const abierto = await intentoAbiertoDelEstudiante(req, res);
      if (!abierto) return;
      const c = objeto(req.body);
      const lista = Array.isArray(c.respuestas) ? c.respuestas : [c];
      if (!lista.length || lista.length > 200) return rechazar(res, { respuestas: 'Envie entre 1 y 200 respuestas.' });
      const preguntas = new Map((await preguntasDe(abierto.examen.id)).map((p) => [p.id, p]));
      const campos = {};
      lista.forEach((r, i) => {
        const pregunta = esUuid(r && r.pregunta_id) && abierto.intento.orden_preguntas.includes(r.pregunta_id) ? preguntas.get(r.pregunta_id) : null;
        if (!pregunta) campos[`respuestas[${i}].pregunta_id`] = 'No es una pregunta de este intento.';
        else if (!presente(objeto(r), 'respuesta')) campos[`respuestas[${i}].respuesta`] = 'Es obligatoria; use null para dejarla en blanco.';
        else {
          const error = validarRespuesta(pregunta, r.respuesta);
          if (error) campos[`respuestas[${i}].respuesta`] = error;
        }
      });
      if (Object.keys(campos).length) return rechazar(res, campos);
      await db.transaccion(async (consultar) => {
        for (const r of lista) {
          await consultar(
            `INSERT INTO respuestas_examen (intento_id, institucion_id, pregunta_id, respuesta)
             VALUES ($1, $2, $3, $4::jsonb)
             ON CONFLICT (intento_id, pregunta_id) DO UPDATE SET respuesta = EXCLUDED.respuesta, respondida_en = CURRENT_TIMESTAMP`,
            [abierto.intento.id, abierto.examen.institucion_id, r.pregunta_id, JSON.stringify(r.respuesta)]);
        }
      });
      const restante = Math.max(0, Math.floor((new Date(abierto.intento.vence_en).getTime() - Date.now()) / 1000));
      privado(res).json({ guardadas: lista.length, segundos_restantes: restante });
    } catch (error) {
      next(error);
    }
  });

  rutas.post('/intentos-examen/:id/entregar', ...conSesion, async (req, res, next) => {
    try {
      const abierto = await intentoAbiertoDelEstudiante(req, res);
      if (!abierto) return;
      const entregado = await comoUsuario(req, async (consultar) => {
        const { rows: [intento] } = await consultar(
          `SELECT ${LECTURA_INTENTO} FROM intentos_examen WHERE id = $1 AND estado = 'EN_CURSO' FOR UPDATE`, [abierto.intento.id]);
        if (!intento) return false;
        const momento = new Date(Math.min(Date.now(), new Date(intento.vence_en).getTime()));
        await finalizar(consultar, intento, abierto.examen, momento.toISOString());
        return true;
      });
      if (!entregado) return res.status(409).json({ error: 'El intento ya fue entregado.', codigo: 'INTENTO_CERRADO' });
      const { intento, examen, papel } = await intentoConPapel(req, req.params.id);
      privado(res).json(await vistaDelIntento(req, intento, examen, papel));
    } catch (error) {
      next(error);
    }
  });

  rutas.put('/intentos-examen/:id/calificacion', ...conSesion, async (req, res, next) => {
    try {
      const { intento, examen, papel } = await intentoConPapel(req, req.params.id);
      if (!intento) return res.status(404).json({ error: NO_EXISTE.intento });
      if (papel !== 'GESTOR') return res.status(403).json({ error: 'Solo el titular o la administracion califican.', codigo: 'NO_ES_SUYO' });
      if (intento.estado === 'EN_CURSO') return res.status(409).json({ error: 'El intento aun no se entrega.', codigo: 'INTENTO_EN_CURSO' });
      const c = objeto(req.body);
      const lista = Array.isArray(c.calificaciones) ? c.calificaciones : null;
      if (!lista || !lista.length || lista.length > 200) return rechazar(res, { calificaciones: 'Envie entre 1 y 200 calificaciones.' });
      const preguntas = new Map((await preguntasDe(examen.id)).map((p) => [p.id, p]));
      const campos = {};
      const limpias = lista.map((g, i) => {
        const pregunta = g && intento.orden_preguntas.includes(g.pregunta_id) ? preguntas.get(g.pregunta_id) : null;
        if (!pregunta) {
          campos[`calificaciones[${i}].pregunta_id`] = 'No es una pregunta de este intento.';
          return null;
        }
        if (typeof g.puntos !== 'number' || !Number.isFinite(g.puntos) || g.puntos < 0 || g.puntos > pregunta.puntos
          || Math.abs(g.puntos * 100 - Math.round(g.puntos * 100)) > 1e-9) {
          campos[`calificaciones[${i}].puntos`] = `Debe estar entre 0 y ${pregunta.puntos}.`;
        }
        const comentario = texto(g.comentario, 2000, { obligatorio: false });
        if (comentario.error) campos[`calificaciones[${i}].comentario`] = comentario.error;
        return { pregunta, puntos: g.puntos, comentario: comentario.valor };
      });
      if (Object.keys(campos).length) return rechazar(res, campos);
      await comoUsuario(req, async (consultar) => {
        for (const g of limpias) {
          await consultar(
            `INSERT INTO respuestas_examen (intento_id, institucion_id, pregunta_id, respuesta, correcta, puntos_obtenidos, comentario)
             VALUES ($1, $2, $3, 'null'::jsonb, $4, $5, $6)
             ON CONFLICT (intento_id, pregunta_id) DO UPDATE
                SET puntos_obtenidos = EXCLUDED.puntos_obtenidos, correcta = EXCLUDED.correcta, comentario = EXCLUDED.comentario`,
            [intento.id, examen.institucion_id, g.pregunta.id, g.puntos === g.pregunta.puntos, g.puntos, g.comentario]);
        }
        await recalcular(consultar, intento.id, examen);
      });
      const actualizado = await intentoConPapel(req, req.params.id);
      privado(res).json(await vistaDelIntento(req, actualizado.intento, actualizado.examen, actualizado.papel));
    } catch (error) {
      next(error);
    }
  });

  rutas.get('/examenes/:id/resultados', ...conSesion, exigirExamen({ gestor: true }), async (req, res, next) => {
    try {
      await cerrarVencidos('examen_id = $2', [req.examen.id]);
      const { rows: estudiantes } = await db.consultar(
        `SELECT e.id, e.codigo_alumno, e.nombres, e.apellidos FROM estudiantes e
          WHERE e.promocion_id = $1 AND e.estado <> 'BAJA' ORDER BY e.apellidos, e.nombres`, [req.examen.promocion_id]);
      const { rows: intentos } = await db.consultar(
        `SELECT id, estudiante_id, numero, estado, iniciado_en, entregado_en, puntaje::float AS puntaje,
                puntaje_maximo::float AS puntaje_maximo, nota::float AS nota
           FROM intentos_examen WHERE examen_id = $1 ORDER BY numero`, [req.examen.id]);
      const filas = estudiantes.map((e) => {
        const suyos = intentos.filter((i) => i.estudiante_id === e.id);
        const notas = suyos.filter((i) => i.estado === 'CALIFICADO').map((i) => i.nota);
        return {
          estudiante: e,
          intentos: suyos,
          mejor_nota: notas.length ? Math.max(...notas) : null,
          por_revisar: suyos.filter((i) => i.estado === 'ENTREGADO').length,
          en_curso: suyos.some((i) => i.estado === 'EN_CURSO')
        };
      });
      const calificados = filas.filter((f) => f.mejor_nota !== null);
      const promedio = calificados.length
        ? Math.round((calificados.reduce((a, f) => a + f.mejor_nota, 0) / calificados.length) * 100) / 100 : null;
      privado(res).json({
        examen: publicoDelExamen(req.examen),
        resumen: {
          estudiantes: filas.length,
          presentaron: filas.filter((f) => f.intentos.length).length,
          calificados: calificados.length,
          por_revisar: filas.reduce((a, f) => a + f.por_revisar, 0),
          aprobados: calificados.filter((f) => f.mejor_nota >= 70).length,
          promedio
        },
        resultados: filas
      });
    } catch (error) {
      next(error);
    }
  });

  return rutas;
}

module.exports = { crearRutasDeExamenes, validarExamen, validarPregunta, calificarRespuesta, validarRespuesta, notaDe, ventanaDe, DESTINOS };
