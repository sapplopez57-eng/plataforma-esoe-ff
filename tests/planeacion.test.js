'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, como, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN } = require('./ayuda');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };

const ADMIN = como('ADMIN', 'user_pln_admin');
const ANA = como('CATEDRATICO', 'user_pln_ana');
const LUIS = como('CATEDRATICO', 'user_pln_luis');
const CARLA = como('ESTUDIANTE', 'user_pln_carla');
const MARIO = como('ESTUDIANTE', 'user_pln_mario');

let base;
let servidor;
let d;

const json = async (r) => ({ status: r.status, cuerpo: await r.json() });
const enviar = (ruta, cuerpo, quien, metodo = 'PUT') => servidor.enviar(ruta, cuerpo, quien, metodo);
const pedir = (ruta, quien) => servidor.pedir(ruta, { headers: quien });

before(async () => {
  if (!URL_ADMIN) return;
  base = await crearBaseDePrueba();
  const { db } = base;
  const uno = async (sql, params) => (await db.consultar(sql, params)).rows[0];

  const periodo = await uno(`INSERT INTO periodos_lectivos (codigo, nombre, modalidad, fecha_inicio, fecha_fin)
    VALUES ('PLN-P1', 'Periodo', 'SEMESTRAL', '2026-01-10', '2026-06-30') RETURNING id`);
  const promA = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('PLN-A', 'A', 2026, 2028) RETURNING id");
  const promB = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('PLN-B', 'B', 2025, 2027) RETURNING id");
  const matUno = await uno("INSERT INTO materias (codigo, nombre) VALUES ('PLN-M1', 'Estrategia') RETURNING id");
  const matDos = await uno("INSERT INTO materias (codigo, nombre) VALUES ('PLN-M2', 'Gestion') RETURNING id");
  const catUno = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('PLN-C1', 'Ana', 'Reyes', 'Dra.') RETURNING id");
  const catDos = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('PLN-C2', 'Luis', 'Mejia', 'Msc.') RETURNING id");
  const estUno = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ('PLN-E1', 'PLN-E1', 'Carla', 'Diaz', '2000-03-01', $1) RETURNING id`, [promA.id]);
  const estDos = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ('PLN-E2', 'PLN-E2', 'Mario', 'Lopez', '1999-07-12', $1) RETURNING id`, [promB.id]);
  const claseUno = await uno(`INSERT INTO clases (codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
    VALUES ('PLN-101', $1, $2, $3, $4, 'L-M 08:00') RETURNING id`, [periodo.id, promA.id, matUno.id, catUno.id]);
  const claseDos = await uno(`INSERT INTO clases (codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
    VALUES ('PLN-202', $1, $2, $3, $4, 'J 10:00') RETURNING id`, [periodo.id, promB.id, matDos.id, catDos.id]);

  const liga = (proveedor, rol, referencia) => db.consultar(
    `INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, referencia_id) VALUES ($1, $2, $3, $1, $4)`,
    [proveedor.replace('user_pln_', ''), proveedor, rol, referencia]);
  await liga('user_pln_admin', 'ADMIN', null);
  await liga('user_pln_ana', 'CATEDRATICO', catUno.id);
  await liga('user_pln_luis', 'CATEDRATICO', catDos.id);
  await liga('user_pln_carla', 'ESTUDIANTE', estUno.id);
  await liga('user_pln_mario', 'ESTUDIANTE', estDos.id);

  servidor = await levantar(ENTORNO_CON_SESION, { db });
  d = { claseUno: claseUno.id, claseDos: claseDos.id };
});

after(async () => {
  await servidor?.cerrar();
  await base?.cerrar();
});

test('planeacion: el titular crea la planeacion de su clase y la publica', sinBase, async () => {
  const creada = await json(await enviar(`/api/clases/${d.claseUno}/planeacion`,
    { nivel: 'MAESTRIA', modalidad: 'HIBRIDA', total_horas: 120, creditos: 8,
      proposito: 'Formar lideres', competencias: 'Analisis estrategico',
      resultados_aprendizaje: 'Disena planes', metodologia: 'Estudio de casos',
      politica_evaluacion: 'Integridad academica', bibliografia_basica: 'Clausewitz' }, ANA));
  assert.equal(creada.status, 201, JSON.stringify(creada.cuerpo));
  assert.equal(creada.cuerpo.planeacion.nivel, 'MAESTRIA');
  assert.equal(creada.cuerpo.planeacion.publicada, false);

  const publicada = await json(await enviar(`/api/clases/${d.claseUno}/planeacion`,
    { nivel: 'MAESTRIA', modalidad: 'HIBRIDA', total_horas: 120, publicada: true }, ANA));
  assert.equal(publicada.status, 200);
  assert.equal(publicada.cuerpo.planeacion.publicada, true);
});

test('planeacion: rechaza nivel o modalidad fuera del catalogo', sinBase, async () => {
  const r = await json(await enviar(`/api/clases/${d.claseUno}/planeacion`,
    { nivel: 'DOCTORADO', modalidad: 'HIBRIDA', total_horas: 10 }, ANA));
  assert.equal(r.status, 422);
  assert.ok(r.cuerpo.campos.nivel);
});

