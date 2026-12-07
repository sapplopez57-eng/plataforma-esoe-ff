const CATEGORIAS_SOPORTE = [
  ['ACCESO', 'Acceso e inicio de sesión'],
  ['CALIFICACIONES', 'Calificaciones'],
  ['ASISTENCIA', 'Asistencia'],
  ['AULA_VIRTUAL', 'Aula virtual'],
  ['PLATAFORMAS', 'Otras plataformas'],
  ['OTRO', 'Otro tema']
];
const ESTADOS_SOPORTE = { ABIERTA: 'Abierta', EN_PROCESO: 'En proceso', RESUELTA: 'Resuelta', CERRADA: 'Cerrada' };
const ACCION_DE_ESTADO = { EN_PROCESO: 'Tomar en proceso', RESUELTA: 'Marcar resuelta', CERRADA: 'Cerrar solicitud' };
const ESTADOS_DE_ASISTENCIA = ['PRESENTE', 'AUSENTE', 'TARDANZA', 'EXCUSA'];
const FILTROS_SOPORTE = [['PENDIENTES', 'Pendientes'], ['TODAS', 'Todas'], ['RESUELTA', 'Resueltas'], ['CERRADA', 'Cerradas']];

const mesaSoporte = { cargando: false, lista: [], error: '', filtro: 'PENDIENTES', seleccion: '', detalle: null, borrador: null, enviando: false };

function etiquetaCategoriaSoporte(codigo) {
  const par = CATEGORIAS_SOPORTE.find(([valor]) => valor === codigo);
  return par ? par[1] : codigo;
}

function claseDeEstadoSoporte(estado) {
  if (estado === 'RESUELTA') return 'badge-olive';
  if (estado === 'ABIERTA') return 'badge-rust';
  if (estado === 'EN_PROCESO') return 'badge-choco';
  return 'badge-neutral';
}

function fechaDeSoporte(valor) {
  if (!valor) return '';
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? '' : fecha.toLocaleString('es-HN', { dateStyle: 'medium', timeStyle: 'short' });
}

function renderSoporteView() {
  return '<div id="mesa-soporte"></div>';
}

async function cargarSolicitudesSoporte() {
  mesaSoporte.cargando = true;
  mesaSoporte.error = '';
  pintarMesaSoporte();
  const filtro = mesaSoporte.filtro === 'TODAS' ? '' : `?estado=${encodeURIComponent(mesaSoporte.filtro)}`;
  try {
    const { solicitudes } = await api(`/soporte/solicitudes${filtro}`);
    mesaSoporte.lista = solicitudes || [];
  } catch (error) {
    mesaSoporte.error = motivoDelServidor(error);
  }
  mesaSoporte.cargando = false;
  pintarMesaSoporte();
  if (mesaSoporte.seleccion) await abrirSolicitudSoporte(mesaSoporte.seleccion);
}

function formularioDeSolicitud() {
  const b = mesaSoporte.borrador;
  const reclamo = b && b.reclamo;
  const opciones = CATEGORIAS_SOPORTE.map(([valor, texto]) =>
    `<option value="${esc(valor)}"${b && b.categoria === valor ? ' selected' : ''}>${esc(texto)}</option>`).join('');
  const bloqueReclamo = reclamo ? `
    <div class="soporte-reclamo" role="note">
      <strong>Reclamo de asistencia</strong>
      <span>${esc(reclamo.clase)} · sesión del ${esc(reclamo.fecha)}</span>
      <span>Registrado como <b>${esc(reclamo.estadoRegistrado)}</b></span>
      <label class="campo-plan"><span>Debió registrarse como</span>
        <select id="soporte-reclamado" class="form-control">
          ${ESTADOS_DE_ASISTENCIA.filter((e) => e !== reclamo.estadoRegistrado).map((e) =>
            `<option value="${esc(e)}"${e === reclamo.estadoReclamado ? ' selected' : ''}>${esc(e)}</option>`).join('')}
        </select></label>
      <button type="button" class="btn btn-outline btn-sm" data-on-click="descartarReclamoSoporte()">Quitar el reclamo</button>
    </div>` : '';
  return `
    <section class="panel">
      <div class="panel-header"><div class="panel-title"><h2>Nueva solicitud</h2>
        <p>Describa el problema. Le responderá ${reclamo ? 'el catedrático titular de la clase' : 'la administración'} en este mismo espacio.</p></div></div>
      <div class="panel-body soporte-formulario">
        ${bloqueReclamo}
        <label class="campo-plan"><span>Tema</span>
          <select id="soporte-categoria" class="form-control"${reclamo ? ' disabled' : ''}>${opciones}</select></label>
        <label class="campo-plan"><span>Asunto</span>
          <input id="soporte-asunto" class="form-control" maxlength="150" value="${esc((b && b.asunto) || '')}"></label>
        <label class="campo-plan"><span>Detalle</span>
          <textarea id="soporte-descripcion" class="form-control" rows="4" maxlength="4000">${esc((b && b.descripcion) || '')}</textarea></label>
        <div><button type="button" class="btn btn-primary" data-on-click="enviarSolicitudSoporte()"${mesaSoporte.enviando ? ' disabled' : ''}>Enviar solicitud</button></div>
      </div>
    </section>`;
}

