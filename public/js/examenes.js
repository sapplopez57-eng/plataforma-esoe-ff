const TIPOS_PREGUNTA = [
  ['OPCION_MULTIPLE', 'Opción múltiple'], ['VERDADERO_FALSO', 'Verdadero o falso'],
  ['RESPUESTA_CORTA', 'Respuesta corta'], ['DESARROLLO', 'Desarrollo']
];
const DESTINOS_EXAMEN = [
  ['NINGUNO', 'No pasa a la libreta'], ['PARCIAL_1', 'Primer parcial'], ['PARCIAL_2', 'Segundo parcial'],
  ['PARCIAL_3', 'Tercer parcial'], ['ACUMULATIVO', 'Acumulativo']
];
const VENTANAS_EXAMEN = { PROXIMO: 'Próximo', ABIERTO: 'Abierto', CERRADO: 'Cerrado' };
const ESTADOS_INTENTO = { EN_CURSO: 'En curso', ENTREGADO: 'Por revisar', CALIFICADO: 'Calificado' };

const examenesUI = {
  claseId: '', examenes: [], cargando: false, error: '', vista: 'lista',
  examen: null, preguntas: [], intento: null, resultados: null, misIntentos: [], reloj: null, vence: 0, guardando: 0
};

function esGestorDeExamenes() {
  return ['ADMIN', 'CATEDRATICO'].includes(appState.currentRole);
}

function etiquetaDe(lista, valor) {
  const par = lista.find(([v]) => v === valor);
  return par ? par[1] : valor;
}

