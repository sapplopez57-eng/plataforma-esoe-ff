const TIPOS_EVENTO = [
  ['ACTIVIDAD', 'Actividad'], ['CLASE', 'Clase'], ['EXAMEN', 'Examen'], ['ENTREGA', 'Entrega'],
  ['REUNION', 'Reunión'], ['FERIADO', 'Feriado'], ['RECORDATORIO', 'Recordatorio']
];
const ALCANCES_EVENTO = { PERSONAL: 'Solo para mí', CLASE: 'Para una clase', INSTITUCION: 'Toda la institución' };
const ANTICIPACIONES_CALENDARIO = [
  [0, 'Al comenzar'], [5, '5 minutos antes'], [10, '10 minutos antes'], [15, '15 minutos antes'], [30, '30 minutos antes'],
  [60, '1 hora antes'], [120, '2 horas antes'], [1440, '1 día antes'], [2880, '2 días antes'], [10080, '1 semana antes']
];
const FECHA_AGENDA_INSTITUCIONAL = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Tegucigalpa', year: 'numeric', month: '2-digit', day: '2-digit'
});
const DIAS_SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

const agenda = {
  mes: primerDiaDelMes(new Date()), seleccion: claveDeDia(new Date()), elementos: [], cargando: false, error: '',
  editando: null, avisos: { pendientes: [], proximos: [] }, avisados: new Set()
};

function primerDiaDelMes(fecha) {
  return new Date(fecha.getFullYear(), fecha.getMonth(), 1);
}

function claveDeDia(fecha) {
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const d = String(fecha.getDate()).padStart(2, '0');
  return `${fecha.getFullYear()}-${m}-${d}`;
}

function diaDesdeClave(clave) {
  const [a, m, d] = clave.split('-').map(Number);
  return new Date(a, m - 1, d);
}

function inicioDeCuadricula() {
  const primero = agenda.mes;
  const desplazamiento = (primero.getDay() + 6) % 7;
  return new Date(primero.getFullYear(), primero.getMonth(), 1 - desplazamiento);
}

function etiquetaTipoEvento(tipo) {
  const par = TIPOS_EVENTO.find(([v]) => v === tipo);
  return par ? par[1] : tipo;
}

function etiquetaAnticipacion(minutos) {
  const par = ANTICIPACIONES_CALENDARIO.find(([v]) => v === minutos);
  return par ? par[1] : `${minutos} minutos antes`;
}

function horaDeEvento(e) {
  if (e.todo_el_dia) return 'Todo el día';
  const inicio = new Date(e.inicia_en);
  const formato = { hour: '2-digit', minute: '2-digit' };
  const texto = inicio.toLocaleTimeString('es-HN', formato);
  if (!e.termina_en) return texto;
  const fin = new Date(e.termina_en);
  return claveDeDia(fin) === claveDeDia(inicio)
    ? `${texto} – ${fin.toLocaleTimeString('es-HN', formato)}`
    : `${texto} – ${fin.toLocaleString('es-HN', { dateStyle: 'medium', timeStyle: 'short' })}`;
}

