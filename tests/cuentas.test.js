'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, como, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN } = require('./ayuda');
const { claveTemporal } = require('../src/academico/cuentas');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };
const ADMIN = como('ADMIN', 'user_cuentas_admin');

let base;
let app;
let d;
const proveedor = {
  creadas: [], eliminadas: [], claves: [], bloqueos: [], fallarCon: null,
  async crear(datos) {
    if (this.fallarCon) { const e = this.fallarCon; this.fallarCon = null; throw e; }
    const id = `user_nuevo_${this.creadas.length + 1}`;
    this.creadas.push({ id, ...datos });
    return { id };
  },
  async eliminar(id) { this.eliminadas.push(id); },
  async cambiarClave(id, clave) { this.claves.push({ id, clave }); },
  async bloquear(id, bloqueado) { this.bloqueos.push({ id, bloqueado }); }
};

const json = async (r) => ({ status: r.status, cuerpo: await r.json() });
const crear = async (ruta, cuerpo) => {
  const r = await json(await app.enviar(ruta, cuerpo, ADMIN));
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  return Object.values(r.cuerpo)[0];
};

before(async () => {
  if (!URL_ADMIN) return;
  base = await crearBaseDePrueba();
  app = await levantar(ENTORNO_CON_SESION, { db: base.db, proveedorDeCuentas: proveedor });
  const { rows } = await base.db.consultar("SELECT id FROM instituciones WHERE codigo = 'ESOE'");
  await base.db.consultar(
    `INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, institucion_id, es_root)
     VALUES ('root@esoe.example', 'user_cuentas_admin', 'ADMIN', 'Root', $1, TRUE)`, [rows[0].id]);
  const promocion = await crear('/api/promociones', { codigo: 'CU-P', nombre: 'Promocion', anio_ingreso: 2026, anio_egreso: 2027 });
  const estudiante = await crear('/api/estudiantes', { codigo_alumno: '7001', dni: 'CU-DNI-1', nombres: 'Lucia', apellidos: 'Mejia',
    fecha_nacimiento: '2004-05-05', promocion_id: promocion.id });
  const catedratico = await crear('/api/catedraticos', { dni: 'CU-DNI-C', nombres: 'Mario', apellidos: 'Paz', titulo: 'Ing.' });
  d = { estudiante, catedratico };
});

after(async () => {
  await app?.cerrar();
  await base?.cerrar();
});

test('cuentas: la clave temporal es larga, variada y distinta cada vez', () => {
  const a = claveTemporal();
  assert.ok(a.length >= 20);
  assert.match(a, /[A-Z]/);
  assert.notEqual(a, claveTemporal());
});

test('cuentas: la administracion crea el acceso de un estudiante ligado a su expediente', sinBase, async () => {
  const r = await json(await app.enviar('/api/cuentas', { rol: 'ESTUDIANTE', referencia_id: d.estudiante.id, correo: 'Lucia@Esoe.example' }, ADMIN));
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  assert.equal(r.cuerpo.cuenta.correo, 'lucia@esoe.example');
  assert.equal(r.cuerpo.cuenta.referencia_id, d.estudiante.id);
  assert.ok(r.cuerpo.claveTemporal.length >= 20);
  const creada = proveedor.creadas.at(-1);
  assert.equal(creada.rol, 'ESTUDIANTE');
  assert.equal(creada.nombres, 'Lucia');
  assert.equal(creada.clave, r.cuerpo.claveTemporal);
  const repetida = await json(await app.enviar('/api/cuentas', { rol: 'ESTUDIANTE', referencia_id: d.estudiante.id, correo: 'otra@esoe.example' }, ADMIN));
  assert.equal(repetida.status, 409);
  assert.equal(repetida.cuerpo.codigo, 'YA_TIENE_CUENTA');
});

test('cuentas: valida datos y no deja la cuenta a medias si la base falla', sinBase, async () => {
  const mal = await json(await app.enviar('/api/cuentas', { rol: 'JEFE', correo: 'no-es-correo' }, ADMIN));
  assert.equal(mal.status, 422);
  assert.ok(mal.cuerpo.campos.rol && mal.cuerpo.campos.correo);
  const ajeno = await json(await app.enviar('/api/cuentas', { rol: 'CATEDRATICO', referencia_id: '11111111-1111-4111-8111-111111111111', correo: 'x@esoe.example' }, ADMIN));
  assert.equal(ajeno.status, 404);
  proveedor.fallarCon = Object.assign(new Error('duplicado'), { errors: [{ code: 'form_identifier_exists' }] });
  const enUso = await json(await app.enviar('/api/cuentas', { rol: 'CATEDRATICO', referencia_id: d.catedratico.id, correo: 'mario@esoe.example' }, ADMIN));
  assert.equal(enUso.status, 409);
  const { rows } = await base.db.consultar('SELECT count(*)::integer AS total FROM usuarios WHERE referencia_id = $1', [d.catedratico.id]);
  assert.equal(rows[0].total, 0);
});

test('cuentas: estudiantes y catedraticos no gestionan credenciales', sinBase, async () => {
  for (const rol of ['ESTUDIANTE', 'CATEDRATICO']) {
    assert.equal((await app.enviar('/api/cuentas', { rol: 'ADMIN', correo: 'a@b.cd', nombre: 'X' }, como(rol, 'user_cualquiera'))).status, 403);
    assert.equal((await app.pedir('/api/cuentas', { headers: como(rol, 'user_cualquiera') })).status, 403);
  }
});

test('cuentas: se desactiva, se reactiva y se restablece la clave; la propia y la root estan protegidas', sinBase, async () => {
  const { cuentas } = (await json(await app.pedir('/api/cuentas', { headers: ADMIN }))).cuerpo;
  const alumna = cuentas.find((c) => c.correo === 'lucia@esoe.example');
  const propia = cuentas.find((c) => c.es_root);
  const apagar = await json(await app.enviar(`/api/cuentas/${alumna.id}/estado`, { activo: false }, ADMIN, 'PATCH'));
  assert.equal(apagar.status, 200);
  assert.deepEqual(proveedor.bloqueos.at(-1), { id: 'user_nuevo_1', bloqueado: true });
  const bloqueada = await app.pedir('/api/sesion', { headers: como('ESTUDIANTE', 'user_nuevo_1') });
  assert.equal(bloqueada.status, 200);
  assert.equal((await app.pedir('/api/materias', { headers: como('ESTUDIANTE', 'user_nuevo_1') })).status, 403, 'la cuenta desactivada no entra a los datos');
  assert.equal((await app.enviar(`/api/cuentas/${alumna.id}/estado`, { activo: true }, ADMIN, 'PATCH')).status, 200);
  const nueva = await json(await app.enviar(`/api/cuentas/${alumna.id}/clave`, {}, ADMIN));
  assert.equal(nueva.status, 200);
  assert.equal(proveedor.claves.at(-1).clave, nueva.cuerpo.claveTemporal);
  assert.equal((await app.enviar(`/api/cuentas/${propia.id}/estado`, { activo: false }, ADMIN, 'PATCH')).status, 403);
});
