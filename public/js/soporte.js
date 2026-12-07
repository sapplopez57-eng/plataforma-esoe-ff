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
const FILTROS_SOPORTE = [['PENDIENTES', 'Pendientes'], ['VENCIDAS', 'Vencidas'], ['TODAS', 'Todas'], ['RESUELTA', 'Resueltas'], ['CERRADA', 'Cerradas']];
const PRIORIDADES_SOPORTE = [['BAJA', 'Baja · 5 días'], ['MEDIA', 'Media · 3 días'], ['ALTA', 'Alta · 24 horas'], ['URGENTE', 'Urgente · 4 horas']];
const NOMBRE_PRIORIDAD_SOPORTE = { BAJA: 'Baja', MEDIA: 'Media', ALTA: 'Alta', URGENTE: 'Urgente' };
const FILTROS_ASIGNACION = [['', 'Todos los responsables'], ['YO', 'Asignadas a mí'], ['SIN_ASIGNAR', 'Sin asignar']];

const mesaSoporte = {
  cargando: false, lista: [], error: '', filtro: 'PENDIENTES', seleccion: '', detalle: null, borrador: null, enviando: false,
  busqueda: '', prioridad: '', asignada: '', responsables: [], metricas: null, diasMetricas: 30, aviso: null
};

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

function claseDePrioridadSoporte(prioridad) {
  if (prioridad === 'URGENTE') return 'badge-rust';
  if (prioridad === 'ALTA') return 'badge-choco';
  return 'badge-neutral';
}

function plazoDeSoporte(s) {
  if (!['ABIERTA', 'EN_PROCESO'].includes(s.estado)) return '';
  if (s.vencida) return '<span class="badge badge-rust">Vencida</span>';
  return esc(fechaDeSoporte(s.vence_en));
}

function fechaDeSoporte(valor) {
  if (!valor) return '';
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? '' : fecha.toLocaleString('es-HN', { dateStyle: 'medium', timeStyle: 'short' });
}

function renderSoporteView() {
  return '<div id="mesa-soporte"></div>';
}

function consultaDeSolicitudes() {
  const parametros = new URLSearchParams();
  if (mesaSoporte.filtro === 'VENCIDAS') parametros.set('vencidas', '1');
  else if (mesaSoporte.filtro !== 'TODAS') parametros.set('estado', mesaSoporte.filtro);
  if (mesaSoporte.busqueda) parametros.set('q', mesaSoporte.busqueda);
  if (mesaSoporte.prioridad) parametros.set('prioridad', mesaSoporte.prioridad);
  if (mesaSoporte.asignada && appState.currentRole === 'ADMIN') parametros.set('asignada', mesaSoporte.asignada);
  const texto = parametros.toString();
  return texto ? `?${texto}` : '';
}

async function cargarSolicitudesSoporte() {
  mesaSoporte.cargando = true;
  mesaSoporte.error = '';
  pintarMesaSoporte();
  if (appState.currentRole === 'ADMIN') cargarMetricasSoporte();
  try {
    const { solicitudes } = await api(`/soporte/solicitudes${consultaDeSolicitudes()}`);
    mesaSoporte.lista = solicitudes || [];
  } catch (error) {
    mesaSoporte.error = motivoDelServidor(error);
  }
  mesaSoporte.cargando = false;
  pintarMesaSoporte();
  if (mesaSoporte.seleccion) await abrirSolicitudSoporte(mesaSoporte.seleccion);
  actualizarAvisoSoporte();
}

async function cargarMetricasSoporte() {
  try {
    mesaSoporte.metricas = await api(`/soporte/metricas?dias=${encodeURIComponent(String(mesaSoporte.diasMetricas))}`);
    if (!mesaSoporte.responsables.length) {
      const { responsables } = await api('/soporte/responsables');
      mesaSoporte.responsables = responsables || [];
    }
  } catch (error) {
    mesaSoporte.metricas = { error: motivoDelServidor(error) };
  }
  pintarMesaSoporte();
}

