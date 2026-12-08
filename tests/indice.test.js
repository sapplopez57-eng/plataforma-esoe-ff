'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, como, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN } = require('./ayuda');
const { indiceDelEstudiante, resumir, nivelDe } = require('../src/academico/indice');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };

const ADMIN = como('ADMIN', 'user_ind_admin');
const ANA = como('CATEDRATICO', 'user_ind_ana');
const LUIS = como('CATEDRATICO', 'user_ind_luis');
const CARLA = como('ESTUDIANTE', 'user_ind_carla');
const PEDRO = como('ESTUDIANTE', 'user_ind_pedro');

let base;
let servidor;
const d = {};

const json = async (r) => ({ status: r.status, cuerpo: await r.json() });
const pedir = (ruta, quien) => servidor.pedir(ruta, { headers: quien });
const uno = async (sql, params) => (await base.db.consultar(sql, params)).rows[0];

before(async () => {
  if (!URL_ADMIN) return;
  base = await crearBaseDePrueba();
  const p1 = await uno(`INSERT INTO periodos_lectivos (codigo, nombre, modalidad, fecha_inicio, fecha_fin)
    VALUES ('IND-2025', 'Primer semestre', 'SEMESTRAL', CURRENT_DATE - 400, CURRENT_DATE - 220) RETURNING id`);
  const p2 = await uno(`INSERT INTO periodos_lectivos (codigo, nombre, modalidad, fecha_inicio, fecha_fin)
    VALUES ('IND-2026', 'Segundo semestre', 'SEMESTRAL', CURRENT_DATE - 30, CURRENT_DATE + 120) RETURNING id`);
  const promA = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('IND-A', 'A', 2025, 2027) RETURNING id");
  const promB = await uno("INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('IND-B', 'B', 2025, 2027) RETURNING id");
  const materia = (codigo, nombre, uv) => uno('INSERT INTO materias (codigo, nombre, unidades_valorativas) VALUES ($1, $2, $3) RETURNING id', [codigo, nombre, uv]);
  const topo = await materia('IND-M1', 'Topografia', 4);
  const etica = await materia('IND-M2', 'Etica', 2);
  const tactica = await materia('IND-M3', 'Tactica', 5);
  const ana = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('IND-C1', 'Ana', 'Reyes', 'Dra.') RETURNING id");
  const luis = await uno("INSERT INTO catedraticos (dni, nombres, apellidos, titulo) VALUES ('IND-C2', 'Luis', 'Mejia', 'Msc.') RETURNING id");
  const estudiante = (codigo, nombre, apellido, prom) => uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id)
    VALUES ($1, $1, $2, $3, '2000-03-01', $4) RETURNING id`, [codigo, nombre, apellido, prom]);
  const carla = await estudiante('IND-E1', 'Carla', 'Diaz', promA.id);
  const pedro = await estudiante('IND-E2', 'Pedro', 'Alvarez', promA.id);
  const sofia = await estudiante('IND-E3', 'Sofia', 'Banegas', promA.id);
  const mario = await estudiante('IND-E4', 'Mario', 'Lopez', promB.id);
  const clase = (codigo, periodo, prom, mat, cat) => uno(`INSERT INTO clases (codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
    VALUES ($1, $2, $3, $4, $5, 'L 08:00') RETURNING id`, [codigo, periodo, prom, mat, cat]);
  const c1 = await clase('IND-101', p1.id, promA.id, topo.id, ana.id);
  const c2 = await clase('IND-102', p1.id, promA.id, etica.id, luis.id);
  const c3 = await clase('IND-201', p2.id, promA.id, tactica.id, ana.id);
  const c4 = await clase('IND-301', p2.id, promB.id, tactica.id, luis.id);
  const notas = (claseId, estudianteId, n) => base.db.consultar(
    'INSERT INTO calificaciones (clase_id, estudiante_id, parcial_1, parcial_2, parcial_3, acumulativo) VALUES ($1, $2, $3, $3, $3, $3)',
    [claseId, estudianteId, n]);
  await notas(c1.id, carla.id, 90);
  await notas(c2.id, carla.id, 60);
  await notas(c3.id, carla.id, 80);
  await notas(c1.id, pedro.id, 80);
  await notas(c2.id, pedro.id, 80);
  await notas(c3.id, pedro.id, 80);
  await notas(c4.id, mario.id, 95);
  const liga = (proveedor, rol, nombre, referencia) => uno(
    'INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, referencia_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [proveedor.replace('user_ind_', ''), proveedor, rol, nombre, referencia]);
  await liga('user_ind_admin', 'ADMIN', 'Direccion Academica', null);
  await liga('user_ind_ana', 'CATEDRATICO', 'Ana Reyes', ana.id);
  await liga('user_ind_luis', 'CATEDRATICO', 'Luis Mejia', luis.id);
  await liga('user_ind_carla', 'ESTUDIANTE', 'Carla Diaz', carla.id);
  await liga('user_ind_pedro', 'ESTUDIANTE', 'Pedro Alvarez', pedro.id);
  Object.assign(d, { carla: carla.id, pedro: pedro.id, sofia: sofia.id, mario: mario.id, promA: promA.id, p1: p1.id, p2: p2.id });
  servidor = await levantar(ENTORNO_CON_SESION, { db: base.db });
});

after(async () => {
  await servidor?.cerrar();
  await base?.cerrar();
});

test('indice: pondera cada nota por sus unidades valorativas y clasifica el nivel', () => {
  const r = resumir([
    { nota_final: 90, unidades_valorativas: 4 },
    { nota_final: 60, unidades_valorativas: 2 }
  ]);
  assert.equal(r.indice, 80);
  assert.equal(r.uv_cursadas, 6);
  assert.equal(r.uv_aprobadas, 4);
  assert.equal(r.aprobadas, 1);
  assert.equal(r.reprobadas, 1);
  assert.equal(r.nivel, 'DISTINCION');
  assert.equal(resumir([]).indice, null);
  assert.equal(nivelDe(95), 'EXCELENCIA');
  assert.equal(nivelDe(70), 'SATISFACTORIO');
  assert.equal(nivelDe(69.99), 'EN_RIESGO');
  assert.equal(nivelDe(null), null);
});

test('indice: separa periodos en orden, acumula y marca el periodo en curso como provisional', () => {
  const fila = (periodo, inicio, fin, nota, uv, nombre) => ({
    periodo_id: periodo, periodo_codigo: periodo, periodo_nombre: periodo, fecha_inicio: inicio, fecha_fin: fin,
    clase_id: `${periodo}-${nombre}`, codigo_clase: nombre, materia_codigo: nombre, materia_nombre: nombre, unidades_valorativas: uv, nota_final: nota
  });
  const r = indiceDelEstudiante([
    fila('B', '2026-07-01', '2026-12-31', 80, 5, 'Tactica'),
    fila('A', '2026-01-01', '2026-06-30', 90, 4, 'Topografia'),
    fila('A', '2026-01-01', '2026-06-30', 60, 2, 'Etica')
  ], new Date('2026-10-01T12:00:00'));
  assert.deepEqual(r.periodos.map((p) => p.codigo), ['A', 'B']);
  assert.equal(r.periodos[0].indice, 80);
  assert.equal(r.periodos[0].en_curso, false);
  assert.equal(r.periodos[1].indice, 80);
  assert.equal(r.periodos[1].en_curso, true);
  assert.equal(r.periodos[1].indice_acumulado, 80);
  assert.deepEqual(r.periodos[0].detalle.map((c) => c.materia_nombre), ['Etica', 'Topografia']);
  assert.equal(r.global.indice, 80);
  assert.equal(r.global.uv_cursadas, 11);
  assert.equal(r.global.en_curso, true);
});

test('indice: el estudiante consulta el suyo y no el ajeno', sinBase, async () => {
  const propio = await json(await pedir(`/api/estudiantes/${d.carla}/indice`, CARLA));
  assert.equal(propio.status, 200);
  assert.equal(propio.cuerpo.estudiante.codigo_alumno, 'IND-E1');
  assert.equal(propio.cuerpo.global.indice, 80);
  assert.equal(propio.cuerpo.global.uv_cursadas, 11);
  assert.equal(propio.cuerpo.global.uv_aprobadas, 9);
  assert.equal(propio.cuerpo.periodos.length, 2);
  assert.equal(propio.cuerpo.periodos[0].codigo, 'IND-2025');
  assert.equal(propio.cuerpo.periodos[0].indice, 80);
  assert.equal(propio.cuerpo.periodos[0].en_curso, false);
  assert.equal(propio.cuerpo.periodos[1].en_curso, true);
  assert.equal((await pedir(`/api/estudiantes/${d.pedro}/indice`, CARLA)).status, 403);
  assert.equal((await pedir(`/api/estudiantes/${d.carla}/indice`, PEDRO)).status, 403);
  assert.equal((await pedir(`/api/estudiantes/${d.carla}/indice`, ANA)).status, 200);
  assert.equal((await pedir(`/api/estudiantes/${d.mario}/indice`, ANA)).status, 403);
  assert.equal((await pedir('/api/estudiantes/no-es-uuid/indice', ADMIN)).status, 404);
  const sinNotas = await json(await pedir(`/api/estudiantes/${d.sofia}/indice`, ADMIN));
  assert.equal(sinNotas.cuerpo.global.indice, null);
  assert.deepEqual(sinNotas.cuerpo.periodos, []);
  assert.equal((await servidor.pedir(`/api/estudiantes/${d.carla}/indice`)).status, 401);
});

test('indice: el cuadro ordena por indice, comparte la posicion en empates y respeta el alcance de cada rol', sinBase, async () => {
  assert.equal((await pedir('/api/indices', CARLA)).status, 403);
  assert.equal((await pedir('/api/indices?promocion_id=x', ADMIN)).status, 422);
  const todos = await json(await pedir('/api/indices', ADMIN));
  assert.equal(todos.status, 200);
  assert.deepEqual(todos.cuerpo.indices.map((f) => f.estudiante.codigo_alumno), ['IND-E4', 'IND-E2', 'IND-E1', 'IND-E3']);
  assert.deepEqual(todos.cuerpo.indices.map((f) => f.posicion), [1, 2, 2, null]);
  assert.equal(todos.cuerpo.resumen.con_indice, 3);
  assert.equal(todos.cuerpo.resumen.excelencia, 1);

  const promocion = await json(await pedir(`/api/indices?promocion_id=${d.promA}`, ADMIN));
  assert.equal(promocion.cuerpo.resumen.estudiantes, 3);

  const delPeriodo = await json(await pedir(`/api/indices?promocion_id=${d.promA}&periodo_id=${d.p1}`, ADMIN));
  const porCodigo = Object.fromEntries(delPeriodo.cuerpo.indices.map((f) => [f.estudiante.codigo_alumno, f]));
  assert.equal(porCodigo['IND-E1'].periodo.indice, 80);
  assert.equal(porCodigo['IND-E2'].periodo.indice, 80);
  assert.equal(porCodigo['IND-E1'].posicion, 1);
  assert.equal(porCodigo['IND-E2'].posicion, 1);
  assert.equal(porCodigo['IND-E3'].posicion, null);

  const deAna = await json(await pedir('/api/indices', ANA));
  assert.ok(deAna.cuerpo.indices.every((f) => f.estudiante.promocion_codigo === 'IND-A'));
  const deLuis = await json(await pedir('/api/indices', LUIS));
  assert.equal(deLuis.cuerpo.resumen.estudiantes, 4);
});
