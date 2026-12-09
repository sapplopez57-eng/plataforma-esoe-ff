'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { levantar, firmarSesion, crearBaseDePrueba, ENTORNO_CON_SESION, URL_ADMIN, DOMINIO_CLERK } = require('./ayuda');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch {}

if (process.env.CI && !chromium) throw new Error('CI sin Playwright: la prueba de dos sesiones no puede omitirse.');
const omitir = !URL_ADMIN ? { skip: 'Sin PRUEBAS_DATABASE_URL' } : (!chromium ? { skip: 'Sin Playwright' } : false);

const CUENTA = { admin: 'user_nav_admin', ana: 'user_nav_ana', carla: 'user_nav_carla' };

const CLERK_SUSTITUTO = `
  window.__internal_ClerkUICtor = function () {};
  window.Clerk = window.Clerk || {
    isSignedIn: true,
    user: { fullName: 'Persona de prueba', primaryEmailAddress: { emailAddress: 'prueba@esoe.example' } },
    session: { getToken: async () => window.__tokenDePrueba },
    load: async () => {},
    addListener: () => {},
    mountSignIn: () => {},
    signOut: async () => {}
  };`;

let base;
let servidor;
let navegador;
let d;

before(async () => {
  if (omitir) return;
  base = await crearBaseDePrueba();
  const { db } = base;
  const uno = async (sql, params) => (await db.consultar(sql, params)).rows[0];
  const hoy = new Date().toISOString().slice(0, 10);
  const periodo = await uno(`INSERT INTO periodos_lectivos (codigo, nombre, modalidad, fecha_inicio, fecha_fin)
                             VALUES ('NAV-P1', 'Periodo de prueba', 'ANUAL', $1::date - 30, $1::date + 30) RETURNING id`, [hoy]);
  const prom = await uno(`INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso)
                          VALUES ('NAV-A', 'Promocion Navegador', 2026, 2028) RETURNING id`);
  const mat = await uno(`INSERT INTO materias (codigo, nombre) VALUES ('NAV-M1', 'Tactica Basica') RETURNING id`);
  const cat = await uno(`INSERT INTO catedraticos (dni, nombres, apellidos, titulo)
                         VALUES ('NAV-C1', 'Ana', 'Reyes', 'Lic.') RETURNING id`);
  const est = await uno(`INSERT INTO estudiantes (codigo_alumno, dni, nombres, apellidos, fecha_nacimiento, promocion_id, direccion, tipo_sangre)
                         VALUES ('NAV-E1', 'NAV-E1', 'Carla', 'Diaz', '2005-03-01', $1, 'Barrio Secreto 77', 'O-') RETURNING id`, [prom.id]);
  const clase = await uno(`INSERT INTO clases (codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
                           VALUES ('NAV-101', $1, $2, $3, $4, 'L 08:00') RETURNING id`, [periodo.id, prom.id, mat.id, cat.id]);
  const liga = (proveedor, rol, referencia) => db.consultar(
    `INSERT INTO usuarios (username, proveedor_id, rol, nombre_completo, referencia_id) VALUES ($1, $1, $2, $1, $3)`,
    [proveedor, rol, referencia]);
  await liga(CUENTA.admin, 'ADMIN', null);
  await liga(CUENTA.ana, 'CATEDRATICO', cat.id);
  await liga(CUENTA.carla, 'ESTUDIANTE', est.id);
  d = { clase: clase.id, est: est.id, hoy };

  servidor = await levantar(ENTORNO_CON_SESION, { db });
  navegador = await chromium.launch();
});

after(async () => {
  await navegador?.close();
  await servidor?.cerrar();
  await base?.cerrar();
});

async function equipo(cuenta, rol, timezoneId) {
  const contexto = await navegador.newContext({ timezoneId, reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
  const ahora = Math.floor(Date.now() / 1000);
  const token = firmarSesion({ usuario: cuenta, rol, exp: ahora + 900 });
  await contexto.addInitScript((t) => { window.__tokenDePrueba = t; }, token);
  await contexto.route(`https://${DOMINIO_CLERK}/**`, (ruta) => ruta.fulfill({
    status: 200,
    headers: { 'Content-Type': 'application/javascript', 'Access-Control-Allow-Origin': '*' },
    body: CLERK_SUSTITUTO
  }));
  const pagina = await contexto.newPage();
  const errores = [];
  pagina.on('pageerror', (e) => errores.push(e.message));
  pagina.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });
  await pagina.goto(servidor.base);
  await pagina.waitForSelector('#app-shell:not(.hidden)', { timeout: 15000 });
  return { contexto, pagina, errores };
}

const ir = (pagina, vista) => pagina.evaluate((v) => navigateTo(v), vista);
const almacenLocal = (pagina) => pagina.evaluate(() => localStorage.getItem('esoe_sms_store_v3'));
const esperarRespuesta = (pagina, metodo, parte) => pagina.waitForResponse(
  (r) => r.request().method() === metodo && r.url().includes(parte));

