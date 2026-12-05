'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, como, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN } = require('./ayuda');
const { validarSolicitud } = require('../src/soporte/rutas');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };

const ADMIN = como('ADMIN', 'user_sop_admin');
const ANA = como('CATEDRATICO', 'user_sop_ana');
const LUIS = como('CATEDRATICO', 'user_sop_luis');
const CARLA = como('ESTUDIANTE', 'user_sop_carla');
const MARIO = como('ESTUDIANTE', 'user_sop_mario');

let base;
let servidor;
let d;

const json = async (r) => ({ status: r.status, cuerpo: await r.json() });
const enviar = (ruta, cuerpo, quien, metodo = 'POST') => servidor.enviar(ruta, cuerpo, quien, metodo);
const pedir = (ruta, quien) => servidor.pedir(ruta, { headers: quien });
const uno = async (sql, params) => (await base.db.consultar(sql, params)).rows[0];

before(async () => {
  if (!URL_ADMIN) return;
  base = await crearBaseDePrueba();
  const periodo = await uno(`INSERT INTO periodos_lectivos (codigo, nombre, modalidad, fecha_inicio, fecha_fin)
    VALUES ('SOP-P1', 'Periodo', 'SEMESTRAL', '2026-01-10', '2026-06-30') RETURNING id`);
  const promA = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('SOP-A', 'A', 2026, 2028) RETURNING id");
  const promB = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('SOP-B', 'B', 2025, 2027) RETURNING id");
  const matUno = await uno("INSERT INTO materias (codigo, nombre) VALUES ('SOP-M1', 'Tactica') RETURNING id");
  const matDos = await uno("INSERT INTO materias (codigo, nombre) VALUES ('SOP-M2', 'Logistica') RETURNING id");
  const catUno = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('SOP-C1', 'Ana', 'Reyes', 'Dra.') RETURNING id");
  const catDos = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('SOP-C2', 'Luis', 'Mejia', 'Msc.') RETURNING id");
  const carla = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ('SOP-E1', 'SOP-E1', 'Carla', 'Diaz', '2000-03-01', $1) RETURNING id`, [promA.id]);
  const mario = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ('SOP-E2', 'SOP-E2', 'Mario', 'Lopez', '1999-07-12', $1) RETURNING id`, [promB.id]);
  const claseUno = await uno(`INSERT INTO clases (codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
    VALUES ('SOP-101', $1, $2, $3, $4, 'L-M 08:00') RETURNING id`, [periodo.id, promA.id, matUno.id, catUno.id]);
  const claseDos = await uno(`INSERT INTO clases (codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
    VALUES ('SOP-202', $1, $2, $3, $4, 'J 10:00') RETURNING id`, [periodo.id, promB.id, matDos.id, catDos.id]);

  const liga = (proveedor, rol, nombre, referencia) => base.db.consultar(
    `INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, referencia_id) VALUES ($1, $2, $3, $4, $5)`,
    [proveedor.replace('user_sop_', ''), proveedor, rol, nombre, referencia]);
  await liga('user_sop_admin', 'ADMIN', 'Mesa Administrativa', null);
  await liga('user_sop_ana', 'CATEDRATICO', 'Ana Reyes', catUno.id);
  await liga('user_sop_luis', 'CATEDRATICO', 'Luis Mejia', catDos.id);
  await liga('user_sop_carla', 'ESTUDIANTE', 'Carla Diaz', carla.id);
  await liga('user_sop_mario', 'ESTUDIANTE', 'Mario Lopez', mario.id);

  servidor = await levantar(ENTORNO_CON_SESION, { db: base.db });

  const acta = await json(await enviar(`/api/clases/${claseUno.id}/asistencia`, {
    fecha: '2026-02-02', tema_impartido: 'Orden cerrado',
    registros: [{ estudiante_id: carla.id, estado: 'AUSENTE' }]
  }, ANA));
  assert.equal(acta.status, 201, JSON.stringify(acta.cuerpo));
  const otraActa = await json(await enviar(`/api/clases/${claseUno.id}/asistencia`, {
    fecha: '2026-02-03', registros: [{ estudiante_id: carla.id, estado: 'TARDANZA' }]
  }, ANA));
  const actaMario = await json(await enviar(`/api/clases/${claseDos.id}/asistencia`, {
    fecha: '2026-02-02', registros: [{ estudiante_id: mario.id, estado: 'AUSENTE' }]
  }, LUIS));
  d = {
    claseUno: claseUno.id, claseDos: claseDos.id, carla: carla.id, mario: mario.id,
    sesion: acta.cuerpo.sesion.id, otraSesion: otraActa.cuerpo.sesion.id, sesionMario: actaMario.cuerpo.sesion.id
  };
});

