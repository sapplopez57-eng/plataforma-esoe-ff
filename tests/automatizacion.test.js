'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { levantar } = require('./ayuda');
const { esAgenteAutomatizado, esRutaLibre } = require('../src/seguridad/automatizacion');

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const SIN_PANTALLA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/153.0.0.0 Safari/537.36';
const SAFARI_MOVIL = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('automatizacion: reconoce navegadores sin pantalla y herramientas de descarga', () => {
  for (const agente of [SIN_PANTALLA, 'curl/8.7.1', 'Wget/1.21', 'python-requests/2.32', 'Go-http-client/2.0', 'Scrapy/2.11', '', '   ', undefined]) {
    assert.equal(esAgenteAutomatizado(agente), true, String(agente));
  }
  for (const agente of [CHROME, SAFARI_MOVIL, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0']) {
    assert.equal(esAgenteAutomatizado(agente), false, agente);
  }
});

test('automatizacion: solo el monitoreo, robots.txt y la voz quedan libres', () => {
  for (const ruta of ['/api/health', '/api/live', '/api/ready', '/robots.txt', '/api/voz/notas']) assert.equal(esRutaLibre(ruta), true, ruta);
  for (const ruta of ['/', '/index.html', '/api/config', '/api/vozx', '/api/health/x', '/js/app.js']) assert.equal(esRutaLibre(ruta), false, ruta);
});

test('automatizacion: el servidor rechaza al navegador sin pantalla y atiende al normal', async () => {
  const servidor = await levantar({ NODE_ENV: 'test' }, { bloquearAutomatizacion: true });
  try {
    const conAgente = (ruta, agente) => servidor.pedir(ruta, { headers: { 'user-agent': agente } });
    const bloqueada = await conAgente('/', SIN_PANTALLA);
    assert.equal(bloqueada.status, 403);
    assert.equal(bloqueada.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await bloqueada.text(), /ESOE|Iniciar/);
    assert.equal((await conAgente('/api/config', 'curl/8.7.1')).status, 403);
    assert.equal((await conAgente('/js/app.js', SIN_PANTALLA)).status, 403);
    assert.equal((await conAgente('/', CHROME)).status, 200);
    assert.equal((await conAgente('/', SAFARI_MOVIL)).status, 200);
    assert.equal((await conAgente('/robots.txt', SIN_PANTALLA)).status, 200);
    assert.notEqual((await conAgente('/api/live', 'Wget/1.21')).status, 403);
  } finally {
    await servidor.cerrar();
  }
});

function ejecutarEnNavegador(navegador, servidor = 'plataforma-esoe.vercel.app') {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'navegador-real.js'), 'utf8');
  const estado = { detenido: false, hijos: ['head', 'body original'] };
  const raiz = {
    replaceChildren: () => { estado.hijos = []; },
    append: (nodo) => { estado.hijos.push(nodo); }
  };
  const documento = { documentElement: raiz, createElement: (etiqueta) => ({ etiqueta, textContent: '' }) };
  const global = { location: { hostname: servidor }, navigator: navegador, document: documento, stop: () => { estado.detenido = true; } };
  global.globalThis = global;
  vm.runInNewContext(codigo, global);
  return estado;
}

test('automatizacion: el navegador controlado por automatizacion no arma la pagina', () => {
  for (const navegador of [{ webdriver: true, userAgent: CHROME }, { webdriver: false, userAgent: SIN_PANTALLA }]) {
    const estado = ejecutarEnNavegador(navegador);
    assert.equal(estado.detenido, true);
    assert.equal(estado.hijos.length, 1);
    assert.equal(estado.hijos[0].textContent, 'Acceso no disponible.');
  }
  const normal = ejecutarEnNavegador({ webdriver: false, userAgent: CHROME });
  assert.equal(normal.detenido, false);
  assert.deepEqual(normal.hijos, ['head', 'body original']);
});

test('automatizacion: sin pantalla y con produccion apagada el servidor no bloquea', async () => {
  const servidor = await levantar({ NODE_ENV: 'test' });
  try {
    assert.equal((await servidor.pedir('/', { headers: { 'user-agent': SIN_PANTALLA } })).status, 200);
  } finally {
    await servidor.cerrar();
  }
});

test('automatizacion: en la propia maquina la revision del navegador no corre', () => {
  for (const anfitrion of ['localhost', '127.0.0.1']) {
    const estado = ejecutarEnNavegador({ webdriver: true, userAgent: SIN_PANTALLA }, anfitrion);
    assert.equal(estado.detenido, false);
  }
});