function fechaInstitucional(fecha) {
  const partes = FECHA_AGENDA_INSTITUCIONAL.formatToParts(new Date(fecha));
  const valor = (tipo) => partes.find((parte) => parte.type === tipo).value;
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

function instanteInstitucional(dia, hora) {
  if (!dia) return null;
  const fecha = new Date(`${dia}T${hora}:00-06:00`);
  return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString();
}

function diaCompletoInstitucional(e) {
  if (!e.todo_el_dia || !e.inicia_en) return false;
  return Date.parse(e.inicia_en) === Date.parse(instanteInstitucional(fechaInstitucional(e.inicia_en), '00:00'))
    && (!e.termina_en || Date.parse(e.termina_en) === Date.parse(instanteInstitucional(fechaInstitucional(e.termina_en), '23:59')));
}

function diasDelElemento(e) {
  if (diaCompletoInstitucional(e)) {
    const inicio = fechaInstitucional(e.inicia_en);
    const fin = e.termina_en ? fechaInstitucional(e.termina_en) : inicio;
    const dias = [];
    const cursor = new Date(`${inicio}T00:00:00Z`);
    for (let clave = inicio; clave <= fin && dias.length < 32; clave = cursor.toISOString().slice(0, 10)) {
      dias.push(clave);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dias;
  }
  const inicio = new Date(e.inicia_en);
  const fin = e.termina_en ? new Date(e.termina_en) : inicio;
  const dias = [];
  const cursor = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate());
  while (cursor <= fin && dias.length < 32) {
    dias.push(claveDeDia(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dias;
}

function elementosPorDia() {
  const mapa = new Map();
  agenda.elementos.forEach((e) => diasDelElemento(e).forEach((clave) => {
    if (!mapa.has(clave)) mapa.set(clave, []);
    mapa.get(clave).push(e);
  }));
  return mapa;
}

function renderCalendarioView() {
  return '<div id="agenda"></div>';
}

async function cargarCalendario() {
  agenda.cargando = true;
  agenda.error = '';
  pintarCalendario();
  const desde = inicioDeCuadricula();
  const hasta = new Date(desde.getFullYear(), desde.getMonth(), desde.getDate() + 42);
  try {
    const inicio = new Date(Math.min(desde.getTime(), Date.parse(instanteInstitucional(claveDeDia(desde), '00:00'))));
    const fin = new Date(Math.max(hasta.getTime(), Date.parse(instanteInstitucional(claveDeDia(hasta), '00:00'))));
    const { elementos } = await api(`/calendario?desde=${encodeURIComponent(inicio.toISOString())}&hasta=${encodeURIComponent(fin.toISOString())}`);
    agenda.elementos = elementos || [];
  } catch (error) {
    agenda.error = motivoDelServidor(error);
  }
  agenda.cargando = false;
  pintarCalendario();
  revisarAvisosDeCalendario();
}

function cambiarMesCalendario(paso) {
  const n = Number(paso);
  agenda.mes = n === 0 ? primerDiaDelMes(new Date()) : new Date(agenda.mes.getFullYear(), agenda.mes.getMonth() + n, 1);
  if (n === 0) agenda.seleccion = claveDeDia(new Date());
  cargarCalendario();
}

function elegirDiaCalendario(clave) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(clave))) return;
  agenda.seleccion = clave;
  agenda.editando = null;
  pintarCalendario();
}

function panelDeAvisos() {
  const { pendientes, proximos } = agenda.avisos;
  if (!pendientes.length && !proximos.length) return '';
  const fila = (a, descartable) => `<li>
      <strong>${esc(a.codigo_clase ? `${a.codigo_clase} · ${a.titulo}` : a.titulo)}</strong>
      <span>${esc(new Date(a.inicia_en).toLocaleString('es-HN', { dateStyle: 'medium', timeStyle: 'short' }))} · ${esc(etiquetaAnticipacion(a.minutos_antes))}</span>
      ${descartable ? `<button type="button" class="btn btn-outline btn-sm" data-id="${esc(a.id)}" data-on-click="descartarAvisoCalendario(this.dataset.id)">Entendido</button>` : ''}
    </li>`;
  const lista = pendientes.map((a) => fila(a, true)).join('');
  const items = proximos.map((a) => fila(a, false)).join('');
  return `<section class="panel agenda-avisos" aria-live="polite">
      <div class="panel-header"><div class="panel-title"><h2>Recordatorios</h2></div></div>
      <div class="panel-body">
        ${lista ? `<h3>Ahora</h3><ul class="agenda-lista">${lista}</ul>` : ''}
        ${items ? `<h3>En las próximas 24 horas</h3><ul class="agenda-lista">${items}</ul>` : ''}
      </div>
    </section>`;
}

function cuadriculaDelMes() {
  const porDia = elementosPorDia();
  const inicio = inicioDeCuadricula();
  const hoy = claveDeDia(new Date());
  const filas = [];
  for (let semana = 0; semana < 6; semana += 1) {
    const celdas = [];
    for (let dia = 0; dia < 7; dia += 1) {
      const fecha = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + semana * 7 + dia);
      const clave = claveDeDia(fecha);
      const delDia = porDia.get(clave) || [];
      const fuera = fecha.getMonth() !== agenda.mes.getMonth() ? ' agenda-fuera' : '';
      const finde = dia >= 5 ? ' agenda-finde' : '';
      const clases = `agenda-dia${fuera}${finde}${clave === hoy ? ' agenda-hoy' : ''}${clave === agenda.seleccion ? ' agenda-elegido' : ''}`;
      const chips = delDia.slice(0, 3).map((e) =>
        `<span class="agenda-chip agenda-tipo-${esc(e.tipo.toLowerCase())}">${esc(e.titulo)}</span>`).join('');
      const mas = delDia.length > 3 ? `<span class="agenda-mas">+${esc(String(delDia.length - 3))} más</span>` : '';
      const nombre = fecha.toLocaleDateString('es-HN', { weekday: 'long', day: 'numeric', month: 'long' });
      const resumen = delDia.length ? `, ${delDia.length} ${delDia.length === 1 ? 'elemento' : 'elementos'}` : '';
      celdas.push(`<td><button type="button" class="${esc(clases)}" data-dia="${esc(clave)}" data-on-click="elegirDiaCalendario(this.dataset.dia)"
        aria-pressed="${clave === agenda.seleccion ? 'true' : 'false'}" aria-label="${esc(nombre + resumen)}">
        <span class="agenda-numero">${esc(String(fecha.getDate()))}</span>${chips}${mas}</button></td>`);
    }
    filas.push(`<tr>${celdas.join('')}</tr>`);
  }
  const titulo = agenda.mes.toLocaleDateString('es-HN', { month: 'long', year: 'numeric' });
  const encabezado = DIAS_SEMANA.map((d) => `<th scope="col">${esc(d)}</th>`).join('');
  return `<div class="table-responsive"><table class="agenda-mes">
      <caption>${esc(titulo)}</caption>
      <thead><tr>${encabezado}</tr></thead>
      <tbody>${filas.join('')}</tbody></table></div>`;
}