after(async () => {
  await servidor?.cerrar();
  await base?.cerrar();
});

test('soporte: la validacion exige categoria, asunto y descripcion', () => {
  const { campos } = validarSolicitud({ categoria: 'CHISME', asunto: '  ', descripcion: 'x'.repeat(4001) });
  assert.ok(campos.categoria);
  assert.ok(campos.asunto);
  assert.ok(campos.descripcion);
  const reclamo = validarSolicitud({ asunto: 'a', descripcion: 'b', categoria: 'ACCESO', reclamo: { sesionId: 'x', estadoReclamado: 'FALTO' } });
  assert.ok(reclamo.campos.categoria);
  assert.ok(reclamo.campos['reclamo.sesionId']);
  assert.ok(reclamo.campos['reclamo.estadoReclamado']);
  assert.deepEqual(validarSolicitud({ asunto: 'a', descripcion: 'b', reclamo: { sesionId: '0b7f6a52-3c1d-4e8f-9a2b-1c3d5e7f9a0b', estadoReclamado: 'PRESENTE' } }).campos, {});
});

test('soporte: sin sesion no se consulta ni se abre nada', sinBase, async () => {
  assert.equal((await pedir('/api/soporte/solicitudes')).status, 401);
  assert.equal((await enviar('/api/soporte/solicitudes', { categoria: 'ACCESO', asunto: 'a', descripcion: 'b' })).status, 401);
});

test('soporte: una solicitud general la ve quien la abre y la administracion, y se conversa en ella', sinBase, async () => {
  const creada = await json(await enviar('/api/soporte/solicitudes', {
    categoria: 'ACCESO', origen: 'ASISTENTE', asunto: 'No me llega el codigo', descripcion: 'Al iniciar sesion no recibo el codigo.'
  }, MARIO));
  assert.equal(creada.status, 201, JSON.stringify(creada.cuerpo));
  const s = creada.cuerpo.solicitud;
  assert.equal(s.estado, 'ABIERTA');
  assert.equal(s.origen, 'ASISTENTE');
  assert.ok(Number.isInteger(s.folio));
  assert.equal(s.catedratico_id, undefined);
  assert.deepEqual(s.puede.cambiarA, ['CERRADA']);

  assert.equal((await pedir(`/api/soporte/solicitudes/${s.id}`, CARLA)).status, 404);
  assert.equal((await pedir(`/api/soporte/solicitudes/${s.id}`, ANA)).status, 404);
  const bandeja = await json(await pedir('/api/soporte/solicitudes?estado=PENDIENTES', ADMIN));
  assert.ok(bandeja.cuerpo.solicitudes.some((x) => x.id === s.id && x.puede.atender));

  const respuesta = await json(await enviar(`/api/soporte/solicitudes/${s.id}/mensajes`, { cuerpo: 'Revise su carpeta de correo no deseado.' }, ADMIN));
  assert.equal(respuesta.status, 201);
  assert.equal(respuesta.cuerpo.solicitud.estado, 'EN_PROCESO');
  assert.equal(respuesta.cuerpo.solicitud.atendida_por_nombre, 'Mesa Administrativa');

  const resuelta = await json(await enviar(`/api/soporte/solicitudes/${s.id}/estado`, { estado: 'RESUELTA', nota: 'Codigo reenviado.' }, ADMIN, 'PUT'));
  assert.equal(resuelta.status, 200, JSON.stringify(resuelta.cuerpo));
  assert.ok(resuelta.cuerpo.solicitud.resuelta_en);

  const reabre = await json(await enviar(`/api/soporte/solicitudes/${s.id}/mensajes`, { cuerpo: 'Sigue sin llegar.' }, MARIO));
  assert.equal(reabre.cuerpo.solicitud.estado, 'ABIERTA');
  assert.equal(reabre.cuerpo.solicitud.resuelta_en, null);

  const cerrada = await json(await enviar(`/api/soporte/solicitudes/${s.id}/estado`, { estado: 'CERRADA' }, MARIO, 'PUT'));
  assert.equal(cerrada.status, 200);
  assert.equal((await enviar(`/api/soporte/solicitudes/${s.id}/mensajes`, { cuerpo: 'Hola' }, MARIO)).status, 409);

  const detalle = await json(await pedir(`/api/soporte/solicitudes/${s.id}`, MARIO));
  const textos = detalle.cuerpo.mensajes.map((m) => m.cuerpo);
  assert.ok(textos.includes('Revise su carpeta de correo no deseado.'));
  assert.ok(textos.includes('Codigo reenviado.'));
  assert.ok(textos.some((t) => /resuelta a cerrada|abierta a cerrada/.test(t)));
  assert.ok(detalle.cuerpo.mensajes.some((m) => m.del_sistema));
});