test('navegador: dos personas en equipos distintos ven los mismos datos', omitir, async () => {
  const admin = await equipo(CUENTA.admin, 'ADMIN');
  const ana = await equipo(CUENTA.ana, 'CATEDRATICO');
  try {
    await ir(admin.pagina, 'estructura');
    await admin.pagina.evaluate(() => openModalNuevoPeriodo());
    await admin.pagina.fill('#per-codigo', 'nav-2027');
    await admin.pagina.fill('#per-nombre', 'Periodo creado en el equipo A');
    await admin.pagina.selectOption('#per-modalidad', 'SEMESTRAL');
    await admin.pagina.fill('#per-inicio', '2027-01-15');
    await admin.pagina.fill('#per-fin', '2027-06-30');
    const creado = esperarRespuesta(admin.pagina, 'POST', '/api/periodos');
    await admin.pagina.click('#modal-body-content button[type="submit"]');
    assert.equal((await creado).status(), 201);

    await ir(admin.pagina, 'calificaciones');
    const notaAdmin = esperarRespuesta(admin.pagina, 'PUT', '/calificaciones/');
    await admin.pagina.fill('.grade-input >> nth=0', '88');
    await admin.pagina.press('.grade-input >> nth=0', 'Tab');
    assert.equal((await notaAdmin).status(), 200);

    await ana.pagina.reload();
    await ana.pagina.waitForSelector('#app-shell:not(.hidden)');
    await ir(ana.pagina, 'estructura');
    assert.match(await ana.pagina.textContent('#content-area'), /Periodo creado en el equipo A/);
    await ir(ana.pagina, 'calificaciones');
    assert.equal(await ana.pagina.inputValue('.grade-input >> nth=0'), '88');

    const notaAna = esperarRespuesta(ana.pagina, 'PUT', '/calificaciones/');
    await ana.pagina.fill('.grade-input >> nth=3', '75');
    await ana.pagina.press('.grade-input >> nth=3', 'Tab');
    assert.equal((await notaAna).status(), 200);
    await admin.pagina.reload();
    await admin.pagina.waitForSelector('#app-shell:not(.hidden)');
    await ir(admin.pagina, 'calificaciones');
    assert.equal(await admin.pagina.inputValue('.grade-input >> nth=3'), '75');

    const { rows } = await base.db.consultar(
      `SELECT campo, valor_nuevo, autor FROM auditoria WHERE estudiante_id = $1 ORDER BY cambiado_en`, [d.est]);
    assert.ok(rows.some((r) => r.campo === 'parcial_1' && r.valor_nuevo === '88.00' && r.autor === `api:${CUENTA.admin}`));
    assert.ok(rows.some((r) => r.campo === 'acumulativo' && r.valor_nuevo === '75.00' && r.autor === `api:${CUENTA.ana}`));

    assert.equal(await almacenLocal(admin.pagina), null);
    assert.equal(await almacenLocal(ana.pagina), null);
    assert.deepEqual(admin.errores, []);
    assert.deepEqual(ana.errores, []);
  } finally {
    await admin.contexto.close();
    await ana.contexto.close();
  }
});

test('navegador: la asistencia guardada en un equipo aparece en el otro', omitir, async () => {
  const ana = await equipo(CUENTA.ana, 'CATEDRATICO');
  const admin = await equipo(CUENTA.admin, 'ADMIN');
  try {
    await ir(ana.pagina, 'asistencia');
    await ana.pagina.click('.att-btn:has-text("AUSENTE") >> nth=0');
    const guardada = esperarRespuesta(ana.pagina, 'POST', '/asistencia');
    await ana.pagina.click('button:has-text("Guardar")');
    assert.equal((await guardada).status(), 201);

    await admin.pagina.reload();
    await admin.pagina.waitForSelector('#app-shell:not(.hidden)');
    await ir(admin.pagina, 'asistencia');
    assert.match(await admin.pagina.getAttribute('.att-btn:has-text("AUSENTE") >> nth=0', 'class'), /active-AUSENTE/);
    assert.deepEqual(ana.errores, []);
    assert.deepEqual(admin.errores, []);
  } finally {
    await ana.contexto.close();
    await admin.contexto.close();
  }
});

test('navegador: el catedratico no recibe la direccion ni la sangre del estudiante', omitir, async () => {
  const ana = await equipo(CUENTA.ana, 'CATEDRATICO');
  try {
    const datos = await ana.pagina.evaluate(() => JSON.stringify(store));
    assert.ok(datos.includes('Carla'), 've a su estudiante');
    assert.ok(!datos.includes('Barrio Secreto 77') && !datos.includes('O-'), 'sin datos sensibles en la memoria de la pagina');
  } finally {
    await ana.contexto.close();
  }
});

test('navegador: el estudiante ve su propio boletin con la nota que puso el catedratico', omitir, async () => {
  const carla = await equipo(CUENTA.carla, 'ESTUDIANTE');
  try {
    const texto = await carla.pagina.textContent('#content-area');
    assert.match(texto, /Tactica Basica/);
    assert.match(texto, /88/);
    assert.match(texto, /75/);
    assert.equal(await almacenLocal(carla.pagina), null);
    assert.deepEqual(carla.errores, []);
  } finally {
    await carla.contexto.close();
  }
});