test('planeacion: las sesiones se agregan y la ponderacion total no supera 100', sinBase, async () => {
  const s1 = await json(await servidor.enviar(`/api/clases/${d.claseUno}/planeacion/sesiones`,
    { orden: 1, semana: 1, tema: 'Fundamentos', horas: 4, evaluacion: 'Control de lectura', ponderacion: 60 }, ANA, 'POST'));
  assert.equal(s1.status, 201, JSON.stringify(s1.cuerpo));
  const s2 = await json(await servidor.enviar(`/api/clases/${d.claseUno}/planeacion/sesiones`,
    { orden: 2, semana: 2, tema: 'Casos', horas: 4, evaluacion: 'Ensayo', ponderacion: 45 }, ANA, 'POST'));
  assert.equal(s2.status, 422, 'la suma 105 debe rechazarse');
  assert.ok(s2.cuerpo.campos.ponderacion);
  const s2b = await json(await servidor.enviar(`/api/clases/${d.claseUno}/planeacion/sesiones`,
    { orden: 2, semana: 2, tema: 'Casos', horas: 4, evaluacion: 'Ensayo', ponderacion: 40 }, ANA, 'POST'));
  assert.equal(s2b.status, 201);
  d.sesion = s2b.cuerpo.sesion.id;

  const dup = await json(await servidor.enviar(`/api/clases/${d.claseUno}/planeacion/sesiones`,
    { orden: 1, semana: 3, tema: 'Repite orden' }, ANA, 'POST'));
  assert.equal(dup.status, 409);
});

test('planeacion: el estudiante inscrito solo ve la planeacion publicada y sin ella responde 404', sinBase, async () => {
  const ve = await json(await pedir(`/api/clases/${d.claseUno}/planeacion`, CARLA));
  assert.equal(ve.status, 200);
  assert.equal(ve.cuerpo.planeacion.nivel, 'MAESTRIA');
  assert.equal(ve.cuerpo.sesiones.length, 2);
  assert.equal(ve.cuerpo.sesiones[0].orden, 1);

  const ajeno = await json(await pedir(`/api/clases/${d.claseUno}/planeacion`, MARIO));
  assert.equal(ajeno.status, 403, 'un estudiante de otra promocion no accede a la clase');
});

test('planeacion: el estudiante no ve una planeacion en borrador', sinBase, async () => {
  const creada = await json(await enviar(`/api/clases/${d.claseDos}/planeacion`,
    { nivel: 'DIPLOMADO', modalidad: 'VIRTUAL', total_horas: 40 }, LUIS));
  assert.equal(creada.status, 201);
  const oculta = await json(await pedir(`/api/clases/${d.claseDos}/planeacion`, MARIO));
  assert.equal(oculta.status, 404, 'en borrador el estudiante no la ve');
  const admin = await json(await pedir(`/api/clases/${d.claseDos}/planeacion`, ADMIN));
  assert.equal(admin.status, 200, 'la administracion si la ve en borrador');
});

test('planeacion: un catedratico ajeno no puede escribir ni editar sesiones', sinBase, async () => {
  const escribe = await json(await enviar(`/api/clases/${d.claseUno}/planeacion`,
    { nivel: 'PREGRADO', modalidad: 'PRESENCIAL', total_horas: 64 }, LUIS));
  assert.equal(escribe.status, 403);
  const edita = await json(await enviar(`/api/planeacion-sesiones/${d.sesion}`, { tema: 'Secuestrada' }, LUIS));
  assert.equal(edita.status, 403);
});

test('planeacion: el titular borra la planeacion completa y el ajeno no', sinBase, async () => {
  const ajeno = await enviar(`/api/clases/${d.claseUno}/planeacion`, undefined, LUIS, 'DELETE');
  assert.equal(ajeno.status, 403);
  const sinPlan = await enviar(`/api/clases/${d.claseDos}/planeacion`, undefined, ADMIN, 'DELETE');
  assert.equal(sinPlan.status, 204, 'la administracion borra la planeacion en borrador');
  const ya = await json(await pedir(`/api/clases/${d.claseDos}/planeacion`, ADMIN));
  assert.equal(ya.status, 404, 'ya no existe');
  const otra = await enviar(`/api/clases/${d.claseDos}/planeacion`, undefined, ADMIN, 'DELETE');
  assert.equal(otra.status, 404, 'borrar lo que no existe responde 404');
});

test('planeacion: el titular edita y borra una sesion', sinBase, async () => {
  const edita = await json(await enviar(`/api/planeacion-sesiones/${d.sesion}`, { tema: 'Casos avanzados', ponderacion: 30 }, ANA));
  assert.equal(edita.status, 200);
  assert.equal(edita.cuerpo.sesion.tema, 'Casos avanzados');
  const borra = await enviar(`/api/planeacion-sesiones/${d.sesion}`, undefined, ANA, 'DELETE');
  assert.equal(borra.status, 204);
  const quedan = await json(await pedir(`/api/clases/${d.claseUno}/planeacion`, ANA));
  assert.equal(quedan.cuerpo.sesiones.length, 1);
});