test('soporte: quien abre no se atiende a si mismo ni salta estados', sinBase, async () => {
  const { cuerpo } = await json(await enviar('/api/soporte/solicitudes', {
    categoria: 'PLATAFORMAS', asunto: 'Moodle', descripcion: 'No vincula.'
  }, CARLA));
  const id = cuerpo.solicitud.id;
  const intento = await json(await enviar(`/api/soporte/solicitudes/${id}/estado`, { estado: 'RESUELTA' }, CARLA, 'PUT'));
  assert.equal(intento.status, 409);
  const ajeno = await json(await enviar(`/api/soporte/solicitudes/${id}/estado`, { estado: 'EN_PROCESO' }, ANA, 'PUT'));
  assert.equal(ajeno.status, 404);
  const invalido = await json(await enviar(`/api/soporte/solicitudes/${id}/estado`, { estado: 'ARCHIVADA' }, ADMIN, 'PUT'));
  assert.equal(invalido.status, 422);
  const correccionSinReclamo = await json(await enviar(`/api/soporte/solicitudes/${id}/estado`, { estado: 'RESUELTA', aplicarCorreccion: true }, ADMIN, 'PUT'));
  assert.equal(correccionSinReclamo.status, 409);
});

test('soporte: el reclamo de asistencia llega al titular y la correccion queda en la auditoria', sinBase, async () => {
  const ajeno = await json(await enviar('/api/soporte/solicitudes', {
    asunto: 'Asistencia', descripcion: 'No es mia', reclamo: { sesionId: d.sesionMario, estadoReclamado: 'PRESENTE' }
  }, CARLA));
  assert.equal(ajeno.status, 404);
  const deCatedratico = await json(await enviar('/api/soporte/solicitudes', {
    asunto: 'Asistencia', descripcion: 'x', reclamo: { sesionId: d.sesion, estadoReclamado: 'PRESENTE' }
  }, ANA));
  assert.equal(deCatedratico.status, 403);
  const igual = await json(await enviar('/api/soporte/solicitudes', {
    asunto: 'Asistencia', descripcion: 'x', reclamo: { sesionId: d.sesion, estadoReclamado: 'AUSENTE' }
  }, CARLA));
  assert.equal(igual.status, 422);

  const creada = await json(await enviar('/api/soporte/solicitudes', {
    origen: 'CONTROL_ASISTENCIA', asunto: 'Estuve presente el 2 de febrero',
    descripcion: 'Llegue a tiempo y firme la lista.', reclamo: { sesionId: d.sesion, estadoReclamado: 'PRESENTE' }
  }, CARLA));
  assert.equal(creada.status, 201, JSON.stringify(creada.cuerpo));
  const s = creada.cuerpo.solicitud;
  assert.equal(s.categoria, 'ASISTENCIA');
  assert.equal(s.clase_id, d.claseUno);
  assert.equal(s.fecha_sesion, '2026-02-02');
  assert.equal(s.estado_asistencia_registrado, 'AUSENTE');
  assert.equal(s.estado_asistencia_reclamado, 'PRESENTE');

  const repetido = await json(await enviar('/api/soporte/solicitudes', {
    asunto: 'Otra vez', descripcion: 'x', reclamo: { sesionId: d.sesion, estadoReclamado: 'EXCUSA' }
  }, CARLA));
  assert.equal(repetido.status, 409);
  assert.equal(repetido.cuerpo.codigo, 'RECLAMO_PENDIENTE');

  assert.equal((await pedir(`/api/soporte/solicitudes/${s.id}`, LUIS)).status, 404);
  const deAna = await json(await pedir(`/api/soporte/solicitudes?clase_id=${d.claseUno}&estado=PENDIENTES`, ANA));
  const visto = deAna.cuerpo.solicitudes.find((x) => x.id === s.id);
  assert.ok(visto, 'el titular ve el reclamo de su clase');
  assert.equal(visto.puede.atender, true);
  assert.equal(visto.puede.corregirAsistencia, true);

  const corregida = await json(await enviar(`/api/soporte/solicitudes/${s.id}/estado`,
    { estado: 'RESUELTA', aplicarCorreccion: true, nota: 'Verificado con la lista firmada.' }, ANA, 'PUT'));
  assert.equal(corregida.status, 200, JSON.stringify(corregida.cuerpo));
  assert.equal(corregida.cuerpo.solicitud.correccion_aplicada, true);
  assert.equal(corregida.cuerpo.solicitud.estado_asistencia_actual, 'PRESENTE');
  assert.equal(corregida.cuerpo.solicitud.puede.corregirAsistencia, false);
  assert.ok(!corregida.cuerpo.solicitud.puede.cambiarA.includes('EN_PROCESO'));

  const registro = await json(await pedir(`/api/estudiantes/${d.carla}/asistencia`, CARLA));
  assert.equal(registro.cuerpo.asistencia.find((a) => a.sesion_id === d.sesion).estado, 'PRESENTE');

  const auditoria = await uno(
    `SELECT a.valor_anterior, a.valor_nuevo, a.autor, u.proveedor_id
       FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id
      WHERE a.tabla = 'detalle_asistencia' AND a.estudiante_id = $1 AND a.campo = 'estado'
      ORDER BY a.cambiado_en DESC LIMIT 1`, [d.carla]);
  assert.equal(auditoria.valor_anterior, 'AUSENTE');
  assert.equal(auditoria.valor_nuevo, 'PRESENTE');
  assert.equal(auditoria.proveedor_id, 'user_sop_ana');

  const otraVez = await json(await enviar(`/api/soporte/solicitudes/${s.id}/estado`, { estado: 'EN_PROCESO' }, ANA, 'PUT'));
  assert.equal(otraVez.status, 409);
  const cierre = await json(await enviar(`/api/soporte/solicitudes/${s.id}/estado`, { estado: 'CERRADA' }, CARLA, 'PUT'));
  assert.equal(cierre.status, 200);
});

