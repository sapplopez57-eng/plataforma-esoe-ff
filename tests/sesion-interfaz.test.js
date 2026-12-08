'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const sesion = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'sesion.js'), 'utf8');

function escenario(fallar = []) {
  let noche = false;
  let montado = false;
  let intento = 0;
  const llamados = [];
  const nodos = new Map();
  const observadores = [];
  const nodo = (id) => {
    if (!nodos.has(id)) {
      const clases = new Set(id === 'sidebar-user-boton' ? ['hidden'] : []);
      nodos.set(id, { classList: {
        add: clases.add.bind(clases),
        remove: clases.delete.bind(clases),
        contains: clases.has.bind(clases),
        toggle(clase, activa) { if (activa) clases.add(clase); else clases.delete(clase); }
      } });
    }
    return nodos.get(id);
  };
  const appState = {};
  const contexto = {
    document: {
      documentElement: { hasAttribute: () => noche },
      getElementById: nodo,
      querySelector: nodo,
      addEventListener() {}
    },
    window: { location: { origin: 'https://localhost', pathname: '/esoe/' } },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() { observadores.push(this.cb); }
    },
    getComputedStyle: () => ({ getPropertyValue: () => noche ? '#FFF' : '#000' }),
    appState,
    store: {},
    emptyStore: () => ({}),
    showToast() {},
    mostrarPantalla() {},
    renderSidebarAndHeader() {},
    renderMainView() {}
  };
  const f = vm.runInNewContext(sesion + '\n({ entrarConSesionReal, sesionReal });', contexto);
  Object.assign(f.sesionReal, {
    sinServidor: true,
    clerk: {
      isSignedIn: true,
      user: { publicMetadata: { rol: 'ESTUDIANTE' } },
      mountUserButton(caja, opciones) {
        assert.equal(montado, false, 'no montar un segundo boton');
        assert.equal(opciones.afterSignOutUrl, 'https://localhost/esoe/');
        llamados.push(opciones.appearance.variables.colorPrimary);
        intento++;
        if (fallar.includes(intento)) throw new Error('fallo simulado del SDK');
        montado = true;
      },
      unmountUserButton() {
        assert.equal(montado, true, 'solo desmontar un boton montado');
        llamados.push('desmontar');
        montado = false;
      }
    }
  });
  return {
    appState,
    llamados,
    entrar: f.entrarConSesionReal,
    tema(valor) {
      noche = valor;
      observadores.forEach((cb) => cb());
    },
    visible(id) { return !nodo(id).classList.contains('hidden'); }
  };
}

function comprobarControles(e, clerk) {
  assert.equal(e.visible('sidebar-user-boton'), clerk);
  assert.equal(e.visible('sidebar-user-avatar'), !clerk);
  assert.equal(e.visible('.btn-logout'), !clerk);
}

test('Clerk: el cambio de tema no duplica el boton ni altera el rol', async () => {
  const e = escenario();
  await e.entrar();
  comprobarControles(e, true);
  e.tema(false);
  e.tema(true);
  comprobarControles(e, true);
  assert.equal(e.appState.currentRole, 'ESTUDIANTE');
  assert.deepEqual(e.llamados, ['#000', 'desmontar', '#FFF']);
});

test('Clerk: un fallo al montar no interrumpe el acceso y conserva Salir', async () => {
  const e = escenario([1]);
  await e.entrar();
  assert.equal(e.appState.authenticated, true);
  comprobarControles(e, false);
  e.tema(true);
  comprobarControles(e, true);
  assert.deepEqual(e.llamados, ['#000', '#FFF']);
});

test('Clerk: un fallo al remontar recupera Salir y permite reintentar', async () => {
  const e = escenario([2]);
  await e.entrar();
  e.tema(true);
  comprobarControles(e, false);
  e.tema(false);
  comprobarControles(e, true);
  assert.deepEqual(e.llamados, ['#000', 'desmontar', '#FFF', '#000']);
});
