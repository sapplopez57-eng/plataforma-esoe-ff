'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, como, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN } = require('./ayuda');
const { validarExamen, validarPregunta, calificarRespuesta, notaDe, ventanaDe } = require('../src/examenes/rutas');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };

const ADMIN = como('ADMIN', 'user_exa_admin');
const ANA = como('CATEDRATICO', 'user_exa_ana');
const LUIS = como('CATEDRATICO', 'user_exa_luis');
const CARLA = como('ESTUDIANTE', 'user_exa_carla');
const PEDRO = como('ESTUDIANTE', 'user_exa_pedro');
const MARIO = como('ESTUDIANTE', 'user_exa_mario');

const HORA = 3600000;
const DIA = 24 * HORA;
let base;
let servidor;
const d = {};

const json = async (r) => ({ status: r.status, cuerpo: r.status === 204 ? null : await r.json() });
const enviar = (ruta, cuerpo, quien, metodo = 'POST') => servidor.enviar(ruta, cuerpo, quien, metodo);
const pedir = (ruta, quien) => servidor.pedir(ruta, { headers: quien });
const uno = async (sql, params) => (await base.db.consultar(sql, params)).rows[0];
const iso = (ms) => new Date(ms).toISOString();

const examenBase = (extra = {}) => ({
  titulo: 'Primer parcial de topografia',
  instrucciones: 'Responda con calma.',
  disponible_desde: iso(Date.now() - HORA),
  disponible_hasta: iso(Date.now() + DIA),
  duracion_minutos: 45,
  ...extra
});

async function crearExamen(extra, quien = ANA) {
  const r = await json(await enviar(`/api/clases/${d.clase}/examenes`, examenBase(extra), quien));
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  return r.cuerpo.examen;
}

async function agregar(examenId, pregunta, quien = ANA) {
  const r = await json(await enviar(`/api/examenes/${examenId}/preguntas`, pregunta, quien));
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  return r.cuerpo.pregunta;
}

async function examenCompleto(extra) {
  const examen = await crearExamen({ publicado: true, ...extra });
  const om = await agregar(examen.id, { orden: 1, tipo: 'OPCION_MULTIPLE', enunciado: 'Instrumento para medir angulos', opciones: ['Teodolito', 'Nivel', 'Cinta'], respuesta_correcta: 0, puntos: 4 });
  const vf = await agregar(examen.id, { orden: 2, tipo: 'VERDADERO_FALSO', enunciado: 'El norte magnetico coincide con el geografico', respuesta_correcta: false, puntos: 2 });
  const rc = await agregar(examen.id, { orden: 3, tipo: 'RESPUESTA_CORTA', enunciado: 'Unidad angular de 400 partes', respuesta_correcta: ['Gradian', 'Grado centesimal'], puntos: 2 });
  const de = await agregar(examen.id, { orden: 4, tipo: 'DESARROLLO', enunciado: 'Explique la poligonal cerrada', puntos: 2 });
  return { examen, om, vf, rc, de };
}

