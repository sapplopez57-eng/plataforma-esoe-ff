const miPerfil = { cargando: false, datos: null, error: '' };
const ETIQUETAS_DE_PERFIL = { ADMIN: 'Administración', CATEDRATICO: 'Catedrático', ESTUDIANTE: 'Estudiante' };

async function cargarMiPerfil() {
  miPerfil.cargando = true;
  miPerfil.error = '';
  pintarMiPerfil();
  try {
    miPerfil.datos = await api('/mi-perfil');
  } catch (error) {
    miPerfil.error = motivoDelServidor(error);
  }
  miPerfil.cargando = false;
  pintarMiPerfil();
}

function renderPerfilView() {
  if (!miPerfil.cargando) cargarMiPerfil();
  return '<div id="mi-perfil"></div>';
}

function filaDePerfil(etiqueta, valor) {
  if (valor === null || valor === undefined || valor === '') return '';
  return `<div class="perfil-dato"><dt>${esc(etiqueta)}</dt><dd>${esc(valor)}</dd></div>`;
}

function fechaLegible(valor) {
  if (!valor) return 'Sin registro';
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? '' : fecha.toLocaleString('es-HN', { dateStyle: 'medium', timeStyle: 'short' });
}

function pintarMiPerfil() {
  const contenedor = document.getElementById('mi-perfil');
  if (!contenedor) return;
  if (miPerfil.cargando && !miPerfil.datos) { contenedor.innerHTML = emptyState('Cargando su perfil…'); return; }
  if (miPerfil.error) { contenedor.innerHTML = emptyState(esc(miPerfil.error)); return; }
  const { cuenta, expediente } = miPerfil.datos || {};
  if (!cuenta) { contenedor.innerHTML = emptyState('No se encontró su cuenta.'); return; }
  const iniciales = String(cuenta.nombre || cuenta.correo || 'U').split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  const bloqueExpediente = expediente ? `
    <section class="panel perfil-bloque" aria-labelledby="perfil-expediente">
      <div class="panel-header"><div class="panel-title"><h2 id="perfil-expediente">Expediente</h2>
        <p class="perfil-nota">Estos datos los mantiene la administración de su institución. Si algo no es correcto, solicite la corrección.</p></div></div>
      <div class="panel-body"><dl class="perfil-datos">
        ${filaDePerfil('Código de alumno', expediente.codigo_alumno)}
        ${filaDePerfil('Nombres', expediente.nombres)}
        ${filaDePerfil('Apellidos', expediente.apellidos)}
        ${filaDePerfil('Condición', expediente.condicion === 'MILITAR' ? 'Militar' : expediente.condicion === 'CIVIL' ? 'Civil' : expediente.condicion)}
        ${filaDePerfil('Grado', expediente.grado)}
        ${filaDePerfil('Título', expediente.titulo)}
        ${filaDePerfil('Promoción', expediente.promocion_nombre ? `${expediente.promocion_codigo} · ${expediente.promocion_nombre}` : '')}
        ${filaDePerfil('Estado', expediente.estado)}
      </dl></div>
    </section>` : '';
  contenedor.innerHTML = `
    <section class="panel perfil-cabecera" aria-labelledby="perfil-nombre">
      <div class="panel-body perfil-identidad">
        <div class="perfil-avatar" aria-hidden="true">${esc(iniciales)}</div>
        <div>
          <h2 id="perfil-nombre">${esc(cuenta.nombre || cuenta.correo)}</h2>
          <p>${esc(ETIQUETAS_DE_PERFIL[cuenta.rol] || cuenta.rol)}${cuenta.root ? ' · Root' : ''} · ${esc(cuenta.institucion.nombre)}</p>
        </div>
      </div>
    </section>
    <section class="panel perfil-bloque" aria-labelledby="perfil-cuenta">
      <div class="panel-header"><div class="panel-title"><h2 id="perfil-cuenta">Cuenta</h2></div></div>
      <div class="panel-body"><dl class="perfil-datos">
        ${filaDePerfil('Usuario de acceso', cuenta.correo)}
        ${filaDePerfil('Institución', `${cuenta.institucion.codigo} · ${cuenta.institucion.nombre}`)}
        ${filaDePerfil('Último acceso', fechaLegible(cuenta.ultimoAcceso))}
      </dl></div>
    </section>
    ${bloqueExpediente}
    <section class="panel perfil-bloque" aria-labelledby="perfil-seguridad">
      <div class="panel-header">
        <div class="panel-title"><h2 id="perfil-seguridad">Seguridad de la cuenta</h2>
          <p class="perfil-nota">Cambie su clave temporal por una propia, active la verificación en dos pasos y cierre las sesiones que no reconozca.</p></div>
        <button type="button" class="btn btn-primary" data-on-click="abrirSeguridadDeCuenta()">Gestionar seguridad</button>
      </div>
    </section>`;
}

function abrirSeguridadDeCuenta() {
  if (!sesionReal.clerk || typeof sesionReal.clerk.openUserProfile !== 'function') {
    showToast('La gestión de seguridad no está disponible en este momento.');
    return;
  }
  sesionReal.clerk.openUserProfile({ appearance: { elements: APARIENCIA_PERFIL.elements, variables: variablesDelPanel() } });
}
