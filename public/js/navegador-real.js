(function () {
  const servidor = String((globalThis.location && globalThis.location.hostname) || '');
  if (['localhost', '127.0.0.1', '[::1]', '::1'].includes(servidor)) return;
  const navegador = globalThis.navigator || {};
  const agente = String(navegador.userAgent || '');
  const automatizado = navegador.webdriver === true || /HeadlessChrome|PhantomJS/i.test(agente);
  if (!automatizado) return;
  if (typeof globalThis.stop === 'function') globalThis.stop();
  const raiz = document.documentElement;
  raiz.replaceChildren();
  const cuerpo = document.createElement('body');
  cuerpo.textContent = 'Acceso no disponible.';
  raiz.append(cuerpo);
})();