function cambiarPeriodoMetricasSoporte(valor) {
  const dias = Number(valor);
  mesaSoporte.diasMetricas = [7, 30, 90, 365].includes(dias) ? dias : 30;
  cargarMetricasSoporte();
}

function horasLegibles(valor) {
  if (valor === null || valor === undefined) return '—';
  if (valor < 1) return `${Math.round(valor * 60)} min`;
  if (valor < 48) return `${valor.toLocaleString('es-HN')} h`;
  return `${(Math.round((valor / 24) * 10) / 10).toLocaleString('es-HN')} días`;
}

function tablaDeConteo(titulo, conteo, etiqueta) {
  const filas = Object.entries(conteo || {}).map(([clave, total]) =>
    `<tr><td>${esc(etiqueta(clave))}</td><td>${esc(String(total))}</td></tr>`).join('');
  return `<div class="table-responsive"><table class="data-table soporte-conteo">
    <caption>${esc(titulo)}</caption><thead><tr><th>Concepto</th><th>Solicitudes</th></tr></thead><tbody>${filas}</tbody></table></div>`;
}

function panelDeMetricasSoporte() {
  if (appState.currentRole !== 'ADMIN') return '';
  const m = mesaSoporte.metricas;
  const periodos = [[7, 'Últimos 7 días'], [30, 'Últimos 30 días'], [90, 'Últimos 90 días'], [365, 'Último año']].map(([v, t]) =>
    `<option value="${esc(String(v))}"${v === mesaSoporte.diasMetricas ? ' selected' : ''}>${esc(t)}</option>`).join('');
  let contenido;
  if (!m) contenido = emptyState('Calculando indicadores…');
  else if (m.error) contenido = emptyState(esc(m.error));
  else {
    const tarjetas = [
      ['Solicitudes', String(m.total)],
      ['Pendientes', String(m.pendientes)],
      ['Vencidas ahora', String(m.vencidas_ahora)],
      ['Primera respuesta', horasLegibles(m.horas_primera_respuesta)],
      ['Tiempo de resolución', horasLegibles(m.horas_resolucion)],
      ['Resueltas en plazo', m.cumplimiento_plazo === null ? '—' : `${m.cumplimiento_plazo.toLocaleString('es-HN')} %`],
      ['Satisfacción', m.satisfaccion_promedio === null ? '—' : `${m.satisfaccion_promedio.toLocaleString('es-HN')} de 5 (${m.valoraciones})`],
      ['Asistencias corregidas', String(m.correcciones_de_asistencia)]
    ].map(([t, v]) => `<div class="soporte-indicador"><span>${esc(t)}</span><strong>${esc(v)}</strong></div>`).join('');
    const responsables = (m.por_responsable || []).map((r) => `<tr><td>${esc(r.nombre_completo)}</td><td>${esc(String(r.atendidas))}</td>
      <td>${esc(String(r.resueltas))}</td><td>${esc(r.satisfaccion_promedio === null ? '—' : String(r.satisfaccion_promedio))}</td></tr>`).join('');
    const desglose = [
      tablaDeConteo('Por tema', m.por_categoria, etiquetaCategoriaSoporte),
      tablaDeConteo('Por prioridad', m.por_prioridad, (k) => NOMBRE_PRIORIDAD_SOPORTE[k] || k),
      tablaDeConteo('Por estado', m.por_estado, (k) => ESTADOS_SOPORTE[k] || k)
    ].join('');
    contenido = `<div class="soporte-indicadores">${tarjetas}</div>
      <div class="soporte-desglose">${desglose}</div>
      ${responsables ? `<div class="table-responsive"><table class="data-table"><caption>Por responsable</caption>
        <thead><tr><th>Responsable</th><th>Atendidas</th><th>Resueltas</th><th>Satisfacción</th></tr></thead><tbody>${responsables}</tbody></table></div>` : ''}`;
  }
  return `
    <section class="panel" id="soporte-metricas">
      <div class="panel-header"><div class="panel-title"><h2>Indicadores del servicio</h2>
        <p>Plazos de atención, cumplimiento y satisfacción de quienes solicitaron ayuda.</p></div>
        <select class="form-control soporte-filtro" aria-label="Periodo de los indicadores" data-on-change="cambiarPeriodoMetricasSoporte(this.value)">${periodos}</select>
      </div>
      <div class="panel-body">${contenido}</div>
    </section>`;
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
        <label class="campo-plan"><span>Prioridad</span>
          <select id="soporte-prioridad" class="form-control">${PRIORIDADES_SOPORTE.map(([valor, texto]) =>
            `<option value="${esc(valor)}"${((b && b.prioridad) || 'MEDIA') === valor ? ' selected' : ''}>${esc(texto)}</option>`).join('')}</select></label>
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
  const novedad = s.no_leidos > 0
    ? ` <span class="badge badge-rust soporte-novedad">${esc(String(s.no_leidos))} sin leer</span>`
    : (s.sin_abrir && s.puede.atender && ['ABIERTA', 'EN_PROCESO'].includes(s.estado) ? ' <span class="badge badge-rust soporte-novedad">Nueva</span>' : '');
  const vence = plazoDeSoporte(s);
  return `<tr${activa}>
    <td><strong>N.º ${esc(String(s.folio))}</strong></td>
    <td>${esc(s.asunto)}${novedad}${clase}${s.asignada_a_nombre ? `<small>Responsable: ${esc(s.asignada_a_nombre)}</small>` : ''}</td>
    <td>${esc(etiquetaCategoriaSoporte(s.categoria))}</td>
    <td><span class="badge ${esc(claseDePrioridadSoporte(s.prioridad))}">${esc(NOMBRE_PRIORIDAD_SOPORTE[s.prioridad] || s.prioridad)}</span></td>
    <td><span class="badge ${esc(claseDeEstadoSoporte(s.estado))}">${esc(ESTADOS_SOPORTE[s.estado] || s.estado)}</span></td>
    <td>${vence}</td>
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
      <thead><tr><th>Folio</th><th>Asunto</th><th>Tema</th><th>Prioridad</th><th>Estado</th><th>Vence</th><th>Actualizada</th><th><span class="solo-lectores">Acciones</span></th></tr></thead>
      <tbody>${mesaSoporte.lista.map(filaDeSolicitud).join('')}</tbody></table></div>`;
  }
  return `
    <section class="panel">
      <div class="panel-header">
        <div class="panel-title"><h2>${appState.currentRole === 'ESTUDIANTE' ? 'Mis solicitudes' : 'Bandeja de soporte'}</h2>
          <p>${appState.currentRole === 'ADMIN' ? 'Todas las solicitudes de la institución.' : appState.currentRole === 'CATEDRATICO' ? 'Sus solicitudes y los reclamos de asistencia de sus clases.' : 'Solicitudes que usted ha presentado.'}</p></div>
        <select class="form-control soporte-filtro" aria-label="Filtrar solicitudes" data-on-change="filtrarSolicitudesSoporte(this.value)">${filtros}</select>
      </div>
      <div class="panel-body">
        <div class="soporte-busqueda" role="search">
          <input id="soporte-busqueda" type="search" class="form-control" maxlength="100" aria-label="Buscar por folio, asunto, detalle o solicitante"
            placeholder="Buscar por folio, asunto o solicitante" value="${esc(mesaSoporte.busqueda)}" data-on-change="buscarSolicitudesSoporte(this.value)">
          <select class="form-control" aria-label="Filtrar por prioridad" data-on-change="filtrarPrioridadSoporte(this.value)">
            <option value="">Todas las prioridades</option>${PRIORIDADES_SOPORTE.map(([v]) =>
              `<option value="${esc(v)}"${v === mesaSoporte.prioridad ? ' selected' : ''}>${esc(NOMBRE_PRIORIDAD_SOPORTE[v])}</option>`).join('')}
          </select>
          ${appState.currentRole === 'ADMIN' ? `<select class="form-control" aria-label="Filtrar por responsable" data-on-change="filtrarAsignacionSoporte(this.value)">
            ${FILTROS_ASIGNACION.map(([v, t]) => `<option value="${esc(v)}"${v === mesaSoporte.asignada ? ' selected' : ''}>${esc(t)}</option>`).join('')}
          </select>` : ''}
        </div>
        ${cuerpo}
      </div>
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
    <li class="soporte-mensaje${m.del_sistema ? ' soporte-sistema' : ''}${m.propio ? ' soporte-propio' : ''}${m.nuevo ? ' soporte-nuevo' : ''}">
      <div><strong>${esc(m.del_sistema ? 'Registro' : m.autor_nombre)}</strong> <time>${esc(fechaDeSoporte(m.creado_en))}</time>${m.nuevo ? ' <span class="badge badge-rust">Nuevo</span>' : ''}</div>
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
  const gestion = s.puede.gestionar ? `
    <div class="soporte-gestion">
      <label class="campo-plan"><span>Prioridad</span>
        <select id="soporte-gestion-prioridad" class="form-control">${PRIORIDADES_SOPORTE.map(([v, t]) =>
          `<option value="${esc(v)}"${v === s.prioridad ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      ${s.puede.asignar ? `<label class="campo-plan"><span>Responsable</span>
        <select id="soporte-gestion-responsable" class="form-control"><option value="">Sin asignar</option>${mesaSoporte.responsables.map((r) =>
          `<option value="${esc(r.id)}"${r.id === s.asignada_a ? ' selected' : ''}>${esc(r.nombre_completo)}</option>`).join('')}</select></label>` : ''}
      <div><button type="button" class="btn btn-outline btn-sm" data-on-click="guardarGestionSoporte()">Guardar gestión</button></div>
    </div>` : '';
  const valoracion = s.satisfaccion ? `
    <div class="soporte-valoracion" role="note"><strong>Valoración: ${esc(String(s.satisfaccion))} de 5</strong>
      ${s.comentario_satisfaccion ? `<p>${esc(s.comentario_satisfaccion)}</p>` : ''}</div>`
    : (s.puede.valorar ? `
    <fieldset class="soporte-valoracion">
      <legend>¿Cómo fue la atención recibida?</legend>
      <div class="soporte-estrellas">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="soporte-puntuacion" value="${esc(String(n))}"${n === 5 ? ' checked' : ''}> ${esc(String(n))}</label>`).join('')}</div>
      <label class="campo-plan"><span>Comentario (opcional)</span>
        <textarea id="soporte-comentario" class="form-control" rows="2" maxlength="1000"></textarea></label>
      <div><button type="button" class="btn btn-primary btn-sm" data-on-click="valorarSolicitudSoporte()">Valorar y cerrar</button></div>
    </fieldset>` : '');
  const plazo = ['ABIERTA', 'EN_PROCESO'].includes(s.estado)
    ? ` · ${s.vencida ? 'plazo vencido' : `vence el ${esc(fechaDeSoporte(s.vence_en))}`}` : '';
  return `
    <section class="panel" id="soporte-detalle" aria-live="polite">
      <div class="panel-header"><div class="panel-title">
        <h2>N.º ${esc(String(s.folio))} · ${esc(s.asunto)}</h2>
        <p>${esc(etiquetaCategoriaSoporte(s.categoria))} · ${esc(ESTADOS_SOPORTE[s.estado] || s.estado)} · prioridad ${esc((NOMBRE_PRIORIDAD_SOPORTE[s.prioridad] || s.prioridad).toLowerCase())}${plazo} · presentada por ${esc(s.solicitante_nombre)} el ${esc(fechaDeSoporte(s.creada_en))}${s.atendida_por_nombre ? ` · atiende ${esc(s.atendida_por_nombre)}` : ''}${s.asignada_a_nombre ? ` · responsable ${esc(s.asignada_a_nombre)}` : ''}</p>
      </div></div>
      <div class="panel-body soporte-formulario">
        ${reclamo}
        <p class="soporte-descripcion">${esc(s.descripcion)}</p>
        <ul class="soporte-conversacion">${mensajes || '<li class="soporte-mensaje soporte-sistema"><p>Aún no hay respuestas.</p></li>'}</ul>
        ${gestion}
        ${responder}
        ${valoracion}
      </div>
    </section>`;
}

function pintarMesaSoporte() {
  const contenedor = document.getElementById('mesa-soporte');
  if (!contenedor) return;
  contenedor.innerHTML = `${panelDeMetricasSoporte()}${formularioDeSolicitud()}${listadoDeSolicitudes()}${detalleDeSolicitud()}`;
}

function filtrarSolicitudesSoporte(valor) {
  mesaSoporte.filtro = FILTROS_SOPORTE.some(([v]) => v === valor) ? valor : 'PENDIENTES';
  cargarSolicitudesSoporte();
}

function buscarSolicitudesSoporte(valor) {
  mesaSoporte.busqueda = String(valor || '').trim().slice(0, 100);
  cargarSolicitudesSoporte();
}

function filtrarPrioridadSoporte(valor) {
  mesaSoporte.prioridad = PRIORIDADES_SOPORTE.some(([v]) => v === valor) ? valor : '';
  cargarSolicitudesSoporte();
}

function filtrarAsignacionSoporte(valor) {
  mesaSoporte.asignada = FILTROS_ASIGNACION.some(([v]) => v === valor) ? valor : '';
  cargarSolicitudesSoporte();
}

async function guardarGestionSoporte() {
  const id = mesaSoporte.seleccion;
  const detalle = mesaSoporte.detalle;
  if (!id || !detalle) return;
  const cuerpo = { prioridad: leerCampoSoporte('soporte-gestion-prioridad') || detalle.solicitud.prioridad };
  if (detalle.solicitud.puede.asignar) cuerpo.asignadaA = leerCampoSoporte('soporte-gestion-responsable') || null;
  try {
    await api(`/soporte/solicitudes/${encodeURIComponent(id)}/gestion`, { metodo: 'PUT', cuerpo });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  showToast('Gestión de la solicitud guardada');
  await cargarSolicitudesSoporte();
}

async function valorarSolicitudSoporte() {
  const id = mesaSoporte.seleccion;
  if (!id) return;
  const elegida = document.querySelector('input[name="soporte-puntuacion"]:checked');
  const comentario = leerCampoSoporte('soporte-comentario').trim();
  const cuerpo = { puntuacion: Number(elegida ? elegida.value : 0), ...(comentario ? { comentario } : {}) };
  try {
    await api(`/soporte/solicitudes/${encodeURIComponent(id)}/valoracion`, { metodo: 'POST', cuerpo });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  showToast('Gracias por valorar la atención');
  await cargarSolicitudesSoporte();
}

async function actualizarAvisoSoporte() {
  if (!appState.authenticated || !sesionReal.activa || sesionReal.sinServidor) return;
  try {
    const resumen = await api('/soporte/resumen');
    const antes = mesaSoporte.aviso ? mesaSoporte.aviso.total : 0;
    const total = resumen.sinLeer + (appState.currentRole === 'ADMIN' ? resumen.vencidas : 0);
    mesaSoporte.aviso = { ...resumen, total };
    if (antes !== total) renderSidebarAndHeader();
  } catch {
    mesaSoporte.aviso = null;
  }
}

let relojDeAvisoSoporte = null;
function vigilarAvisosDeSoporte() {
  actualizarAvisoSoporte();
  if (relojDeAvisoSoporte) return;
  relojDeAvisoSoporte = setInterval(() => { if (!document.hidden) actualizarAvisoSoporte(); }, 60000);
}

function avisoDeSoporteEnMenu() {
  const aviso = mesaSoporte.aviso;
  if (!aviso || !aviso.total) return '';
  const partes = [];
  if (aviso.sinLeer) partes.push(`${aviso.sinLeer} con novedades`);
  if (appState.currentRole === 'ADMIN' && aviso.vencidas) partes.push(`${aviso.vencidas} vencidas`);
  return `<span class="nav-contador" aria-label="${esc(partes.join(', '))}">${esc(String(aviso.total))}</span>`;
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
    prioridad: leerCampoSoporte('soporte-prioridad') || 'MEDIA',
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
  const cuerpo = { asunto: b.asunto, descripcion: b.descripcion, origen: b.origen || 'PLATAFORMA', prioridad: b.prioridad || 'MEDIA' };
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