test('navegador: la bienvenida identifica la cuenta y el recorrido explica sus herramientas', omitir, async () => {
  const admin = await equipo(CUENTA.admin, 'ADMIN');
  try {
    await admin.pagina.getByRole('heading', { name: 'Hola, Persona de prueba.' }).waitFor();
    const abrir = admin.pagina.getByRole('button', { name: 'Recorrido guiado', exact: true });
    await abrir.click();
    await admin.pagina.getByRole('dialog', { name: 'Bienvenido, Persona de prueba' }).waitFor();
    const dialogo = admin.pagina.locator('dialog.recorrido');
    assert.equal(await dialogo.isVisible(), true);
    await dialogo.getByRole('button', { name: 'Siguiente', exact: true }).click();
    assert.equal(await dialogo.getByRole('heading', { name: 'Clases', exact: true }).isVisible(), true);
    await dialogo.getByRole('button', { name: 'Anterior', exact: true }).click();
    await admin.pagina.keyboard.press('Escape');
    assert.equal(await admin.pagina.locator('dialog.recorrido').isVisible(), false);
    assert.equal(await abrir.evaluate((boton) => boton === boton.ownerDocument.activeElement), true);
    assert.equal(await admin.pagina.locator('#role-quick-switch, #login-demo').count(), 0);
    await ir(admin.pagina, 'integraciones');
    await admin.pagina.getByRole('link', { name: /Abrir portal INFOP — E-Learning/ }).waitFor();
    assert.equal(await admin.pagina.locator('.portales-institucionales a').count(), 4);
    assert.deepEqual(admin.errores, []);
  } finally {
    await admin.contexto.close();
  }
});

test('navegador: el estudiante reclama su asistencia y el titular la corrige desde la mesa de soporte', omitir, async () => {
  const ana = await equipo(CUENTA.ana, 'CATEDRATICO');
  try {
    await ir(ana.pagina, 'asistencia');
    await ana.pagina.click('.att-btn:has-text("AUSENTE") >> nth=0');
    const guardada = esperarRespuesta(ana.pagina, 'POST', '/asistencia');
    await ana.pagina.click('button:has-text("Guardar")');
    assert.ok([200, 201].includes((await guardada).status()));
  } finally {
    await ana.contexto.close();
  }

  const carla = await equipo(CUENTA.carla, 'ESTUDIANTE');
  try {
    await ir(carla.pagina, 'asistencia');
    await carla.pagina.click('button:has-text("Reclamar") >> nth=0');
    await carla.pagina.waitForSelector('#soporte-reclamado');
    assert.equal(await carla.pagina.inputValue('#soporte-reclamado'), 'PRESENTE');
    await carla.pagina.fill('#soporte-descripcion', 'Estuve en clase toda la sesion.');
    const enviada = esperarRespuesta(carla.pagina, 'POST', '/soporte/solicitudes');
    await carla.pagina.click('button:has-text("Enviar solicitud")');
    assert.equal((await enviada).status(), 201);
    await carla.pagina.waitForSelector('#soporte-detalle');
    assert.match(await carla.pagina.textContent('#soporte-detalle'), /Reclamado: PRESENTE/);
    assert.deepEqual(carla.errores, []);
  } finally {
    await carla.contexto.close();
  }

  const titular = await equipo(CUENTA.ana, 'CATEDRATICO');
  try {
    await ir(titular.pagina, 'asistencia');
    await titular.pagina.waitForSelector('#reclamos-de-clase:not([hidden])');
    await titular.pagina.click('button:has-text("Atender en la mesa de soporte")');
    await titular.pagina.click('#mesa-soporte button:has-text("Abrir") >> nth=0');
    await titular.pagina.waitForSelector('#soporte-detalle');
    await titular.pagina.fill('#soporte-respuesta', 'Verificado con la lista firmada.');
    const resuelta = esperarRespuesta(titular.pagina, 'PUT', '/estado');
    await titular.pagina.click('button:has-text("Corregir la asistencia y resolver")');
    assert.equal((await resuelta).status(), 200);
    await titular.pagina.waitForSelector('#soporte-detalle .badge:has-text("Corrección aplicada")');
    const { rows } = await base.db.consultar(
      `SELECT d.estado, s.estado AS solicitud FROM solicitudes_soporte s JOIN detalle_asistencia d ON d.id = s.detalle_asistencia_id
        WHERE s.estado_asistencia_reclamado = 'PRESENTE'`);
    assert.deepEqual(rows, [{ estado: 'PRESENTE', solicitud: 'RESUELTA' }]);
    await ir(titular.pagina, 'asistencia');
    assert.match(await titular.pagina.getAttribute('.att-btn:has-text("PRESENTE") >> nth=0', 'class'), /active-PRESENTE/);
    assert.deepEqual(titular.errores, []);
  } finally {
    await titular.contexto.close();
  }
});