function filaDeSolicitud(s) {
  const activa = s.id === mesaSoporte.seleccion ? ' class="soporte-activa"' : '';
  const clase = s.codigo_clase ? `<small>${esc(s.codigo_clase)}${s.fecha_sesion ? ` · ${esc(s.fecha_sesion)}` : ''}</small>` : '';
  return `<tr${activa}>
    <td><strong>N.º ${esc(String(s.folio))}</strong></td>
    <td>${esc(s.asunto)}${clase}</td>
    <td>${esc(etiquetaCategoriaSoporte(s.categoria))}</td>
    <td><span class="badge ${esc(claseDeEstadoSoporte(s.estado))}">${esc(ESTADOS_SOPORTE[s.estado] || s.estado)}</span></td>
    <td>${esc(fechaDeSoporte(s.actualizada_en))}</td>
    <td><button type="button" class="btn btn-outline btn-sm" data-id="${esc(s.id)}" data-on-click="abrirSolicitudSoporte(this.dataset.id)">Abrir</button></td>
  </tr>`;
}

function listadoDeSolicitudes() {
  const filtros = FILTROS_SOPORTE.map(([valor, texto]) =>
    `<option value="${esc(valor)}"${valor === mesaSoporte.filtro ? ' selected' : ''}>${esc(texto)}</option>`).join('');
  let cuerpo;
  if (mesaSoporte.cargando && !mesaSoporte.lista.length) cuerpo = emptyState('Cargando solicitudes…');
  else if (mesaSoporte.error) cuerpo = emptyState(esc(mesaSoporte.error));
  else if (!mesaSoporte.lista.length) cuerpo = emptyState('No hay solicitudes en esta bandeja.');
  else {
    cuerpo = `<div class="table-responsive"><table class="data-table">
      <thead><tr><th>Folio</th><th>Asunto</th><th>Tema</th><th>Estado</th><th>Actualizada</th><th><span class="solo-lectores">Acciones</span></th></tr></thead>
      <tbody>${mesaSoporte.lista.map(filaDeSolicitud).join('')}</tbody></table></div>`;
  }
  return `
    <section class="panel">
      <div class="panel-header">
        <div class="panel-title"><h2>${appState.currentRole === 'ESTUDIANTE' ? 'Mis solicitudes' : 'Bandeja de soporte'}</h2>
          <p>${appState.currentRole === 'ADMIN' ? 'Todas las solicitudes de la institución.' : appState.currentRole === 'CATEDRATICO' ? 'Sus solicitudes y los reclamos de asistencia de sus clases.' : 'Solicitudes que usted ha presentado.'}</p></div>
        <select class="form-control soporte-filtro" aria-label="Filtrar solicitudes" data-on-change="filtrarSolicitudesSoporte(this.value)">${filtros}</select>
      </div>
      <div class="panel-body">${cuerpo}</div>
    </section>`;
}