test('soporte: no se corrige un registro que el titular ya cambio despues del reclamo', sinBase, async () => {
  const creada = await json(await enviar('/api/soporte/solicitudes', {
    asunto: 'Tardanza', descripcion: 'Llegue a tiempo.', reclamo: { sesionId: d.otraSesion, estadoReclamado: 'PRESENTE' }
  }, CARLA));
  assert.equal(creada.status, 201, JSON.stringify(creada.cuerpo));
  const cambio = await json(await enviar(`/api/clases/${d.claseUno}/asistencia`, {
    fecha: '2026-02-03', registros: [{ estudiante_id: d.carla, estado: 'EXCUSA' }]
  }, ANA));
  assert.equal(cambio.status, 200);
  const detalle = await json(await pedir(`/api/soporte/solicitudes/${creada.cuerpo.solicitud.id}`, ANA));
  assert.equal(detalle.cuerpo.solicitud.puede.corregirAsistencia, false);
  const intento = await json(await enviar(`/api/soporte/solicitudes/${creada.cuerpo.solicitud.id}/estado`,
    { estado: 'RESUELTA', aplicarCorreccion: true }, ANA, 'PUT'));
  assert.equal(intento.status, 409);
  assert.equal(intento.cuerpo.codigo, 'ASISTENCIA_CAMBIO');
  const sigue = await uno('SELECT estado FROM solicitudes_soporte WHERE id = $1', [creada.cuerpo.solicitud.id]);
  assert.equal(sigue.estado, 'ABIERTA');
});