test('navegador: el asistente abre una solicitud real y resume la asistencia del estudiante', omitir, async () => {
  const carla = await equipo(CUENTA.carla, 'ESTUDIANTE');
  try {
    await carla.pagina.click('.asistente-abrir');
    await carla.pagina.selectOption('#asistente-institucion', 'ESOE');
    await carla.pagina.click('[data-consulta="asistencia"]');
    assert.match(await carla.pagina.textContent('#asistente-respuesta'), /Su asistencia registrada: Tactica Basica: \d+% de asistencia/);
    await carla.pagina.click('[data-consulta="soporte"]');
    await carla.pagina.selectOption('#asistente-tema', 'AULA_VIRTUAL');
    await carla.pagina.fill('#asistente-asunto', 'No veo la tarea de la semana');
    await carla.pagina.fill('#asistente-detalle', 'La tarea no aparece en el aula virtual.');
    const enviada = esperarRespuesta(carla.pagina, 'POST', '/soporte/solicitudes');
    await carla.pagina.click('.asistente-soporte button[type="submit"]');
    assert.equal((await enviada).status(), 201);
    await carla.pagina.waitForSelector('#asistente-respuesta:has-text("folio N.º")');
    const { rows } = await base.db.consultar(
      "SELECT categoria, origen FROM solicitudes_soporte WHERE asunto = 'No veo la tarea de la semana'");
    assert.deepEqual(rows, [{ categoria: 'AULA_VIRTUAL', origen: 'ASISTENTE' }]);
    assert.deepEqual(carla.errores, []);
  } finally {
    await carla.contexto.close();
  }
});

test('navegador: soporte completo con prioridad, responsable, aviso de novedades y valoracion', omitir, async () => {
  const carla = await equipo(CUENTA.carla, 'ESTUDIANTE');
  let folio;
  try {
    await ir(carla.pagina, 'soporte');
    await carla.pagina.waitForFunction(() => !mesaSoporte.cargando && document.querySelector('#soporte-categoria'));
    await carla.pagina.selectOption('#soporte-categoria', 'ACCESO');
    await carla.pagina.selectOption('#soporte-prioridad', 'URGENTE');
    await carla.pagina.fill('#soporte-asunto', 'No puedo entrar al examen');
    await carla.pagina.fill('#soporte-descripcion', 'El sistema me cierra la sesion.');
    const enviada = esperarRespuesta(carla.pagina, 'POST', '/soporte/solicitudes');
    await carla.pagina.click('button:has-text("Enviar solicitud")');
    const respuesta = await enviada;
    assert.equal(respuesta.status(), 201);
    folio = (await respuesta.json()).solicitud.folio;
    await carla.pagina.waitForSelector('#soporte-detalle:has-text("prioridad urgente")');
    assert.deepEqual(carla.errores, []);
  } finally {
    await carla.contexto.close();
  }

  const admin = await equipo(CUENTA.admin, 'ADMIN');
  try {
    await admin.pagina.waitForSelector('.nav-contador');
    await ir(admin.pagina, 'soporte');
    await admin.pagina.waitForSelector('#soporte-metricas .soporte-indicador');
    await admin.pagina.fill('#soporte-busqueda', String(folio));
    const buscada = esperarRespuesta(admin.pagina, 'GET', `q=${folio}`);
    await admin.pagina.press('#soporte-busqueda', 'Enter');
    await buscada;
    await admin.pagina.waitForSelector('#mesa-soporte .soporte-novedad:has-text("Nueva")');
    await admin.pagina.click('#mesa-soporte button:has-text("Abrir") >> nth=0');
    await admin.pagina.waitForSelector('#soporte-gestion-responsable');
    await admin.pagina.selectOption('#soporte-gestion-prioridad', 'ALTA');
    await admin.pagina.selectOption('#soporte-gestion-responsable', { label: CUENTA.admin });
    const gestion = esperarRespuesta(admin.pagina, 'PUT', '/gestion');
    await admin.pagina.click('button:has-text("Guardar gestión")');
    assert.equal((await gestion).status(), 200);
    await admin.pagina.waitForSelector(`#soporte-detalle:has-text("responsable ${CUENTA.admin}")`);
    await admin.pagina.fill('#soporte-respuesta', 'Restablecimos su acceso.');
    const resuelta = esperarRespuesta(admin.pagina, 'PUT', '/estado');
    await admin.pagina.click('button:has-text("Marcar resuelta")');
    assert.equal((await resuelta).status(), 200);
    assert.deepEqual(admin.errores, []);
  } finally {
    await admin.contexto.close();
  }

  const deVuelta = await equipo(CUENTA.carla, 'ESTUDIANTE');
  try {
    await deVuelta.pagina.waitForSelector('.nav-contador');
    await ir(deVuelta.pagina, 'soporte');
    await deVuelta.pagina.selectOption('#mesa-soporte select[aria-label="Filtrar solicitudes"]', 'TODAS');
    await deVuelta.pagina.waitForSelector('#mesa-soporte .soporte-novedad:has-text("sin leer")');
    await deVuelta.pagina.click(`#mesa-soporte tr:has-text("N.º ${folio}") button:has-text("Abrir")`);
    await deVuelta.pagina.waitForSelector('#soporte-detalle .soporte-nuevo');
    await deVuelta.pagina.check('input[name="soporte-puntuacion"][value="4"]');
    await deVuelta.pagina.fill('#soporte-comentario', 'Me atendieron a tiempo.');
    const valorada = esperarRespuesta(deVuelta.pagina, 'POST', '/valoracion');
    await deVuelta.pagina.click('button:has-text("Valorar y cerrar")');
    assert.equal((await valorada).status(), 201);
    await deVuelta.pagina.waitForSelector('#soporte-detalle:has-text("Valoración: 4 de 5")');
    const { rows } = await base.db.consultar(
      'SELECT estado, prioridad, satisfaccion FROM solicitudes_soporte WHERE folio = $1', [folio]);
    assert.deepEqual(rows, [{ estado: 'CERRADA', prioridad: 'ALTA', satisfaccion: 4 }]);
    assert.deepEqual(deVuelta.errores, []);
  } finally {
    await deVuelta.contexto.close();
  }
});