function recordatoriosDelElemento(e) {
  const puestos = e.recordatorios.map((r) => `<li class="agenda-recordatorio">${esc(etiquetaAnticipacion(r.minutos_antes))}
      <button type="button" class="btn btn-outline btn-sm" data-id="${esc(r.id)}" data-on-click="quitarRecordatorioCalendario(this.dataset.id)"
        aria-label="Quitar el recordatorio de ${esc(etiquetaAnticipacion(r.minutos_antes))}">Quitar</button></li>`).join('');
  const libres = ANTICIPACIONES_CALENDARIO.filter(([m]) => !e.recordatorios.some((r) => r.minutos_antes === m));
  const opciones = libres.map(([m, t]) => `<option value="${esc(String(m))}">${esc(t)}</option>`).join('');
  const agregar = e.recordatorios.length < 5 && libres.length ? `
      <select class="form-control" id="agenda-anticipacion-${esc(e.id)}" aria-label="Anticipación del recordatorio para ${esc(e.titulo)}">${opciones}</select>
      <button type="button" class="btn btn-outline btn-sm" data-id="${esc(e.id)}" data-fuente="${esc(e.fuente)}"
        data-on-click="agregarRecordatorioCalendario(this.dataset.id, this.dataset.fuente)">Recordarme</button>` : '';
  return `<div class="agenda-recordatorios">
      ${puestos ? `<ul class="agenda-lista-compacta">${puestos}</ul>` : '<span class="agenda-sin">Sin recordatorios.</span>'}
      <div class="agenda-agregar">${agregar}</div>
    </div>`;
}