test('soporte: un usuario no acumula mas de diez solicitudes pendientes', sinBase, async () => {
  const pendientes = await uno(
    `SELECT count(*)::int AS n FROM solicitudes_soporte s JOIN usuarios u ON u.id = s.solicitante_id
      WHERE u.proveedor_id = 'user_sop_luis' AND s.estado IN ('ABIERTA', 'EN_PROCESO')`);
  for (let i = pendientes.n; i < 10; i += 1) {
    const r = await enviar('/api/soporte/solicitudes', { categoria: 'OTRO', asunto: `Consulta ${i}`, descripcion: 'Detalle' }, LUIS);
    assert.equal(r.status, 201);
  }
  const tope = await json(await enviar('/api/soporte/solicitudes', { categoria: 'OTRO', asunto: 'Una mas', descripcion: 'Detalle' }, LUIS));
  assert.equal(tope.status, 429);
  assert.equal(tope.cuerpo.codigo, 'DEMASIADAS_ABIERTAS');
});

test('soporte: la base rechaza reclamos incoherentes y mensajes alterados', sinBase, async () => {
  const usuario = await uno("SELECT id FROM usuarios WHERE proveedor_id = 'user_sop_carla'");
  const detalle = await uno('SELECT id FROM detalle_asistencia WHERE sesion_id = $1', [d.sesion]);
  await assert.rejects(base.db.consultar(
    `INSERT INTO solicitudes_soporte (institucion_id, solicitante_id, rol_solicitante, categoria, asunto, descripcion,
       clase_id, detalle_asistencia_id, estado_asistencia_registrado, estado_asistencia_reclamado)
     VALUES (institucion_predeterminada(), $1, 'ESTUDIANTE', 'ASISTENCIA', 'a', 'b', $2, $3, 'AUSENTE', 'PRESENTE')`,
    [usuario.id, d.claseDos, detalle.id]), /no pertenece a la clase/);
  await assert.rejects(base.db.consultar(
    `INSERT INTO solicitudes_soporte (institucion_id, solicitante_id, rol_solicitante, categoria, asunto, descripcion,
       estado_asistencia_registrado, estado_asistencia_reclamado)
     VALUES (institucion_predeterminada(), $1, 'ESTUDIANTE', 'ACCESO', 'a', 'b', 'AUSENTE', 'PRESENTE')`,
    [usuario.id]), /reclamo_solo_asistencia/);
  const mensaje = await uno('SELECT id FROM mensajes_soporte LIMIT 1');
  await assert.rejects(base.db.consultar("UPDATE mensajes_soporte SET cuerpo = 'alterado' WHERE id = $1", [mensaje.id]),
    /no se modifican/);
});
