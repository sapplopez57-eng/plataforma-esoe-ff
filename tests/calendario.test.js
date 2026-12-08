'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, como, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN } = require('./ayuda');
const { validarEvento, calendarioIcs } = require('../src/calendario/rutas');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };

const ADMIN = como('ADMIN', 'user_cal_admin');
const ANA = como('CATEDRATICO', 'user_cal_ana');
const LUIS = como('CATEDRATICO', 'user_cal_luis');
const CARLA = como('ESTUDIANTE', 'user_cal_carla');
const MARIO = como('ESTUDIANTE', 'user_cal_mario');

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
const ventana = (desde = Date.now() - 10 * DIA, hasta = Date.now() + 40 * DIA) =>
  `/api/calendario?desde=${encodeURIComponent(iso(desde))}&hasta=${encodeURIComponent(iso(hasta))}`;
const titulos = async (quien) => (await json(await pedir(ventana(), quien))).cuerpo.elementos.map((e) => e.titulo);

before(async () => {
  if (!URL_ADMIN) return;
  base = await crearBaseDePrueba();
  const periodo = await uno(`INSERT INTO periodos_lectivos (codigo, nombre, modalidad, fecha_inicio, fecha_fin)
    VALUES ('CAL-P1', 'Periodo', 'ANUAL', CURRENT_DATE - 60, CURRENT_DATE + 300) RETURNING id`);
  const promA = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('CAL-A', 'A', 2026, 2028) RETURNING id");
  const promB = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('CAL-B', 'B', 2025, 2027) RETURNING id");
  const mat = await uno("INSERT INTO materias (codigo, nombre) VALUES ('CAL-M1', 'Topografia') RETURNING id");
  const ana = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('CAL-C1', 'Ana', 'Reyes', 'Dra.') RETURNING id");
  const luis = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('CAL-C2', 'Luis', 'Mejia', 'Msc.') RETURNING id");
  const carla = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ('CAL-E1', 'CAL-E1', 'Carla', 'Diaz', '2000-03-01', $1) RETURNING id`, [promA.id]);
  const mario = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ('CAL-E2', 'CAL-E2', 'Mario', 'Lopez', '1999-07-12', $1) RETURNING id`, [promB.id]);
  const clase = await uno(`INSERT INTO clases (codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
    VALUES ('CAL-101', $1, $2, $3, $4, 'L 08:00') RETURNING id, institucion_id`, [periodo.id, promA.id, mat.id, ana.id]);
  const curso = await uno(`INSERT INTO cursos (institucion_id, clase_id, titulo, publicado)
    VALUES ($1, $2, 'Topografia aplicada', TRUE) RETURNING id`, [clase.institucion_id, clase.id]);
  const publicada = await uno(`INSERT INTO tareas (institucion_id, curso_id, titulo, instrucciones, fecha_entrega, publicada)
    VALUES ($1, $2, 'Levantamiento de campo', 'Entregue el croquis.', CURRENT_TIMESTAMP + interval '5 days', TRUE) RETURNING id`,
  [clase.institucion_id, curso.id]);
  await uno(`INSERT INTO tareas (institucion_id, curso_id, titulo, instrucciones, fecha_entrega, publicada)
    VALUES ($1, $2, 'Borrador sin publicar', 'Pendiente.', CURRENT_TIMESTAMP + interval '6 days', FALSE) RETURNING id`,
  [clase.institucion_id, curso.id]);
  const liga = async (proveedor, rol, nombre, referencia) => (await base.db.consultar(
    `INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, referencia_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [proveedor.replace('user_cal_', ''), proveedor, rol, nombre, referencia])).rows[0].id;
  await liga('user_cal_admin', 'ADMIN', 'Direccion Academica', null);
  await liga('user_cal_ana', 'CATEDRATICO', 'Ana Reyes', ana.id);
  await liga('user_cal_luis', 'CATEDRATICO', 'Luis Mejia', luis.id);
  await liga('user_cal_carla', 'ESTUDIANTE', 'Carla Diaz', carla.id);
  await liga('user_cal_mario', 'ESTUDIANTE', 'Mario Lopez', mario.id);
  Object.assign(d, { clase: clase.id, tarea: publicada.id });
  servidor = await levantar(ENTORNO_CON_SESION, { db: base.db });
});

after(async () => {
  await servidor?.cerrar();
  await base?.cerrar();
});

test('calendario: la validacion exige titulo, fechas con zona, alcance coherente y anticipaciones conocidas', () => {
  const malo = validarEvento({ titulo: ' ', inicia_en: '2026-03-01', alcance: 'CLASE', tipo: 'FIESTA', recordatorios: [7] });
  assert.ok(malo.campos.titulo);
  assert.ok(malo.campos.inicia_en);
  assert.ok(malo.campos.clase_id);
  assert.ok(malo.campos.tipo);
  assert.ok(malo.campos.recordatorios);
  const invertido = validarEvento({ titulo: 'x', inicia_en: '2026-03-02T10:00:00Z', termina_en: '2026-03-01T10:00:00Z' });
  assert.ok(invertido.campos.termina_en);
  const largo = validarEvento({ titulo: 'x', inicia_en: '2026-03-01T10:00:00Z', termina_en: '2026-04-15T10:00:00Z' });
  assert.ok(largo.campos.termina_en);
  assert.ok(validarEvento({ titulo: 'x', inicia_en: '2026-03-01T10:00:00Z', clase_id: '0b7f6a52-3c1d-4e8f-9a2b-1c3d5e7f9a0b' }).campos.clase_id);
  const bueno = validarEvento({ titulo: 'Repaso', inicia_en: '2026-03-01T10:00:00-06:00', recordatorios: [60, 1440] });
  assert.deepEqual(bueno.campos, {});
  assert.equal(bueno.datos.alcance, 'PERSONAL');
  assert.equal(bueno.datos.tipo, 'ACTIVIDAD');
  assert.ok(validarEvento({ alcance: 'INSTITUCION' }, { parcial: true }).campos.alcance);
  assert.ok(validarEvento({}, { parcial: true }).campos._cuerpo);
});

test('calendario: la consulta exige un rango valido y acotado', sinBase, async () => {
  assert.equal((await pedir('/api/calendario', CARLA)).status, 422);
  assert.equal((await pedir(ventana(Date.now(), Date.now() - DIA), CARLA)).status, 422);
  assert.equal((await pedir(ventana(Date.now(), Date.now() + 101 * DIA), CARLA)).status, 422);
  assert.equal((await servidor.pedir(ventana())).status, 401);
});

test('calendario: un evento personal solo lo ve quien lo crea y nace con sus recordatorios', sinBase, async () => {
  const creado = await json(await enviar('/api/calendario/eventos', {
    titulo: 'Repaso personal', tipo: 'RECORDATORIO', inicia_en: iso(Date.now() + 3 * DIA), recordatorios: [1440, 60]
  }, CARLA));
  assert.equal(creado.status, 201, JSON.stringify(creado.cuerpo));
  const e = creado.cuerpo.evento;
  assert.equal(e.alcance, 'PERSONAL');
  assert.equal(e.propio, true);
  assert.equal(e.puede_editar, true);
  assert.deepEqual(e.recordatorios.map((r) => r.minutos_antes), [1440, 60]);
  assert.equal(new Date(e.inicia_en) - new Date(e.recordatorios[0].avisar_en), DIA);
  assert.equal(e.creado_por, undefined);
  assert.ok((await titulos(CARLA)).includes('Repaso personal'));
  assert.ok(!(await titulos(MARIO)).includes('Repaso personal'));
  assert.ok(!(await titulos(ADMIN)).includes('Repaso personal'));
  assert.equal((await enviar(`/api/calendario/eventos/${e.id}`, { titulo: 'Ajeno' }, ADMIN, 'PUT')).status, 404);
});

test('calendario: los eventos de clase los publica el titular o la administracion y los ve la clase', sinBase, async () => {
  const deAna = await json(await enviar('/api/calendario/eventos', {
    titulo: 'Practica de campo', tipo: 'ACTIVIDAD', alcance: 'CLASE', clase_id: d.clase, lugar: 'Campo norte',
    inicia_en: iso(Date.now() + 2 * DIA), termina_en: iso(Date.now() + 2 * DIA + 3 * HORA)
  }, ANA));
  assert.equal(deAna.status, 201, JSON.stringify(deAna.cuerpo));
  assert.equal(deAna.cuerpo.evento.codigo_clase, 'CAL-101');
  d.eventoClase = deAna.cuerpo.evento.id;
  assert.equal((await enviar('/api/calendario/eventos', {
    titulo: 'Intruso', alcance: 'CLASE', clase_id: d.clase, inicia_en: iso(Date.now() + DIA)
  }, LUIS)).status, 403);
  assert.equal((await enviar('/api/calendario/eventos', {
    titulo: 'Intruso', alcance: 'CLASE', clase_id: d.clase, inicia_en: iso(Date.now() + DIA)
  }, CARLA)).status, 403);
  assert.equal((await enviar('/api/calendario/eventos', {
    titulo: 'Sin clase', alcance: 'CLASE', clase_id: '0b7f6a52-3c1d-4e8f-9a2b-1c3d5e7f9a0b', inicia_en: iso(Date.now() + DIA)
  }, ADMIN)).status, 404);
  assert.ok((await titulos(CARLA)).includes('Practica de campo'));
  assert.ok((await titulos(ADMIN)).includes('Practica de campo'));
  assert.ok(!(await titulos(MARIO)).includes('Practica de campo'));
  assert.ok(!(await titulos(LUIS)).includes('Practica de campo'));
  const vista = (await json(await pedir(ventana(), CARLA))).cuerpo.elementos.find((x) => x.id === d.eventoClase);
  assert.equal(vista.puede_editar, false);
});

test('calendario: la administracion publica para toda la institucion', sinBase, async () => {
  assert.equal((await enviar('/api/calendario/eventos', {
    titulo: 'Feriado propio', alcance: 'INSTITUCION', inicia_en: iso(Date.now() + DIA)
  }, ANA)).status, 403);
  const feriado = await json(await enviar('/api/calendario/eventos', {
    titulo: 'Dia del Ejercito', tipo: 'FERIADO', alcance: 'INSTITUCION', todo_el_dia: true, inicia_en: iso(Date.now() + 4 * DIA)
  }, ADMIN));
  assert.equal(feriado.status, 201);
  d.feriado = feriado.cuerpo.evento.id;
  for (const quien of [ANA, LUIS, CARLA, MARIO]) assert.ok((await titulos(quien)).includes('Dia del Ejercito'));
});

test('calendario: las entregas de tareas aparecen solas y respetan la publicacion', sinBase, async () => {
  const deCarla = (await json(await pedir(ventana(), CARLA))).cuerpo.elementos;
  const tarea = deCarla.find((x) => x.fuente === 'TAREA');
  assert.equal(tarea.titulo, 'Levantamiento de campo');
  assert.equal(tarea.tipo, 'ENTREGA');
  assert.equal(tarea.puede_editar, false);
  assert.ok(!deCarla.some((x) => x.titulo === 'Borrador sin publicar'));
  assert.ok((await titulos(ANA)).includes('Borrador sin publicar'));
  assert.ok(!(await titulos(MARIO)).includes('Levantamiento de campo'));
  const orden = deCarla.map((x) => new Date(x.inicia_en).getTime());
  assert.deepEqual(orden, [...orden].sort((a, b) => a - b));
});

test('calendario: el titular y la administracion editan; mover el evento mueve los recordatorios', sinBase, async () => {
  const recordatorio = await json(await enviar('/api/calendario/recordatorios', { eventoId: d.eventoClase, minutosAntes: 60 }, CARLA));
  assert.equal(recordatorio.status, 201, JSON.stringify(recordatorio.cuerpo));
  assert.equal((await enviar(`/api/calendario/eventos/${d.eventoClase}`, { titulo: 'Cambio' }, CARLA, 'PUT')).status, 403);
  assert.equal((await enviar(`/api/calendario/eventos/${d.eventoClase}`, { alcance: 'PERSONAL' }, ANA, 'PUT')).status, 422);
  const nuevoInicio = Date.now() + 8 * DIA;
  const movido = await json(await enviar(`/api/calendario/eventos/${d.eventoClase}`,
    { inicia_en: iso(nuevoInicio), termina_en: iso(nuevoInicio + 2 * HORA) }, ANA, 'PUT'));
  assert.equal(movido.status, 200, JSON.stringify(movido.cuerpo));
  const fila = await uno('SELECT avisar_en FROM recordatorios_calendario WHERE id = $1', [recordatorio.cuerpo.recordatorio.id]);
  assert.equal(new Date(fila.avisar_en).getTime(), nuevoInicio - HORA);
  assert.equal((await enviar(`/api/calendario/eventos/${d.eventoClase}`, { termina_en: iso(nuevoInicio - HORA) }, ANA, 'PUT')).status, 422);
  const deAdmin = await json(await enviar(`/api/calendario/eventos/${d.eventoClase}`, { lugar: 'Campo sur' }, ADMIN, 'PUT'));
  assert.equal(deAdmin.cuerpo.evento.lugar, 'Campo sur');
});

test('calendario: los recordatorios son personales, sin duplicados y con tope', sinBase, async () => {
  assert.equal((await enviar('/api/calendario/recordatorios', { eventoId: d.eventoClase, minutosAntes: 60 }, CARLA)).status, 409);
  assert.equal((await enviar('/api/calendario/recordatorios', { eventoId: d.eventoClase, minutosAntes: 7 }, CARLA)).status, 422);
  assert.equal((await enviar('/api/calendario/recordatorios', { eventoId: d.eventoClase, tareaId: d.tarea, minutosAntes: 60 }, CARLA)).status, 422);
  assert.equal((await enviar('/api/calendario/recordatorios', { eventoId: d.eventoClase, minutosAntes: 60 }, MARIO)).status, 404);
  assert.equal((await enviar('/api/calendario/recordatorios', { tareaId: d.tarea, minutosAntes: 60 }, MARIO)).status, 404);
  const deTarea = await json(await enviar('/api/calendario/recordatorios', { tareaId: d.tarea, minutosAntes: 1440 }, CARLA));
  assert.equal(deTarea.status, 201);
  for (const minutos of [0, 15, 30, 120]) {
    assert.equal((await enviar('/api/calendario/recordatorios', { eventoId: d.eventoClase, minutosAntes: minutos }, CARLA)).status, 201);
  }
  const tope = await json(await enviar('/api/calendario/recordatorios', { eventoId: d.eventoClase, minutosAntes: 10080 }, CARLA));
  assert.equal(tope.status, 409);
  assert.equal(tope.cuerpo.codigo, 'DEMASIADOS_RECORDATORIOS');
  assert.equal((await enviar(`/api/calendario/recordatorios/${deTarea.cuerpo.recordatorio.id}`, undefined, ANA, 'DELETE')).status, 404);
  assert.equal((await enviar(`/api/calendario/recordatorios/${deTarea.cuerpo.recordatorio.id}`, undefined, CARLA, 'DELETE')).status, 204);
  const visto = (await json(await pedir(ventana(), ANA))).cuerpo.elementos.find((x) => x.id === d.eventoClase);
  assert.deepEqual(visto.recordatorios, []);
});

test('calendario: los avisos vencidos se muestran y se descartan; los proximos se anuncian', sinBase, async () => {
  const pronto = await json(await enviar('/api/calendario/eventos', {
    titulo: 'Formacion general', inicia_en: iso(Date.now() + 30 * 60000), recordatorios: [60]
  }, MARIO));
  const luego = await json(await enviar('/api/calendario/eventos', {
    titulo: 'Guardia nocturna', inicia_en: iso(Date.now() + 10 * HORA), recordatorios: [60]
  }, MARIO));
  assert.equal(luego.status, 201);
  const avisos = (await json(await pedir('/api/calendario/avisos', MARIO))).cuerpo;
  const pendiente = avisos.pendientes.find((a) => a.titulo === 'Formacion general');
  assert.ok(pendiente);
  assert.ok(avisos.proximos.some((a) => a.titulo === 'Guardia nocturna'));
  assert.ok(!(await json(await pedir('/api/calendario/avisos', CARLA))).cuerpo.pendientes.some((a) => a.titulo === 'Formacion general'));
  assert.equal((await enviar(`/api/calendario/recordatorios/${pendiente.id}/descartar`, {}, CARLA)).status, 404);
  assert.equal((await enviar(`/api/calendario/recordatorios/${pendiente.id}/descartar`, {}, MARIO)).status, 204);
  assert.equal((await enviar(`/api/calendario/recordatorios/${pendiente.id}/descartar`, {}, MARIO)).status, 404);
  const despues = (await json(await pedir('/api/calendario/avisos', MARIO))).cuerpo;
  assert.ok(!despues.pendientes.some((a) => a.id === pendiente.id));
  await enviar(`/api/calendario/eventos/${pronto.cuerpo.evento.id}`, { inicia_en: iso(Date.now() + 40 * 60000) }, MARIO, 'PUT');
  const reprogramado = (await json(await pedir('/api/calendario/avisos', MARIO))).cuerpo;
  assert.ok(reprogramado.pendientes.some((a) => a.id === pendiente.id), 'aplazar el evento vuelve a activar el aviso');
});

test('calendario: la exportacion ICS incluye eventos, entregas y alarmas propias', sinBase, async () => {
  const r = await pedir('/api/calendario/exportar.ics', CARLA);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/calendar/);
  assert.match(r.headers.get('content-disposition'), /calendario-academico\.ics/);
  const ics = await r.text();
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.match(ics, /SUMMARY:CAL-101 · Practica de campo/);
  assert.match(ics, /SUMMARY:CAL-101 · Levantamiento de campo/);
  assert.match(ics, /DTSTART;VALUE=DATE:\d{8}/);
  assert.match(ics, /TRIGGER:-PT1440M/);
  assert.ok(!ics.includes('Guardia nocturna'));
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l, 'utf8') <= 75));
  assert.equal((await pedir('/api/calendario/exportar.ics?desde=x', CARLA)).status, 422);
});

test('calendario: el texto del ICS se escapa y las lineas largas se pliegan', () => {
  const ics = calendarioIcs([{
    id: 'a', fuente: 'EVENTO', tipo: 'REUNION', titulo: 'Junta; acta, y\\cierre', descripcion: `Linea uno\nLinea dos ${'x'.repeat(120)}`,
    lugar: 'Sala 1', inicia_en: '2026-03-01T16:00:00Z', termina_en: '2026-03-01T17:00:00Z', todo_el_dia: false, recordatorios: [{ minutos_antes: 0 }]
  }], 'ejemplo');
  assert.match(ics, /SUMMARY:Junta\\; acta\\, y\\\\cierre/);
  assert.match(ics, /DESCRIPTION:Linea uno\\nLinea dos/);
  assert.match(ics, /DTSTART:20260301T160000Z/);
  assert.match(ics, /TRIGGER:PT0M/);
  assert.match(ics, /\r\n x/);
});

test('calendario: solo quien puede editar elimina, y el borrado se lleva los recordatorios', sinBase, async () => {
  assert.equal((await enviar(`/api/calendario/eventos/${d.eventoClase}`, undefined, CARLA, 'DELETE')).status, 403);
  assert.equal((await enviar(`/api/calendario/eventos/${d.eventoClase}`, undefined, MARIO, 'DELETE')).status, 404);
  assert.equal((await enviar(`/api/calendario/eventos/${d.eventoClase}`, undefined, ANA, 'DELETE')).status, 204);
  const { n } = await uno('SELECT count(*)::int AS n FROM recordatorios_calendario WHERE evento_id = $1', [d.eventoClase]);
  assert.equal(n, 0);
  assert.equal((await enviar(`/api/calendario/eventos/${d.feriado}`, undefined, ANA, 'DELETE')).status, 403);
});
