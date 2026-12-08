'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, como, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN } = require('./ayuda');
const { validarSolicitud } = require('../src/soporte/rutas');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };

const ADMIN = como('ADMIN', 'user_sc_admin');
const SARA = como('ADMIN', 'user_sc_sara');
const ANA = como('CATEDRATICO', 'user_sc_ana');
const CARLA = como('ESTUDIANTE', 'user_sc_carla');
const MARIO = como('ESTUDIANTE', 'user_sc_mario');

let base;
let servidor;
const d = {};

const json = async (r) => ({ status: r.status, cuerpo: await r.json() });
const enviar = (ruta, cuerpo, quien, metodo = 'POST') => servidor.enviar(ruta, cuerpo, quien, metodo);
const pedir = (ruta, quien) => servidor.pedir(ruta, { headers: quien });
const uno = async (sql, params) => (await base.db.consultar(sql, params)).rows[0];
const abrir = async (quien, datos) => json(await enviar('/api/soporte/solicitudes', {
  categoria: 'PLATAFORMAS', asunto: 'Sin acceso', descripcion: 'No puedo entrar.', ...datos
}, quien));

before(async () => {
  if (!URL_ADMIN) return;
  base = await crearBaseDePrueba();
  const prom = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('SC-A', 'A', 2026, 2028) RETURNING id");
  const cat = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('SC-C1', 'Ana', 'Reyes', 'Dra.') RETURNING id");
  const carla = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ('SC-E1', 'SC-E1', 'Carla', 'Diaz', '2000-03-01', $1) RETURNING id`, [prom.id]);
  const mario = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ('SC-E2', 'SC-E2', 'Mario', 'Lopez', '1999-07-12', $1) RETURNING id`, [prom.id]);
  const liga = async (proveedor, rol, nombre, referencia) => (await base.db.consultar(
    `INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, referencia_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [proveedor.replace('user_sc_', ''), proveedor, rol, nombre, referencia])).rows[0].id;
  d.admin = await liga('user_sc_admin', 'ADMIN', 'Mesa Administrativa', null);
  d.sara = await liga('user_sc_sara', 'ADMIN', 'Sara Pineda', null);
  d.ana = await liga('user_sc_ana', 'CATEDRATICO', 'Ana Reyes', cat.id);
  d.carla = await liga('user_sc_carla', 'ESTUDIANTE', 'Carla Diaz', carla.id);
  await liga('user_sc_mario', 'ESTUDIANTE', 'Mario Lopez', mario.id);
  servidor = await levantar(ENTORNO_CON_SESION, { db: base.db });
});

after(async () => {
  await servidor?.cerrar();
  await base?.cerrar();
});

test('soporte completo: la prioridad es opcional y solo admite los cuatro niveles', () => {
  assert.equal(validarSolicitud({ categoria: 'OTRO', asunto: 'a', descripcion: 'b' }).datos.prioridad, 'MEDIA');
  assert.ok(validarSolicitud({ categoria: 'OTRO', asunto: 'a', descripcion: 'b', prioridad: 'CRITICA' }).campos.prioridad);
  assert.equal(validarSolicitud({ categoria: 'OTRO', asunto: 'a', descripcion: 'b', prioridad: 'URGENTE' }).datos.prioridad, 'URGENTE');
});

test('soporte completo: el plazo de atencion sale de la prioridad y se recalcula al cambiarla', sinBase, async () => {
  const creada = await abrir(CARLA, { prioridad: 'URGENTE', asunto: 'Examen bloqueado' });
  assert.equal(creada.status, 201, JSON.stringify(creada.cuerpo));
  const s = creada.cuerpo.solicitud;
  assert.equal(s.prioridad, 'URGENTE');
  const horas = (new Date(s.vence_en) - new Date(s.creada_en)) / 3600000;
  assert.equal(Math.round(horas), 4);
  assert.equal(s.vencida, false);
  assert.equal(s.puede.gestionar, false);
  assert.equal(s.puede.valorar, false);

  const bajada = await json(await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, { prioridad: 'BAJA' }, ADMIN, 'PUT'));
  assert.equal(bajada.status, 200, JSON.stringify(bajada.cuerpo));
  assert.equal(bajada.cuerpo.solicitud.prioridad, 'BAJA');
  assert.equal(Math.round((new Date(bajada.cuerpo.solicitud.vence_en) - new Date(s.creada_en)) / 3600000), 120);

  const detalle = await json(await pedir(`/api/soporte/solicitudes/${s.id}`, CARLA));
  assert.ok(detalle.cuerpo.mensajes.some((m) => m.del_sistema && /Prioridad: urgente a baja/.test(m.cuerpo)));
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, { prioridad: 'ALTA' }, CARLA, 'PUT')).status, 403);
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, { prioridad: 'MAXIMA' }, ADMIN, 'PUT')).status, 422);
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, {}, ADMIN, 'PUT')).status, 422);
});

test('soporte completo: solo la administracion asigna y solo a personal administrativo activo', sinBase, async () => {
  const { cuerpo: { solicitud: s } } = await abrir(MARIO, { asunto: 'Moodle no carga' });
  const responsables = await json(await pedir('/api/soporte/responsables', ADMIN));
  assert.deepEqual(responsables.cuerpo.responsables.map((r) => r.nombre_completo), ['Mesa Administrativa', 'Sara Pineda']);
  assert.equal((await pedir('/api/soporte/responsables', ANA)).status, 403);

  const asignada = await json(await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, { asignadaA: d.sara }, ADMIN, 'PUT'));
  assert.equal(asignada.status, 200, JSON.stringify(asignada.cuerpo));
  assert.equal(asignada.cuerpo.solicitud.asignada_a_nombre, 'Sara Pineda');
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, { asignadaA: d.ana }, ADMIN, 'PUT')).status, 422);
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, { asignadaA: d.sara }, MARIO, 'PUT')).status, 403);
  await assert.rejects(base.db.consultar('UPDATE solicitudes_soporte SET asignada_a = $2 WHERE id = $1', [s.id, d.carla]),
    /personal administrativo/);

  const deSara = await json(await pedir('/api/soporte/solicitudes?asignada=YO', SARA));
  assert.ok(deSara.cuerpo.solicitudes.some((x) => x.id === s.id));
  const sinAsignar = await json(await pedir('/api/soporte/solicitudes?asignada=SIN_ASIGNAR', ADMIN));
  assert.ok(!sinAsignar.cuerpo.solicitudes.some((x) => x.id === s.id));
  assert.equal((await pedir('/api/soporte/solicitudes?asignada=YO', MARIO)).status, 422);

  const retirada = await json(await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, { asignadaA: null }, ADMIN, 'PUT'));
  assert.equal(retirada.cuerpo.solicitud.asignada_a, null);
  const resumenSara = await json(await pedir('/api/soporte/resumen', SARA));
  assert.equal(resumenSara.cuerpo.asignadasAMi, 0);
});

test('soporte completo: busqueda por texto, folio y solicitante; filtros validados', sinBase, async () => {
  const { cuerpo: { solicitud: s } } = await abrir(CARLA, { asunto: 'Contraseña del 100% olvidada', descripcion: 'Necesito restablecerla.' });
  const porTexto = await json(await pedir(`/api/soporte/solicitudes?q=${encodeURIComponent('100%')}`, ADMIN));
  assert.deepEqual(porTexto.cuerpo.solicitudes.map((x) => x.id), [s.id]);
  const porFolio = await json(await pedir(`/api/soporte/solicitudes?q=${s.folio}`, ADMIN));
  assert.ok(porFolio.cuerpo.solicitudes.some((x) => x.id === s.id));
  const porNombre = await json(await pedir('/api/soporte/solicitudes?q=carla', ADMIN));
  assert.ok(porNombre.cuerpo.solicitudes.every((x) => x.solicitante_nombre === 'Carla Diaz'));
  const ajena = await json(await pedir(`/api/soporte/solicitudes?q=${s.folio}`, MARIO));
  assert.equal(ajena.cuerpo.solicitudes.length, 0);
  assert.equal((await pedir('/api/soporte/solicitudes?q=', ADMIN)).status, 422);
  assert.equal((await pedir(`/api/soporte/solicitudes?q=${'x'.repeat(101)}`, ADMIN)).status, 422);
  assert.equal((await pedir('/api/soporte/solicitudes?prioridad=MAXIMA', ADMIN)).status, 422);
  assert.equal((await pedir('/api/soporte/solicitudes?vencidas=si', ADMIN)).status, 422);
});

test('soporte completo: las vencidas se marcan, se filtran y encabezan la bandeja', sinBase, async () => {
  const { cuerpo: { solicitud: s } } = await abrir(MARIO, { asunto: 'Vieja', prioridad: 'ALTA' });
  await base.db.consultar("UPDATE solicitudes_soporte SET creada_en = CURRENT_TIMESTAMP - interval '30 hours' WHERE id = $1", [s.id]);
  const vencidas = await json(await pedir('/api/soporte/solicitudes?vencidas=1', ADMIN));
  assert.ok(vencidas.cuerpo.solicitudes.some((x) => x.id === s.id && x.vencida));
  assert.ok(vencidas.cuerpo.solicitudes.every((x) => x.vencida));
  const bandeja = await json(await pedir('/api/soporte/solicitudes?estado=PENDIENTES', ADMIN));
  assert.equal(bandeja.cuerpo.solicitudes[0].vencida, true);
  const resumen = await json(await pedir('/api/soporte/resumen', ADMIN));
  assert.ok(resumen.cuerpo.vencidas >= 1);
  assert.equal((await json(await pedir('/api/soporte/resumen', MARIO))).cuerpo.vencidas, 0);
});

test('soporte completo: los mensajes no leidos se cuentan por persona y se limpian al abrir', sinBase, async () => {
  const { cuerpo: { solicitud: s } } = await abrir(CARLA, { asunto: 'No leidos' });
  assert.equal(s.no_leidos, 0);
  const listaAdmin = await json(await pedir('/api/soporte/solicitudes?estado=PENDIENTES', ADMIN));
  assert.equal(listaAdmin.cuerpo.solicitudes.find((x) => x.id === s.id).sin_abrir, true);

  await enviar(`/api/soporte/solicitudes/${s.id}/mensajes`, { cuerpo: 'Primera respuesta.' }, ADMIN);
  await enviar(`/api/soporte/solicitudes/${s.id}/mensajes`, { cuerpo: 'Segunda respuesta.' }, ADMIN);
  const deCarla = await json(await pedir('/api/soporte/solicitudes', CARLA));
  assert.equal(deCarla.cuerpo.solicitudes.find((x) => x.id === s.id).no_leidos, 2);
  const resumen = await json(await pedir('/api/soporte/resumen', CARLA));
  assert.ok(resumen.cuerpo.sinLeer >= 1);

  const detalle = await json(await pedir(`/api/soporte/solicitudes/${s.id}`, CARLA));
  assert.deepEqual(detalle.cuerpo.mensajes.filter((m) => !m.del_sistema).map((m) => m.nuevo), [true, true]);
  const despues = await json(await pedir('/api/soporte/solicitudes', CARLA));
  assert.equal(despues.cuerpo.solicitudes.find((x) => x.id === s.id).no_leidos, 0);
  const otraVez = await json(await pedir(`/api/soporte/solicitudes/${s.id}`, CARLA));
  assert.ok(otraVez.cuerpo.mensajes.every((m) => !m.nuevo));

  const fila = await uno('SELECT primera_respuesta_en, creada_en FROM solicitudes_soporte WHERE id = $1', [s.id]);
  assert.ok(fila.primera_respuesta_en >= fila.creada_en);
});

test('soporte completo: quien solicita valora una vez la solicitud resuelta y queda cerrada', sinBase, async () => {
  const { cuerpo: { solicitud: s } } = await abrir(MARIO, { asunto: 'Para valorar' });
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/valoracion`, { puntuacion: 5 }, MARIO)).status, 409);
  await enviar(`/api/soporte/solicitudes/${s.id}/estado`, { estado: 'RESUELTA', nota: 'Listo.' }, ADMIN, 'PUT');
  const visto = await json(await pedir(`/api/soporte/solicitudes/${s.id}`, MARIO));
  assert.equal(visto.cuerpo.solicitud.puede.valorar, true);

  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/valoracion`, { puntuacion: 4 }, ADMIN)).status, 403);
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/valoracion`, { puntuacion: 6 }, MARIO)).status, 422);
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/valoracion`, { puntuacion: 4.5 }, MARIO)).status, 422);
  const valorada = await json(await enviar(`/api/soporte/solicitudes/${s.id}/valoracion`,
    { puntuacion: 4, comentario: 'Rapido y claro.' }, MARIO));
  assert.equal(valorada.status, 201, JSON.stringify(valorada.cuerpo));
  assert.equal(valorada.cuerpo.solicitud.estado, 'CERRADA');
  assert.equal(valorada.cuerpo.solicitud.satisfaccion, 4);
  assert.equal(valorada.cuerpo.solicitud.comentario_satisfaccion, 'Rapido y claro.');
  assert.equal(valorada.cuerpo.solicitud.puede.valorar, false);
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/valoracion`, { puntuacion: 1 }, MARIO)).status, 409);
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/gestion`, { prioridad: 'ALTA' }, ADMIN, 'PUT')).status, 409);
  await assert.rejects(base.db.consultar("UPDATE solicitudes_soporte SET estado = 'ABIERTA', resuelta_en = NULL WHERE id = $1", [s.id]),
    /solicitudes_soporte_valorada_resuelta/);
});

test('soporte completo: las metricas son solo de la administracion y reflejan la operacion', sinBase, async () => {
  assert.equal((await pedir('/api/soporte/metricas', ANA)).status, 403);
  assert.equal((await pedir('/api/soporte/metricas?dias=0', ADMIN)).status, 422);
  assert.equal((await pedir('/api/soporte/metricas?dias=abc', ADMIN)).status, 422);
  const { status, cuerpo: m } = await json(await pedir('/api/soporte/metricas?dias=30', ADMIN));
  assert.equal(status, 200);
  const totalCreadas = Number((await uno(
    "SELECT count(*) AS n FROM solicitudes_soporte WHERE creada_en >= CURRENT_TIMESTAMP - interval '30 days'")).n);
  assert.equal(m.total, totalCreadas);
  assert.equal(Object.values(m.por_estado).reduce((a, b) => a + b, 0), m.total);
  assert.equal(Object.values(m.por_prioridad).reduce((a, b) => a + b, 0), m.total);
  assert.deepEqual(Object.keys(m.por_categoria), ['ACCESO', 'CALIFICACIONES', 'ASISTENCIA', 'AULA_VIRTUAL', 'PLATAFORMAS', 'OTRO']);
  assert.ok(m.valoraciones >= 1);
  assert.ok(m.satisfaccion_promedio >= 1 && m.satisfaccion_promedio <= 5);
  assert.ok(m.resueltas >= 1);
  assert.ok(m.cumplimiento_plazo >= 0 && m.cumplimiento_plazo <= 100);
  assert.ok(m.vencidas_ahora >= 1);
  assert.ok(m.por_responsable.some((r) => r.nombre_completo === 'Mesa Administrativa' && r.atendidas >= 1));
});