test('navegador: calendario con eventos de clase, recordatorios, avisos y exportacion', omitir, async () => {
  const titular = await equipo(CUENTA.ana, 'CATEDRATICO');
  try {
    await ir(titular.pagina, 'calendario');
    await titular.pagina.waitForSelector('.agenda-mes caption');
    await titular.pagina.click('button:has-text("Nuevo evento")');
    await titular.pagina.fill('#agenda-titulo', 'Practica de tiro');
    await titular.pagina.selectOption('#agenda-tipo', 'EXAMEN');
    await titular.pagina.selectOption('#agenda-alcance', 'CLASE');
    await titular.pagina.selectOption('#agenda-clase', d.clase);
    const manana = new Date(Date.now() + 86400000);
    const dia = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, '0')}-${String(manana.getDate()).padStart(2, '0')}`;
    await titular.pagina.fill('#agenda-fecha', dia);
    await titular.pagina.fill('#agenda-hora', '09:30');
    await titular.pagina.fill('#agenda-lugar', 'Poligono');
    const creado = esperarRespuesta(titular.pagina, 'POST', '/calendario/eventos');
    await titular.pagina.click('button:has-text("Crear evento")');
    assert.equal((await creado).status(), 201);
    await titular.pagina.waitForSelector('#agenda-dia .agenda-elemento:has-text("Practica de tiro")');
    assert.match(await titular.pagina.textContent('#agenda-dia'), /09:30/);
    assert.deepEqual(titular.errores, []);
  } finally {
    await titular.contexto.close();
  }

  const carla = await equipo(CUENTA.carla, 'ESTUDIANTE');
  try {
    await ir(carla.pagina, 'calendario');
    await carla.pagina.waitForSelector('.agenda-chip:has-text("Practica de tiro")');
    await carla.pagina.click('.agenda-dia:has(.agenda-chip:has-text("Practica de tiro"))');
    const elemento = '#agenda-dia .agenda-elemento:has-text("Practica de tiro")';
    await carla.pagina.waitForSelector(elemento);
    assert.equal(await carla.pagina.locator(`${elemento} button:has-text("Editar")`).count(), 0);
    await carla.pagina.selectOption(`${elemento} select`, '1440');
    const recordatorio = esperarRespuesta(carla.pagina, 'POST', '/calendario/recordatorios');
    await carla.pagina.click(`${elemento} button:has-text("Recordarme")`);
    assert.equal((await recordatorio).status(), 201);
    await carla.pagina.waitForSelector(`${elemento} .agenda-recordatorio:has-text("1 día antes")`);

    await carla.pagina.click('button:has-text("Nuevo evento")');
    await carla.pagina.fill('#agenda-titulo', 'Formacion de la tarde');
    const pronto = new Date(Date.now() + 20 * 60000);
    await carla.pagina.fill('#agenda-fecha', `${pronto.getFullYear()}-${String(pronto.getMonth() + 1).padStart(2, '0')}-${String(pronto.getDate()).padStart(2, '0')}`);
    await carla.pagina.fill('#agenda-hora', `${String(pronto.getHours()).padStart(2, '0')}:${String(pronto.getMinutes()).padStart(2, '0')}`);
    await carla.pagina.selectOption('#agenda-recordatorio', '60');
    const personal = esperarRespuesta(carla.pagina, 'POST', '/calendario/eventos');
    await carla.pagina.click('button:has-text("Crear evento")');
    assert.equal((await personal).status(), 201);
    await carla.pagina.waitForSelector('.agenda-avisos:has-text("Formacion de la tarde")');
    await carla.pagina.waitForSelector('.nav-item:has-text("Calendario") .nav-contador');
    const descartado = esperarRespuesta(carla.pagina, 'POST', '/descartar');
    const antes = Number(await carla.pagina.textContent('.nav-item:has-text("Calendario") .nav-contador'));
    await carla.pagina.click('.agenda-avisos li:has-text("Formacion de la tarde") button:has-text("Entendido")');
    assert.equal((await descartado).status(), 204);
    await carla.pagina.waitForSelector('.agenda-avisos li:has-text("Formacion de la tarde")', { state: 'detached' });
    const despues = await carla.pagina.locator('.nav-item:has-text("Calendario") .nav-contador').count()
      ? Number(await carla.pagina.textContent('.nav-item:has-text("Calendario") .nav-contador')) : 0;
    assert.equal(despues, antes - 1);

    const descarga = carla.pagina.waitForEvent('download');
    await carla.pagina.click('button:has-text("Llevar a mi teléfono")');
    const archivo = await descarga;
    assert.equal(archivo.suggestedFilename(), 'calendario-academico.ics');
    const contenido = await new Promise((resolver, rechazar) => archivo.createReadStream().then((flujo) => {
      const partes = [];
      flujo.on('data', (p) => partes.push(p));
      flujo.on('end', () => resolver(Buffer.concat(partes).toString('utf8')));
      flujo.on('error', rechazar);
    }, rechazar));
    assert.match(contenido, /SUMMARY:NAV-101 · Practica de tiro/);
    assert.match(contenido, /TRIGGER:-PT1440M/);
    assert.deepEqual(carla.errores, []);
  } finally {
    await carla.contexto.close();
  }
});

test('navegador: los dias completos conservan sus fechas al exportar desde otras zonas', omitir, async () => {
  const dia = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const inicio = dia(7);
  const fin = dia(8);
  const finExclusivo = dia(9);
  const fechaIcs = (iso) => iso.replaceAll('-', '');
  for (const [zona, etiqueta] of [['UTC', 'UTC'], ['America/Bogota', 'Bogota'], ['America/Tegucigalpa', 'Honduras']]) {
    const titular = await equipo(CUENTA.carla, 'ESTUDIANTE', zona);
    const { pagina } = titular;
    const titulo = `Taller de dia completo ${etiqueta}`;
    try {
      await ir(pagina, 'calendario');
      await pagina.waitForFunction(() => !agenda.cargando && document.querySelector('.agenda-mes caption'));
      await pagina.click('button:has-text("Nuevo evento")');
      await pagina.fill('#agenda-titulo', titulo);
      await pagina.fill('#agenda-fecha', inicio);
      await pagina.fill('#agenda-fecha-fin', fin);
      await pagina.check('#agenda-todo-el-dia');
      await pagina.selectOption('#agenda-recordatorio', '');
      const guardado = esperarRespuesta(pagina, 'POST', '/calendario/eventos');
      await pagina.click('button:has-text("Crear evento")');
      assert.equal((await guardado).status(), 201);
      const evento = `#agenda-dia .agenda-elemento:has-text("${titulo}")`;
      await pagina.waitForSelector(evento);
      await pagina.click(`${evento} button:has-text("Editar")`);
      assert.equal(await pagina.inputValue('#agenda-fecha'), inicio);
      assert.equal(await pagina.inputValue('#agenda-fecha-fin'), fin);
      const descarga = esperarRespuesta(pagina, 'GET', '/calendario/exportar.ics');
      await pagina.click('button:has-text("Llevar a mi teléfono")');
      const exportado = await descarga;
      assert.equal(exportado.status(), 200);
      const contenido = await exportado.text();
      const bloque = contenido.split('BEGIN:VEVENT').find((parte) => parte.includes(`SUMMARY:${titulo}\r\n`));
      assert.ok(bloque, `El evento de ${zona} aparece en la exportacion`);
      assert.ok(bloque.includes(`DTSTART;VALUE=DATE:${fechaIcs(inicio)}\r\n`));
      assert.ok(bloque.includes(`DTEND;VALUE=DATE:${fechaIcs(finExclusivo)}\r\n`));
      assert.deepEqual(titular.errores, []);
    } finally {
      await titular.contexto.close();
    }
  }
});

