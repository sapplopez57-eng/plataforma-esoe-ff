'use strict';

const crypto = require('node:crypto');
const { Client } = require('pg');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crearBaseDePrueba, URL_ADMIN } = require('./ayuda');
const { prepararPermisos } = require('../scripts/preparar-base');

const sinBase = URL_ADMIN ? false : { skip: 'Sin PRUEBAS_DATABASE_URL' };

async function ejecutarFormato(cliente, plantilla, valor) {
  const { rows } = await cliente.query('SELECT format($1::text, $2::text) AS sql', [plantilla, valor]);
  return cliente.query(rows[0].sql);
}

test('base: las funciones tienen ruta de busqueda fija y solo la aplicacion las ejecuta', sinBase, async () => {
  const base = await crearBaseDePrueba();
  const rol = `app_${crypto.randomBytes(6).toString('hex')}`;
  const ajeno = `ajeno_${crypto.randomBytes(6).toString('hex')}`;
  const clave = crypto.randomBytes(24).toString('hex');
  const { rows } = await base.db.consultar('SELECT current_database() AS nombre');
  const url = new URL(URL_ADMIN);
  url.pathname = `/${rows[0].nombre}`;
  const propietario = new Client({ connectionString: url.toString() });
  let aplicacion;
  await propietario.connect();
  try {
    const { rows: sinRuta } = await propietario.query(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prolang <> (SELECT oid FROM pg_language WHERE lanname = 'c')
          AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`);
    assert.deepEqual(sinRuta.map((f) => f.proname), [], 'toda funcion propia fija su search_path');

    await prepararPermisos(propietario, clave, rol);
    await ejecutarFormato(propietario, 'CREATE ROLE %I NOLOGIN', ajeno);
    const { rows: [privilegios] } = await propietario.query(
      `SELECT has_function_privilege($1, 'public.institucion_predeterminada()', 'EXECUTE') AS ajeno,
              has_function_privilege($2, 'public.institucion_predeterminada()', 'EXECUTE') AS aplicacion`, [ajeno, rol]);
    assert.equal(privilegios.ajeno, false, 'un rol cualquiera no ejecuta funciones');
    assert.equal(privilegios.aplicacion, true);

    const { rows: ajustes } = await propietario.query(
      `SELECT unnest(s.setconfig) AS ajuste FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname = $1`, [rol]);
    const lista = ajustes.map((a) => a.ajuste);
    for (const esperado of ['statement_timeout=15s', 'idle_in_transaction_session_timeout=30s', 'lock_timeout=5s']) {
      assert.ok(lista.includes(esperado), `falta ${esperado}`);
    }

    url.username = rol;
    url.password = clave;
    aplicacion = new Client({ connectionString: url.toString() });
    await aplicacion.connect();
    const { rows: [insertado] } = await aplicacion.query(
      "INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo) VALUES ('endurecido@esoe.example', 'user_endurecido', 'ADMIN', 'Prueba') RETURNING institucion_id");
    assert.ok(insertado.institucion_id, 'el valor por defecto sigue funcionando para la aplicacion');
    assert.equal((await aplicacion.query('SHOW statement_timeout')).rows[0].statement_timeout, '15s');
  } finally {
    await aplicacion?.end();
    for (const nombre of [rol, ajeno]) {
      await ejecutarFormato(propietario, 'DROP OWNED BY %I', nombre).catch(() => {});
      await ejecutarFormato(propietario, 'DROP ROLE IF EXISTS %I', nombre).catch(() => {});
    }
    await propietario.end();
    await base.cerrar();
  }
});