function detalleDeSolicitud() {
  const datos = mesaSoporte.detalle;
  if (!datos) return '';
  const s = datos.solicitud;
  const reclamo = s.detalle_asistencia_id || s.estado_asistencia_reclamado ? `
    <div class="soporte-reclamo">
      <strong>Reclamo de asistencia</strong>
      <span>${esc(s.codigo_clase || '')} ${esc(s.materia_nombre || '')}${s.fecha_sesion ? ` · sesión del ${esc(s.fecha_sesion)}` : ''}</span>
      <span>Registrado: <b>${esc(s.estado_asistencia_registrado || '')}</b> · Reclamado: <b>${esc(s.estado_asistencia_reclamado || '')}</b>
        ${s.estado_asistencia_actual ? ` · Hoy: <b>${esc(s.estado_asistencia_actual)}</b>` : ''}</span>
      ${s.correccion_aplicada ? '<span class="badge badge-olive">Corrección aplicada</span>' : ''}
    </div>` : '';
  const mensajes = datos.mensajes.map((m) => `
    <li class="soporte-mensaje${m.del_sistema ? ' soporte-sistema' : ''}${m.propio ? ' soporte-propio' : ''}">
      <div><strong>${esc(m.del_sistema ? 'Registro' : m.autor_nombre)}</strong> <time>${esc(fechaDeSoporte(m.creado_en))}</time></div>
      <p>${esc(m.cuerpo)}</p>
    </li>`).join('');
  const acciones = s.puede.cambiarA.map((estado) => `
    <button type="button" class="btn ${estado === 'CERRADA' ? 'btn-outline' : 'btn-primary'} btn-sm" data-estado="${esc(estado)}"
      data-on-click="cambiarEstadoSoporte(this.dataset.estado, false)">${esc(ACCION_DE_ESTADO[estado] || estado)}</button>`).join('');
  const corregir = s.puede.corregirAsistencia && s.puede.cambiarA.includes('RESUELTA')
    ? `<button type="button" class="btn btn-primary btn-sm" data-on-click="cambiarEstadoSoporte('RESUELTA', true)">Corregir la asistencia y resolver</button>` : '';
  const responder = s.puede.responder ? `
    <label class="campo-plan"><span>Respuesta</span>
      <textarea id="soporte-respuesta" class="form-control" rows="3" maxlength="4000"></textarea></label>
    <div class="soporte-acciones">
      <button type="button" class="btn btn-primary btn-sm" data-on-click="responderSolicitudSoporte()">Responder</button>
      ${corregir}${acciones}
    </div>` : `<div class="soporte-acciones">${acciones}</div>`;
  return `
    <section class="panel" id="soporte-detalle" aria-live="polite">
      <div class="panel-header"><div class="panel-title">
        <h2>N.º ${esc(String(s.folio))} · ${esc(s.asunto)}</h2>
        <p>${esc(etiquetaCategoriaSoporte(s.categoria))} · ${esc(ESTADOS_SOPORTE[s.estado] || s.estado)} · presentada por ${esc(s.solicitante_nombre)} el ${esc(fechaDeSoporte(s.creada_en))}${s.atendida_por_nombre ? ` · atiende ${esc(s.atendida_por_nombre)}` : ''}</p>
      </div></div>
      <div class="panel-body soporte-formulario">
        ${reclamo}
        <p class="soporte-descripcion">${esc(s.descripcion)}</p>
        <ul class="soporte-conversacion">${mensajes || '<li class="soporte-mensaje soporte-sistema"><p>Aún no hay respuestas.</p></li>'}</ul>
        ${responder}
      </div>
    </section>`;
}

function pintarMesaSoporte() {
  const contenedor = document.getElementById('mesa-soporte');
  if (!contenedor) return;
  contenedor.innerHTML = `${formularioDeSolicitud()}${listadoDeSolicitudes()}${detalleDeSolicitud()}`;
}

function filtrarSolicitudesSoporte(valor) {
  mesaSoporte.filtro = FILTROS_SOPORTE.some(([v]) => v === valor) ? valor : 'PENDIENTES';
  cargarSolicitudesSoporte();
}

async function abrirSolicitudSoporte(id) {
  mesaSoporte.seleccion = id;
  try {
    mesaSoporte.detalle = await api(`/soporte/solicitudes/${encodeURIComponent(id)}`);
  } catch (error) {
    mesaSoporte.detalle = null;
    mesaSoporte.seleccion = '';
    showToast(motivoDelServidor(error));
  }
  pintarMesaSoporte();
  const detalle = document.getElementById('soporte-detalle');
  if (detalle && typeof detalle.scrollIntoView === 'function') detalle.scrollIntoView({ block: 'nearest' });
}

function leerCampoSoporte(id) {
  const campo = document.getElementById(id);
  return campo ? campo.value : '';
}

function guardarBorradorSoporte() {
  const b = mesaSoporte.borrador || {};
  mesaSoporte.borrador = {
    ...b,
    categoria: b.reclamo ? 'ASISTENCIA' : leerCampoSoporte('soporte-categoria'),
    asunto: leerCampoSoporte('soporte-asunto'),
    descripcion: leerCampoSoporte('soporte-descripcion')
  };
  if (b.reclamo) mesaSoporte.borrador.reclamo = { ...b.reclamo, estadoReclamado: leerCampoSoporte('soporte-reclamado') || b.reclamo.estadoReclamado };
}

function descartarReclamoSoporte() {
  guardarBorradorSoporte();
  mesaSoporte.borrador = { ...mesaSoporte.borrador, reclamo: null, categoria: 'ASISTENCIA', origen: 'PLATAFORMA' };
  pintarMesaSoporte();
}

