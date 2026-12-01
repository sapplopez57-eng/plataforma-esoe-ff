const ETIQUETAS_DE_ROL = { ADMIN: 'Administración', CATEDRATICO: 'Catedrático', ESTUDIANTE: 'Estudiante' };

async function cargarCuentas() {
  if (appState.currentRole !== 'ADMIN') { store.cuentas = []; return; }
  try {
    const { cuentas } = await api('/cuentas');
    store.cuentas = cuentas || [];
  } catch {
    store.cuentas = [];
  }
}

function cuentaDe(referenciaId) {
  return (store.cuentas || []).find((c) => c.referencia_id === referenciaId) || null;
}

function botonDeAcceso(rol, referenciaId) {
  if (appState.currentRole !== 'ADMIN') return '';
  const cuenta = cuentaDe(referenciaId);
  if (cuenta) {
    return `<span class="badge ${cuenta.activo ? 'badge-olive' : 'badge-neutral'}" title="${esc(cuenta.correo)}">${cuenta.activo ? 'Con acceso' : 'Acceso desactivado'}</span>`;
  }
  return `<button type="button" class="btn btn-outline btn-sm" data-rol="${esc(rol)}" data-id="${esc(referenciaId)}" data-on-click="abrirCrearAcceso(this.dataset.rol, this.dataset.id)">Crear acceso</button>`;
}

function abrirCrearAcceso(rol, referenciaId) {
  const coleccion = rol === 'ESTUDIANTE' ? store.estudiantes : rol === 'CATEDRATICO' ? store.catedraticos : [];
  const persona = coleccion.find((p) => p.id === referenciaId);
  const titulo = persona ? `Crear acceso — ${persona.nombres} ${persona.apellidos}` : 'Crear cuenta de administración';
  openModal(titulo, `
    <form data-on-submit="guardarAcceso(event)">
      <input type="hidden" id="acceso-rol" value="${esc(rol)}">
      <input type="hidden" id="acceso-referencia" value="${esc(referenciaId || '')}">
      ${persona ? '' : `<div class="form-group">
        <label class="form-label" for="acceso-nombre">Nombre completo *</label>
        <input type="text" id="acceso-nombre" class="form-control" required maxlength="75">
      </div>`}
      <div class="form-group">
        <label class="form-label" for="acceso-correo">Correo de la persona *</label>
        <input type="email" id="acceso-correo" class="form-control" required maxlength="60" autocomplete="off" value="${esc(persona && persona.correo ? persona.correo : '')}">
        <small style="color:var(--piedra);">Con este correo y la clave temporal entrará a la plataforma. La primera vez en un equipo nuevo recibirá un código en ese correo.</small>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:16px;">
        <button type="button" class="btn btn-outline" data-on-click="closeModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear acceso</button>
      </div>
    </form>`);
}

