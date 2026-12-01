'use strict';

const AGENTES_AUTOMATIZADOS = /HeadlessChrome|Headless|PhantomJS|SlimerJS|HtmlUnit|Puppeteer|Playwright|Selenium|WebDriver|Lighthouse|wkhtmlto|python-requests|python-urllib|aiohttp|httpx|Go-http-client|curl\/|Wget|libwww-perl|Scrapy|HTTrack|Java\/|okhttp/i;

const RUTAS_LIBRES = Object.freeze(['/api/health', '/api/live', '/api/ready', '/robots.txt']);
const PREFIJOS_LIBRES = Object.freeze(['/api/voz/']);

function esRutaLibre(ruta) {
  return RUTAS_LIBRES.includes(ruta) || PREFIJOS_LIBRES.some((prefijo) => ruta.startsWith(prefijo));
}

function esAgenteAutomatizado(agente) {
  const texto = typeof agente === 'string' ? agente.trim() : '';
  return texto === '' || AGENTES_AUTOMATIZADOS.test(texto);
}

function bloquearAutomatizacion(registro) {
  return function guardianDeAutomatizacion(req, res, next) {
    if (esRutaLibre(req.path) || !esAgenteAutomatizado(req.get('user-agent'))) return next();
    if (registro) registro.aviso('acceso automatizado rechazado', { ruta: req.path, agente: String(req.get('user-agent') || '').slice(0, 120) });
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return res.status(403).type('text/plain').send('Acceso no disponible.');
  };
}

module.exports = { bloquearAutomatizacion, esAgenteAutomatizado, esRutaLibre };
