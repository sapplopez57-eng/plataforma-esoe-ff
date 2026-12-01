'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, como, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN } = require('./ayuda');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };
const ADMIN = como('ADMIN', 'user_perfil_admin');

let base;
let app;

const json = async (r) => ({ status: r.status, cuerpo: await r.json() });

before(async () => {
  if (!URL_ADMIN) return;
  base = await crearBaseDePrueba();
  app = await levantar(ENTORNO_CON_SESION, { db: base.db });
  const { rows } = await base.db.consultar("SELECT id FROM instituciones WHERE codigo = 'ESOE'");
  const esoe = rows[0].id;
  await base.db.consultar(
    "INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, institucion_id) VALUES ('admin@esoe.example', 'user_perfil_admin', 'ADMIN', 'Admin', $1)", [esoe]);
  const crear = async (ruta, cuerpo) => {
    const r = await json(await app.enviar(ruta, cuerpo, ADMIN));
    assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
    return Object.values(r.cuerpo)[0];
  };
  const promocion = await crear('/api/promociones', { codigo: 'PF-P', nombre: 'Promocion Perfil', anio_ingreso: 2026, anio_egreso: 2027 });
  const una = await crear('/api/estudiantes', { codigo_alumno: '5001', dni: 'PERFIL-0001', nombres: 'Ana', apellidos: 'Uno', fecha_nacimiento: '2004-05-05', promocion_id: promocion.id });
  const otra = await crear('/api/estudiantes', { codigo_alumno: '5002', dni: 'PERFIL-0002', nombres: 'Bea', apellidos: 'Dos', fecha_nacimiento: '2004-05-05', promocion_id: promocion.id });
  await base.db.consultar(
    `INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, institucion_id, referencia_id)
     VALUES ('ana@esoe.example', 'user_perfil_ana', 'ESTUDIANTE', 'Ana Uno', $1, $2), ('bea@esoe.example', 'user_perfil_bea', 'ESTUDIANTE', 'Bea Dos', $1, $3)`,
    [esoe, una.id, otra.id]);
});

after(async () => {
  await app?.cerrar();
  await base?.cerrar();
});

test('perfil: sin sesion no hay perfil', sinBase, async () => {
  assert.equal((await app.pedir('/api/mi-perfil')).status, 401);
});

test('perfil: cada estudiante ve solo su cuenta y su expediente, sin datos sensibles', sinBase, async () => {
  const ana = await json(await app.pedir('/api/mi-perfil', { headers: como('ESTUDIANTE', 'user_perfil_ana') }));
  assert.equal(ana.status, 200);
  assert.equal(ana.cuerpo.cuenta.correo, 'ana@esoe.example');
  assert.equal(ana.cuerpo.cuenta.institucion.codigo, 'ESOE');
  assert.equal(ana.cuerpo.expediente.codigo_alumno, '5001');
  assert.equal(ana.cuerpo.expediente.promocion_nombre, 'Promocion Perfil');
  assert.equal(ana.cuerpo.expediente.dni, undefined, 'el perfil no devuelve el DNI');
  assert.equal(ana.cuerpo.expediente.fecha_nacimiento, undefined);
  const bea = await json(await app.pedir('/api/mi-perfil', { headers: como('ESTUDIANTE', 'user_perfil_bea') }));
  assert.equal(bea.cuerpo.expediente.codigo_alumno, '5002');
  assert.equal(ana.status === 200 && ana.cuerpo.cuenta.correo !== bea.cuerpo.cuenta.correo, true);
});

test('perfil: abrir sesion registra el ultimo acceso, como maximo cada 10 minutos', sinBase, async () => {
  const ana = como('ESTUDIANTE', 'user_perfil_ana');
  await base.db.consultar("UPDATE usuarios SET ultimo_acceso = NULL WHERE proveedor_id = 'user_perfil_ana'");
  assert.equal((await app.pedir('/api/sesion', { headers: ana })).status, 200);
  const primero = (await json(await app.pedir('/api/mi-perfil', { headers: ana }))).cuerpo.cuenta.ultimoAcceso;
  assert.ok(primero, 'queda registrado');
  await app.pedir('/api/sesion', { headers: ana });
  const segundo = (await json(await app.pedir('/api/mi-perfil', { headers: ana }))).cuerpo.cuenta.ultimoAcceso;
  assert.equal(segundo, primero, 'no se reescribe en cada peticion');
  await base.db.consultar("UPDATE usuarios SET ultimo_acceso = NOW() - INTERVAL '1 hour' WHERE proveedor_id = 'user_perfil_ana'");
  await app.pedir('/api/sesion', { headers: ana });
  const tercero = (await json(await app.pedir('/api/mi-perfil', { headers: ana }))).cuerpo.cuenta.ultimoAcceso;
  assert.ok(new Date(tercero) > new Date(primero) - 1, 'se renueva pasado el intervalo');
  assert.ok(Date.now() - new Date(tercero).getTime() < 60000);
});

test('perfil: la administracion ve su cuenta sin expediente', sinBase, async () => {
  const r = await json(await app.pedir('/api/mi-perfil', { headers: ADMIN }));
  assert.equal(r.status, 200);
  assert.equal(r.cuerpo.cuenta.rol, 'ADMIN');
  assert.equal(r.cuerpo.expediente, null);
});

test('cabeceras: politica de permisos, sin indexacion y paginas que se revalidan', async () => {
  const servidor = await levantar({ NODE_ENV: 'test' });
  try {
    const r = await servidor.pedir('/');
    assert.match(r.headers.get('permissions-policy'), /camera=\(\)/);
    assert.match(r.headers.get('permissions-policy'), /microphone=\(\)/);
    assert.match(r.headers.get('x-robots-tag'), /noindex/);
    assert.match(r.headers.get('x-robots-tag'), /noai/);
    assert.equal(r.headers.get('cache-control'), 'no-cache');
    const robots = await servidor.pedir('/robots.txt');
    assert.equal(robots.status, 200);
    assert.match(await robots.text(), /User-agent: \*\nDisallow: \//);
    const api = await servidor.pedir('/api/health');
    assert.match(api.headers.get('x-robots-tag'), /noindex/);
  } finally {
    await servidor.cerrar();
  }
});