test('navegador: editar un titulo conserva los instantes de eventos anteriores', omitir, async () => {
  const titular = await equipo(CUENTA.carla, 'ESTUDIANTE', 'UTC');
  const { pagina } = titular;
  const dia = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const inicio = dia(5);
  const fin = dia(6);
  try {
    for (const ejemplo of [
      { titulo: 'Taller anterior', todo_el_dia: true, inicia_en: `${inicio}T00:00:00.000Z`, termina_en: `${fin}T23:59:00.000Z` },
      { titulo: 'Asesoria con horario', todo_el_dia: false, inicia_en: `${inicio}T09:15:27.000Z`, termina_en: `${fin}T10:00:30.000Z` }
    ]) {
      const { evento } = await pagina.evaluate((datos) => api('/calendario/eventos', {
        metodo: 'POST', cuerpo: { ...datos, tipo: 'ACTIVIDAD', alcance: 'PERSONAL' }
      }), ejemplo);
      await ir(pagina, 'calendario');
      await pagina.evaluate((fecha) => {
        agenda.seleccion = fecha;
        agenda.mes = primerDiaDelMes(diaDesdeClave(fecha));
        return cargarCalendario();
      }, inicio);
      const fila = pagina.locator('#agenda-dia .agenda-elemento').filter({ hasText: ejemplo.titulo });
      await fila.getByRole('button', { name: 'Editar' }).click();
      assert.equal(await pagina.inputValue('#agenda-fecha'), inicio);
      assert.equal(await pagina.inputValue('#agenda-fecha-fin'), fin);
      await pagina.fill('#agenda-titulo', ejemplo.titulo + ' modificado');
      const guardado = esperarRespuesta(pagina, 'PUT', `/calendario/eventos/${evento.id}`);
      await pagina.getByRole('button', { name: 'Guardar cambios' }).click();
      const respuesta = await guardado;
      assert.equal(respuesta.status(), 200);
      const { evento: actualizado } = await respuesta.json();
      assert.equal(actualizado.titulo, ejemplo.titulo + ' modificado');
      assert.equal(new Date(actualizado.inicia_en).toISOString(), ejemplo.inicia_en);
      assert.equal(new Date(actualizado.termina_en).toISOString(), ejemplo.termina_en);
      await pagina.locator('#agenda-dia .agenda-elemento').filter({ hasText: actualizado.titulo }).waitFor();
    }
    assert.deepEqual(titular.errores, []);
  } finally {
    await titular.contexto.close();
  }
});