function detalleDelDia() {
  const del = (elementosPorDia().get(agenda.seleccion) || []);
  const fecha = diaDesdeClave(agenda.seleccion).toLocaleDateString('es-HN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const lista = del.map((e) => {
    const origen = e.fuente === 'TAREA' ? 'Entrega de tarea' : e.fuente === 'EXAMEN' ? 'Examen en linea' : ALCANCES_EVENTO[e.alcance] || '';
    const irAlExamen = e.fuente === 'EXAMEN'
      ? `<button type="button" class="btn btn-outline btn-sm" data-on-click="navigateTo('examenes')">Ir a exámenes</button>` : '';
    const acciones = e.puede_editar ? `
        <button type="button" class="btn btn-outline btn-sm" data-id="${esc(e.id)}" data-on-click="editarEventoCalendario(this.dataset.id)">Editar</button>
        <button type="button" class="btn btn-peligro btn-sm" data-id="${esc(e.id)}" data-on-click="eliminarEventoCalendario(this.dataset.id)">Eliminar</button>` : '';
    const recordatorios = recordatoriosDelElemento(e);
    return `<li class="agenda-elemento agenda-borde-${esc(e.tipo.toLowerCase())}">
        <div class="agenda-elemento-cabecera">
          <strong>${esc(e.titulo)}</strong>
          <span class="badge badge-neutral">${esc(etiquetaTipoEvento(e.tipo))}</span>
        </div>
        <p class="agenda-meta">${esc(horaDeEvento(e))}${e.codigo_clase ? ` · ${esc(e.codigo_clase)} ${esc(e.materia_nombre || '')}` : ''}${e.lugar ? ` · ${esc(e.lugar)}` : ''} · ${esc(origen)}${e.creado_por_nombre ? ` · ${esc(e.creado_por_nombre)}` : ''}</p>
        ${e.descripcion ? `<p class="agenda-descripcion">${esc(e.descripcion)}</p>` : ''}
        ${recordatorios}
        ${acciones ? `<div class="soporte-acciones">${acciones}</div>` : ''}${irAlExamen}
      </li>`;
  }).join('');
  const contenido = agenda.cargando && !agenda.elementos.length ? emptyState('Cargando calendario…')
    : (lista ? `<ul class="agenda-lista">${lista}</ul>` : emptyState('No hay eventos ni entregas este día.'));
  return `<section class="panel" id="agenda-dia">
      <div class="panel-header"><div class="panel-title"><h2>${esc(fecha)}</h2></div>
        <button type="button" class="btn btn-primary btn-sm" data-on-click="nuevoEventoCalendario()">Nuevo evento</button></div>
      <div class="panel-body">${contenido}</div>
    </section>`;
}

function valorLocal(fechaIso) {
  const f = new Date(fechaIso);
  return { dia: claveDeDia(f), hora: `${String(f.getHours()).padStart(2, '0')}:${String(f.getMinutes()).padStart(2, '0')}` };
}

function valorDelEvento(e, fecha) {
  return diaCompletoInstitucional(e) ? { dia: fechaInstitucional(fecha), hora: '' } : valorLocal(fecha);
}