async function guardarAcceso(evento) {
  evento.preventDefault();
  const rol = document.getElementById('acceso-rol').value;
  const referencia = document.getElementById('acceso-referencia').value;
  const nombre = document.getElementById('acceso-nombre');
  const cuerpo = { rol, correo: document.getElementById('acceso-correo').value.trim() };
  if (referencia) cuerpo.referencia_id = referencia;
  if (nombre) cuerpo.nombre = nombre.value.trim();
  let respuesta;
  try {
    respuesta = await api('/cuentas', { metodo: 'POST', cuerpo });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  await cargarCuentas();
  mostrarClaveTemporal(respuesta.cuenta.correo, respuesta.claveTemporal, 'Acceso creado');
  renderMainView();
}

function mostrarClaveTemporal(correo, clave, titulo) {
  openModal(titulo, `
    <p>Entregue estos datos a la persona. La clave no se volverá a mostrar; si se pierde, restablézcala.</p>
    <div class="credencial-entregable">
      <p><span class="rotulo">Correo</span><br><strong>${esc(correo)}</strong></p>
      <p><span class="rotulo">Clave temporal</span><br><code id="clave-temporal" class="clave-temporal">${esc(clave)}</code></p>
    </div>
    <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:16px;">
      <button type="button" class="btn btn-outline" data-on-click="copiarClaveTemporal()">Copiar clave</button>
      <button type="button" class="btn btn-primary" data-on-click="closeModal()">Listo</button>
    </div>`);
}

async function copiarClaveTemporal() {
  const nodo = document.getElementById('clave-temporal');
  if (!nodo) return;
  try {
    await navigator.clipboard.writeText(nodo.textContent);
    showToast('Clave copiada');
  } catch {
    const rango = document.createRange();
    rango.selectNodeContents(nodo);
    const seleccion = window.getSelection();
    seleccion.removeAllRanges();
    seleccion.addRange(rango);
    showToast('Clave seleccionada: cópiela con Ctrl+C');
  }
}

async function cambiarEstadoDeCuenta(id, activo) {
  try {
    await api(`/cuentas/${encodeURIComponent(id)}/estado`, { metodo: 'PATCH', cuerpo: { activo: activo === 'true' } });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  await cargarCuentas();
  renderMainView();
  showToast(activo === 'true' ? 'Acceso activado' : 'Acceso desactivado');
}

async function restablecerClave(id) {
  const cuenta = (store.cuentas || []).find((c) => c.id === id);
  if (!cuenta) return;
  try {
    const { claveTemporal } = await api(`/cuentas/${encodeURIComponent(id)}/clave`, { metodo: 'POST', cuerpo: {} });
    mostrarClaveTemporal(cuenta.correo, claveTemporal, 'Clave restablecida');
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

function renderCuentasView() {
  const filas = (store.cuentas || []).map((c) => `
    <tr>
      <td><strong>${esc(c.nombre_completo)}</strong><br><small>${esc(c.correo)}</small></td>
      <td><span class="badge badge-choco">${esc(ETIQUETAS_DE_ROL[c.rol] || c.rol)}</span>${c.es_root ? ' <span class="badge badge-olive">Root</span>' : ''}</td>
      <td>${c.activo ? '<span class="badge badge-olive">Activa</span>' : '<span class="badge badge-neutral">Desactivada</span>'}</td>
      <td>${c.es_root ? '<small>Protegida</small>' : `
        <button type="button" class="btn btn-outline btn-sm" data-id="${esc(c.id)}" data-on-click="restablecerClave(this.dataset.id)">Restablecer clave</button>
        <button type="button" class="btn btn-outline btn-sm ${c.activo ? 'btn-peligro' : ''}" data-id="${esc(c.id)}" data-activo="${c.activo ? 'false' : 'true'}" data-on-click="cambiarEstadoDeCuenta(this.dataset.id, this.dataset.activo)">${c.activo ? 'Desactivar' : 'Activar'}</button>`}
      </td>
    </tr>`).join('');
  const sinAcceso = store.estudiantes.filter((e) => !cuentaDe(e.id)).length + store.catedraticos.filter((c) => !cuentaDe(c.id)).length;
  return `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">
          <h2>Cuentas de acceso</h2>
          <p>Cada persona entra con su correo y una clave temporal que usted le entrega. ${sinAcceso ? `Hay ${sinAcceso} expediente(s) sin acceso: créelo desde Expedientes de Alumnos o Catedráticos.` : ''}</p>
        </div>
        <button type="button" class="btn btn-primary" data-on-click="abrirCrearAcceso('ADMIN', '')">${ICONS.plus} Cuenta de administración</button>
      </div>
      <div class="panel-body" style="padding:0;">
        <div class="table-responsive">
          <table class="data-table">
            <thead><tr><th>Persona</th><th>Perfil</th><th>Estado</th><th>Acciones</th></tr></thead>
            <tbody>${filas || `<tr><td colspan="4">${emptyState('Todavía no hay cuentas.')}</td></tr>`}</tbody>
          </table>
        </div>
      </div>
    </div>`;
}

function siguienteCodigoNumerico(valores, inicio) {
  const numeros = valores.map((v) => Number(String(v || '').replace(/\D/g, ''))).filter((n) => Number.isFinite(n) && n > 0);
  return String(numeros.length ? Math.max(...numeros) + 1 : inicio);
}

function sugerirCodigoDeAlumno() {
  const campo = document.getElementById('est-codigo');
  if (campo && !campo.value) campo.value = siguienteCodigoNumerico(store.estudiantes.map((e) => e.codigoAlumno), 1001);
}

function sugerirCodigoDeClase() {
  const campo = document.getElementById('cls-codigo');
  if (!campo || campo.dataset.tocado === 'si') return;
  const materia = store.materias.find((m) => m.id === document.getElementById('cls-materia').value);
  const promocion = store.promociones.find((p) => p.id === document.getElementById('cls-promocion').value);
  const base = [materia && materia.codigo, promocion && promocion.codigo].filter(Boolean).join('-') || 'CL';
  let codigo = base;
  let n = 2;
  while (store.clases.some((c) => c.codigoClase === codigo)) codigo = `${base}-${n++}`;
  campo.value = codigo;
}

function marcarCodigoTocado(campo) {
  if (campo && campo.dataset) campo.dataset.tocado = 'si';
}