test('navegador: examen en linea creado por la titular, presentado con tiempo y calificado hasta la libreta', omitir, async () => {
  const titular = await equipo(CUENTA.ana, 'CATEDRATICO');
  titular.pagina.on('dialog', (dialogo) => dialogo.accept());
  try {
    await ir(titular.pagina, 'examenes');
    await titular.pagina.waitForSelector('#examenes-clase');
    await titular.pagina.selectOption('#examenes-clase', d.clase);
    await titular.pagina.click('button:has-text("Nuevo examen")');
    await titular.pagina.fill('#examen-titulo', 'Segundo parcial de tactica');
    await titular.pagina.fill('#examen-instrucciones', 'Lea cada pregunta antes de responder.');
    const desde = new Date(Date.now() - 3600000);
    const local = (f) => `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}T${String(f.getHours()).padStart(2, '0')}:${String(f.getMinutes()).padStart(2, '0')}`;
    await titular.pagina.fill('#examen-desde', local(desde));
    await titular.pagina.fill('#examen-hasta', local(new Date(Date.now() + 86400000)));
    await titular.pagina.fill('#examen-duracion', '30');
    await titular.pagina.selectOption('#examen-destino', 'PARCIAL_2');
    await titular.pagina.check('#examen-publicado');
    const creado = esperarRespuesta(titular.pagina, 'POST', '/examenes');
    await titular.pagina.click('button:has-text("Crear examen")');
    assert.equal((await creado).status(), 201);
    await titular.pagina.waitForSelector('#examen-preguntas');

    await titular.pagina.fill('#pregunta-enunciado', 'Formacion para avanzar en terreno abierto');
    await titular.pagina.fill('#pregunta-opciones', 'Columna\nCuña\nLinea');
    await titular.pagina.fill('#pregunta-correcta-om', '2');
    await titular.pagina.fill('#pregunta-puntos', '6');
    const primera = esperarRespuesta(titular.pagina, 'POST', '/preguntas');
    await titular.pagina.click('button:has-text("Agregar pregunta")');
    assert.equal((await primera).status(), 201);
    await titular.pagina.waitForSelector('#examen-preguntas li:has-text("Correcta: Cuña")');

    await titular.pagina.selectOption('#pregunta-tipo', 'DESARROLLO');
    assert.equal(await titular.pagina.isHidden('#pregunta-opciones'), true);
    await titular.pagina.fill('#pregunta-enunciado', 'Explique el uso del terreno en la defensa');
    await titular.pagina.fill('#pregunta-puntos', '4');
    const segunda = esperarRespuesta(titular.pagina, 'POST', '/preguntas');
    await titular.pagina.click('button:has-text("Agregar pregunta")');
    assert.equal((await segunda).status(), 201);
    await titular.pagina.waitForSelector('#examen-preguntas li:has-text("Se califica a mano")');
    assert.match(await titular.pagina.textContent('#examen-preguntas'), /10\.00 pts en total/);
    assert.deepEqual(titular.errores, []);
  } finally {
    await titular.contexto.close();
  }

  const carla = await equipo(CUENTA.carla, 'ESTUDIANTE');
  carla.pagina.on('dialog', (dialogo) => dialogo.accept());
  try {
    await ir(carla.pagina, 'examenes');
    const fila = 'tr:has-text("Segundo parcial de tactica")';
    await carla.pagina.waitForSelector(fila);
    assert.equal(await carla.pagina.locator('button:has-text("Nuevo examen")').count(), 0);
    const inicio = esperarRespuesta(carla.pagina, 'POST', '/intentos');
    await carla.pagina.click(`${fila} button:has-text("Presentar")`);
    assert.equal((await inicio).status(), 201);
    await carla.pagina.waitForSelector('#examen-reloj');
    await carla.pagina.waitForFunction(() => /^(29|30):\d\d$/.test(globalThis.document.getElementById('examen-reloj').textContent));
    const marcada = esperarRespuesta(carla.pagina, 'PUT', '/respuestas');
    await carla.pagina.check('#examen-intento label:has-text("Cuña") input');
    assert.equal((await marcada).status(), 200);
    await carla.pagina.waitForSelector('#examen-guardado:has-text("Respuestas guardadas")');
    await carla.pagina.fill('#examen-intento textarea[data-tipo="DESARROLLO"]', 'Se ocupan las alturas y se protegen los flancos.');
    const entrega = esperarRespuesta(carla.pagina, 'POST', '/entregar');
    await carla.pagina.click('button:has-text("Entregar examen")');
    assert.equal((await entrega).status(), 200);
    await carla.pagina.waitForSelector('#examen-intento:has-text("Por revisar")');
    assert.match(await carla.pagina.textContent('#examen-intento'), /6 de 6 pts/);
    assert.equal(await carla.pagina.locator('#examen-reloj').count(), 0);
    assert.deepEqual(carla.errores, []);
  } finally {
    await carla.contexto.close();
  }

  const revisora = await equipo(CUENTA.ana, 'CATEDRATICO');
  try {
    await ir(revisora.pagina, 'examenes');
    await revisora.pagina.selectOption('#examenes-clase', d.clase);
    const fila = 'tr:has-text("Segundo parcial de tactica")';
    await revisora.pagina.waitForSelector(`${fila}:has-text("1 por revisar")`);
    await revisora.pagina.click(`${fila} button:has-text("Resultados")`);
    await revisora.pagina.waitForSelector('tr:has-text("Diaz, Carla") button:has-text("Por revisar")');
    await revisora.pagina.click('tr:has-text("Diaz, Carla") button:has-text("Por revisar")');
    const ensayo = '#examen-intento li:has-text("Explique el uso del terreno")';
    await revisora.pagina.waitForSelector(`${ensayo} [data-calificar]`);
    assert.match(await revisora.pagina.textContent(ensayo), /protegen los flancos/);
    await revisora.pagina.fill(`${ensayo} [data-calificar]`, '3');
    await revisora.pagina.fill(`${ensayo} [data-comentario]`, 'Faltó mencionar la reserva.');
    const calificada = esperarRespuesta(revisora.pagina, 'PUT', '/calificacion');
    await revisora.pagina.click('button:has-text("Guardar calificación")');
    assert.equal((await calificada).status(), 200);
    await revisora.pagina.waitForSelector('#examen-intento:has-text("Nota: 90.00")');
    const { rows: [libreta] } = await base.db.consultar(
      'SELECT parcial_2::float AS p2 FROM calificaciones WHERE clase_id = $1 AND estudiante_id = $2', [d.clase, d.est]);
    assert.equal(libreta.p2, 90);
    assert.deepEqual(revisora.errores, []);
  } finally {
    await revisora.contexto.close();
  }
});