before(async () => {
  if (!URL_ADMIN) return;
  base = await crearBaseDePrueba();
  const periodo = await uno(`INSERT INTO periodos_lectivos (codigo, nombre, modalidad, fecha_inicio, fecha_fin)
    VALUES ('EXA-P1', 'Periodo', 'ANUAL', CURRENT_DATE - 60, CURRENT_DATE + 300) RETURNING id`);
  const promA = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('EXA-A', 'A', 2026, 2028) RETURNING id");
  const promB = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('EXA-B', 'B', 2025, 2027) RETURNING id");
  const mat = await uno("INSERT INTO materias (codigo, nombre) VALUES ('EXA-M1', 'Topografia') RETURNING id");
  const ana = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('EXA-C1', 'Ana', 'Reyes', 'Dra.') RETURNING id");
  const luis = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('EXA-C2', 'Luis', 'Mejia', 'Msc.') RETURNING id");
  const estudiante = (codigo, nombre, apellido, prom) => uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ($1, $1, $2, $3, '2000-03-01', $4) RETURNING id`, [codigo, nombre, apellido, prom]);
  const carla = await estudiante('EXA-E1', 'Carla', 'Diaz', promA.id);
  const pedro = await estudiante('EXA-E2', 'Pedro', 'Alvarez', promA.id);
  const mario = await estudiante('EXA-E3', 'Mario', 'Lopez', promB.id);
  const clase = await uno(`INSERT INTO clases (codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
    VALUES ('EXA-101', $1, $2, $3, $4, 'L 08:00') RETURNING id`, [periodo.id, promA.id, mat.id, ana.id]);
  const liga = (proveedor, rol, nombre, referencia) => uno(
    'INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, referencia_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [proveedor.replace('user_exa_', ''), proveedor, rol, nombre, referencia]);
  await liga('user_exa_admin', 'ADMIN', 'Direccion Academica', null);
  await liga('user_exa_ana', 'CATEDRATICO', 'Ana Reyes', ana.id);
  await liga('user_exa_luis', 'CATEDRATICO', 'Luis Mejia', luis.id);
  await liga('user_exa_carla', 'ESTUDIANTE', 'Carla Diaz', carla.id);
  await liga('user_exa_pedro', 'ESTUDIANTE', 'Pedro Alvarez', pedro.id);
  await liga('user_exa_mario', 'ESTUDIANTE', 'Mario Lopez', mario.id);
  Object.assign(d, { clase: clase.id, carla: carla.id, pedro: pedro.id });
  servidor = await levantar(ENTORNO_CON_SESION, { db: base.db });
});

after(async () => {
  await servidor?.cerrar();
  await base?.cerrar();
});

test('examenes: la validacion cubre ventana, duracion, destino y la forma de cada pregunta', () => {
  const malo = validarExamen({ titulo: '', disponible_desde: '2026-03-01', duracion_minutos: 0, destino: 'FINAL' });
  assert.ok(malo.campos.titulo);
  assert.ok(malo.campos.disponible_desde);
  assert.ok(malo.campos.disponible_hasta);
  assert.ok(malo.campos.duracion_minutos);
  assert.ok(malo.campos.destino);
  const invertido = validarExamen(examenBase({ disponible_hasta: iso(Date.now() - 2 * HORA) }));
  assert.ok(invertido.campos.disponible_hasta);
  const bueno = validarExamen(examenBase());
  assert.deepEqual(bueno.campos, {});
  assert.equal(bueno.datos.intentos_permitidos, 1);
  assert.equal(bueno.datos.destino, 'NINGUNO');
  assert.ok(validarExamen({}, { parcial: true }).campos._cuerpo);

  assert.ok(validarPregunta({ orden: 1, tipo: 'OPCION_MULTIPLE', enunciado: 'x', opciones: ['a'], respuesta_correcta: 0, puntos: 1 }).campos.opciones);
  assert.ok(validarPregunta({ orden: 1, tipo: 'OPCION_MULTIPLE', enunciado: 'x', opciones: ['a', 'A'], respuesta_correcta: 0, puntos: 1 }).campos.opciones);
  assert.ok(validarPregunta({ orden: 1, tipo: 'OPCION_MULTIPLE', enunciado: 'x', opciones: ['a', 'b'], respuesta_correcta: 2, puntos: 1 }).campos.respuesta_correcta);
  assert.ok(validarPregunta({ orden: 1, tipo: 'VERDADERO_FALSO', enunciado: 'x', respuesta_correcta: 'si', puntos: 1 }).campos.respuesta_correcta);
  assert.ok(validarPregunta({ orden: 1, tipo: 'RESPUESTA_CORTA', enunciado: 'x', respuesta_correcta: [], puntos: 1 }).campos.respuesta_correcta);
  assert.ok(validarPregunta({ orden: 1, tipo: 'DESARROLLO', enunciado: 'x', respuesta_correcta: 'a', puntos: 1 }).campos.respuesta_correcta);
  assert.ok(validarPregunta({ orden: 0, tipo: 'DESARROLLO', enunciado: 'x', puntos: 1.234 }).campos.puntos);
  assert.deepEqual(validarPregunta({ orden: 3, tipo: 'DESARROLLO', enunciado: 'Explique', puntos: 2.5 }).campos, {});
});

test('examenes: la calificacion automatica compara sin acentos ni mayusculas y deja el desarrollo a mano', () => {
  const corta = { tipo: 'RESPUESTA_CORTA', respuesta_correcta: ['Grado centesimal'], puntos: '2.00' };
  assert.deepEqual(calificarRespuesta(corta, '  grado   CENTÉSIMAL '), { correcta: true, puntos: 2 });
  assert.deepEqual(calificarRespuesta(corta, 'radian'), { correcta: false, puntos: 0 });
  assert.deepEqual(calificarRespuesta({ tipo: 'OPCION_MULTIPLE', respuesta_correcta: 1, puntos: 3 }, 1), { correcta: true, puntos: 3 });
  assert.deepEqual(calificarRespuesta({ tipo: 'VERDADERO_FALSO', respuesta_correcta: true, puntos: 1 }, null), { correcta: false, puntos: 0 });
  assert.equal(calificarRespuesta({ tipo: 'DESARROLLO', puntos: 5 }, 'texto'), null);
  assert.equal(notaDe(7, 8), 87.5);
  assert.equal(notaDe(0, 0), 0);
  assert.equal(ventanaDe({ disponible_desde: iso(Date.now() + HORA), disponible_hasta: iso(Date.now() + DIA) }), 'PROXIMO');
  assert.equal(ventanaDe({ disponible_desde: iso(Date.now() - DIA), disponible_hasta: iso(Date.now() - HORA) }), 'CERRADO');
});

test('examenes: solo el titular o la administracion crean y editan; el borrador no lo ve la clase', sinBase, async () => {
  assert.equal((await enviar(`/api/clases/${d.clase}/examenes`, examenBase(), LUIS)).status, 403);
  assert.equal((await enviar(`/api/clases/${d.clase}/examenes`, examenBase(), CARLA)).status, 403);
  assert.equal((await enviar(`/api/clases/${d.clase}/examenes`, { titulo: '' }, ANA)).status, 422);
  const borrador = await crearExamen({ titulo: 'Borrador privado' });
  assert.equal(borrador.publicado, false);
  assert.equal(borrador.ventana, 'ABIERTO');
  assert.equal(borrador.catedratico_id, undefined);
  const deCarla = await json(await pedir(`/api/clases/${d.clase}/examenes`, CARLA));
  assert.equal(deCarla.status, 200);
  assert.ok(!deCarla.cuerpo.examenes.some((x) => x.id === borrador.id));
  assert.equal((await pedir(`/api/examenes/${borrador.id}`, CARLA)).status, 404);
  assert.equal((await pedir(`/api/examenes/${borrador.id}`, MARIO)).status, 404);
  assert.equal((await pedir(`/api/clases/${d.clase}/examenes`, MARIO)).status, 403);
  const editado = await json(await enviar(`/api/examenes/${borrador.id}`, { titulo: 'Borrador revisado', intentos_permitidos: 2 }, ADMIN, 'PUT'));
  assert.equal(editado.status, 200, JSON.stringify(editado.cuerpo));
  assert.equal(editado.cuerpo.examen.titulo, 'Borrador revisado');
  assert.equal((await enviar(`/api/examenes/${borrador.id}`, { titulo: 'x' }, LUIS, 'PUT')).status, 404);
  const vacio = await json(await enviar(`/api/examenes/${borrador.id}/intentos`, undefined, CARLA));
  assert.equal(vacio.status, 404);
  assert.equal((await enviar(`/api/examenes/${borrador.id}`, undefined, ANA, 'DELETE')).status, 204);
  assert.equal((await pedir(`/api/examenes/${borrador.id}`, ANA)).status, 404);
});

test('examenes: las preguntas se validan en la API y en la base, y el orden no se repite', sinBase, async () => {
  const examen = await crearExamen({ titulo: 'Preguntas' });
  await agregar(examen.id, { orden: 1, tipo: 'VERDADERO_FALSO', enunciado: 'Uno', respuesta_correcta: true, puntos: 1 });
  const repetida = await json(await enviar(`/api/examenes/${examen.id}/preguntas`, { orden: 1, tipo: 'DESARROLLO', enunciado: 'Dos', puntos: 1 }, ANA));
  assert.equal(repetida.status, 409);
  assert.ok(repetida.cuerpo.campos.orden);
  assert.equal((await enviar(`/api/examenes/${examen.id}/preguntas`, { orden: 2, tipo: 'OPCION_MULTIPLE', enunciado: 'x', opciones: ['a'], respuesta_correcta: 0, puntos: 1 }, ANA)).status, 422);
  await assert.rejects(base.db.consultar(
    `INSERT INTO preguntas_examen (institucion_id, examen_id, orden, tipo, enunciado, opciones, respuesta_correcta, puntos)
     SELECT institucion_id, id, 9, 'OPCION_MULTIPLE', 'x', '["a","b"]', '5', 1 FROM examenes WHERE id = $1`, [examen.id]), /preguntas_examen_forma/);
  const pregunta = await agregar(examen.id, { orden: 2, tipo: 'DESARROLLO', enunciado: 'Dos', puntos: 3 });
  const editada = await json(await enviar(`/api/preguntas-examen/${pregunta.id}`, { orden: 2, tipo: 'RESPUESTA_CORTA', enunciado: 'Dos', respuesta_correcta: ['si'], puntos: 3 }, ANA, 'PUT'));
  assert.equal(editada.status, 200, JSON.stringify(editada.cuerpo));
  assert.deepEqual(editada.cuerpo.pregunta.respuesta_correcta, ['si']);
  assert.equal((await enviar(`/api/preguntas-examen/${pregunta.id}`, undefined, LUIS, 'DELETE')).status, 404);
  assert.equal((await enviar(`/api/preguntas-examen/${pregunta.id}`, undefined, CARLA, 'DELETE')).status, 404);
  assert.equal((await enviar(`/api/preguntas-examen/${pregunta.id}`, undefined, ANA, 'DELETE')).status, 204);
  const detalle = await json(await pedir(`/api/examenes/${examen.id}`, ANA));
  assert.equal(detalle.cuerpo.preguntas.length, 1);
  assert.equal(detalle.cuerpo.examen.puntaje_total, 1);
});

test('examenes: el estudiante presenta, autoguarda, entrega y la nota llega a la libreta', sinBase, async () => {
  const { examen, om, vf, rc, de } = await examenCompleto({ titulo: 'Parcial uno', destino: 'PARCIAL_1', mostrar_resultados: true });
  const lista = await json(await pedir(`/api/clases/${d.clase}/examenes`, CARLA));
  const mio = lista.cuerpo.examenes.find((x) => x.id === examen.id);
  assert.equal(mio.puede_iniciar, true);
  assert.equal(mio.mis_intentos.usados, 0);
  assert.equal((await enviar(`/api/examenes/${examen.id}/intentos`, undefined, ANA)).status, 403);

  const inicio = await json(await enviar(`/api/examenes/${examen.id}/intentos`, undefined, CARLA));
  assert.equal(inicio.status, 201, JSON.stringify(inicio.cuerpo));
  const intento = inicio.cuerpo.intento;
  assert.equal(intento.estado, 'EN_CURSO');
  assert.ok(intento.segundos_restantes > 44 * 60 && intento.segundos_restantes <= 45 * 60);
  assert.equal(inicio.cuerpo.preguntas.length, 4);
  assert.ok(inicio.cuerpo.preguntas.every((p) => p.respuesta_correcta === undefined && p.correcta === undefined));
  const otra = await json(await enviar(`/api/examenes/${examen.id}/intentos`, undefined, CARLA));
  assert.equal(otra.status, 200);
  assert.equal(otra.cuerpo.intento.id, intento.id);

  assert.equal((await pedir(`/api/intentos-examen/${intento.id}`, PEDRO)).status, 404);
  assert.equal((await enviar(`/api/intentos-examen/${intento.id}/respuestas`, { pregunta_id: om.id, respuesta: 9 }, CARLA, 'PUT')).status, 422);
  const guardado = await json(await enviar(`/api/intentos-examen/${intento.id}/respuestas`, {
    respuestas: [
      { pregunta_id: om.id, respuesta: 0 },
      { pregunta_id: vf.id, respuesta: true },
      { pregunta_id: rc.id, respuesta: 'grado centesimal' },
      { pregunta_id: de.id, respuesta: 'Se cierra sobre el punto de partida.' }
    ]
  }, CARLA, 'PUT'));
  assert.equal(guardado.status, 200, JSON.stringify(guardado.cuerpo));
  assert.equal(guardado.cuerpo.guardadas, 4);
  const retomado = await json(await pedir(`/api/intentos-examen/${intento.id}`, CARLA));
  assert.equal(retomado.cuerpo.preguntas.find((p) => p.id === vf.id).respuesta, true);

  const entrega = await json(await enviar(`/api/intentos-examen/${intento.id}/entregar`, undefined, CARLA));
  assert.equal(entrega.status, 200, JSON.stringify(entrega.cuerpo));
  assert.equal(entrega.cuerpo.intento.estado, 'ENTREGADO');
  assert.equal(entrega.cuerpo.intento.puntaje, 6);
  assert.equal(entrega.cuerpo.intento.nota, null);
  assert.equal(entrega.cuerpo.preguntas.find((p) => p.id === vf.id).correcta, false);
  assert.equal(entrega.cuerpo.claves_visibles, false);
  assert.equal((await enviar(`/api/intentos-examen/${intento.id}/entregar`, undefined, CARLA)).status, 409);
  assert.equal((await enviar(`/api/intentos-examen/${intento.id}/respuestas`, { pregunta_id: om.id, respuesta: 1 }, CARLA, 'PUT')).status, 409);

  assert.equal((await enviar(`/api/intentos-examen/${intento.id}/calificacion`, { calificaciones: [{ pregunta_id: de.id, puntos: 2 }] }, LUIS, 'PUT')).status, 404);
  assert.equal((await enviar(`/api/intentos-examen/${intento.id}/calificacion`, { calificaciones: [{ pregunta_id: de.id, puntos: 3 }] }, ANA, 'PUT')).status, 422);
  const calificado = await json(await enviar(`/api/intentos-examen/${intento.id}/calificacion`, {
    calificaciones: [{ pregunta_id: de.id, puntos: 1.5, comentario: 'Falta el calculo del error de cierre.' }]
  }, ANA, 'PUT'));
  assert.equal(calificado.status, 200, JSON.stringify(calificado.cuerpo));
  assert.equal(calificado.cuerpo.intento.estado, 'CALIFICADO');
  assert.equal(calificado.cuerpo.intento.puntaje, 7.5);
  assert.equal(calificado.cuerpo.intento.nota, 75);

  const libreta = await uno('SELECT parcial_1::float AS p1 FROM calificaciones WHERE clase_id = $1 AND estudiante_id = $2', [d.clase, d.carla]);
  assert.equal(libreta.p1, 75);
  const huella = await uno(
    "SELECT autor, valor_nuevo FROM auditoria WHERE tabla = 'calificaciones' AND estudiante_id = $1 AND campo = 'parcial_1' ORDER BY cambiado_en DESC LIMIT 1", [d.carla]);
  assert.equal(huella.autor, `examen:${examen.id}`);

  const final = await json(await pedir(`/api/intentos-examen/${intento.id}`, CARLA));
  assert.equal(final.cuerpo.intento.nota, 75);
  assert.equal(final.cuerpo.preguntas.find((p) => p.id === de.id).comentario, 'Falta el calculo del error de cierre.');
  assert.equal((await enviar(`/api/examenes/${examen.id}/intentos`, undefined, CARLA)).status, 409);

  const resultados = await json(await pedir(`/api/examenes/${examen.id}/resultados`, ANA));
  assert.equal(resultados.status, 200);
  assert.equal(resultados.cuerpo.resumen.estudiantes, 2);
  assert.equal(resultados.cuerpo.resumen.calificados, 1);
  assert.equal(resultados.cuerpo.resumen.aprobados, 1);
  assert.equal(resultados.cuerpo.resumen.promedio, 75);
  assert.equal((await pedir(`/api/examenes/${examen.id}/resultados`, CARLA)).status, 403);

  assert.equal((await enviar(`/api/examenes/${examen.id}`, undefined, ANA, 'DELETE')).status, 409);
  assert.equal((await enviar(`/api/examenes/${examen.id}/preguntas`, { orden: 5, tipo: 'DESARROLLO', enunciado: 'Extra', puntos: 1 }, ANA)).status, 409);
  assert.equal((await enviar(`/api/examenes/${examen.id}`, { duracion_minutos: 90 }, ANA, 'PUT')).status, 409);
  const ocupado = await json(await enviar(`/api/clases/${d.clase}/examenes`, examenBase({ destino: 'PARCIAL_1' }), ANA));
  assert.equal(ocupado.status, 409);
});

test('examenes: un intento vencido se entrega solo con lo guardado y respeta el limite de intentos', sinBase, async () => {
  const { examen, om, vf } = await examenCompleto({ titulo: 'Quiz cronometrado', duracion_minutos: 5, intentos_permitidos: 2, mostrar_resultados: false });
  const inicio = await json(await enviar(`/api/examenes/${examen.id}/intentos`, undefined, PEDRO));
  const id = inicio.cuerpo.intento.id;
  await enviar(`/api/intentos-examen/${id}/respuestas`, { pregunta_id: om.id, respuesta: 0 }, PEDRO, 'PUT');
  await base.db.consultar(
    "UPDATE intentos_examen SET iniciado_en = CURRENT_TIMESTAMP - interval '20 minutes', vence_en = CURRENT_TIMESTAMP - interval '10 minutes' WHERE id = $1", [id]);
  const tarde = await json(await enviar(`/api/intentos-examen/${id}/respuestas`, { pregunta_id: vf.id, respuesta: false }, PEDRO, 'PUT'));
  assert.equal(tarde.status, 409);
  assert.equal(tarde.cuerpo.codigo, 'TIEMPO_AGOTADO');
  const cerrado = await uno('SELECT estado, entregado_en, vence_en, puntaje::float AS puntaje FROM intentos_examen WHERE id = $1', [id]);
  assert.equal(cerrado.estado, 'CALIFICADO');
  assert.equal(cerrado.puntaje, 4);
  assert.equal((await uno('SELECT nota::float AS nota FROM intentos_examen WHERE id = $1', [id])).nota, 40);
  assert.equal(new Date(cerrado.entregado_en).getTime(), new Date(cerrado.vence_en).getTime());
  const vista = await json(await pedir(`/api/intentos-examen/${id}`, PEDRO));
  assert.equal(vista.cuerpo.resultados_visibles, false);
  assert.equal(vista.cuerpo.intento.puntaje, null);
  assert.ok(vista.cuerpo.preguntas.every((p) => p.correcta === undefined));

  const segundo = await json(await enviar(`/api/examenes/${examen.id}/intentos`, undefined, PEDRO));
  assert.equal(segundo.status, 201);
  assert.equal(segundo.cuerpo.intento.numero, 2);
  await enviar(`/api/intentos-examen/${segundo.cuerpo.intento.id}/entregar`, undefined, PEDRO);
  const agotado = await json(await enviar(`/api/examenes/${examen.id}/intentos`, undefined, PEDRO));
  assert.equal(agotado.status, 409);
  assert.equal(agotado.cuerpo.codigo, 'SIN_INTENTOS');
});

test('examenes: fuera de la ventana no se inicia y las preguntas se mezclan por intento', sinBase, async () => {
  const futuro = await crearExamen({ titulo: 'Final futuro', publicado: true, disponible_desde: iso(Date.now() + DIA), disponible_hasta: iso(Date.now() + 2 * DIA) });
  await agregar(futuro.id, { orden: 1, tipo: 'VERDADERO_FALSO', enunciado: 'x', respuesta_correcta: true, puntos: 1 });
  const temprano = await json(await enviar(`/api/examenes/${futuro.id}/intentos`, undefined, CARLA));
  assert.equal(temprano.status, 409);
  assert.equal(temprano.cuerpo.codigo, 'EXAMEN_PROXIMO');

  const mezclado = await crearExamen({ titulo: 'Mezclado', publicado: true, mezclar_preguntas: true });
  for (let i = 1; i <= 8; i += 1) {
    await agregar(mezclado.id, { orden: i, tipo: 'VERDADERO_FALSO', enunciado: `Afirmacion ${i}`, respuesta_correcta: i % 2 === 0, puntos: 1 });
  }
  const intento = await json(await enviar(`/api/examenes/${mezclado.id}/intentos`, undefined, CARLA));
  const orden = intento.cuerpo.preguntas.map((p) => p.enunciado);
  assert.equal(new Set(orden).size, 8);
  assert.deepEqual(intento.cuerpo.preguntas.map((p) => p.numero), [1, 2, 3, 4, 5, 6, 7, 8]);
  const guardado = await uno('SELECT array_length(orden_preguntas, 1) AS n FROM intentos_examen WHERE id = $1', [intento.cuerpo.intento.id]);
  assert.equal(guardado.n, 8);
});

test('examenes: aparecen en el calendario de la clase y admiten recordatorios que siguen a la apertura', sinBase, async () => {
  const apertura = Date.now() + 3 * DIA;
  const publicado = await crearExamen({ titulo: 'Examen agendado', publicado: true, disponible_desde: iso(apertura), disponible_hasta: iso(apertura + DIA) });
  const oculto = await crearExamen({ titulo: 'Examen oculto', disponible_desde: iso(apertura), disponible_hasta: iso(apertura + DIA) });
  const ventana = `/api/calendario?desde=${encodeURIComponent(iso(Date.now()))}&hasta=${encodeURIComponent(iso(Date.now() + 10 * DIA))}`;
  const deCarla = (await json(await pedir(ventana, CARLA))).cuerpo.elementos;
  const elemento = deCarla.find((e) => e.id === publicado.id);
  assert.equal(elemento.fuente, 'EXAMEN');
  assert.equal(elemento.tipo, 'EXAMEN');
  assert.ok(!deCarla.some((e) => e.id === oculto.id));
  assert.ok((await json(await pedir(ventana, ANA))).cuerpo.elementos.some((e) => e.id === oculto.id));
  assert.ok(!(await json(await pedir(ventana, MARIO))).cuerpo.elementos.some((e) => e.id === publicado.id));

  assert.equal((await enviar('/api/calendario/recordatorios', { examenId: oculto.id, minutosAntes: 60 }, CARLA)).status, 404);
  assert.equal((await enviar('/api/calendario/recordatorios', { examenId: publicado.id, tareaId: publicado.id, minutosAntes: 60 }, CARLA)).status, 422);
  const r = await json(await enviar('/api/calendario/recordatorios', { examenId: publicado.id, minutosAntes: 1440 }, CARLA));
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  assert.equal(new Date(publicado.disponible_desde) - new Date(r.cuerpo.recordatorio.avisar_en), DIA);
  const nueva = apertura + 2 * DIA;
  assert.equal((await enviar(`/api/examenes/${publicado.id}`, { disponible_desde: iso(nueva), disponible_hasta: iso(nueva + DIA) }, ANA, 'PUT')).status, 200);
  const movido = await uno('SELECT avisar_en FROM recordatorios_calendario WHERE id = $1', [r.cuerpo.recordatorio.id]);
  assert.equal(nueva - new Date(movido.avisar_en), DIA);
});