async function enviarSolicitudSoporte() {
  guardarBorradorSoporte();
  const b = mesaSoporte.borrador;
  const cuerpo = { asunto: b.asunto, descripcion: b.descripcion, origen: b.origen || 'PLATAFORMA' };
  if (b.reclamo) cuerpo.reclamo = { sesionId: b.reclamo.sesionId, estadoReclamado: b.reclamo.estadoReclamado };
  else cuerpo.categoria = b.categoria;
  mesaSoporte.enviando = true;
  pintarMesaSoporte();
  try {
    const { solicitud } = await api('/soporte/solicitudes', { metodo: 'POST', cuerpo });
    mesaSoporte.borrador = null;
    mesaSoporte.seleccion = solicitud.id;
    mesaSoporte.filtro = 'PENDIENTES';
    showToast(`Solicitud N.º ${solicitud.folio} enviada`);
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
  mesaSoporte.enviando = false;
  await cargarSolicitudesSoporte();
}

async function responderSolicitudSoporte() {
  const id = mesaSoporte.seleccion;
  const cuerpo = leerCampoSoporte('soporte-respuesta');
  if (!id || !cuerpo.trim()) { showToast('Escriba la respuesta antes de enviarla.'); return; }
  try {
    await api(`/soporte/solicitudes/${encodeURIComponent(id)}/mensajes`, { metodo: 'POST', cuerpo: { cuerpo } });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  await cargarSolicitudesSoporte();
}

async function cambiarEstadoSoporte(estado, aplicarCorreccion) {
  const id = mesaSoporte.seleccion;
  if (!id) return;
  const nota = leerCampoSoporte('soporte-respuesta').trim();
  const cuerpo = { estado, ...(aplicarCorreccion ? { aplicarCorreccion: true } : {}), ...(nota ? { nota } : {}) };
  try {
    await api(`/soporte/solicitudes/${encodeURIComponent(id)}/estado`, { metodo: 'PUT', cuerpo });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  showToast(aplicarCorreccion ? 'Asistencia corregida y solicitud resuelta' : `Solicitud ${(ESTADOS_SOPORTE[estado] || estado).toLowerCase()}`);
  if (aplicarCorreccion && typeof recargarDesdeServidor === 'function') await recargarDesdeServidor();
  await cargarSolicitudesSoporte();
}

function prepararSolicitudSoporte({ categoria = 'OTRO', asunto = '', descripcion = '', origen = 'PLATAFORMA', reclamo = null } = {}) {
  mesaSoporte.borrador = { categoria: reclamo ? 'ASISTENCIA' : categoria, asunto, descripcion, origen, reclamo };
  mesaSoporte.seleccion = '';
  mesaSoporte.detalle = null;
  navigateTo('soporte');
}

function reclamarAsistencia(sesionId, claseId) {
  const sesion = store.asistencias.find((s) => s.id === sesionId);
  const propio = appState.selectedEstudianteId;
  const registro = sesion && sesion.registros.find((r) => r.estudianteId === propio);
  if (!sesion || !registro) { showToast('Esa sesión aún no tiene un registro suyo que reclamar.'); return; }
  const clase = store.clases.find((c) => c.id === claseId);
  const materia = clase ? getMateria(clase.materiaId) : null;
  const estadoReclamado = registro.estado === 'PRESENTE' ? 'EXCUSA' : 'PRESENTE';
  prepararSolicitudSoporte({
    origen: 'CONTROL_ASISTENCIA',
    asunto: `Reclamo de asistencia del ${sesion.fecha}`,
    reclamo: {
      sesionId, estadoRegistrado: registro.estado, estadoReclamado, fecha: sesion.fecha,
      clase: clase ? `${clase.codigoClase} ${materia ? materia.nombre : ''}`.trim() : ''
    }
  });
}

async function pintarReclamosDeClase() {
  const aviso = document.getElementById('reclamos-de-clase');
  if (!aviso || appState.currentRole === 'ESTUDIANTE') return;
  const claseId = aviso.dataset.clase;
  try {
    const { solicitudes } = await api(`/soporte/solicitudes?categoria=ASISTENCIA&estado=PENDIENTES&clase_id=${encodeURIComponent(claseId)}`);
    if (!document.body.contains(aviso) || aviso.dataset.clase !== claseId) return;
    const atendibles = (solicitudes || []).filter((s) => s.puede.atender);
    if (!atendibles.length) { aviso.hidden = true; return; }
    aviso.hidden = false;
    aviso.innerHTML = `<strong>${esc(String(atendibles.length))} reclamo${atendibles.length === 1 ? '' : 's'} de asistencia pendiente${atendibles.length === 1 ? '' : 's'} en esta clase.</strong>
      <button type="button" class="btn btn-outline btn-sm" data-on-click="verReclamosPendientes()">Atender en la mesa de soporte</button>`;
  } catch {
    aviso.hidden = true;
  }
}

function verReclamosPendientes() {
  mesaSoporte.filtro = 'PENDIENTES';
  mesaSoporte.seleccion = '';
  mesaSoporte.detalle = null;
  navigateTo('soporte');
}