test('navegador: indice academico sin notas guia con datos reales en vez de quedar vacio', omitir, async () => {
  const { rows: [vacia] } = await base.db.consultar(
    `INSERT INTO promociones (codigo, nombre, anio_ingreso, anio_egreso) VALUES ('NAV-VACIA', 'Promocion sin alumnos', 2027, 2029)
     RETURNING id`);
  const admin = await equipo(CUENTA.admin, 'ADMIN');
  try {
    await ir(admin.pagina, 'indice');
    await admin.pagina.waitForSelector('#indice-promocion option[value="' + vacia.id + '"]', { state: 'attached' });
    await admin.pagina.selectOption('#indice-promocion', vacia.id);
    await admin.pagina.waitForSelector('.indice-guia');
    const guia = await admin.pagina.textContent('.indice-guia');
    assert.match(guia, /El índice se calcula solo cuando hay notas finales/);
    assert.match(guia, /Periodo lectivo\s*\d+ registrado/);
    assert.match(guia, /Estudiantes matriculados\s*Pendiente/);
    assert.equal(await admin.pagina.locator('.indice-paso-siguiente button:has-text("Registrar estudiantes")').count(), 1);
    await admin.pagina.click('.indice-paso-siguiente button:has-text("Registrar estudiantes")');
    await admin.pagina.waitForSelector('.nav-item[aria-current="page"]:has-text("Expedientes de Alumnos")');
    assert.deepEqual(admin.errores, []);
  } finally {
    await admin.contexto.close();
  }
});

test('navegador: indice academico ponderado para la estudiante y cuadro para la administracion', omitir, async () => {
  await base.db.consultar(
    `INSERT INTO calificaciones (clase_id, estudiante_id, parcial_1, parcial_2, parcial_3, acumulativo) VALUES ($1, $2, 88, 88, 88, 88)
     ON CONFLICT (clase_id, estudiante_id) DO UPDATE SET parcial_1 = 88, parcial_2 = 88, parcial_3 = 88, acumulativo = 88`, [d.clase, d.est]);
  const carla = await equipo(CUENTA.carla, 'ESTUDIANTE');
  try {
    await ir(carla.pagina, 'boletin');
    await carla.pagina.click('button:has-text("Ver mi índice académico")');
    await carla.pagina.waitForSelector('#indice-detalle');
    const texto = await carla.pagina.textContent('#indice-detalle');
    assert.match(texto, /Índice académico global\s*88\.00/);
    assert.match(texto, /Distinción/);
    assert.match(texto, /Tactica Basica/);
    assert.equal(await carla.pagina.locator('text=Cuadro de índices').count(), 0);
    assert.deepEqual(carla.errores, []);
  } finally {
    await carla.contexto.close();
  }

  const admin = await equipo(CUENTA.admin, 'ADMIN');
  try {
    await ir(admin.pagina, 'indice');
    const fila = 'tr:has-text("Diaz, Carla")';
    await admin.pagina.waitForSelector(fila);
    assert.match(await admin.pagina.textContent(fila), /88\.00/);
    await admin.pagina.click(`${fila} button:has-text("Detalle")`);
    await admin.pagina.waitForSelector('#indice-detalle:has-text("NAV-E1")');
    assert.deepEqual(admin.errores, []);
  } finally {
    await admin.contexto.close();
  }
});