function formularioDeEvento() {
  const e = agenda.editando;
  if (!e) return '';
  const nuevo = !e.id;
  const inicio = e.inicia_en ? valorDelEvento(e, e.inicia_en) : { dia: agenda.seleccion, hora: '08:00' };
  const fin = e.termina_en ? valorDelEvento(e, e.termina_en) : null;
  const rol = appState.currentRole;
  const alcances = Object.entries(ALCANCES_EVENTO).filter(([a]) => a === 'PERSONAL'
    || (a === 'CLASE' && ['ADMIN', 'CATEDRATICO'].includes(rol)) || (a === 'INSTITUCION' && rol === 'ADMIN'));
  const opciones = alcances.map(([v, t]) => `<option value="${esc(v)}"${(e.alcance || 'PERSONAL') === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const clases = (store.clases || []).map((c) => {
    const materia = typeof getMateria === 'function' ? getMateria(c.materiaId) : null;
    return `<option value="${esc(c.id)}"${e.clase_id === c.id ? ' selected' : ''}>${esc(c.codigoClase)}${materia ? ` · ${esc(materia.nombre)}` : ''}</option>`;
  }).join('');
  const tipos = TIPOS_EVENTO.map(([v, t]) => `<option value="${esc(v)}"${(e.tipo || 'ACTIVIDAD') === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const recordatorio = nuevo ? `<label class="campo-plan"><span>Recordarme</span>
      <select id="agenda-recordatorio" class="form-control"><option value="">Sin recordatorio</option>${ANTICIPACIONES_CALENDARIO.map(([m, t]) =>
        `<option value="${esc(String(m))}"${m === 60 ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>` : '';
  return `<section class="panel" id="agenda-formulario">
      <div class="panel-header"><div class="panel-title"><h2>${nuevo ? 'Nuevo evento' : 'Editar evento'}</h2></div></div>
      <div class="panel-body agenda-campos">
        <label class="campo-plan agenda-ancho"><span>Título</span><input id="agenda-titulo" class="form-control" maxlength="150" value="${esc(e.titulo || '')}"></label>
        <label class="campo-plan"><span>Tipo</span><select id="agenda-tipo" class="form-control">${tipos}</select></label>
        <label class="campo-plan"><span>Para quién</span><select id="agenda-alcance" class="form-control"${nuevo ? '' : ' disabled'}
          data-on-change="mostrarClaseDelEvento(this.value)">${opciones}</select></label>
        <label class="campo-plan" id="agenda-campo-clase"${(e.alcance || 'PERSONAL') === 'CLASE' ? '' : ' hidden'}><span>Clase</span>
          <select id="agenda-clase" class="form-control"${nuevo ? '' : ' disabled'}>${clases}</select></label>
        <label class="campo-plan"><span>Fecha</span><input id="agenda-fecha" type="date" class="form-control" value="${esc(inicio.dia)}"></label>
        <label class="campo-plan"><span>Hora de inicio</span><input id="agenda-hora" type="time" class="form-control" value="${esc(inicio.hora)}"></label>
        <label class="campo-plan"><span>Fecha de fin</span><input id="agenda-fecha-fin" type="date" class="form-control" value="${esc(fin ? fin.dia : '')}"></label>
        <label class="campo-plan"><span>Hora de fin</span><input id="agenda-hora-fin" type="time" class="form-control" value="${esc(fin ? fin.hora : '')}"></label>
        <label class="agenda-casilla"><input id="agenda-todo-el-dia" type="checkbox"${e.todo_el_dia ? ' checked' : ''}> Todo el día</label>
        <label class="campo-plan"><span>Lugar</span><input id="agenda-lugar" class="form-control" maxlength="150" value="${esc(e.lugar || '')}"></label>
        ${recordatorio}
        <label class="campo-plan agenda-ancho"><span>Descripción</span><textarea id="agenda-descripcion" class="form-control" rows="3" maxlength="2000">${esc(e.descripcion || '')}</textarea></label>
        <div class="soporte-acciones agenda-ancho">
          <button type="button" class="btn btn-primary" data-on-click="guardarEventoCalendario()">${nuevo ? 'Crear evento' : 'Guardar cambios'}</button>
          <button type="button" class="btn btn-outline" data-on-click="cancelarEventoCalendario()">Cancelar</button>
        </div>
      </div>
    </section>`;
}

function pintarCalendario() {
  const contenedor = document.getElementById('agenda');
  if (!contenedor) return;
  const error = agenda.error ? `<div class="soporte-aviso" role="alert">${esc(agenda.error)}</div>` : '';
  const avisos = panelDeAvisos();
  const cuadricula = cuadriculaDelMes();
  const dia = detalleDelDia();
  const formulario = formularioDeEvento();
  contenedor.innerHTML = `<div id="agenda-avisos">${avisos}</div>
    <section class="panel">
      <div class="panel-header agenda-barra">
        <div class="soporte-acciones">
          <button type="button" class="btn btn-outline btn-sm" data-on-click="cambiarMesCalendario(-1)" aria-label="Mes anterior">‹ Anterior</button>
          <button type="button" class="btn btn-outline btn-sm" data-on-click="cambiarMesCalendario(0)">Hoy</button>
          <button type="button" class="btn btn-outline btn-sm" data-on-click="cambiarMesCalendario(1)" aria-label="Mes siguiente">Siguiente ›</button>
        </div>
        <button type="button" class="btn btn-outline btn-sm" data-on-click="exportarCalendario()">Llevar a mi teléfono (.ics)</button>
      </div>
      <div class="panel-body">${error}${cuadricula}</div>
    </section>
    <div class="agenda-columnas">${dia}${formulario}</div>`;
}

function nuevoEventoCalendario() {
  agenda.editando = { alcance: 'PERSONAL', tipo: 'ACTIVIDAD', recordatorios: [] };
  pintarCalendario();
  const campo = document.getElementById('agenda-titulo');
  if (campo) campo.focus();
}

function editarEventoCalendario(id) {
  const e = agenda.elementos.find((x) => x.id === id && x.fuente === 'EVENTO');
  if (!e) return;
  agenda.editando = { ...e };
  pintarCalendario();
}

function cancelarEventoCalendario() {
  agenda.editando = null;
  pintarCalendario();
}

function mostrarClaseDelEvento(alcance) {
  const campo = document.getElementById('agenda-campo-clase');
  if (campo) campo.hidden = alcance !== 'CLASE';
}

function leerCampoAgenda(id) {
  const campo = document.getElementById(id);
  return campo ? campo.value : '';
}

function instanteLocal(dia, hora) {
  if (!dia) return null;
  const fecha = new Date(`${dia}T${hora || '00:00'}`);
  return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString();
}

async function guardarEventoCalendario() {
  const e = agenda.editando;
  if (!e) return;
  const todoElDia = Boolean(document.getElementById('agenda-todo-el-dia') && document.getElementById('agenda-todo-el-dia').checked);
  const dia = leerCampoAgenda('agenda-fecha');
  const hora = leerCampoAgenda('agenda-hora');
  const horaFin = leerCampoAgenda('agenda-hora-fin');
  const diaFin = leerCampoAgenda('agenda-fecha-fin') || (!todoElDia && horaFin ? dia : '');
  const inicia = todoElDia ? instanteInstitucional(dia, '00:00') : instanteLocal(dia, hora);
  const termina = todoElDia ? instanteInstitucional(diaFin, '23:59') : instanteLocal(diaFin, horaFin || '23:59');
  if (!inicia) { showToast('Indique la fecha del evento.'); return; }
  const cuerpo = {
    titulo: leerCampoAgenda('agenda-titulo'),
    tipo: leerCampoAgenda('agenda-tipo'),
    inicia_en: inicia,
    termina_en: termina,
    todo_el_dia: todoElDia,
    lugar: leerCampoAgenda('agenda-lugar'),
    descripcion: leerCampoAgenda('agenda-descripcion')
  };
  try {
    if (e.id) {
      const anteriorInicio = valorDelEvento(e, e.inicia_en);
      const anteriorFin = e.termina_en ? valorDelEvento(e, e.termina_en) : { dia: '', hora: '' };
      if (todoElDia === e.todo_el_dia) {
        if (dia === anteriorInicio.dia && (todoElDia || hora === anteriorInicio.hora)) delete cuerpo.inicia_en;
        if (diaFin === anteriorFin.dia && (todoElDia || horaFin === anteriorFin.hora)) delete cuerpo.termina_en;
      }
      if (todoElDia && e.todo_el_dia && !diaCompletoInstitucional(e)
          && ('inicia_en' in cuerpo || 'termina_en' in cuerpo)) {
        cuerpo.inicia_en = inicia;
        cuerpo.termina_en = termina;
      }
      await api(`/calendario/eventos/${encodeURIComponent(e.id)}`, { metodo: 'PUT', cuerpo });
    } else {
      cuerpo.alcance = leerCampoAgenda('agenda-alcance') || 'PERSONAL';
      if (cuerpo.alcance === 'CLASE') cuerpo.clase_id = leerCampoAgenda('agenda-clase');
      const recordatorio = leerCampoAgenda('agenda-recordatorio');
      if (recordatorio !== '') cuerpo.recordatorios = [Number(recordatorio)];
      if (!cuerpo.termina_en) delete cuerpo.termina_en;
      await api('/calendario/eventos', { metodo: 'POST', cuerpo });
    }
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  showToast(e.id ? 'Evento actualizado' : 'Evento creado');
  agenda.seleccion = dia;
  agenda.editando = null;
  agenda.mes = primerDiaDelMes(diaDesdeClave(dia));
  await cargarCalendario();
}

async function eliminarEventoCalendario(id) {
  const e = agenda.elementos.find((x) => x.id === id);
  if (!e) return;
  if (typeof confirm === 'function' && !confirm(`¿Eliminar el evento «${e.titulo}»? También se quitan sus recordatorios.`)) return;
  try {
    await api(`/calendario/eventos/${encodeURIComponent(id)}`, { metodo: 'DELETE' });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  showToast('Evento eliminado');
  await cargarCalendario();
}

async function agregarRecordatorioCalendario(id, fuente) {
  const minutos = Number(leerCampoAgenda(`agenda-anticipacion-${id}`));
  const destino = { TAREA: 'tareaId', EXAMEN: 'examenId' }[fuente] || 'eventoId';
  const cuerpo = { minutosAntes: minutos, [destino]: id };
  try {
    await api('/calendario/recordatorios', { metodo: 'POST', cuerpo });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  showToast(`Le recordaremos ${etiquetaAnticipacion(minutos).toLowerCase()}`);
  await cargarCalendario();
}

async function quitarRecordatorioCalendario(id) {
  try {
    await api(`/calendario/recordatorios/${encodeURIComponent(id)}`, { metodo: 'DELETE' });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  await cargarCalendario();
}

async function exportarCalendario() {
  try {
    const texto = await api('/calendario/exportar.ics', { texto: true });
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(new Blob([texto], { type: 'text/calendar' }));
    enlace.download = 'calendario-academico.ics';
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
    showToast('Calendario descargado. Ábralo en su teléfono o computadora para importarlo con sus recordatorios.');
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

async function descartarAvisoCalendario(id) {
  try {
    await api(`/calendario/recordatorios/${encodeURIComponent(id)}/descartar`, { metodo: 'POST', cuerpo: {} });
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
  await revisarAvisosDeCalendario();
}

async function revisarAvisosDeCalendario() {
  if (!appState.authenticated || !sesionReal.activa || sesionReal.sinServidor) return;
  try {
    const avisos = await api('/calendario/avisos');
    const antes = agenda.avisos.pendientes.length;
    agenda.avisos = { pendientes: avisos.pendientes || [], proximos: avisos.proximos || [] };
    agenda.avisos.pendientes.filter((a) => !agenda.avisados.has(a.id)).slice(0, 3).forEach((a) => {
      agenda.avisados.add(a.id);
      showToast(`Recordatorio: ${a.titulo}, ${new Date(a.inicia_en).toLocaleString('es-HN', { dateStyle: 'medium', timeStyle: 'short' })}`);
    });
    if (antes !== agenda.avisos.pendientes.length) renderSidebarAndHeader();
    const zona = document.getElementById('agenda-avisos');
    if (zona) zona.innerHTML = panelDeAvisos();
  } catch {
    agenda.avisos = { pendientes: [], proximos: [] };
  }
}

let relojDeCalendario = null;
function vigilarAvisosDeCalendario() {
  revisarAvisosDeCalendario();
  if (relojDeCalendario) return;
  relojDeCalendario = setInterval(() => { if (!document.hidden) revisarAvisosDeCalendario(); }, 60000);
}

function avisoDeCalendarioEnMenu() {
  const total = agenda.avisos.pendientes.length;
  if (!total) return '';
  return `<span class="nav-contador" aria-label="${esc(`${total} recordatorios pendientes`)}">${esc(String(total))}</span>`;
}