function fechaHora(valor) {
  return valor ? new Date(valor).toLocaleString('es-HN', { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

function valorFechaLocal(valor) {
  const f = valor ? new Date(valor) : new Date();
  const dos = (n) => String(n).padStart(2, '0');
  return `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}T${dos(f.getHours())}:${dos(f.getMinutes())}`;
}

function nota(valor) {
  return valor === null || valor === undefined ? '—' : `${Number(valor).toFixed(2)}`;
}

function renderExamenesView() {
  return '<div id="examenes"></div>';
}

function detenerRelojExamen() {
  if (examenesUI.reloj) clearInterval(examenesUI.reloj);
  examenesUI.reloj = null;
}

async function cargarExamenes() {
  detenerRelojExamen();
  const clases = store.clases || [];
  if (!examenesUI.claseId || !clases.some((c) => c.id === examenesUI.claseId)) examenesUI.claseId = clases.length ? clases[0].id : '';
  examenesUI.vista = 'lista';
  examenesUI.error = '';
  examenesUI.cargando = true;
  pintarExamenes();
  if (!examenesUI.claseId) {
    examenesUI.cargando = false;
    examenesUI.examenes = [];
    pintarExamenes();
    return;
  }
  try {
    const { examenes } = await api(`/clases/${encodeURIComponent(examenesUI.claseId)}/examenes`);
    examenesUI.examenes = examenes || [];
  } catch (error) {
    examenesUI.examenes = [];
    examenesUI.error = motivoDelServidor(error);
  }
  examenesUI.cargando = false;
  pintarExamenes();
}

function elegirClaseExamenes(id) {
  examenesUI.claseId = String(id || '');
  cargarExamenes();
}

function volverAExamenes() {
  cargarExamenes();
}

function selectorDeClaseExamenes() {
  const opciones = (store.clases || []).map((c) => {
    const materia = typeof getMateria === 'function' ? getMateria(c.materiaId) : null;
    const nombre = materia ? `${c.codigoClase} · ${materia.nombre}` : c.codigoClase;
    return `<option value="${esc(c.id)}"${c.id === examenesUI.claseId ? ' selected' : ''}>${esc(nombre)}</option>`;
  }).join('');
  return `<label class="campo-plan"><span>Clase</span>
      <select id="examenes-clase" class="form-control" data-on-change="elegirClaseExamenes(this.value)">${opciones}</select></label>`;
}

function filaDeExamenGestor(x) {
  const ventana = VENTANAS_EXAMEN[x.ventana] || x.ventana;
  const estado = x.publicado ? 'Publicado' : 'Borrador';
  const revisar = x.por_revisar ? ` · ${x.por_revisar} por revisar` : '';
  return `<tr>
      <th scope="row">${esc(x.titulo)}<div class="agenda-meta">${esc(etiquetaDe(DESTINOS_EXAMEN, x.destino))}</div></th>
      <td>${esc(fechaHora(x.disponible_desde))}<div class="agenda-meta">hasta ${esc(fechaHora(x.disponible_hasta))}</div></td>
      <td><span class="badge badge-neutral">${esc(ventana)}</span> <span class="badge badge-olive">${esc(estado)}</span></td>
      <td>${esc(String(x.num_preguntas))} preguntas · ${esc(String(x.puntaje_total))} pts</td>
      <td>${esc(String(x.presentaron))} presentaron${esc(revisar)}</td>
      <td class="soporte-acciones">
        <button type="button" class="btn btn-outline btn-sm" data-id="${esc(x.id)}" data-on-click="editarExamen(this.dataset.id)">Preguntas y ajustes</button>
        <button type="button" class="btn btn-outline btn-sm" data-id="${esc(x.id)}" data-on-click="verResultadosExamen(this.dataset.id)">Resultados</button>
      </td>
    </tr>`;
}

function filaDeExamenEstudiante(x) {
  const ventana = VENTANAS_EXAMEN[x.ventana] || x.ventana;
  const mio = x.mis_intentos;
  const continuar = Boolean(mio.en_curso);
  const accion = x.puede_iniciar
    ? `<button type="button" class="btn btn-primary btn-sm" data-id="${esc(x.id)}" data-on-click="iniciarExamen(this.dataset.id)">${continuar ? 'Continuar' : 'Presentar'}</button>` : '';
  const historial = mio.usados
    ? `<button type="button" class="btn btn-outline btn-sm" data-id="${esc(x.id)}" data-on-click="verMisIntentosExamen(this.dataset.id)">Mis intentos</button>` : '';
  const revision = mio.en_revision ? ' · en revisión' : '';
  return `<tr>
      <th scope="row">${esc(x.titulo)}<div class="agenda-meta">${esc(String(x.duracion_minutos))} minutos</div></th>
      <td>${esc(fechaHora(x.disponible_desde))}<div class="agenda-meta">hasta ${esc(fechaHora(x.disponible_hasta))}</div></td>
      <td><span class="badge badge-neutral">${esc(ventana)}</span></td>
      <td>${esc(String(mio.usados))} de ${esc(String(x.intentos_permitidos))}${esc(revision)}</td>
      <td>${esc(nota(mio.mejor_nota))}</td>
      <td class="soporte-acciones">${accion}${historial}</td>
    </tr>`;
}

function vistaListaExamenes() {
  const gestor = esGestorDeExamenes();
  const filas = examenesUI.examenes.map((x) => (gestor ? filaDeExamenGestor(x) : filaDeExamenEstudiante(x))).join('');
  const cabecera = gestor
    ? '<tr><th scope="col">Examen</th><th scope="col">Disponible</th><th scope="col">Estado</th><th scope="col">Contenido</th><th scope="col">Participación</th><th scope="col">Acciones</th></tr>'
    : '<tr><th scope="col">Examen</th><th scope="col">Disponible</th><th scope="col">Estado</th><th scope="col">Intentos</th><th scope="col">Mejor nota</th><th scope="col">Acciones</th></tr>';
  let contenido = emptyState('No hay exámenes en esta clase.');
  if (examenesUI.cargando) contenido = emptyState('Cargando exámenes…');
  else if (!examenesUI.claseId) contenido = emptyState('No tiene clases asignadas.');
  else if (filas) contenido = `<div class="table-responsive"><table class="data-table"><thead>${cabecera}</thead><tbody>${filas}</tbody></table></div>`;
  const nuevo = gestor && examenesUI.claseId
    ? '<button type="button" class="btn btn-primary btn-sm" data-on-click="nuevoExamen()">Nuevo examen</button>' : '';
  const selector = selectorDeClaseExamenes();
  return `<section class="panel">
      <div class="panel-header agenda-barra">${selector}${nuevo}</div>
      <div class="panel-body">${contenido}</div>
    </section>`;
}

function opcionesDe(lista, actual) {
  return lista.map(([v, t]) => `<option value="${esc(v)}"${v === actual ? ' selected' : ''}>${esc(t)}</option>`).join('');
}

function formularioDeExamen() {
  const x = examenesUI.examen || {};
  const nuevo = !x.id;
  const bloqueado = Boolean(x.bloqueado);
  const aviso = bloqueado ? '<div class="soporte-aviso" role="status">Ya hay intentos: las preguntas, la duración y el orden quedan fijos. Puede cambiar fechas, título, publicación y destino.</div>' : '';
  const destinos = opcionesDe(DESTINOS_EXAMEN, x.destino || 'NINGUNO');
  const fijo = bloqueado ? ' disabled' : '';
  return `<section class="panel" id="examen-formulario">
      <div class="panel-header"><div class="panel-title"><h2>${nuevo ? 'Nuevo examen' : 'Ajustes del examen'}</h2></div></div>
      <div class="panel-body agenda-campos">
        ${aviso}
        <label class="campo-plan agenda-ancho"><span>Título</span><input id="examen-titulo" class="form-control" maxlength="150" value="${esc(x.titulo || '')}"></label>
        <label class="campo-plan agenda-ancho"><span>Instrucciones</span><textarea id="examen-instrucciones" class="form-control" rows="3" maxlength="4000">${esc(x.instrucciones || '')}</textarea></label>
        <label class="campo-plan"><span>Abre</span><input id="examen-desde" type="datetime-local" class="form-control" value="${esc(valorFechaLocal(x.disponible_desde))}"></label>
        <label class="campo-plan"><span>Cierra</span><input id="examen-hasta" type="datetime-local" class="form-control" value="${esc(valorFechaLocal(x.disponible_hasta || Date.now() + 7 * 86400000))}"></label>
        <label class="campo-plan"><span>Duración (minutos)</span><input id="examen-duracion" type="number" min="1" max="600" class="form-control" value="${esc(String(x.duracion_minutos || 60))}"${fijo}></label>
        <label class="campo-plan"><span>Intentos permitidos</span><input id="examen-intentos" type="number" min="1" max="5" class="form-control" value="${esc(String(x.intentos_permitidos || 1))}"></label>
        <label class="campo-plan"><span>Pasa a la libreta como</span><select id="examen-destino" class="form-control">${destinos}</select></label>
        <label class="agenda-casilla"><input id="examen-mezclar" type="checkbox"${x.mezclar_preguntas ? ' checked' : ''}${fijo}> Mezclar el orden de las preguntas</label>
        <label class="agenda-casilla"><input id="examen-resultados" type="checkbox"${x.mostrar_resultados === false ? '' : ' checked'}> Mostrar el resultado al entregar</label>
        <label class="agenda-casilla"><input id="examen-publicado" type="checkbox"${x.publicado ? ' checked' : ''}> Publicado para la clase</label>
        <div class="soporte-acciones agenda-ancho">
          <button type="button" class="btn btn-primary" data-on-click="guardarExamen()">${nuevo ? 'Crear examen' : 'Guardar ajustes'}</button>
          ${!nuevo && !bloqueado ? `<button type="button" class="btn btn-peligro" data-id="${esc(x.id)}" data-on-click="eliminarExamen(this.dataset.id)">Eliminar examen</button>` : ''}
          <button type="button" class="btn btn-outline" data-on-click="volverAExamenes()">Volver</button>
        </div>
      </div>
    </section>`;
}

function textoDeClave(p) {
  if (p.tipo === 'OPCION_MULTIPLE') return `Correcta: ${p.opciones[p.respuesta_correcta]}`;
  if (p.tipo === 'VERDADERO_FALSO') return `Correcta: ${p.respuesta_correcta ? 'Verdadero' : 'Falso'}`;
  if (p.tipo === 'RESPUESTA_CORTA') return `Se acepta: ${p.respuesta_correcta.join(' / ')}`;
  return 'Se califica a mano';
}

function listaDePreguntas() {
  const bloqueado = Boolean(examenesUI.examen && examenesUI.examen.bloqueado);
  const items = examenesUI.preguntas.map((p) => {
    const opciones = p.opciones ? `<ol class="examen-opciones">${p.opciones.map((o) => `<li>${esc(o)}</li>`).join('')}</ol>` : '';
    const clave = textoDeClave(p);
    const quitar = bloqueado ? '' : `<button type="button" class="btn btn-outline btn-sm" data-id="${esc(p.id)}" data-on-click="eliminarPreguntaExamen(this.dataset.id)" aria-label="Quitar la pregunta ${esc(String(p.orden))}">Quitar</button>`;
    return `<li class="agenda-elemento">
        <div class="agenda-elemento-cabecera"><strong>${esc(String(p.orden))}. ${esc(p.enunciado)}</strong>
          <span class="badge badge-neutral">${esc(etiquetaDe(TIPOS_PREGUNTA, p.tipo))} · ${esc(String(p.puntos))} pts</span></div>
        ${opciones}
        <p class="agenda-meta">${esc(clave)}</p>
        ${quitar}
      </li>`;
  }).join('');
  const siguiente = examenesUI.preguntas.reduce((m, p) => Math.max(m, p.orden), 0) + 1;
  const tipos = opcionesDe(TIPOS_PREGUNTA, 'OPCION_MULTIPLE');
  const formulario = bloqueado ? '' : `<div class="agenda-campos examen-nueva-pregunta">
        <h3 class="agenda-ancho">Agregar pregunta</h3>
        <label class="campo-plan"><span>Número</span><input id="pregunta-orden" type="number" min="1" max="200" class="form-control" value="${esc(String(siguiente))}"></label>
        <label class="campo-plan"><span>Tipo</span><select id="pregunta-tipo" class="form-control" data-on-change="mostrarCamposDePregunta(this.value)">${tipos}</select></label>
        <label class="campo-plan"><span>Puntos</span><input id="pregunta-puntos" type="number" min="0.01" max="100" step="0.01" class="form-control" value="1"></label>
        <label class="campo-plan agenda-ancho"><span>Enunciado</span><textarea id="pregunta-enunciado" class="form-control" rows="2" maxlength="2000"></textarea></label>
        <label class="campo-plan agenda-ancho" data-para="OPCION_MULTIPLE"><span>Opciones (una por línea, de 2 a 8)</span><textarea id="pregunta-opciones" class="form-control" rows="4"></textarea></label>
        <label class="campo-plan" data-para="OPCION_MULTIPLE"><span>Número de la opción correcta</span><input id="pregunta-correcta-om" type="number" min="1" max="8" class="form-control" value="1"></label>
        <label class="campo-plan" data-para="VERDADERO_FALSO" hidden><span>Respuesta correcta</span><select id="pregunta-correcta-vf" class="form-control"><option value="true">Verdadero</option><option value="false">Falso</option></select></label>
        <label class="campo-plan agenda-ancho" data-para="RESPUESTA_CORTA" hidden><span>Respuestas aceptadas (una por línea; no distingue mayúsculas ni tildes)</span><textarea id="pregunta-aceptadas" class="form-control" rows="3"></textarea></label>
        <div class="soporte-acciones agenda-ancho"><button type="button" class="btn btn-primary" data-on-click="agregarPreguntaExamen()">Agregar pregunta</button></div>
      </div>`;
  const total = examenesUI.preguntas.reduce((s, p) => s + Number(p.puntos), 0);
  const lista = items ? `<ul class="agenda-lista">${items}</ul>` : emptyState('Todavía no hay preguntas.');
  return `<section class="panel" id="examen-preguntas">
      <div class="panel-header"><div class="panel-title"><h2>Preguntas</h2></div><span class="badge badge-olive">${esc(total.toFixed(2))} pts en total</span></div>
      <div class="panel-body">${lista}${formulario}</div>
    </section>`;
}

function mostrarCamposDePregunta(tipo) {
  document.querySelectorAll('#examen-preguntas [data-para]').forEach((campo) => {
    campo.hidden = campo.dataset.para !== tipo;
  });
}

function nuevoExamen() {
  detenerRelojExamen();
  examenesUI.vista = 'editor';
  examenesUI.examen = { mostrar_resultados: true, destino: 'NINGUNO' };
  examenesUI.preguntas = [];
  pintarExamenes();
  const campo = document.getElementById('examen-titulo');
  if (campo) campo.focus();
}

async function editarExamen(id) {
  try {
    const { examen, preguntas } = await api(`/examenes/${encodeURIComponent(id)}`);
    examenesUI.examen = examen;
    examenesUI.preguntas = preguntas || [];
    examenesUI.vista = 'editor';
    pintarExamenes();
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

function leerExamenesCampo(id) {
  const campo = document.getElementById(id);
  return campo ? campo.value : '';
}

function marcado(id) {
  const campo = document.getElementById(id);
  return Boolean(campo && campo.checked);
}

function instanteDeCampo(id) {
  const valor = leerExamenesCampo(id);
  const fecha = valor ? new Date(valor) : null;
  return fecha && !Number.isNaN(fecha.getTime()) ? fecha.toISOString() : '';
}

async function guardarExamen() {
  const x = examenesUI.examen || {};
  const cuerpo = {
    titulo: leerExamenesCampo('examen-titulo'),
    instrucciones: leerExamenesCampo('examen-instrucciones'),
    disponible_desde: instanteDeCampo('examen-desde'),
    disponible_hasta: instanteDeCampo('examen-hasta'),
    intentos_permitidos: Number(leerExamenesCampo('examen-intentos')),
    mostrar_resultados: marcado('examen-resultados'),
    publicado: marcado('examen-publicado'),
    destino: leerExamenesCampo('examen-destino')
  };
  if (!x.bloqueado) {
    cuerpo.duracion_minutos = Number(leerExamenesCampo('examen-duracion'));
    cuerpo.mezclar_preguntas = marcado('examen-mezclar');
  }
  try {
    const respuesta = x.id
      ? await api(`/examenes/${encodeURIComponent(x.id)}`, { metodo: 'PUT', cuerpo })
      : await api(`/clases/${encodeURIComponent(examenesUI.claseId)}/examenes`, { metodo: 'POST', cuerpo });
    examenesUI.examen = respuesta.examen;
    showToast(x.id ? 'Examen actualizado' : 'Examen creado; agregue sus preguntas');
    pintarExamenes();
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

async function eliminarExamen(id) {
  const x = examenesUI.examen;
  if (!x || x.id !== id) return;
  if (typeof confirm === 'function' && !confirm(`¿Eliminar el examen «${x.titulo}» y sus preguntas?`)) return;
  try {
    await api(`/examenes/${encodeURIComponent(id)}`, { metodo: 'DELETE' });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  showToast('Examen eliminado');
  await cargarExamenes();
}

function lineas(id) {
  return leerExamenesCampo(id).split('\n').map((l) => l.trim()).filter(Boolean);
}

async function agregarPreguntaExamen() {
  const x = examenesUI.examen;
  if (!x || !x.id) { showToast('Guarde primero el examen.'); return; }
  const tipo = leerExamenesCampo('pregunta-tipo');
  const cuerpo = {
    orden: Number(leerExamenesCampo('pregunta-orden')),
    tipo,
    enunciado: leerExamenesCampo('pregunta-enunciado'),
    puntos: Number(leerExamenesCampo('pregunta-puntos'))
  };
  if (tipo === 'OPCION_MULTIPLE') {
    cuerpo.opciones = lineas('pregunta-opciones');
    cuerpo.respuesta_correcta = Number(leerExamenesCampo('pregunta-correcta-om')) - 1;
  } else if (tipo === 'VERDADERO_FALSO') {
    cuerpo.respuesta_correcta = leerExamenesCampo('pregunta-correcta-vf') === 'true';
  } else if (tipo === 'RESPUESTA_CORTA') {
    cuerpo.respuesta_correcta = lineas('pregunta-aceptadas');
  }
  try {
    await api(`/examenes/${encodeURIComponent(x.id)}/preguntas`, { metodo: 'POST', cuerpo });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  showToast('Pregunta agregada');
  await editarExamen(x.id);
  const campo = document.getElementById('pregunta-enunciado');
  if (campo) campo.focus();
}

async function eliminarPreguntaExamen(id) {
  const x = examenesUI.examen;
  if (!x) return;
  try {
    await api(`/preguntas-examen/${encodeURIComponent(id)}`, { metodo: 'DELETE' });
  } catch (error) {
    showToast(motivoDelServidor(error));
    return;
  }
  await editarExamen(x.id);
}

async function iniciarExamen(id) {
  const x = examenesUI.examenes.find((e) => e.id === id);
  const continuar = Boolean(x && x.mis_intentos && x.mis_intentos.en_curso);
  if (!continuar && typeof confirm === 'function'
    && !confirm(`Al comenzar corre el tiempo${x ? ` (${x.duracion_minutos} minutos)` : ''}. Sus respuestas se guardan solas. ¿Comenzar ahora?`)) return;
  try {
    const vista = await api(`/examenes/${encodeURIComponent(id)}/intentos`, { metodo: 'POST', cuerpo: {} });
    abrirIntento(vista);
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

function abrirIntento(vista) {
  detenerRelojExamen();
  examenesUI.intento = vista;
  examenesUI.vista = 'intento';
  pintarExamenes();
  if (vista.intento.estado === 'EN_CURSO') {
    examenesUI.vence = Date.now() + vista.intento.segundos_restantes * 1000;
    examenesUI.reloj = setInterval(tictacExamen, 1000);
    tictacExamen();
  }
}

function tictacExamen() {
  const reloj = document.getElementById('examen-reloj');
  if (!reloj || examenesUI.vista !== 'intento') { detenerRelojExamen(); return; }
  const restante = Math.max(0, Math.round((examenesUI.vence - Date.now()) / 1000));
  const minutos = Math.floor(restante / 60);
  const segundos = String(restante % 60).padStart(2, '0');
  reloj.textContent = `${minutos}:${segundos}`;
  reloj.classList.toggle('examen-reloj-urgente', restante <= 60);
  if (restante === 0) {
    detenerRelojExamen();
    entregarExamen(true);
  }
}

function valorDeRespuesta(campo) {
  const tipo = campo.dataset.tipo;
  if (tipo === 'OPCION_MULTIPLE') return Number(campo.value);
  if (tipo === 'VERDADERO_FALSO') return campo.value === 'true';
  return campo.value.trim() ? campo.value : null;
}

async function guardarRespuestaExamen(campo) {
  const vista = examenesUI.intento;
  if (!vista || !campo || !campo.dataset) return;
  const estado = document.getElementById('examen-guardado');
  examenesUI.guardando += 1;
  if (estado) estado.textContent = 'Guardando…';
  try {
    const r = await api(`/intentos-examen/${encodeURIComponent(vista.intento.id)}/respuestas`, {
      metodo: 'PUT', cuerpo: { pregunta_id: campo.dataset.pregunta, respuesta: valorDeRespuesta(campo) }
    });
    examenesUI.vence = Date.now() + r.segundos_restantes * 1000;
    if (estado) estado.textContent = 'Respuestas guardadas';
  } catch (error) {
    if (estado) estado.textContent = 'No se pudo guardar';
    showToast(motivoDelServidor(error));
    if (error && error.codigo === 'TIEMPO_AGOTADO') await recargarIntento();
  } finally {
    examenesUI.guardando -= 1;
  }
}

async function recargarIntento() {
  const vista = examenesUI.intento;
  if (!vista) return;
  try {
    abrirIntento(await api(`/intentos-examen/${encodeURIComponent(vista.intento.id)}`));
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

async function entregarExamen(porTiempo) {
  const vista = examenesUI.intento;
  if (!vista) return;
  if (porTiempo !== true && typeof confirm === 'function' && !confirm('¿Entregar el examen? Ya no podrá cambiar sus respuestas.')) return;
  const campos = document.querySelectorAll('#examen-intento [data-pregunta]');
  const pendientes = [];
  campos.forEach((c) => {
    if ((c.type === 'radio' && c.checked) || c.tagName === 'TEXTAREA' || (c.tagName === 'INPUT' && c.type === 'text')) pendientes.push(c);
  });
  if (pendientes.length) {
    try {
      await api(`/intentos-examen/${encodeURIComponent(vista.intento.id)}/respuestas`, {
        metodo: 'PUT', cuerpo: { respuestas: pendientes.map((c) => ({ pregunta_id: c.dataset.pregunta, respuesta: valorDeRespuesta(c) })) }
      });
    } catch (error) {
      if (!error || error.codigo !== 'TIEMPO_AGOTADO') { showToast(motivoDelServidor(error)); return; }
    }
  }
  try {
    abrirIntento(await api(`/intentos-examen/${encodeURIComponent(vista.intento.id)}/entregar`, { metodo: 'POST', cuerpo: {} }));
    showToast(porTiempo === true ? 'Se acabó el tiempo: el examen se entregó con sus respuestas guardadas' : 'Examen entregado');
  } catch (error) {
    if (error && ['INTENTO_CERRADO', 'TIEMPO_AGOTADO'].includes(error.codigo)) { await recargarIntento(); return; }
    showToast(motivoDelServidor(error));
  }
}

function campoDeRespuesta(p, abierto) {
  const nombre = `respuesta-${p.id}`;
  const bloqueo = abierto ? '' : ' disabled';
  const cambio = abierto ? ' data-on-change="guardarRespuestaExamen(this)"' : '';
  if (p.tipo === 'OPCION_MULTIPLE') {
    return `<fieldset class="examen-opciones"><legend class="solo-lectores">Opciones</legend>${p.opciones.map((o, i) => `<label class="agenda-casilla">
        <input type="radio" name="${esc(nombre)}" value="${esc(String(i))}" data-pregunta="${esc(p.id)}" data-tipo="OPCION_MULTIPLE"${p.respuesta === i ? ' checked' : ''}${bloqueo}${cambio}> ${esc(o)}</label>`).join('')}</fieldset>`;
  }
  if (p.tipo === 'VERDADERO_FALSO') {
    return `<fieldset class="examen-opciones"><legend class="solo-lectores">Verdadero o falso</legend>${[[true, 'Verdadero'], [false, 'Falso']].map(([v, t]) => `<label class="agenda-casilla">
        <input type="radio" name="${esc(nombre)}" value="${esc(String(v))}" data-pregunta="${esc(p.id)}" data-tipo="VERDADERO_FALSO"${p.respuesta === v ? ' checked' : ''}${bloqueo}${cambio}> ${esc(t)}</label>`).join('')}</fieldset>`;
  }
  const valor = typeof p.respuesta === 'string' ? p.respuesta : '';
  if (p.tipo === 'RESPUESTA_CORTA') {
    return `<input type="text" class="form-control" maxlength="500" aria-label="Respuesta a la pregunta ${esc(String(p.numero))}" data-pregunta="${esc(p.id)}" data-tipo="RESPUESTA_CORTA" value="${esc(valor)}"${bloqueo}${cambio}>`;
  }
  return `<textarea class="form-control" rows="5" maxlength="10000" aria-label="Respuesta a la pregunta ${esc(String(p.numero))}" data-pregunta="${esc(p.id)}" data-tipo="DESARROLLO"${bloqueo}${cambio}>${esc(valor)}</textarea>`;
}

function claveVisible(p) {
  if (p.respuesta_correcta === undefined || p.respuesta_correcta === null) return '';
  return `<p class="agenda-meta">${esc(textoDeClave(p))}</p>`;
}

function resultadoDePregunta(p, vista, gestor) {
  if (!vista.resultados_visibles) return '';
  const obtenido = p.puntos_obtenidos === null || p.puntos_obtenidos === undefined ? 'Pendiente de revisión' : `${p.puntos_obtenidos} de ${p.puntos} pts`;
  const marca = p.correcta === true ? 'Correcta' : p.correcta === false ? 'Incorrecta' : '';
  const comentario = p.comentario ? `<p class="agenda-descripcion">${esc(p.comentario)}</p>` : '';
  const calificar = gestor && vista.intento.estado !== 'EN_CURSO' ? `<div class="agenda-campos examen-calificar">
      <label class="campo-plan"><span>Puntos (máx. ${esc(String(p.puntos))})</span>
        <input type="number" min="0" max="${esc(String(p.puntos))}" step="0.01" class="form-control" data-calificar="${esc(p.id)}" value="${esc(String(p.puntos_obtenidos === null ? '' : p.puntos_obtenidos))}"></label>
      <label class="campo-plan agenda-ancho"><span>Comentario</span><textarea class="form-control" rows="2" maxlength="2000" data-comentario="${esc(p.id)}">${esc(p.comentario || '')}</textarea></label>
    </div>` : '';
  const clave = claveVisible(p);
  return `<p class="agenda-meta"><strong>${esc(obtenido)}</strong>${marca ? ` · ${esc(marca)}` : ''}</p>${clave}${comentario}${calificar}`;
}

function vistaIntento() {
  const vista = examenesUI.intento;
  const { intento, examen } = vista;
  const gestor = esGestorDeExamenes();
  const abierto = intento.estado === 'EN_CURSO' && !gestor;
  const preguntas = vista.preguntas.map((p) => {
    const campo = campoDeRespuesta(p, abierto);
    const resultado = resultadoDePregunta(p, vista, gestor);
    return `<li class="agenda-elemento examen-pregunta">
        <div class="agenda-elemento-cabecera"><strong>${esc(String(p.numero))}. ${esc(p.enunciado)}</strong>
          <span class="badge badge-neutral">${esc(String(p.puntos))} pts</span></div>
        ${campo}${resultado}
      </li>`;
  }).join('');
  const reloj = abierto ? `<div class="examen-reloj-caja" role="timer" aria-live="off">Tiempo restante <strong id="examen-reloj">—</strong>
      <span id="examen-guardado" class="agenda-meta" aria-live="polite"></span></div>` : '';
  const resumen = intento.nota !== null && intento.nota !== undefined
    ? `<p><strong>Nota: ${esc(nota(intento.nota))}</strong> · ${esc(String(intento.puntaje))} de ${esc(String(intento.puntaje_maximo))} pts</p>`
    : (intento.estado === 'EN_CURSO' ? '' : `<p>${esc(ESTADOS_INTENTO[intento.estado] || intento.estado)}${vista.resultados_visibles && intento.puntaje !== null ? ` · ${esc(String(intento.puntaje))} pts automáticos` : ''}</p>`);
  const acciones = [];
  if (abierto) acciones.push('<button type="button" class="btn btn-primary" data-on-click="entregarExamen()">Entregar examen</button>');
  if (gestor && intento.estado !== 'EN_CURSO') acciones.push('<button type="button" class="btn btn-primary" data-on-click="guardarCalificacionIntento()">Guardar calificación</button>');
  if (gestor) acciones.push(`<button type="button" class="btn btn-outline" data-id="${esc(examen.id)}" data-on-click="verResultadosExamen(this.dataset.id)">Volver a resultados</button>`);
  else acciones.push('<button type="button" class="btn btn-outline" data-on-click="volverAExamenes()">Volver a mis exámenes</button>');
  const botones = acciones.join('');
  const instrucciones = examen.instrucciones ? `<p class="agenda-descripcion">${esc(examen.instrucciones)}</p>` : '';
  return `<section class="panel" id="examen-intento">
      <div class="panel-header"><div class="panel-title"><h2>${esc(examen.titulo)}</h2></div>
        <span class="badge badge-olive">Intento ${esc(String(intento.numero))} · ${esc(ESTADOS_INTENTO[intento.estado] || intento.estado)}</span></div>
      <div class="panel-body">
        ${reloj}${instrucciones}${resumen}
        <ol class="agenda-lista examen-lista">${preguntas}</ol>
        <div class="soporte-acciones">${botones}</div>
      </div>
    </section>`;
}

async function verMisIntentosExamen(id) {
  try {
    const datos = await api(`/examenes/${encodeURIComponent(id)}`);
    examenesUI.examen = datos.examen;
    examenesUI.misIntentos = datos.mis_intentos || [];
    examenesUI.vista = 'historial';
    pintarExamenes();
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

async function abrirIntentoPorId(id) {
  try {
    abrirIntento(await api(`/intentos-examen/${encodeURIComponent(id)}`));
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

function vistaHistorial() {
  const x = examenesUI.examen;
  const filas = examenesUI.misIntentos.map((i) => `<tr>
      <th scope="row">Intento ${esc(String(i.numero))}</th>
      <td>${esc(fechaHora(i.iniciado_en))}</td>
      <td>${esc(ESTADOS_INTENTO[i.estado] || i.estado)}</td>
      <td>${esc(nota(i.nota))}</td>
      <td><button type="button" class="btn btn-outline btn-sm" data-id="${esc(i.id)}" data-on-click="abrirIntentoPorId(this.dataset.id)">Ver</button></td>
    </tr>`).join('');
  const contenido = filas
    ? `<div class="table-responsive"><table class="data-table"><thead><tr><th scope="col">Intento</th><th scope="col">Inicio</th><th scope="col">Estado</th><th scope="col">Nota</th><th scope="col"></th></tr></thead><tbody>${filas}</tbody></table></div>`
    : emptyState('Aún no ha presentado este examen.');
  return `<section class="panel">
      <div class="panel-header"><div class="panel-title"><h2>${esc(x.titulo)}</h2></div>
        <button type="button" class="btn btn-outline btn-sm" data-on-click="volverAExamenes()">Volver</button></div>
      <div class="panel-body">${contenido}</div>
    </section>`;
}

async function verResultadosExamen(id) {
  detenerRelojExamen();
  try {
    examenesUI.resultados = await api(`/examenes/${encodeURIComponent(id)}/resultados`);
    examenesUI.vista = 'resultados';
    pintarExamenes();
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

function vistaResultados() {
  const { examen, resumen, resultados } = examenesUI.resultados;
  const filas = resultados.map((f) => {
    const intentos = f.intentos.map((i) => `<button type="button" class="btn btn-outline btn-sm" data-id="${esc(i.id)}" data-on-click="abrirIntentoPorId(this.dataset.id)">
        #${esc(String(i.numero))} ${esc(ESTADOS_INTENTO[i.estado] || i.estado)}${i.nota !== null ? ` · ${esc(nota(i.nota))}` : ''}</button>`).join(' ');
    const estudiante = `${f.estudiante.apellidos}, ${f.estudiante.nombres}`;
    return `<tr>
        <th scope="row">${esc(estudiante)}<div class="agenda-meta">${esc(f.estudiante.codigo_alumno)}</div></th>
        <td>${esc(nota(f.mejor_nota))}</td>
        <td class="soporte-acciones">${intentos || '<span class="agenda-meta">Sin presentar</span>'}</td>
      </tr>`;
  }).join('');
  const tabla = filas
    ? `<div class="table-responsive"><table class="data-table"><thead><tr><th scope="col">Estudiante</th><th scope="col">Mejor nota</th><th scope="col">Intentos</th></tr></thead><tbody>${filas}</tbody></table></div>`
    : emptyState('La clase no tiene estudiantes activos.');
  return `<section class="panel">
      <div class="panel-header"><div class="panel-title"><h2>Resultados · ${esc(examen.titulo)}</h2></div>
        <button type="button" class="btn btn-outline btn-sm" data-on-click="volverAExamenes()">Volver</button></div>
      <div class="panel-body">
        <div class="table-responsive"><table class="data-table soporte-conteo"><tbody>
          <tr><th scope="row">Estudiantes</th><td>${esc(String(resumen.estudiantes))}</td><th scope="row">Presentaron</th><td>${esc(String(resumen.presentaron))}</td></tr>
          <tr><th scope="row">Calificados</th><td>${esc(String(resumen.calificados))}</td><th scope="row">Por revisar</th><td>${esc(String(resumen.por_revisar))}</td></tr>
          <tr><th scope="row">Aprobados (≥ 70)</th><td>${esc(String(resumen.aprobados))}</td><th scope="row">Promedio</th><td>${esc(nota(resumen.promedio))}</td></tr>
        </tbody></table></div>
        ${tabla}
      </div>
    </section>`;
}

async function guardarCalificacionIntento() {
  const vista = examenesUI.intento;
  if (!vista) return;
  const calificaciones = [];
  document.querySelectorAll('#examen-intento [data-calificar]').forEach((campo) => {
    if (campo.value === '') return;
    const comentario = document.querySelector(`#examen-intento [data-comentario="${campo.dataset.calificar}"]`);
    calificaciones.push({ pregunta_id: campo.dataset.calificar, puntos: Number(campo.value), comentario: comentario ? comentario.value : '' });
  });
  if (!calificaciones.length) { showToast('Indique los puntos de al menos una pregunta.'); return; }
  try {
    abrirIntento(await api(`/intentos-examen/${encodeURIComponent(vista.intento.id)}/calificacion`, { metodo: 'PUT', cuerpo: { calificaciones } }));
    showToast('Calificación guardada');
  } catch (error) {
    showToast(motivoDelServidor(error));
  }
}

function pintarExamenes() {
  const contenedor = document.getElementById('examenes');
  if (!contenedor) return;
  const error = examenesUI.error ? `<div class="soporte-aviso" role="alert">${esc(examenesUI.error)}</div>` : '';
  let cuerpo = vistaListaExamenes();
  if (examenesUI.vista === 'editor') {
    const formulario = formularioDeExamen();
    const preguntas = examenesUI.examen && examenesUI.examen.id ? listaDePreguntas() : '';
    cuerpo = `<div class="agenda-columnas">${formulario}${preguntas}</div>`;
  } else if (examenesUI.vista === 'intento' && examenesUI.intento) {
    cuerpo = vistaIntento();
  } else if (examenesUI.vista === 'historial' && examenesUI.examen) {
    cuerpo = vistaHistorial();
  } else if (examenesUI.vista === 'resultados' && examenesUI.resultados) {
    cuerpo = vistaResultados();
  }
  contenedor.innerHTML = `${error}${cuerpo}`;
}
