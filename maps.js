/* ═══════════════════════════════════════════════════════════════════
   Cartografía meteorológica — teselas nativas
   ───────────────────────────────────────────────────────────────────
   Usa el servicio oficial de teselas de Open-Meteo (map-tiles) con su
   librería oficial @openmeteo/weather-map-layer sobre MapLibre GL.

   Esto NO es un iframe de otra web: el mapa, las capas y los controles
   son de esta app. De fuera vienen los datos del modelo y el mapa base,
   igual que en cualquier visor meteorológico profesional.

   Resolución: la NATIVA del modelo (ECMWF 0,25°, AROME 1,3 km…), no una
   rejilla remuestreada. Cada modelo publica solo algunas variables: las
   que no tiene no se ofrecen, y se avisa. Nunca se sustituye una capa
   por otra parecida sin decirlo.
   ═══════════════════════════════════════════════════════════════════ */
'use strict';

/* ---------- De dónde se bajan las teselas ──────────────────────────
   ESTO TUMBÓ LA APP ENTERA EL 24-08-2026.

   La cartografía pasaba SIEMPRE por nuestro dominio (la función
   `/omtiles`), y esa función se descarga el fichero entero en el servidor
   y lo reenvía. Cada tesela cuenta dos veces: entra y sale. Los ficheros
   de ECMWF HRES son rejillas de 6,6 millones de puntos. En tres días —del
   21 al 24 de agosto— se comieron los 300 créditos del plan y Netlify
   suspendió el sitio: 503 «usage_exceeded» en TODO, hasta el index.html.
   Aitor se quedó sin app, estando de guardia.

   El proxy existía por un motivo real: en algunas redes móviles no se
   alcanza el origen S3 de Open-Meteo y el mapa se quedaba en «leyendo
   modelo…» para siempre. Ese motivo sigue siendo válido.

   Solución: **directo primero, proxy solo si esa red no llega.** Se
   comprueba una vez y se recuerda 6 horas. En uso normal el gasto de
   nuestro servidor es CERO; en la red donde falle, funciona igual que
   antes. Se puede forzar con ?tiles=directo o ?tiles=proxy.            */
/* ═══════════════════════════════════════════════════════════════════
   EL HOST DE LAS TESELAS CAMBIÓ EL 04-09-2026, Y NO AVISARON
   ───────────────────────────────────────────────────────────────────
   Suyo, esa tarde, con el mapa en blanco y teniendo que irse a Windy:
   *«ni mirar mi mapa puedo, qué tristeza»* · *«mapas no va»*.

   `map-tiles.open-meteo.com` **dejó de existir**: no es un corte, es
   NXDOMAIN — el nombre ya no resuelve. Open-Meteo pasó a servir los
   ficheros `.om` desde su origen en S3, que es el que usa su propia
   librería `@openmeteo/weather-map-layer`. Comprobado ese día:

     · openmeteo.s3.amazonaws.com/data_spatial → 206 con Range, CORS
       abierto (`Access-Control-Allow-Origin: *`), los 9 modelos del
       selector con catálogo real.
     · data-spatial.open-meteo.com → 403 salvo con Referer de
       open-meteo.com. NO vale para esta app.
     · maps.open-meteo.com → es su web, devuelve HTML para cualquier
       ruta. Da 200 a todo y no sirve nada.

   La app ya usaba el sistema nuevo (protocolo `om://`, ficheros `.om`
   renderizados en el navegador): lo único muerto era el host. Se cambia
   AQUÍ y en los dos proxys de reserva, y `prueba-mapas.mjs` vigila que
   el host viejo no vuelva a colarse por ningún sitio.
   ═══════════════════════════════════════════════════════════════════ */
const TILES_DIRECTO = 'https://openmeteo.s3.amazonaws.com/data_spatial';
/** Zoom máximo que sirve RainViewer de verdad (medido 10-09-2026). */
const RAINVIEWER_ZMAX = 7;

const TILES_PROXY   = (typeof location !== 'undefined')
  ? (typeof BACKEND !== 'undefined' ? BACKEND : location.origin) + '/omtiles' : TILES_DIRECTO;

let TILES = TILES_DIRECTO;
const RECUERDA_MS = 6 * 3600e3;
/** El directo de Amazon tiene que bajar el trozo en menos de la mitad que el intermediario para ganar la carrera. */
const VENTAJA_DIRECTO = 2;

/* ═══════════════════════════════════════════════════════════════════
   LOS BLOQUES DEL .om, CON SU RANGO EN LA URL (14-09-2026)
   ───────────────────────────────────────────────────────────────────
   Suyo, esa noche: «los mapas van muy muy lentos», «tarda horrores en
   cargar» (ECMWF 25 km, temperatura: «Cargando… 23 s»).

   MEDIDO desde el portátil en la app publicada, capa ICON-EU recién
   abierta, por el intermediario (que es el que gana la carrera):

     · 37 peticiones para UNA capa: 9 catálogos, 5 HEAD y 24 trozos.
     · cada trozo son 256 KB (BLOQUE_OM) y tarda 0,5-2,6 s.
     · TODOS los trozos `x-vercel-cache: MISS`: el CDN no guarda un 206
       y dos peticiones que solo se distinguen por la cabecera Range
       son para él la misma. Cada trozo va SIEMPRE borde → S3 → borde.
     · el mismo trozo al S3 directo, desde Bermeo: 5,2 s.
     · 14,9 s hasta la última tesela. ICON-EU es el modelo «rápido».

   Los trozos que pide la librería son siempre los mismos —bloques
   alineados de 256 KB de un fichero que no cambia en su pasada (la
   pasada va en la ruta)— así que son cacheables. Lo único que lo
   impedía era pedirlos con cabecera. Esto envuelve `fetch` SOLO para
   las URL del intermediario que acaban en .om:

     HEAD fichero.om                 →  GET fichero.om?cabecera=1
     GET  fichero.om  Range: a-b     →  GET fichero.om?rango=a-b

   y el intermediario (api/omtiles.js) contesta con 200 y un día de
   CDN. El HEAD se reconstruye aquí con el `x-content-length` que
   manda el borde (el Content-Length de verdad Vercel nunca lo deja
   pasar). La librería solo mira que el estado no sea 5xx y que
   lleguen los bytes pedidos, así que un 200 le vale.

   Qué NO toca: el camino directo a S3 (allí no hay CDN nuestro), el
   HEAD de la carrera sobre latest.json, y cualquier otro fetch de la
   app. Si no hay `window.fetch` (jsdom de abrir.cjs), no hace nada.
   ═══════════════════════════════════════════════════════════════════ */
const RANGO_BYTES = /^bytes=(\d+)-(\d+)$/;
/* «REINTENTAR» DE VERDAD (23-10-2026). El 22-10 le salió «N trozos sin cargar» con ICON-EU y yo no lo pude reproducir: una
   respuesta a medias guardada en la caché del CDN o del navegador se servía igual al reintentar. Durante un minuto después de
   pulsar Reintentar, los bloques se piden SIN caché: por el intermediario con otra URL (`&fresco=`) y directos con `reload`. */
let FRESCO_HASTA = 0;
/* ── EL VIGILANTE DEL CAMINO DIRECTO (27-10-2026, noche) ──────────────────────────────────────────────────────────────
   Suyo, después de una tarde con el mapa a paso de tortuga porque la carrera se había quedado con Amazon: «haz algo para
   que no pase más y ya». La carrera mide UN trozo al abrir y se fía 6 h; si se equivoca, el mapa va lento 6 h. Ahora,
   mientras se va directo, cada trozo de 256 KB que de verdad pide el mapa se cronometra hasta su último byte, y cada 6
   trozos se mira la mediana: si pasa de 700 ms (desde su casa Amazon da 1,1-1,3 s; el intermediario 0,15-1,0), se pasa
   al intermediario en ese momento y se guarda así para las próximas 6 h. Solo se va hacia el intermediario, que es el
   que llega desde cualquier red (por eso existe). Los trozos de la carrera (`no-store`) no cuentan. */
const DIRECTO_LENTO_MS = 700, DIRECTO_MUESTRAS = 6;
let tiemposDirecto = [];
function anotarDirecto(ms) {
  if (TILES !== TILES_DIRECTO || TILES_PROXY === TILES_DIRECTO || !Number.isFinite(ms)) return false;
  tiemposDirecto.push(ms);
  if (tiemposDirecto.length < DIRECTO_MUESTRAS) return false;
  const orden = tiemposDirecto.sort((a, b) => a - b), mediana = orden[Math.floor(orden.length / 2)];
  tiemposDirecto = [];
  if (mediana < DIRECTO_LENTO_MS) return false;
  TILES = TILES_PROXY;
  try {
    localStorage.setItem('torre.origenTeselas4', JSON.stringify({ proxy: true, t: Date.now(), motivo: 'el directo iba lento', medianaDirecto: mediana }));
  } catch { /* sin sitio: vale para esta sesión */ }
  return true;
}
function instalarBloquesPorUrl() {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function' || window.fetch.bloquesPorUrl) return false;
  const original = window.fetch.bind(window);
  const envuelto = async function (entrada, init) {
    const url = typeof entrada === 'string' ? entrada
              : (entrada instanceof URL ? entrada.href : entrada && entrada.url);
    const fresco = Date.now() < FRESCO_HASTA;
    if (url && url.endsWith('.om') && !url.startsWith(TILES_PROXY + '/')) {
      const t0 = Date.now();
      const r = await original(entrada, fresco ? { ...(init || {}), cache: 'reload' } : init);
      const deLaCarrera = (init && init.cache) === 'no-store';
      if (deLaCarrera || r.status !== 206 || !r.body || typeof TransformStream !== 'function') return r;
      const cronometro = new TransformStream({ flush() { anotarDirecto(Date.now() - t0); } });
      return new Response(r.body.pipeThrough(cronometro), { status: r.status, statusText: r.statusText, headers: r.headers });
    }
    if (!url || !url.startsWith(TILES_PROXY + '/') || !url.endsWith('.om')) return original(entrada, init);
    const metodo = String((init && init.method) || (entrada && entrada.method) || 'GET').toUpperCase();
    const señal = (init && init.signal) || (entrada && entrada.signal) || undefined;
    if (metodo === 'HEAD') {
      const r = await original(`${url}?cabecera=1`, { signal: señal });
      const h = new Headers();
      const n = r.headers.get('x-content-length');
      if (n) { h.set('content-length', n); h.set('x-content-length', n); }
      for (const k of ['etag', 'last-modified', 'accept-ranges', 'x-vercel-cache', 'x-origen']) {
        const v = r.headers.get(k);
        if (v) h.set(k, v);
      }
      return new Response(null, { status: r.status, statusText: r.statusText, headers: h });
    }
    const cab = new Headers((init && init.headers) || (entrada && entrada.headers) || undefined);
    const m = metodo === 'GET' ? RANGO_BYTES.exec(cab.get('range') || '') : null;
    if (m) return original(`${url}?rango=${m[1]}-${m[2]}${fresco ? `&fresco=${FRESCO_HASTA}` : ''}`, { signal: señal, ...(fresco ? { cache: 'reload' } : {}) });
    return original(entrada, init);
  };
  envuelto.bloquesPorUrl = true;
  window.fetch = envuelto;
  return true;
}
instalarBloquesPorUrl();

/** Decide de dónde se piden las teselas. Se llama antes de montar el mapa. */
async function elegirOrigenTeselas() {
  const forzado = (typeof location !== 'undefined')
    && (location.search.match(/[?&]tiles=(directo|proxy)/) || [])[1];
  if (forzado) { TILES = forzado === 'proxy' ? TILES_PROXY : TILES_DIRECTO; return TILES; }

  try {
    const g = JSON.parse(localStorage.getItem('torre.origenTeselas4') || 'null');   // 4: con la ventaja del intermediario (27-10-2026, noche); la 3 pudo quedarse en Amazon por un empate
    if (g && Date.now() - g.t < RECUERDA_MS) {
      TILES = g.proxy ? TILES_PROXY : TILES_DIRECTO;
      return TILES;
    }
  } catch { /* si no se puede leer, se prueba */ }

  /* ── CARRERA, NO «¿RESPONDE?» ─────────────────────────────────────────
     Suyo, 13-09-2026 23:10: «revisa mapas que va muy lento todo». Medido
     desde su iMac: al S3 de Open-Meteo, 500 ms de ida y vuelta y 2,6 s
     hasta el primer byte de un fichero de 5 KB; el mismo fichero por el
     intermediario de Vercel, 0,5 s. El mapa pide decenas de trozos por
     hora, así que elegir el directo solo porque «responde» era lo que
     lo hacía arrastrarse. Ahora se pide el MISMO fichero pequeño por los
     dos caminos a la vez y gana el más rápido; se recuerda 6 h. */
  /* Se mide con un HEAD, que es como la librería abre cada .om, y un
     origen que conteste sin Content-Length no vale por rápido que sea:
     la librería lo rechaza («Content-Length header missing») y reintenta
     con esperas de 5 s. Medido el 14-09-2026: el intermediario en el borde
     de Vercel gana la carrera y luego pierde cada apertura. */
  const mide = async (url) => {
    const t0 = Date.now();
    const ac = new AbortController();
    const reloj = setTimeout(() => ac.abort(), 6000);
    try {
      const r = await fetch(url, { method: 'HEAD', signal: ac.signal, cache: 'no-store' });
      clearTimeout(reloj);
      if (!r.ok || !(r.headers.get('content-length') || r.headers.get('x-content-length'))) return Infinity;
      return Date.now() - t0;
    } catch { clearTimeout(reloj); return Infinity; }
  };
  const [tDirecto, tProxy] = await Promise.all([
    mide(`${TILES_DIRECTO}/dwd_icon_eu/latest.json`),
    mide(`${TILES_PROXY}/dwd_icon_eu/latest.json`),
  ]);
  /* ── Y LUEGO UN TROZO DE VERDAD (27-10-2026) ──────────────────────────────────────────────────────────────────────────
     Suyo: «AROME iba como un rayo» · «desde ayer mal» · «10 segundos en ponerse el agua». MEDIDO ese día desde su casa: el
     HEAD de arriba casi empata (directo 638 ms, intermediario 515 en su navegador; 0,55-0,65 s contra 0,28-0,58 por curl),
     pero lo que el mapa baja son trozos de 256 KB y ahí no hay color: 1,10-1,18 s cada uno directo de Amazon y 0,32-0,48
     por el intermediario (0,15 si ya lo tiene su CDN). Unos milisegundos de más en un HEAD daban la carrera a Amazon y el
     mapa iba de 5 a 10 veces más lento durante 6 h. Ahora gana el que baja ANTES un trozo entero, uno al azar de un fichero
     real de ICON-EU (al azar para que el CDN no lo tenga guardado y no haga trampa). Si este paso falla, decide el HEAD. */
  let bDirecto = null, bProxy = null;
  if (tDirecto < Infinity && tProxy < Infinity) {
    try {
      const meta = await (await fetch(`${TILES_DIRECTO}/dwd_icon_eu/latest.json`, { cache: 'no-store' })).json();
      const R = new Date(meta.reference_time), V = new Date(meta.valid_times[0]), p2 = n => String(n).padStart(2, '0');
      const ruta = `dwd_icon_eu/${R.getUTCFullYear()}/${p2(R.getUTCMonth() + 1)}/${p2(R.getUTCDate())}/${p2(R.getUTCHours())}00Z/`
        + `${V.getUTCFullYear()}-${p2(V.getUTCMonth() + 1)}-${p2(V.getUTCDate())}T${p2(V.getUTCHours())}${p2(V.getUTCMinutes())}.om`;
      const a = Math.floor(Math.random() * 16) * BLOQUE_OM, b = a + BLOQUE_OM - 1;
      const trozo = async (url) => {
        const t0 = Date.now(), ac = new AbortController(), reloj = setTimeout(() => ac.abort(), 8000);
        try {
          const r = await fetch(url, { headers: { Range: `bytes=${a}-${b}` }, cache: 'no-store', signal: ac.signal });
          const n = r.ok ? (await r.arrayBuffer()).byteLength : 0;
          return n === BLOQUE_OM ? Date.now() - t0 : Infinity;
        } catch { return Infinity; } finally { clearTimeout(reloj); }
      };
      [bDirecto, bProxy] = await Promise.all([trozo(`${TILES_DIRECTO}/${ruta}`), trozo(`${TILES_PROXY}/${ruta}`)]);
    } catch { bDirecto = bProxy = null; }
  }
  /* ── Y AMAZON SOLO GANA SI ES CLARAMENTE MÁS RÁPIDO (27-10-2026, 21:20) ──────────────────────────────────────────────
     Suyo, con ECMWF 25 km y el jueves: «esto tarda más que nunca» · «en tu navegador va a toda leche, dentro de la app
     va despacio, comprobado». Medido ese rato en el panel: trozo directo 859 ms, intermediario 721. Casi empate, y con
     un empate la moneda caía en su ventana del lado de Amazon durante 6 h. Y el trozo al azar es el PEOR caso del
     intermediario (no lo tiene su CDN): cada bloque que alguien ya bajó le sale a 0,15 s, y Amazon nunca baja de 1,1 s
     (medido por curl el mismo rato: 1,10-1,30 s directo, 0,34-1,00 intermediario sin guardar, 0,14-0,15 guardado).
     Así que el directo solo gana si baja el trozo en menos de la mitad de tiempo que el intermediario. */
  const porTrozo = bDirecto !== null && (bDirecto < Infinity || bProxy < Infinity);
  const directo = porTrozo ? bDirecto * VENTAJA_DIRECTO < bProxy : (tDirecto < Infinity && tDirecto <= tProxy);
  TILES = directo ? TILES_DIRECTO : (tProxy < Infinity ? TILES_PROXY : TILES_DIRECTO);
  try {
    localStorage.setItem('torre.origenTeselas4',
      JSON.stringify({ proxy: TILES === TILES_PROXY, t: Date.now(), ms: { directo: tDirecto, proxy: tProxy, trozoDirecto: bDirecto, trozoProxy: bProxy } }));
  } catch { /* sin sitio para guardarlo: se vuelve a probar la próxima vez */ }
  return TILES;
}

/* Lectura de metadatos del modelo con reintentos.

   `latest.json` (y los `.om`) van DIRECTOS al origen S3 de Open-Meteo,
   cross-origin, NO por el proxy de Netlify que sí protege las APIs de
   punto. En una red floja —el monte— un único intento se queda en
   "Failed to fetch" y el mapa no llega ni a arrancar. Aquí se reintenta
   con espera creciente antes de rendirse.                              */
async function jgetMeta(url, { timeout = 12000, tries = 3 } = {}) {
  let ultimo;
  for (let i = 0; i < tries; i++) {
    try { return ordenarHoras(await jget(url, {}, { timeout })); }
    catch (e) {
      ultimo = e;
      if (i < tries - 1) await new Promise(r => setTimeout(r, 600 * (i + 1) * (i + 1)));
    }
  }
  throw ultimo;
}

/* ── 24 HORAS HACIA ATRÁS EN EL MAPA (19-10-2026) ──────────────────────
   Suyo, con la DANA: «solo puedo mirar para atrás hasta las 5 am, tendría que dejarme al menos hasta ayer al mediodía» · «para mirar
   lo que cayó ayer en Gandía» · «al menos 12 horas antes». La tira empezaba en la hora de ARRANQUE de la pasada: lo de antes no estaba.

   Open-Meteo guarda las pasadas anteriores (medido: dos días enteros, AROME HD e ICON-EU cada 3 h, ECMWF cada 6), cada una con su
   `meta.json`. Para cada hora de las 24 anteriores se usa la pasada MÁS RECIENTE que arrancó ANTES de esa hora y la publica: así la
   lluvia (acumulada) tiene dato también a la hora de arranque. Es lo que PREVEÍA el modelo, no lo medido: la barra lo dice.
   `pasadaDe[ms de la hora] = reference_time` de la pasada que la sirve; `omUrl` la usa. */
const HORAS_ATRAS = 24;
async function conPasado(meta, modelo) {
  if (!meta?.reference_time || !Array.isArray(meta.valid_times) || meta._pasado) return meta;
  const ref = new Date(meta.reference_time).getTime();
  if (!Number.isFinite(ref)) return meta;
  const p2 = n => String(n).padStart(2, '0');
  const dirDe = ms => { const R = new Date(ms); return `${R.getUTCFullYear()}/${p2(R.getUTCMonth() + 1)}/${p2(R.getUTCDate())}/${p2(R.getUTCHours())}00Z`; };
  const fichaDe = async ms => {
    try { const f = await jget(`${TILES}/${modelo}/${dirDe(ms)}/meta.json`, {}, { timeout: 8000, repetir: false });
          return Array.isArray(f?.valid_times) && f.valid_times.length ? f : null; }
    catch { return null; }
  };
  /* La pasada anterior: la primera que exista de 1 a 6 h antes (cada modelo arranca cada 1, 3 o 6 h). */
  let paso = 0, pasadas = [];
  for (let h = 1; h <= 6 && !pasadas.length; h++) {
    const f = await fichaDe(ref - h * 3600e3);
    if (f) { paso = h; pasadas.push({ ms: ref - h * 3600e3, f }); }
  }
  while (pasadas.length && pasadas.length < 12 && pasadas.at(-1).ms > ref - HORAS_ATRAS * 3600e3) {
    const ms = pasadas.at(-1).ms - paso * 3600e3;
    const f = await fichaDe(ms);
    if (!f) break;
    pasadas.push({ ms, f });
  }
  const pasadaDe = {}, nuevas = [];
  for (let H = ref - HORAS_ATRAS * 3600e3; H <= ref; H += 3600e3) {
    for (const x of pasadas) {                      // de la más reciente a la más vieja
      if (x.ms >= H) continue;                      // tiene que haber arrancado ANTES: si no, la lluvia de esa hora no está
      const v = x.f.valid_times.find(t => new Date(t).getTime() === H);
      if (!v) continue;
      pasadaDe[H] = new Date(x.ms).toISOString();
      if (H < ref) nuevas.push(v);
      break;
    }
  }
  /* ── Y HACIA DELANTE, LO QUE LA PASADA NUEVA NO CUBRE (19-10-2026) ──
     Suyo, con ICON-EU: «solo me deja ver hasta el martes». Sus pasadas de 03/09/15/21 UTC llegan a 30 h y las de 00/12 a 5 días: si la
     última es corta, el mapa se acababa en 30 h teniendo al lado una pasada de 3 h antes que llega al viernes. Cada hora de después
     del final sale de la pasada MÁS RECIENTE que la tiene (las pasadas van de la más nueva a la más vieja). */
  const ultimo = Math.max(...meta.valid_times.map(t => new Date(t).getTime()).filter(Number.isFinite));
  const despues = [];
  for (const x of pasadas) {
    for (const v of x.f.valid_times) {
      const H = new Date(v).getTime();
      if (!(H > ultimo) || pasadaDe[H]) continue;
      pasadaDe[H] = new Date(x.ms).toISOString();
      despues.push(v);
    }
  }
  meta.valid_times = [...nuevas, ...meta.valid_times, ...despues];
  ordenarHoras(meta);
  meta.pasadaDe = pasadaDe;
  meta._pasado = { horas: nuevas.length, despues: despues.length };
  return meta;
}

const TMODELS = [
  { id:'ecmwf_ifs', name:'ECMWF HRES', res:'9 km',
    desc:'Centro Europeo, alta resolución — 6 días hora a hora. El de referencia' },
  { id:'meteofrance_arome_france_hd', name:'AROME HD', res:'1,3 km', zona: true,
    desc:'La mayor resolución que cubre Euskadi. Viento nativo a 20 y 50 m' },
  // MEDIDO el 26-08-2026: NO LLEGA A EUSKADI. Ninguno de los doce
  // emplazamientos tiene dato («No data is available for this location»).
  // El texto decía «muy fino para tormentas» y no decía esto, que es lo
  // único que le importa a quien lo va a pulsar desde aquí.
  { id:'dwd_icon_d2', name:'ICON-D2', res:'2 km', zona: true,
    desc:'DWD alemán de área limitada — 2 días, muy fino para tormentas. '
       + 'OJO: NO cubre Euskadi, su dominio se queda al norte. Para Alemania y Centroeuropa' },
  { id:'meteofrance_arpege_europe', name:'ARPEGE', res:'11 km',
    desc:'Météo-France Europa — 4 días. Viento nativo a 50 y 100 m' },
  { id:'dwd_icon_eu', name:'ICON-EU', res:'7 km', desc:'DWD alemán sobre Europa' },
  { id:'knmi_harmonie_arome_europe', name:'HARMONIE', res:'2 km', zona: true,
    desc:'KNMI holandés de alta resolución sobre Europa occidental' },
  { id:'ncep_gfs013', name:'GFS', res:'13 km',
    desc:'NOAA — llega a 16 días, útil para planificar la semana' },
  { id:'ecmwf_ifs025', name:'ECMWF 25 km', res:'0,25°',
    desc:'Centro Europeo global con todos los niveles de presión (850 hPa, 500 hPa…)' },
  { id:'ncep_gfs025', name:'GFS 25 km', res:'0,25°',
    desc:'NOAA global con todos los niveles de presión' },
  { id:'dwd_icon', name:'ICON global', res:'0,125°',
    desc:'DWD global con niveles de presión' },
  /* ── MODELOS DE OLAS (19-09-2026, portátil) ──────────────────────────
     Suyo, el sábado de las regatas de Bermeo, con Windy y Ventusky al
     lado: «en mapas no tengo mar, ¿lo pones? sería lo suyo ponerlo».
     Llevan `mar:true` y NO salen en la fila de botones: un modelo de
     olas no publica ráfagas ni CAPE, así que «elegirlo» no tendría
     sentido. Los usan solas las capas del grupo Mar, por su lista
     `modelos` (ver MODELOS_OLAS y resolverModelo).

     MEDIDO ese día en el portátil, en local, antes de publicar:
       · meteofrance_wave (MFWAM 0,08°, el que lee la pestaña Mar): cada
         paso es un fichero de 26 MB con 9,2 millones de puntos. Una
         tesela tardó 14 s y a la siguiente, Aborted(OOM): tres veces, dos
         recargas solas y el mapa muerto. Como ECMWF HRES pero peor. FUERA.
       · dwd_ewam (EWAM 0,05°, Europa, cada hora): 59 MB de memoria,
         pinta en 10 s y trae fondo y mar de viento. PRIMERO.
       · ecmwf_wam025 (0,25°, global, cada 3 h): 41 MB, pinta bien pero
         no tiene dato a menos de ~20 km de la costa y no publica fondo
         ni mar de viento. Segundo, para cuando EWAM no llega (fuera de
         Europa, o más allá de sus 3 días).
       · ncep_gfswave016 (0,16°, global, cada hora, 16 días): 48 MB,
         aguanta, pero deja un hueco grande pegado a la costa. Último.
       · ecmwf_wam (9 km, el de Windy): MEDIDO el 20-09-2026 en el Chrome del
         iMac (Altura de ola, zoom 6, Cantábrico): el montón sube de 56 a
         219 MB, pinta a los ~55 s y acto seguido Aborted(OOM) y recarga
         sola. FUERA, como meteofrance_wave. EWAM en las mismas condiciones:
         47 → 54 MB y pintado en menos de 20 s.
     Ningún modelo de olas tiene celda en los primeros 5-15 km de costa:
     ahí la capa queda vacía a propósito, no se rellena. */
  { id:'dwd_ewam', mar:true, name:'EWAM', res:'0,05°',
    desc:'DWD alemán · olas · Europa · cada hora' },
  { id:'ecmwf_wam025', mar:true, name:'ECMWF WAM', res:'0,25°',
    desc:'Centro Europeo · olas · cada 3 h · solo ola total y periodo' },
  { id:'ncep_gfswave016', mar:true, name:'GFS Wave', res:'0,16°',
    desc:'NOAA · global · olas · cada hora · 16 días' },
];
/** Orden en que las capas de mar buscan modelo: el fino de Europa primero. */
const MODELOS_OLAS = ['dwd_ewam', 'ecmwf_wam025', 'ncep_gfswave016'];

/* ══════════════════════════════════════════════════════════════════════
   LO QUE ESTA LIBRERÍA NO SABE DAR, EN UN SOLO SITIO
   ──────────────────────────────────────────────────────────────────────
   El 20-09-2026 se apagó el rumbo del clic de las capas de Mar con un
   interruptor, `RUMBO_EN_CLIC_MAR = false`, porque el número no cuadraba:
   «1,8 m · del norte (2°)» en dos puntos donde la API marina daba 318° y
   319°. No se sabía POR QUÉ, así que se puso un interruptor y a otra cosa.

   El 21-09-2026 se midió, y la causa no era del mar: era de toda la
   lectura punto a punto. `OMWeatherMapLayer.getValueFromLatLong` guarda
   UNA entrada por pareja de variables y devuelve la primera cuando se le
   pide la segunda. Pedir `wave_direction` devolvía la ALTURA (1,84 → «2°»
   al redondear) y pedir `wind_v_component_50m` devolvía la componente
   oeste-este, la misma que la u, en los tres puntos que se probaron.

   Un interruptor tapa un caso; esto es una CLASE. Así que en vez del
   interruptor, la regla: **estas familias de variables no se pueden leer
   por ahí**, y quien vaya a leer una tiene que preguntarlo antes. Si
   algún día la librería lo arregla, se toca aquí y en ningún otro sitio.

   Lo que sí se lee bien, medido el mismo día en el mismo punto:
   `temperature_2m` 17,0 · `wind_gusts_10m` 3,3 · `wave_period` 10,25.
   O sea que no es que ignore la URL: es la pareja.
   ══════════════════════════════════════════════════════════════════════ */
/* El `_10m` del final también cuenta: `wind_direction_10m` es una
   dirección igual que `wave_direction`, y este servicio de teselas ni
   siquiera la publica —el viento va en componentes u/v—. Rechazarla aquí
   es más barato que descubrirlo con un número raro en pantalla. */
const NO_LAS_SABE_DAR = /(?:_v_component_\d+m|_direction(?:_\d+m)?)$/;
const puedeLeerse = v => !!v && !NO_LAS_SABE_DAR.test(v);


/* `v` es el nombre EXACTO de la variable en el servicio de teselas.
   Si el modelo elegido no la publica, la capa no aparece.

   NOTA — capas marinas: se retiraron el 21-08-2026 porque los modelos
   de oleaje pintaban color sobre tierra firme y la consulta puntual
   fallaba en ellos. Vuelven el 19-09-2026 (grupo «Mar», al final de la
   lista) PROBADAS en pantalla antes de publicar: tierra sin pintar y
   clic con valor. Si algún día vuelven a pintar tierra, se quitan otra
   vez: es preferible no tener la capa que tenerla mintiendo. */
const TLAYERS = [
  { id:'precipitation', g:'Lluvia', name:'Precipitación', v:'precipitation', unit:'mm/h', escala:'lluvia',
    desc:'Intensidad de lluvia prevista' },
  /* LLUVIA ACUMULADA (16-10-2026). Suyo, con la «Acumulación de lluvia» de Windy
     (Valencia en morado, 100-300 mm): «mira qué bien se ve en Windy». No existe
     ninguna variable acumulada en los datos del mapa (medido: solo `precipitation`
     de cada paso), así que se SUMA: una rejilla de ~400 puntos pedida a la API
     (una sola petición) con la lluvia de las N horas que terminan a la hora del
     mapa, suavizada en una imagen. Litros por metro cuadrado, 1 mm = 1 litro. */
  /* CAPA RETIRADA el 17-10-2026 (suyo, viéndola: «esto chapuza de manchón de color, no?» · «luego reparas»): una
     rejilla de ~150 puntos de la API no da el detalle por píxel de Windy (manchas de cientos de km al alejar) y gasta
     el cupo por minuto de Open-Meteo que comparte la ficha. NO se puede elegir; el código (apply, pintarAcum,
     rejillaAcum, escala `acum`) se queda para REHACERLA bien (por teselas, sin cupo). Entrada tal cual: */
  // { id:'acum', g:'Lluvia', name:'Lluvia acumulada', v:'precipitation', unit:'mm', acum:true, escala:'acum',
  //   desc:'Litros por metro cuadrado caídos en las últimas 6, 12, 24, 48 o 72 horas hasta la hora del mapa: la suma de la previsión del modelo, como la «Acumulación de lluvia» de Windy' },
  { id:'snow_depth', g:'Nieve', name:'Espesor de nieve', v:'snow_depth', unit:'cm', escala:'espesor',
    desc:'Nieve que hay YA en el suelo, en centímetros (la que viene, en «Nieve que cae»). Sin color ni número por debajo de 1 cm: del blanco azulado a 1-5 cm al violeta de más de un metro. Si el modelo no la publica, se dice' },
  /* GRUPOS «NIEVE» Y «VIENTO» (18-10-2026, suyo: «en rayos están CAPE, inhibición… pues en viento las 2, en nieve las 2»): cada tema
     con su grupo en la barra, como Tormenta y Cielo. Antes la nieve iba dentro de Lluvia y las rachas en un grupo «Torre» solo. */
  /* NIEVE QUE CAE (18-10-2026, suyo: «muy importante, me hará falta alguna capa de NIEVE… en los montes de aquí habrá nieve
     enseguida, las pistas para subir a las torres»). La nieve de «Tipo de precipitación» iba apilada sobre la lluvia y sin
     capa propia; «Espesor de nieve» es lo que ya hay en el suelo. Esta es la que CAE: `snowfall_water_equivalent`, en agua
     equivalente (mm/h; 1 mm de agua ≈ 0,7 cm de nieve fresca, el factor del modelo), sobre fondo oscuro. */
  { id:'nieve', g:'Nieve', name:'Nieve que cae', v:'snowfall_water_equivalent', unit:'mm/h', escala:'nieveAzul',
    desc:'Nieve prevista, en agua equivalente (mm/h): 1 mm de agua ≈ 0,7 cm de nieve fresca (el factor del modelo). Del azul claro al cian, lila, rosa y blanco según intensidad (blanco = nevada fuerte). Solo algunos modelos la publican: al entrar, el mapa pasa solo a uno que la tenga. Al pulsar, la nieve que caería en 1, 3, 6 y 24 horas en centímetros' },
  /* Suyo, 14-09-2026: «esta capa debe de estar en lluvia». Y con escala
     propia: la de fábrica era un azul oscuro plano en el que «no se
     distingue nada». */
  { id:'tcwv', densa:true, g:'Lluvia', name:'Agua precipitable', v:'total_column_integrated_water_vapour', unit:'kg/m²', escala:'agua',
    desc:'Vapor de agua en toda la columna: cuánta lluvia puede caer si se dispara. Por encima de 30 kg/m² el aire va cargado' },
  /* ── TIPO DE PRECIPITACIÓN, SEGÚN INTENSIDAD (17-09-2026, 14:12) ──
     Suyo, con la capa «Reflectividad del tipo de precipitación» de
     AguaceroWx: «mira cómo combina los colores» · «SEGÚN INTENSIDAD».
     Verde la lluvia y azul la nieve, cada una con su rampa por mm/h.
     Nada inventado: la lluvia es `precipitation` y la nieve
     `snowfall_water_equivalent` (agua equivalente, mm/h), las dos del
     mismo modelo, apiladas: la nieve va encima. ECMWF 25 km, ICON-EU e
     ICON-D2 publican las dos; AROME solo la lluvia, y entonces se dice.
     La lluvia helada y el granizo que AguaceroWx pinta en rosa y morado
     no vienen en las teselas: no se pintan. */
  { id:'tipo', g:'Lluvia', name:'Tipo de precipitación', v:'precipitation', unit:'mm/h', escala:'lluviaVerde',
    encima:'snowfall_water_equivalent', encimaEscala:'nieveAzul',
    desc:'Lluvia en verde y nieve en azul, cada una según su intensidad (mm/h de agua). Como AguaceroWx; lo que el modelo no publica (lluvia helada, granizo) no se pinta' },
  { id:'aemet', g:'Lluvia', name:'Radar AEMET', v:null, unit:'dBZ', aemet:true,
    desc:'Compuesto nacional de radar de AEMET — observación real, cada 10 minutos. Solo radares de España: Francia no sale, y en Euskadi (sin radar de AEMET) la lluvia baja de la costa se escapa. Para eso, «Radar + previsión»' },
  { id:'refl', g:'Lluvia', name:'Reflectividad', v:'precipitation', unit:'dBZ', dbz:true, escala:'dbz',
    desc:'Lluvia del modelo convertida a dBZ (Marshall-Palmer) — ESTIMADA, no es eco de radar. Como en AguaceroWx: negro donde no hay eco, color desde 5 dBZ' },
  { id:'radar', g:'Lluvia', name:'Radar observado', v:null, unit:'',
    desc:'Lo que YA está cayendo (RainViewer) — observación, no previsión' },
  { id:'radar_windy', g:'Lluvia', name:'Radar Windy (directo)', v:null, unit:'', windy:'radar',
    desc:'El radar de Windy al minuto (su visor oficial), centrado donde mirabas; con su play, la hora que viene' },
  /* ── RADAR + PREVISIÓN EN UNA TIRA (09-09-2026) ──────────────────────
     Suyo, en Calpe con la tormenta subiendo por la costa: «como Windy lo
     ve quiero». Una sola tira: hasta ahora el radar observado (RainViewer,
     con su media hora de extrapolación), y a partir de ahí la lluvia del
     modelo convertida a dBZ, hora a hora, 24 h. El sello dice en cada
     paso si es radar, extrapolación o previsión, y de qué modelo. */
  { id:'radarprev', g:'Lluvia', name:'Radar + previsión', v:'precipitation', unit:'dBZ', dbz:true, escala:'dbz', mixta:true,
    desc:'Hasta ahora, lo que ha caído (radar); después, lo que viene según el modelo (reflectividad estimada), en la misma tira' },

  { id:'sat_ir', g:'Satélite', name:'Nubes (infrarrojo)', v:null, unit:'', sat:'ir',
    desc:'Meteosat nuevo en infrarrojo, cada 10 min — la nube que HAY, de día y de noche. Cuanto más blanco, más alto el tope: más potente la nube' },
  { id:'sat_conv', g:'Satélite', name:'Tormentas', v:null, unit:'', sat:'convection', sol:true,
    desc:'Meteosat (el viejo: el nuevo no publica esta combinación), para convección — distingue la nube que está creciendo. Solo sirve de día. Puede ir una hora atrasado: mira la hora de la pasada' },
  /* 19-10-2026, suyo con EUMETView delante: «utilízala» · «si hay algo más, añades». Lo del Meteosat nuevo (MTG) que le sirve. */
  /* TOPES FRÍOS EN COLOR (24-10-2026). Suyo, con AguaceroWx («Tope nuboso, banda 11») delante: «la lluvia para ver? eumesat».
     El mismo infrarrojo del Meteosat nuevo con el estilo de color de EUMETSAT (style_02, visto antes de ponerlo): nube templada
     en gris, y los topes fríos —los que llueven y tronan— en azul, cian, verde y amarillo. */
  { id:'sat_irc', g:'Satélite', name:'Topes fríos (color)', v:null, unit:'', sat:'ir', satEstilo:'mtg_fd_ir105_hrfi_style_02',
    desc:'Infrarrojo del Meteosat en color: lo gris es nube templada; azul, cian, verde y amarillo son topes cada vez más fríos y altos, donde llueve y truena. Cada 10 min' },
  { id:'sat_rayos', g:'Satélite', name:'Rayos (satélite)', v:null, unit:'', sat:'rayos',
    desc:'Rayos que ve el Meteosat nuevo desde arriba, en bloques de 5 minutos, de día y de noche (también los de dentro de la nube). Llega con unos 15 min de retraso, antes que el mapa de AEMET. Sin puntos no es «no hay rayos» si la hora es vieja: mira la hora de la pasada' },
  /* 19-10-2026, suyo: «tengo capas de niebla etc. repetidas, deja las válidas solo». Fuera Lluvia (satélite) —una hora tarde, y la
     lluvia de ahora la dan el radar y Radar + previsión—, Niebla (noche) —la niebla ya es la capa Niebla de Cielo— y Visible —de día
     es la misma foto que GeoColour—. «Nieve y niebla» se queda solo con lo que no da otra capa: la nieve en el suelo. */
  { id:'sat_nieve', g:'Satélite', name:'Nieve (satélite)', v:null, unit:'', sat:'nieve', sol:true,
    desc:'Solo de día: la NIEVE en el suelo sale en rojo (lo blanco son nubes bajas). Para ver si los montes y las pistas tienen nieve' },
  /* WINDY EN DIRECTO, COMO CAPA (23-10-2026, suyo: «lo de Windy pónmelo en satélite, en capas»). Su visor oficial para
     incrustar, encima del mapa y centrado donde mires. */
  { id:'sat_windy', g:'Satélite', name:'Windy en directo', v:null, unit:'', windy:'satellite',
    desc:'El satélite de Windy al minuto (su visor oficial), centrado donde mirabas. Para moverte y ver la hora que viene, sus propios mandos' },
  { id:'sat_geo', g:'Satélite', name:'GeoColour', v:null, unit:'', sat:'geocolor',
    desc:'La foto del satélite de día y las nubes de noche sobre el mapa con las luces de las ciudades: el vistazo general' },

  { id:'gusts',  g:'Viento', name:'Ráfagas', v:'wind_gusts_10m', unit:'km/h', vientoApi: true,
    escala:'rafagas', rumbo: true,
    /* SIN NÚMEROS ESCRITOS AQUÍ (26-09-2026): decía «naranja a los 45,
       rojo a los 60» con los listones en 49/70, y esta misma mañana
       pasaron a 70/90. Un pie con cifras se queda viejo sin avisar; la
       barra de la leyenda ya enseña los cortes de verdad. */
    desc:'Racha máxima — la capa que decide el ascenso. El color cambia en TUS listones: rojo en tu aviso, morado en tu límite (como Windy). Al pinchar, también de dónde viene el viento' },
  { id:'viento10', g:'Viento', name:'Viento 10 m', v:'wind_speed_10m', unit:'km/h', vientoApi: true, escala:'viento', rumbo: true,
    desc:'Viento MEDIO a 10 m, en km/h, con las flechas de dónde viene (↗ Flechas) y el movimiento. A 40 m de torre pega más fuerte, y la ráfaga más todavía: para decidir si se sube, mira Ráfagas' },
  /* ── LAS CUATRO CAPAS DE BARBAS, RETIRADAS EL 21-09-2026 ────────────
     Eran `wind_u_component_10m/20m/50m/100m`. El color ya se apagó el
     14-09 (era la componente, no la fuerza) y quedaban «las barbas y los
     números, que sí son el módulo de U y V». Medido el 21-09: NO lo eran.
     La librería no devuelve la componente norte-sur, así que u = v, las
     barbas apuntaban las 33 del suroeste y el número era la componente
     por 1,41. Sin las dos componentes no hay ni fuerza ni rumbo que
     pintar, y una capa que miente se retira. Para la fuerza, Ráfagas;
     para el rumbo, el clic. Vuelven cuando se traiga la rejilla de la
     API de pronóstico. */
  { id:'cape', g:'Tormenta', name:'CAPE', v:'cape', unit:'J/kg', escala:'capeE',
    /* MEDIDO el 25-08-2026 contra AguaceroWx: NO es el mismo número.
       Ellos pintan MUCAPE (la burbuja más inestable de toda la columna)
       y aquí sale el de superficie, que es el único que publica
       Open-Meteo. Para GFS en Bilbao mañana a las 17:00: 510 aquí, 915
       allí. El de ellos es siempre mayor o igual, por definición. */
    desc:'Energía convectiva de SUPERFICIE: potencial de tormenta, no descargas. '
       + 'AguaceroWx pinta el "más inestable" (MUCAPE), que sale más alto: no es fallo, es otra burbuja' },
  { id:'cin',  g:'Tormenta', name:'Inhibición', v:'convective_inhibition', unit:'J/kg', escala:'tapa',
    /* El color va AL REVÉS que en las demás capas y hay que decirlo, o el
       mapa engaña: visto en producción el 01-09-2026 a las 23:00, toda la
       cornisa salía en ROJO porque la tapa era 0 — y rojo se lee como
       «peligro» de un vistazo. Sin CAPE, una tapa de cero no es nada:
       no hay nada que destapar. Las dos se miran juntas o no se miran. */
    desc:'SIN COLOR es tapa CERO (nada frena la tormenta); del naranja al AZUL, tapa cada vez más fuerte: al revés que las demás capas. '
       + 'Y OJO: tapa 0 sin CAPE no significa nada — mira las dos juntas. '
       + 'La "tapa" que impide que rompa la tormenta. MEDIDO: aquí sale en POSITIVO (150 = tapa fuerte). '
       + 'En AguaceroWx y otros visores lo verás en negativo (−150): es la misma cosa con el signo cambiado. '
       /* MEDIDO el 27-08-2026, GFS 0,25° a las 17:00, tapa de superficie nuestra
          contra el MUCIN de AguaceroWx: Bilbao 20/91, Donostia 62/79, Tolosa
          62/55, Durango 7/12, Santander 24/26. CUATRO DE CINCO al revés de lo
          que decía antes este texto («su MUCIN SIEMPRE tiene menos tapa»).
          Con el CAPE sí hay regla —MUCAPE ≥ el de superficie por definición—,
          pero con la tapa NO: la burbuja más inestable puede estar elevada y
          llevar encima más aire que atravesar. Decirle que allí siempre verá
          menos tapa le empujaba a descontar la tapa que ve, que es el lado
          imprudente. */
       + 'Y ojo, su MUCIN es de otra burbuja, la más inestable, y puede tener MÁS o MENOS tapa que ésta según a qué altura esté: '
       + 'medido con GFS, el 26-08 en Bilbao 119 aquí y 58 allí, y el 27-08 en el mismo sitio 20 aquí y 91 allí. '
       + 'Aquí no hay regla como con el CAPE: mira de qué burbuja habla cada uno' },
  { id:'cct',  g:'Tormenta', name:'Tope convectivo', v:'convective_cloud_top', unit:'m', minValido:0, escala:'topecv',
    desc:'Altura a la que llega el tope de la nube de tormenta. Por debajo de 7.000 m se electrifica poco; de 7.000 a 9.000, tormenta hecha; por encima de 9.000, como la noche de Lekeitio (10.640 m). Sin dato no es sin nube: el modelo no lo dice' },
  { id:'ccb',  g:'Tormenta', name:'Base convectiva', v:'convective_cloud_base', unit:'m', minValido:0, escala:'basecv',
    desc:'Altura a la que EMPIEZA la nube de tormenta. Compárala con la cota del emplazamiento: si la base baja de esa altura, la torre está dentro de la nube' },
  { id:'frz',  g:'Tormenta', name:'Isocero', v:'freezing_level_height', unit:'m', escala:'isocero',
    desc:'Altura de la cota de 0 °C — por debajo, riesgo de hielo en la estructura. ROJO es isocero BAJO (hielo cerca de la torre); lo alto va pálido' },
  /* La COTA DE NIEVE (18-10-2026, suyo: «ponlo claro»): el mismo isocero, también en el grupo Nieve y con nombre que se entienda. Dónde
     queda 0 °C decide hasta dónde llega la nieve en los montes y las pistas de las torres; la nieve suele quedarse unos cientos de metros
     por debajo. En Tormenta sigue como estaba (hielo en la estructura). */
  { id:'frznieve', g:'Nieve', name:'Isocero 0 °C', v:'freezing_level_height', unit:'m', escala:'isocero',
    desc:'Altura a la que la temperatura baja a 0 °C: por encima de ella hace frío (nieve o hielo); por debajo, lluvia. La nieve llega algo más abajo, unos cientos de metros. Compárala con la cota de la pista y de la torre. ROJO es isocero BAJO (nieve y hielo cerca); lo alto va pálido' },
  { id:'li',   g:'Tormenta', name:'Índice de elevación', v:'lifted_index', unit:'°C', escala:'elevacion',
    desc:'Lifted Index, en °C. NEGATIVO es malo: de −2 a −5 tormentas probables, '
       + 'por debajo de −5 tormenta fuerte. Positivo, aire estable' },
  { id:'gh500', densa:true, g:'Tormenta', name:'Geopotencial 500', v:'geopotential_height_500hPa', unit:'m', contours:true,
    escala:'geopot', desc:'Configuración sinóptica en altura' },

  /* «Nubes + lluvia» (clouds_rain) se quitó el 15-09-2026 a las 19:00: era
     otra capa de nubes que no decía lo mismo que «Nubes total» (verde con
     cualquier lluvia en una, solo desde 1-2 mm/h en la otra). Suyo: «sí,
     quítala, es lo mismo». Queda UNA capa de nubes, la de Windy. */
  /* LAS NUBES QUE TAPAN EL SOL (26-10-2026). Sus fotos de Bermeo a las 13:43, cielo azul con un hilo de cirro, y esta capa
     marcando 60 %: «apenas se ven nubes en la foto y marca 60 %??» · Windy 6 % · Ventusky 8 % · «lo que marca Windy es lo
     real» · «a ver por qué fallamos, hay que saber». MEDIDO por /om: el europeo daba 84 % de total y era TODO nube alta
     (bajas 0, medias 0, altas 84); ICON-EU 52 % = 34 de cirro + 20 de baja. El TOTAL del modelo cuenta el velo de cirros,
     que deja pasar el sol, igual que un techo gris. Ahora la capa pinta las BAJAS y, encima con la misma escala, las MEDIAS
     (`con`); los cirros siguen en «Nubes altas». Números y clic: la mayor de las dos. */
  { id:'clouds',      g:'Cielo', name:'Nubes', v:'cloud_cover_low', con:'cloud_cover_mid', alta:'cloud_cover_high', comoWindy:true, unit:'%', escala:'nubes', encima:'precipitation', encimaEscala:'sombraLluvia',
    desc:'Como Windy: ocre donde está despejado, GRIS donde la nube está a medias y BLANCO donde tapa (la mayor de bajas y medias; las altas cuentan la mitad, que el velo de cirros deja pasar el sol), y el agua del modelo en azul (claro con llovizna, casi negro con chaparrón). El número es la mayor de las tres' },
  { id:'clouds_low',  g:'Cielo', name:'Nubes bajas', v:'cloud_cover_low', unit:'%', escala:'nubes',
    desc:'Las que te dejan sin ver la torre' },
  { id:'clouds_mid',  g:'Cielo', name:'Nubes medias', v:'cloud_cover_mid', unit:'%', escala:'nubes', desc:'Nubosidad media' },
  { id:'clouds_high', g:'Cielo', name:'Nubes altas', v:'cloud_cover_high', unit:'%', escala:'nubes', desc:'Nubosidad alta' },
  /* «Visibilidad» se quitó el 19-10-2026: era el MISMO dato que Niebla, de abajo (suyo: «capas repetidas, deja las válidas»). */
  /* NIEBLA COMO WINDY (17-10-2026, suyo: «la niebla de Windy está top» · «la capa de
     niebla no esperes, hazlo»). La misma visibilidad del modelo, pintada como Windy:
     blanca donde baja de 2 km, más opaca cuanto más cerrada, y nada donde se ve bien. */
  { id:'niebla', g:'Cielo', name:'Niebla', v:'visibility', unit:'m', escala:'niebla',
    desc:'Niebla: blanca donde la visibilidad baja de 2 km, más opaca cuanto más cerrada (como Windy)' },
  { id:'swr', densa:true, g:'Cielo', name:'Radiación solar', v:'shortwave_radiation', unit:'W/m²', escala:'radiacion',
    desc:'Radiación de onda corta en superficie' },

  { id:'temp', densa:true, temp:true, g:'Aire', name:'Temperatura 2 m', v:'temperature_2m', unit:'°C', escala:'tempc',
    desc:'La temperatura del aire, la de siempre. Medida a 2 m del suelo' },
  { id:'t850', densa:true, temp:true, g:'Aire', name:'Temp. 850 hPa', v:'temperature_850hPa', unit:'°C', escala:'t850',
    desc:'Masa de aire a ~1500 m' },
  // 'Sensación térmica' (apparent_temperature) se ha retirado: NINGÚN modelo
  // la publica en el servicio de teselas, así que la capa daba error en
  // todas. La sensación con viento sigue estando en la pestaña Torre, que
  // usa la API de puntos, donde sí existe.
  { id:'dew', densa:true, temp:true,  g:'Aire', name:'Punto de rocío', v:'dew_point_2m', unit:'°C', escala:'rocio',
    desc:'Si se acerca a la temperatura, hay niebla o rocío sobre la estructura: resbala' },
  { id:'rh', densa:true,   g:'Aire', name:'Humedad', v:'relative_humidity_2m', unit:'%', escala:'humedad',
    desc:'Humedad relativa. Cerca del 100 % hay niebla o rocío: la estructura resbala' },
  { id:'pres', densa:true, g:'Aire', name:'Presión', v:'pressure_msl', unit:'hPa', contours:true, escala:'presion', desc:'Presión al nivel del mar' },
  { id:'surft', densa:true, temp:true, g:'Aire', name:'Temp. del suelo', v:'surface_temperature', unit:'°C',
    desc:'Temperatura del suelo y del mar' },

  /* ── MAR (19-09-2026, portátil) ──────────────────────────────────────
     Suyo, el día de las regatas de Bermeo: «en mapas no tengo mar, ¿lo
     pones?», con las capas Mar de Ventusky en pantalla (altura total,
     altura del fondo, periodo, olas de viento). Ningún modelo de aire
     publica olas, así que estas capas llevan su lista `modelos` y se
     pintan siempre con uno de ahí, diciéndolo en el cartel. Tierra
     adentro el modelo no tiene dato y el fondo se ve tal cual.
     Unidades tal cual las publica el modelo: metros y segundos. La
     dirección no se pinta (la librería solo dibuja flechas con
     componentes u/v de viento): se lee en el clic, de la variable
     hermana `direccion` del mismo modelo y hora.
     Marea y corriente NO van aquí a propósito: la marea de esta app
     sale de la tabla oficial de Euskalmet, nunca de un modelo, y la
     corriente solo viene como componentes u/v, sin velocidad.
     Y OJO: ningún modelo de olas tiene celda en los primeros 5-15 km de
     costa (para Bermeo, la más cercana queda 13 km al norte). Esa franja
     se deja vacía; lo que pasa dentro lo dice la boya, no el modelo. */
  { id:'ola', g:'Mar', name:'Altura de ola', v:'wave_height', unit:'m', escala:'ola', modelos: MODELOS_OLAS, direccion:'wave_direction',
    desc:'Altura significativa de la ola total (fondo + viento), en metros' },
  { id:'periodo', g:'Mar', name:'Periodo', v:'wave_period', unit:'s', escala:'periodo', modelos: MODELOS_OLAS, direccion:'wave_direction',
    desc:'Segundos entre olas: por debajo de 6, mar de viento; de 8 para arriba, mar de fondo' },
  { id:'fondo', g:'Mar', name:'Mar de fondo', v:'swell_wave_height', unit:'m', escala:'ola', modelos: MODELOS_OLAS, direccion:'swell_wave_direction',
    desc:'Altura del mar de fondo: la ola larga que viene de lejos' },
  { id:'periodofondo', g:'Mar', name:'Periodo del fondo', v:'swell_wave_period', unit:'s', escala:'periodo', modelos: MODELOS_OLAS, direccion:'swell_wave_direction',
    desc:'Segundos entre olas del mar de fondo' },
  { id:'marviento', g:'Mar', name:'Mar de viento', v:'wind_wave_height', unit:'m', escala:'ola', modelos: MODELOS_OLAS, direccion:'wind_wave_direction',
    desc:'Altura del mar de viento: la ola corta que levanta el viento de aquí' },

];

const BASEMAPS = [
  { id:'claro',  name:'Claro',  url:'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json' },
  { id:'color',  name:'Color',  url:'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json' },
  { id:'oscuro', name:'Oscuro', url:'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' },
];



/* ── Reflectividad estimada ─────────────────────────────────────────
   Ningún modelo publica reflectividad de radar. Lo que sí se puede es
   convertir la lluvia prevista a dBZ con la relación de Marshall-Palmer,
   que es la que usan los radares meteorológicos:

        Z = 200 · R^1.6        dBZ = 10 · log10(Z)

   Es la misma cuenta que hace cualquier visor que ofrezca "precipitación
   tipo reflectividad". Se etiqueta SIEMPRE como estimada: no es un eco
   de radar medido, es lluvia del modelo traducida a la escala de dBZ.
   Para reflectividad medida de verdad está la capa «Radar observado».  */

/* Escala de reflectividad, VERDE desde el principio.
   
   Se probó primero la tabla NEXRAD, que pinta de azul y cian los ecos
   flojos (5-15 dBZ). Sobre un mapa con el mar en azul eso no se
   distingue: la lluvia suave se confunde con el agua. Y además no es lo
   que se ve en AguaceroWx ni en la otra app que se usa a diario, donde
   el verde arranca abajo del todo.

   Que coincida importa de verdad: si el mismo chubasco sale de un color
   distinto en cada visor, se lee mal la intensidad.

   Referencia:  verde 5-30 · verde-amarillo 35 · amarillo 40
                naranja 45-50 · rojo 55 · granate y morado 60+          */
const DBZ = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 75];
const DBZ_COLORES = ['#a8e6a0','#a8e6a0','#5fd65f','#3fc43f','#22a83a','#12903a',
                     '#1a7a3a','#c8d13a','#f2e12a','#f5a72a','#ea5a2a','#d4232f',
                     '#a01a52','#7b2a8c','#b06fd0'];

const hexRGBA = (c, a = 1) => {
  const n = c.replace('#','');
  return [parseInt(n.slice(0,2),16), parseInt(n.slice(2,4),16), parseInt(n.slice(4,6),16), a];
};

/** mm/h que corresponden a cada dBZ según Marshall-Palmer. */
const mmDeDbz = dbz => dbz <= 0 ? 0 : Math.pow(Math.pow(10, dbz / 10) / 200, 1 / 1.6);

/* El primer tramo va con alfa 0. Sin eso la capa pintaba TODO el mapa
   opaco, incluso donde no llueve, y parecía que el mapa no funcionaba. */
/* Marca propia para pedir la escala de dBZ. Va en la URL para que cada
   capa tenga su propia entrada de caché en MapLibre, y se retira antes de
   entregarle la URL a la librería, que no la entiende. */
const MARCA = 'escala_propia';
/* [a-z0-9], no [a-z]: la escala «t850» fue la PRIMERA con dígitos y los
   dos regex solo admitían letras — `marcaDe` devolvía "t" y `limpiarMarca`
   dejaba `interpolation=linear850`, así que la capa T850 se quedaba sin su
   escala nueva (y con la URL rota). Reproducido en node el 31-08-2026. */
/* [A-Za-z0-9_], no [a-z0-9]: el 14-09-2026 la SEGUNDA vez, con «capeE»
   —mayúscula—: `limpiarMarca` dejaba `interpolation=linearE` («Invalid
   interpolation»), CAPE salía sin color con «5 trozos sin cargar» y el
   calentador de capas clave sumaba un «trozo sin cargar» desde cualquier
   otra capa. MEDIDO en producción con el mapa a la vista. Ahora la prueba
   recorre TODAS las escalas declaradas, no un caso. */
const limpiarMarca = u => u.replace(new RegExp(`[&?]${MARCA}=[A-Za-z0-9_]+`), '');

/* IDs REALES de TMODELS: los tres globales llevaban nombres inventados
   (gfs_global, gfs025, icon_global) y el cartel «es de los que más tardan»
   no salía nunca para ellos — con ICON global medido en más de 30 s. */
const LENTOS = new Set(['ecmwf_ifs', 'ecmwf_ifs025', 'ncep_gfs013', 'ncep_gfs025', 'dwd_icon']);

/* ── HRES SOLO DE CERCA (14-09-2026) ───────────────────────────────────
   ECMWF HRES va en rejilla gaussiana reducida de 6,6 millones de puntos
   (lo dice su latest.json): a zoom bajo cada tesela obliga a descodificar
   media Europa —15-40 s de espera y el Aborted(OOM) del 25-08 y del 14-09
   (punto de rocío)—. A esa escala un píxel son 5 km y el ECMWF de 25 km,
   rejilla regular, se ve igual y va ligero. Regla: por debajo del zoom 6
   se pinta con ECMWF 25 km y SE DICE en el cartel; desde el 6, el de 9 km. */
/* 15-09-2026, con Windy delante: «mira capa temperatura 2m qué bien se ve». Temperatura
   y T850 pasan a degradado continuo; los cortes (30 naranja, 34 rojo, 38 granate)
   siguen siendo los suyos, solo se funden entre sí en vez de verse a bandas. */
const ESCALAS_SUAVES = new Set(['dbz', 'basecv', 'topecv', 'tapa', 'agua', 'isocero', 'nubes', 'niebla', 'sombraLluvia', 'tempc', 't850', 'rafagas',
  /* 19-09-2026: olas y periodo fundidos, como Ventusky (pero en lineal:
     la monótona hacía polígonos junto a la costa; ver TMODELS). */
  'ola', 'periodo',
  /* 17-09-2026: la lluvia en mm/h también fundida entre cortes, como
     AguaceroWx («colores de interpolación» marcado). Sus cortes (0,1 ·
     0,3 · 1 · 4…) no son listones suyos, son la escala de intensidad. */
  'lluvia', 'lluviaVerde', 'nieveAzul',
  /* 24-10-2026: las copiadas de AguaceroWx, fundidas entre sus puntos como allí. */
  'humedad', 'rocio', 'radiacion',
  /* 18-10-2026: el viento medio y el espesor de nieve, también con degradado continuo. */
  'viento', 'espesor']);
/* Capas que se interpolan con cúbica monótona entre nodos (ver omUrl). */
/* Y LAS NUBES (10-10-2026, suyo, con Windy al lado camino de Laredo: «nubes
   pixeladas… total, lo llevo diciendo hace mucho» · «en precipitación se ve
   muy bien»). Iban en lineal, que en las mallas regulares deja cuadrados
   redondeados; la lluvia, que es la que él ve fina, va en monótona. Y el
   aviso de abajo («en ECMWF HRES la librería ignora la interpolación») era
   de la librería vieja: la 0.0.20 interpola también la malla gaussiana de
   HRES (`getInterpolatedValue`: nearest, linear, cubic, monotone), mirado
   en vendor/. La monótona no rebasa los nodos: no pinta más nube de la que
   da el modelo. */
const INTERPOLACION_SUAVE = new Set(['lluvia', 'dbz', 'sombraLluvia', 'lluviaVerde', 'nieveAzul', 'nubes', 'niebla']);
/* Cómo se interpola la tesela de cada capa. En UNA función para poder
   probarla. Las capas con centinela de «no hay» (`minValido`: base y tope
   convectivos, donde ICON pone −500) van a `nearest`: mezclar un nodo en
   −500 con uno en 3.000 daba 1.250 en medio, un número que ningún modelo
   dijo, y ese número salía pintado y rotulado (27-09-2026). */
function interpolacionDe(L_) {
  if (INTERPOLACION_SUAVE.has(L_?.escala)) return 'monotone';
  if (L_?.minValido !== undefined) return 'nearest';
  return 'linear';
}
/* Capas de lluvia que van sobre suelo negro (como AguaceroWx) y sin la
   sombra del relieve encima (18-09-2026: al 32 % dejaba la tierra gris). */
const CON_SUELO_NEGRO = new Set(['lluvia', 'lluviaVerde', 'dbz', 'nieveAzul', 'espesor']);   // nieveAzul: la capa «Nieve que cae» sola (apilada va sobre el suelo de la lluvia)

/* Las capas de lluvia que al entrar se ponen en el modelo que mejor acierta
   la lluvia en sus sitios (17-10-2026, ver setLayer). */
const MODELO_LLUVIA = 'meteofrance_arome_france_hd';
const CAPAS_LLUVIA_AROME = new Set(['lluvia']);
/* AROME HD llega a 2 días: el 28-10-2026 su lluvia se acababa el viernes a las 13:00 y el viernes por la tarde y el fin de
   semana no se podían ver (suyo: «creo que el viernes o el fin de semana no cuadran»). Pasado su final la lluvia sigue con
   el europeo y se dice desde cuándo. Primero se puso ECMWF HRES (9 km) y él lo tumbó por lento: «no puedo andar así
   esperando 15 segundos… cuando Windy me lo da en 1 segundo». MEDIDO en su panel, lluvia, cambio de hora: AROME HD 1,0 s ·
   ECMWF 25 km 1,3 s (3,6 s la primera) · ECMWF HRES 4,9 s (14 s en su pantalla grande). Va ECMWF 25 km: el mismo
   europeo, más grueso, y casi tan rápido como AROME. */
const SIGUE_LLUVIA = 'ecmwf_ifs025';
/* «Tipo de precipitación» pinta la lluvia en verde y la NIEVE en azul, y AROME HD no publica nieve en los mapas (medido el
   18-10-2026): con él todo salía verde y no se veía la nieve del Pirineo y los Alpes («se que han dado algo de nieve y no
   lo veo»). Al entrar en esa capa con un modelo sin nieve se pone ICON-EU (7 km); los que la publican se respetan. */
const MODELO_TIPO = 'dwd_icon_eu';
/** Centímetros de nieve fresca por milímetro de agua: el factor con el que Open-Meteo saca `snowfall` de `snowfall_water_equivalent`
 *  (medido el 18-10-2026 en icon_eu y ecmwf_ifs: 0,7 exacto). El titular del popup y la tablita tienen que usar el MISMO. */
const CM_NIEVE_POR_MM = 0.7;
const CON_NIEVE = new Set(['ncep_gfs013', 'dwd_icon_eu', 'dwd_icon_d2', 'ecmwf_ifs', 'ecmwf_ifs025', 'meteofrance_arpege_europe',
                           'knmi_harmonie_arome_europe', 'dwd_icon']);
/* La niebla sale de la visibilidad, y AROME HD no la publica: al entrar en
   Niebla con un modelo sin visibilidad, ICON-EU (el de la niebla de Windy,
   y cubre toda España); ICON-D2 y ECMWF HRES se respetan (17-10-2026). */
const MODELO_NIEBLA = 'dwd_icon_eu';
const CON_VISIBILIDAD = new Set(['dwd_icon_eu', 'dwd_icon_d2', 'ecmwf_ifs']);
/* Las capas que se pintan en blanco sobre el suelo de las nubes. */
const ESCALAS_BLANCAS = new Set(['nubes', 'niebla']);
/* En el fondo Claro las nubes y la niebla van sin suelo ocre y oscurecidas a gris: blanca sobre el mapa claro no se veía (19-10-2026, probado
   en pantalla antes de ponerlo: 0,72 deja la nube cerrada en gris claro y se distingue del mapa). */
const NUBE_EN_CLARO = { 'raster-brightness-max': 0.72 };
/* ── «NUBES» CON LA ESCALA DE WINDY: GRIS DONDE ESTÁ A MEDIAS (28-10-2026) ──────────────────────────────────────────────
   Suyo, con Windy al lado a las 08:25: «hay diferencia» · «del color de nubes» · «en Windy se ven grises también donde
   deben». MEDIDO en sus dos capturas, píxel a píxel: Windy pinta el despejado ocre (146,130,70 en Madrid, Cuenca, Sevilla y
   Badajoz, los cuatro al 0 %) y la nube a medias en GRIS NEUTRO (el 112-176 es lo que más sale), blanca solo cuando tapa.
   Nosotros pintábamos tres capas de BLANCO TRANSPARENTE (bajas, medias y altas) sobre el ocre, y blanco a medias sobre ocre
   sale beis, nunca gris. Ahora las tres se juntan en UNA imagen: en cada píxel la mayor de bajas y medias, y las altas a la
   mitad (el velo de cirros deja pasar el sol: 26-10), y ese número se pinta con la rampa de Windy. Nada inventado: es el
   porcentaje del modelo; cambia el color. El agua del modelo sigue encima, en azul. */
const NUBES_WINDY_RAMPA = [[0, 146, 130, 70, 0], [10, 132, 119, 70, .7], [20, 124, 118, 95, 1], [30, 116, 116, 116, 1], [45, 160, 160, 160, 1],
                           [60, 210, 210, 210, 1], [70, 250, 250, 250, 1], [100, 250, 250, 250, 1]];
const NUBES_WINDY_ALTAS = 0.5;
/** El porcentaje de nube con que se pinta un píxel: la mayor de bajas y medias, y las altas a la mitad. null si ninguna tiene dato. */
function nubeWindy(bajas, medias, altas) {
  const v = [bajas, medias, altas == null ? null : altas * NUBES_WINDY_ALTAS].filter(x => x != null && Number.isFinite(x));
  return v.length ? Math.max(...v) : null;
}
/** El color [r, g, b, alfa 0-1] de la rampa de Windy para un porcentaje de nube. */
function colorNubeWindy(p) {
  const R = NUBES_WINDY_RAMPA;
  if (!(p > R[0][0])) return R[0].slice(1);
  for (let i = 1; i < R.length; i++) {
    if (p <= R[i][0]) {
      const a = R[i - 1], b = R[i], f = (p - a[0]) / (b[0] - a[0]);
      return [1, 2, 3, 4].map(k => a[k] + (b[k] - a[k]) * f);
    }
  }
  return R[R.length - 1].slice(1);
}
/* La librería solo pinta con escala: cada variable se pide con esta, que guarda el porcentaje en el canal rojo (0-255 =
   0-100 %), y aquí se leen los píxeles y se juntan. Sin dato, la librería deja el píxel transparente: se queda sin pintar. */
const NUBES_CODIGO = { type: 'breakpoint', unit: '%', breakpoints: [0, 100], colors: [[0, 0, 0, 1], [255, 255, 255, 1]] };
const RE_NUBES_WINDY = /[&?]nubes_windy=([A-Za-z0-9_.]+)/;
async function nubesComoWindy(params, ac) {
  const otras = (params.url.match(RE_NUBES_WINDY)?.[1] || '').split('.');
  const base = limpiarMarca(params.url).replace(RE_NUBES_WINDY, '');
  const conVariable = v => base.replace(/([?&]variable=)[A-Za-z0-9_]+/, `$1${v}`);
  const ajustes = { ...OMWeatherMapLayer.defaultOmProtocolSettings, colorScales: { custom: NUBES_CODIGO } };
  const pedir = u => Peticiones.conReintento(() => OMWeatherMapLayer.omProtocol({ ...params, url: u, type: 'image' }, ac, ajustes), ac);
  /* Las medias y altas que fallen no tumban la tesela: se pinta con lo que haya (las bajas sí son obligatorias). */
  const [bajas, medias, altas] = await Promise.all([pedir(base), ...[otras[0], otras[1]].map(v => v ? pedir(conVariable(v)).catch(() => null) : null)]);
  if (!bajas?.data) return { data: null };
  const W = bajas.data.width, H = bajas.data.height, lienzo = new OffscreenCanvas(W, H), cx = lienzo.getContext('2d', { willReadFrequently: true });
  const leer = img => { if (!img?.data) return null; cx.clearRect(0, 0, W, H); cx.drawImage(img.data, 0, 0, W, H); return cx.getImageData(0, 0, W, H).data; };
  const pb = leer(bajas), pm = leer(medias), pa = leer(altas), sal = new ImageData(W, H), o = sal.data;
  const val = (px, i) => (px && px[i + 3] >= 128) ? px[i] / 2.55 : null;
  for (let i = 0; i < o.length; i += 4) {
    const p = nubeWindy(val(pb, i), val(pm, i), val(pa, i));
    if (p == null) continue;
    const [r, g, b, a] = colorNubeWindy(p);
    o[i] = r; o[i + 1] = g; o[i + 2] = b; o[i + 3] = Math.round(a * 255);
  }
  return { data: await createImageBitmap(sal) };
}
/* ── LA CAPA «NUBES», COMO WINDY TAMBIÉN EN CLARO (27-10-2026) ──────────────────────────────────────────────────────────
   Suyo, con Windy al lado: «solo pintáis grises» · «lleva con grises 2 días» · «donde hay blancas hay que poner blancas» ·
   «la capa de nubes como Windy la quiero». Y contestado en la pregunta: «Sí, como Windy». En Claro la nube iba oscurecida a
   gris sobre el mapa claro (19-10): todo gris, cerrada o no. Ahora la capa «Nubes» pone en Claro el suelo ocre de Windy y la
   nube blanca, como en Color; la que lleva agua sigue saliendo con el agua del modelo encima. Las demás capas blancas (bajas,
   medias, altas, niebla) siguen en Claro como estaban. */
const NUBES_COMO_WINDY = new Set(['clouds']);
const nubeGrisEnClaro = (L_, base) => base === 'claro' && !NUBES_COMO_WINDY.has(L_?.id);
/* ── EL FONDO CLARO, CLARO DE VERDAD (19-10-2026) ─────────────────────────
   Suyo: «en modo color o claro no hay ninguna diferencia» · «en temperatura o en cualquier capa no había diferencia, solo contra el
   oscuro» · «en color y oscuro déjalo como está». La capa de datos iba casi opaca y tapaba el fondo entero, así que Claro y Color eran
   el mismo mapa. En Claro: el color de la capa más suave (opacidad ×0,65, menos saturado) con el mapa claro visible debajo, la lluvia
   sin suelo negro y las nubes sin suelo ocre y en gris. Probado en su navegador antes de ponerlo. Color y Oscuro, sin tocar. */
/* ── Y EL 24-10-2026, VIVAS EN TODOS LOS FONDOS ─────────────────────────────
   Suyo, con AguaceroWx al lado: «así quiero» · «COLORES VIVOS ETC CADA CAPA». El aclarado ×0,65 de Claro lavaba todas las capas
   que no estaban en SIN_ACLARAR, y encima el relieve de Esri (casi blanco en lo llano) echaba un velo gris. Ahora toda capa de
   modelo va fuerte (≥0,95) y con VIVOS_FUERTES en cualquier fondo; Claro se distingue de Color por el MAPA (mar, nombres, sin
   suelo ocre bajo las nubes), no por lavar el dato. Las nubes siguen en gris en Claro. */
/** La opacidad de la capa de datos para la capa y el fondo que haya: una sola cuenta, para pintar y para el deslizador. */
/* La capa que decide no se aclara en Claro (22-10-2026): con la opacidad ×0,65 su rojo salía salmón y su naranja, crema. */
/* El sombreado del relieve DEBAJO (satélite, Windy, sin capa): el de Esri, como siempre. */
const RELIEVE_DEBAJO = { 'raster-opacity': 0.45, 'raster-saturation': -1, 'raster-contrast': 0.15, 'raster-brightness-max': 1 };
/* ── Y ENCIMA DEL COLOR, OTRO SOMBREADO (24-10-2026, noche) ─────────────────
   Suyo, con T850 de ECMWF delante: «repara eso que se ve mal» · «relieves etc faltan», y AguaceroWx al lado: «así quiero».
   MEDIDO en su pantalla: el orden era bueno (color → relieve → costa) y las 10 teselas de Esri cargadas, pero el sombreado de
   Esri es CASI BLANCO en lo llano y a escala de España casi no tiene sombra: encima del color no marcaba los montes, echaba un
   velo gris parejo que lavaba la capa (al 100 % se veía blanco con cuatro sombras). Encima va ahora el `hillshade` del propio
   MapLibre, calculado de las alturas abiertas de AWS (Terrarium): TRANSPARENTE en lo llano, oscurece solo las laderas a la
   sombra. Probado en su pantalla antes de ponerlo: Pirineos y Cordillera Cantábrica marcados sin tocar el color. */
/* La lluvia (las de suelo negro), NI TOCAR: «la capa de precipitaciones ni tocar, esa me gusta» (suyo, 24-10-2026, 19:45).
   Para ellas sigue el relieve de Esri encima con esta pintura, su VIVOS y su costa azul marino, como estaban. */
const RELIEVE_ENCIMA = { 'raster-opacity': 0.45, 'raster-saturation': -1, 'raster-contrast': 0.3, 'raster-brightness-max': 0.6 };
const DEM_TESELAS = 'tierra://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
/* ── SIN EL FONDO DEL MAR (24-10-2026, visto en pantalla antes de publicar) ─────────────────────────────────────────────
   Esas alturas traen batimetría: el sombreado pintaba las fosas del Cantábrico y del Atlántico como rayas sobre el mar. Antes
   de sombrear, todo lo que está bajo el nivel del mar se pone a 0 m. En Terrarium la altura es R·256 + G + B/256 − 32768, así
   que «bajo el mar» es exactamente R < 128, y 0 m es (128, 0, 0). */
let protocoloTierraPuesto = false;
function demSinMar(d) {
  for (let i = 0; i < d.length; i += 4) if (d[i] < 128) { d[i] = 128; d[i + 1] = 0; d[i + 2] = 0; }
  return d;
}
function ponerProtocoloTierra() {
  if (protocoloTierraPuesto || typeof maplibregl === 'undefined' || !maplibregl.addProtocol) return;
  protocoloTierraPuesto = true;
  maplibregl.addProtocol('tierra', async (params, ac) => {
    const r = await fetch(params.url.replace(/^tierra:\/\//, 'https://'), { signal: ac?.signal });
    if (!r.ok) throw new Error(`relieve ${r.status}`);
    const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(bmp, 0, 0);
    const im = x.getImageData(0, 0, bmp.width, bmp.height);
    demSinMar(im.data);
    x.putImageData(im, 0, 0);
    return { data: await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer() };
  });
}
const SOMBRA_ENCIMA = { 'hillshade-shadow-color': 'rgba(0,0,0,0.55)', 'hillshade-highlight-color': 'rgba(255,255,255,0.08)',
                        'hillshade-accent-color': 'rgba(0,0,0,0.25)',
                        /* Más marcado cuanto más alejado (25-10-2026, «el relieve no se ve» a zoom 4): el modelo de alturas se
                           suaviza al alejar y a 0,6 los montes se perdían. */
                        'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 3, 1, 6, 0.8, 9, 0.6], 'hillshade-illumination-direction': 315 };
/* Las capas de color fuerte, más saturadas: con el relieve encima («todavía pálido, pero vas bien», 24-10, probado en su pantalla). */
const VIVOS_FUERTES = { 'raster-saturation': 0.75, 'raster-contrast': 0.25 };   // todas desde el 24-10-2026 noche; antes la temperatura (24-10: «no se ve nada» al lado de AguaceroWx)   // y el geopotencial (24-10-2026, suyo: «sosa, desaturada, dale vida»)
/* La única letra que el servidor de CARTO sirve tal cual (la de sus propios rótulos). Cualquier otra da 404 y MapLibre tira la
   tesela ENTERA de esa fuente, no solo el texto: así se perdieron las isobaras (ver isobaras()). Toda capa de texto, con esta. */
const LETRA_CARTO = ['Montserrat Medium', 'Open Sans Bold', 'Noto Sans Regular', 'HanWangHeiLight Regular', 'NanumBarunGothic Regular'];
/* Desde qué zoom salen los nombres (ver masNombres): pueblos y aldeas antes que en CARTO, y más ciudades a escala de España. */
const NOMBRES_DESDE = { pueblo: 6.5, aldea: 8.5, rangoCiudad: 10, regiones: 7 };
/* Las escalas copiadas de AguaceroWx van con SUS colores, sin el refuerzo de saturación: con él su gris verdoso del 50 %
   salía lima chillón (visto en pantalla el 24-10-2026 antes de publicar). */
const COPIADAS_TAL_CUAL = new Set(['humedad', 'rocio', 'agua', 'radiacion']);
/* De quién salen las isobaras cuando el modelo de la capa no publica la presión (AROME HD, GFS): el europeo de 9 km. */
const ISO_PRESTADAS = 'ecmwf_ifs';
/* ── UNA CAPA DE COLOR Y OTRA DE LÍNEAS, COMO AGUACEROWX (25-10-2026) ──────────────────────────────────────────────
   Suyo: «me gusta su interfaz» · «sí, hazlo con una capa de color y otra de líneas». Allí se apilan capas sin límite; aquí,
   a propósito, UNA de líneas encima del color: cada capa más es otra rejilla que descodificar, y con ECMWF HRES el mapa ya
   se queda sin memoria al 5.º cambio de capa (medido el 30-08). Las líneas son teselas vectoriales (`contours`) en los
   valores de `intervals`: isobaras cada 4 hPa (los cortes de la escala de presión), isotermas de 850 cada 4 °C y
   geopotencial de 500 cada 60 m, rotulado en decámetros (576, 582…) como en AguaceroWx. */
const LINEAS = {
  iso:  { capa: 'pres',  nombre: 'Isobaras',   corto: 'isobaras',
          titulo: 'Isobaras (presión a nivel del mar, cada 4 hPa) encima de la capa. Juntas = mucho viento; separadas = poco' },
  /* `prestada`: de quién se piden si el modelo de la capa no las publica. MEDIDO el 25-10-2026 en sus latest.json: ECMWF HRES
     (9 km) y ARPEGE solo dan la presión; AROME HD y GFS 13 km, nada de las tres; ECMWF 25 km, ICON, HARMONIE y GFS 25 km, las tres. */
  t850: { capa: 't850',  nombre: 'Isotermas 850', corto: 'isotermas de 850 hPa', prestada: 'ecmwf_ifs025', intervals: [-24, -20, -16, -12, -8, -4, 0, 4, 8, 12, 16, 20, 24, 28, 32],
          rotulo: ['concat', ['to-string', ['get', 'value']], '°'],
          titulo: 'Isotermas de 850 hPa (aire a ~1500 m), cada 4 °C, encima de la capa: dónde entra el aire frío o el africano' },
  z500: { capa: 'gh500', nombre: 'Geopot. 500', corto: 'geopotencial de 500 hPa', prestada: 'ecmwf_ifs025', intervals: Array.from({ length: 21 }, (_, k) => 4980 + 60 * k),
          rotulo: ['to-string', ['round', ['/', ['to-number', ['get', 'value']], 10]]],
          titulo: 'Geopotencial de 500 hPa (decámetros), cada 60 m, encima de la capa: vaguadas (bajo) y dorsales (alto)' },
};
/* Las isobaras encima de otra capa, con menos detalle: la presión es una superficie suave y así no se duplica el trabajo. */
const ISO_ZMAX = 6;
/* El radar observado, con fuerza (23-10-2026, suyo: «algo pálido los colores»): a 0,75 sobre el fondo Claro sus azules no se veían. */
const RADAR_OPACIDAD_MIN = 0.92;
const RADAR_FUERTE = { 'raster-saturation': 0.35, 'raster-contrast': 0.15 };   // y el viento medio (22-10-2026, suyo: «y los colores pálidos»)
function opacidadDeCapa(L_, base, o) {
  if (ESCALAS_BLANCAS.has(L_?.escala)) return Math.max(o, 0.92);
  if (CON_SUELO_NEGRO.has(L_?.escala)) return Math.max(o, 0.95);   // la lluvia, como estaba («ni tocar»)
  return 1;   // opaca del todo en todas, como AguaceroWx: el relieve y la costa van encima (relieveSegunCapa) — 24-10-2026
}
/* Desde qué zoom la costa es la detallada de CARTO; por debajo, Natural Earth
   (ver costaEncima: los cortes de tesela de CARTO salían como rayas). */
const COSTA_DETALLE_DESDE = 7;
const HRES_ZOOM_MIN = 6;
/* ── DE LEJOS TAMBIÉN EL DE 9 km (27-10-2026) ──────────────────────────────────────────────────────────────────────────
   Suyo: «no me va de hora en hora» · «los saltos del slider» · «el de antes». Con ECMWF HRES y el mapa alejado (su vista de
   siempre, zoom 5,2) se pintaba el de 25 km, que solo publica cada 3 h y sin las 24 h de antes: el ▶ saltaba de 3 en 3 con
   «PASO 1 h» marcado y la tira empezaba en su pasada. MEDIDO ese día en la app publicada (Chrome sin ventana, 1280×900): el de
   9 km de lejos va de hora en hora, 0,55-0,6 s por hora, capas de 0,5 a 3,8 s, y SEIS capas seguidas sin quedarse sin memoria
   con España (zoom 5,2) y con Europa (3,6), montón máximo 200 MB. El «15 s y sin memoria al 5.º cambio» del 14-09 (ya con los
   bloques de 256 KB) hoy no sale; el porqué no está medido. Si vuelve el OOM, la red de seguridad sigue puesta (recarga sola y
   a la segunda se pasa a ICON-EU) y esto se vuelve a encender con `true`. */
const HRES_DE_LEJOS_CON_25 = false;
/** La pastilla negra de «⚡ los rayos son MEDIDOS…» dentro del mapa: apagada el 27-10-2026 por orden suya («fuera»). */
const PASTILLA_RAYOS_ENCENDIDA = false;
function hresDeLejos(modelo, zoom) {
  return HRES_DE_LEJOS_CON_25 && modelo === 'ecmwf_ifs' && Number.isFinite(zoom) && zoom < HRES_ZOOM_MIN;
}

/* Rangos de cordura por capa. No es meteorología fina: es cazar que la
   UNIDAD de la tesela haya cambiado por debajo, que ya ha pasado dos
   veces (presión y visibilidad). Fuera de estos márgenes el número no
   puede ser bueno, y más vale decirlo que pintarlo. */
const RANGOS = {
  pres:  [850, 1085, 'hPa'],
  temp:  [-60, 60, '°C'],
  t850: [-60, 45, '°C'],   // a 1500 m nunca se sale de ahí en la Tierra
  dew:   [-60, 45, '°C'],
  rh:    [0, 100, '%'],
  vis:   [0, 100, 'km'],
  niebla: [0, 100, 'km'],   // la misma visibilidad, pintada como Windy (17-10-2026)
  gusts: [0, 400, 'km/h'],
  viento10: [0, 400, 'km/h'],   // el viento medio pasa por la misma conversión m/s → km/h que las ráfagas: si la unidad cambia, que lo cante igual
  snow_depth: [0, 2000, 'cm'],   // 20 m de nieve no existe ni en el Himalaya medido por un modelo: si sale, la unidad ha cambiado
  ola:   [0, 30, 'm'],     // la ola más alta medida en el mundo ronda los 30 m
  fondo: [0, 30, 'm'],
  marviento: [0, 30, 'm'],
  periodo: [0, 30, 's'],
  periodofondo: [0, 30, 's'],
};
/** Devuelve el aviso para la barra de estado, o null si el número es creíble. */
function fueraDeRango(L_, valor) {
  const r = RANGOS[L_?.id];
  if (!r || !Number.isFinite(valor)) return null;
  const [min, max, u] = r;
  if (valor >= min && valor <= max) return null;
  return `OJO: ${L_.name} da ${valor.toFixed(1).replace('.', ',')} ${u}, que es imposible. `
       + `La fuente ha debido de cambiar la unidad: NO te fíes de esta capa hasta revisarla.`;
}
const marcaDe = u => u.match(new RegExp(`${MARCA}=([A-Za-z0-9_]+)`))?.[1] ?? null;

/* ── LA LLUVIA DE UN PASO DE 3 H NO ES «POR HORA» (29-09-2026, 19:10) ─────
   Suyo, con dos capturas de Santiago a las 20:00: «pues entre un europeo y
   el otro hay diferencia de litros» — ECMWF 25 km ponía 15 mm/h y ECMWF
   HRES 6,9. MEDIDO por tres vías que coinciden:
     · la tesela cruda del ECMWF 25 km (paso de 3 h) guarda en el nudo
       43/−8,5 **13,4 mm** (leída con @openmeteo/file-reader);
     · la API, por `/om`, reparte esa misma cantidad en tres horas de 4,5;
     · Windy, con su ECMWF, rotula «0,53 in · Lluvia (3h)» = 13,5 mm.
   O sea que la tesela trae LA SUMA DEL PASO, y el mapa la pintaba y la
   rotulaba como mm/h: ×3 en todo el ECMWF 25 km (49 pasos de 3 h) y en
   la cola de 3 h de GFS (desde las 120 h), ECMWF HRES (90 h) e ICON.
   Lo mismo vale para la nieve (`snowfall_water_equivalent`).

   El arreglo va en TRES sitios, y los tres pasan por aquí:
     · el COLOR: la URL de la tesela lleva la marca «lluvia_x3», y el
       protocolo «om» multiplica los cortes de la escala por 3, así que
       13,4 mm en 3 h se pinta con el color de 4,5 mm/h;
     · los NÚMEROS (ciudades y clic): `porHora()` divide antes de convertir;
     · y se DICE: la barra de estado y el popup lo cuentan. */
const ACUMULADAS = new Set(['precipitation', 'snowfall_water_equivalent', 'rain', 'showers', 'snowfall']);
const esAcumulada = v => ACUMULADAS.has(v);
/** Horas que cubre el paso `t` de la lista de horas del modelo (la
 *  diferencia con el paso anterior; en el primero, con el siguiente).
 *  Sin lista, con una sola hora o con basura devuelve 1: no se divide
 *  por nada raro. */
function horasDelPaso(T, t) {
  if (!Array.isArray(T) || T.length < 2) return 1;
  const i = Math.min(Math.max(Number(t) || 0, 1), T.length - 1);
  const h = (new Date(T[i]).getTime() - new Date(T[i - 1]).getTime()) / 3600e3;
  return Number.isFinite(h) && h >= 1 ? Math.round(h) : 1;
}
/** Un número con `d` decimales y COMA, como el resto de la app (15-10-2026: el
 *  popup ponía «1.0 mm/h» arriba y «1,0 litros» abajo, en la misma ventana).
 *  `toFixed` escribe con punto; los números del mapa pasan todos por aquí. */
const coma = (n, d = 1) => Number(n).toFixed(d).replace('.', ',');

/** Lo que caería en la 1, 3, 6 y 24 horas que SIGUEN a la hora del mapa, sumando
 *  la serie de después de esa hora (cada valor es el agua de la hora que acaba en
 *  él, como lo da Open-Meteo). Cada fila lleva `hasta`, la hora en que acaba. Si
 *  el modelo se termina antes (AROME HD llega a dos días), la fila suma lo que hay
 *  y va `corta`, con su hora final de verdad; con un hueco en medio, `litros: null`
 *  (17-10-2026, suyo: «lo que daría en 1 h, 3 h, 6 h y 24 h, el agua que caería»). */
/** Qué cae en un punto de «Tipo de precipitación» (18-10-2026). `total` es la precipitación por hora (agua) y `nieve` la parte que cae
    como nieve (agua equivalente, mm/h); la lluvia es lo que queda. Desde 0,1 mm/h cuenta (el mismo corte seco del mapa). Sin dato de
    nieve (null) NO se dice «lluvia»: se queda en null, que el popup no afirma nada de qué tipo es. */
function tipoDePrecipitacion(total, nieve, corte = 0.1) {
  if (!Number.isFinite(total)) return null;
  if (!Number.isFinite(nieve)) return null;
  const n = Math.max(0, Math.min(nieve, total)), l = Math.max(0, total - n);
  const hayN = n >= corte, hayL = l >= corte;
  if (!hayN && !hayL) return { tipo: 'nada', nieve: n, lluvia: l };
  return { tipo: hayN && hayL ? 'aguanieve' : hayN ? 'nieve' : 'lluvia', nieve: n, lluvia: l };
}
/** Probabilidad de que caiga más de cada umbral (mm) en las horas pedidas, contando los miembros del ensemble (18-10-2026).
    `hourly` es la respuesta del ensemble: `precipitation` (control) y `precipitation_memberNN`. Un miembro con más de un cuarto de
    horas sin dato no cuenta; con menos de 10 miembros válidos no se dice nada (null), no se inventa una probabilidad. */
function probEnsemble(hourly, umbrales = [10, 30, 50, 100]) {
  if (!hourly) return null;
  const claves = Object.keys(hourly).filter(k => k === 'precipitation' || /^precipitation_member\d+$/.test(k));
  const sumas = claves.map(k => {
    const s = hourly[k]; if (!Array.isArray(s) || !s.length) return null;
    const v = s.filter(Number.isFinite);
    return v.length >= 0.75 * s.length ? v.reduce((a, b) => a + b, 0) : null;
  }).filter(x => x !== null).sort((a, b) => a - b);
  if (sumas.length < 10) return null;
  return { n: sumas.length, mediana: sumas[sumas.length >> 1], min: sumas[0], max: sumas.at(-1),
           probs: umbrales.map(u => [u, Math.round(100 * sumas.filter(x => x >= u).length / sumas.length)]) };
}
/** Modelo del ensemble que se pregunta (51 miembros). */
const ENSEMBLE_MODELO = 'ecmwf_ifs025';
function aguaQueCaeria(despues, iniMs) {
  const s = Array.isArray(despues) ? despues : [];
  const suma = t => t.reduce((a, b) => a + b, 0);
  return [1, 3, 6, 24].map(n => {
    const tramo = s.slice(0, n);
    let k = tramo.findIndex(v => !Number.isFinite(v));
    if (k === -1 && tramo.length === n) return { n, hasta: iniMs + n * 3600e3, litros: suma(tramo), corta: false };
    if (k === -1) k = tramo.length;
    // Sin nada, o con dato DESPUÉS del hueco (es un hueco, no el final del modelo): no se suma.
    if (k === 0 || s.slice(k).some(v => Number.isFinite(v))) return { n, hasta: null, litros: null, corta: false };
    return { n, hasta: iniMs + k * 3600e3, litros: suma(tramo.slice(0, k)), corta: true };
  });
}
/* ── LLUVIA ACUMULADA: HELPERS (16-10-2026) ── */
const ACUM_HORAS = [6, 12, 24, 48, 72];
/** Modelo global al que se recurre si el elegido no cubre TODA la zona (un modelo de área limitada da 400 si un solo punto cae fuera). */
const ACUM_RESPALDO = 'ecmwf_ifs';
/** Viveza de las capas de datos (suyo, 16-10-2026: «están sosos… más saturación… colores fuertes me gustan»). Se aplica a la
    capa entera con las propiedades del propio mapa: no se toca ningún corte ni ningún color de las escalas. Las nubes quedan fuera
    (son blancas: el contraste las apagaría). */
/* Desde el 24-10-2026 solo la usan las capas de lluvia (las demás van con VIVOS_FUERTES), y «un poco» más saturada (suyo,
   22:52, con la precipitación delante: «satura esta capa un poco · los colores · lluvia etc»; antes 0,5 y 0,2). Solo el
   color: su opacidad, su relieve y su costa siguen como estaban. Y más el 27-10-2026 (suyo, con AROME y la lluvia del
   Cantábrico delante: «dale más saturación»): de 0,65 / 0,22 a 0,9 / 0,3; los azules flojos se leían casi grises. */
const VIVOS = { 'raster-saturation': 0.9, 'raster-contrast': 0.3 };
const ACUM_PUNTOS = 150;                      // la cuota de la API es POR MINUTO y cuenta cada punto: con 250 y una petición por cambio de hora saltó el 429 (16-10-2026) y se llevó por delante a la ficha
const mercY = lat => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI / 180) / 2));
const latDeMerc = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
/** Suma de la serie horaria; null si falta más de una cuarta parte de las horas: una suma con huecos sale baja y se lee como calma. */
function sumaAcum(serie, n) {
  if (!Array.isArray(serie) || !serie.length) return null;
  const v = serie.filter(Number.isFinite);
  return v.length >= Math.ceil(n * 0.75) ? v.reduce((a, b) => a + b, 0) : null;
}
/** La suma de las `n` horas que terminan en `finMs` dentro de una serie horaria guardada que empieza en `t0Ms`. Sin red. */
function acumDeSerie(serie, t0Ms, finMs, n) {
  if (!Array.isArray(serie)) return null;
  const i1 = Math.round((finMs - t0Ms) / 3600e3), i0 = i1 - n + 1;
  if (i0 < 0 || i1 >= serie.length) return null;                   // fuera de lo guardado: no se inventa
  return sumaAcum(serie.slice(i0, i1 + 1), n);
}
/** El color de un total (mm) en la escala: continuo entre cortes; null por debajo del primer corte. */
function colorAcum(v, bp, cols) {
  if (!Number.isFinite(v) || v < bp[1]) return null;
  let k = bp.length - 2;
  for (let i = 1; i < bp.length; i++) if (v < bp[i]) { k = i - 1; break; }
  const t = Math.max(0, Math.min(1, (v - bp[k]) / ((bp[k + 1] - bp[k]) || 1)));
  const a = cols[Math.min(k, cols.length - 1)], b = cols[Math.min(k + 1, cols.length - 1)];
  const rgb = [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t));
  /* El alfa de la escala va en 0-1 (hexRGBA); el lienzo lo quiere en 0-255. Sin esto la imagen salía
     con alfa 0 o 1 de 255: invisible, y un mapa en blanco se lee como «no llueve». */
  return [...rgb, Math.round((a[3] + (b[3] - a[3]) * t) * 255)];
}
/** La rejilla suavizada (bilineal) a una imagen PNG en data URL, con los píxeles sin lluvia transparentes. */
function imagenAcum(G, bp, cols, ancho = 320) {
  const alto = Math.max(1, Math.round(ancho * (G.ny - 1) / (G.nx - 1) * 0.75));
  const cv = document.createElement('canvas'); cv.width = ancho; cv.height = alto;
  const ctx = cv.getContext('2d'), im = ctx.createImageData(ancho, alto);
  for (let y = 0; y < alto; y++) for (let x = 0; x < ancho; x++) {
    const fx = x / (ancho - 1) * (G.nx - 1), fy = y / (alto - 1) * (G.ny - 1);
    const i0 = Math.min(G.nx - 2, Math.floor(fx)), j0 = Math.min(G.ny - 2, Math.floor(fy));
    const tx = fx - i0, ty = fy - j0;
    const p = (i, j) => G.val[j * G.nx + i];
    const q = [p(i0, j0), p(i0 + 1, j0), p(i0, j0 + 1), p(i0 + 1, j0 + 1)];
    if (q.some(v => !Number.isFinite(v))) continue;                  // sin dato en la esquina: transparente, no un cero
    const v = (q[0] * (1 - tx) + q[1] * tx) * (1 - ty) + (q[2] * (1 - tx) + q[3] * tx) * ty;
    const c = colorAcum(v, bp, cols);
    if (!c) continue;
    const o = (y * ancho + x) * 4; im.data[o] = c[0]; im.data[o + 1] = c[1]; im.data[o + 2] = c[2]; im.data[o + 3] = c[3];
  }
  ctx.putImageData(im, 0, 0);
  return cv.toDataURL('image/png');
}
/** El valor de la tesela pasado a «por hora» si la variable es una suma. */
const porHora = (v, variable, h) => (esAcumulada(variable) && h > 1 && Number.isFinite(v)) ? v / h : v;
/** La misma escala con los cortes multiplicados por las horas del paso. */
function escalaDelPaso(scale, h) {
  if (!(h > 1) || !Array.isArray(scale?.breakpoints)) return scale;
  return { ...scale, breakpoints: scale.breakpoints.map(b => Math.round(b * h * 1e6) / 1e6) };
}
/** «lluvia_x3» → { nombre: 'lluvia', h: 3 }; «lluvia» → h 1. */
const partirMarca = m => { const x = /^([A-Za-z0-9_]+?)_x(\d+)$/.exec(m || ''); return x ? { nombre: x[1], h: +x[2] } : { nombre: m || null, h: 1 }; };
/* ── Y LAS HORAS DEL MODELO, ORDENADAS (mismo día) ──────────────────────
   HARMONIE publica su latest.json con las horas DESORDENADAS (medido a las
   19:10: 19,18,17,16,15,14,00,23,22,21,20,06,05,…). El mapa las recorre
   por posición, así que «siguiente» iba hacia atrás y el paso salía de
   −1 h o de 10 h. Se ordenan (y se quitan repetidas) nada más leerlas:
   el nombre del fichero .om sale de la hora, no de la posición, así que
   ordenar no cambia qué tesela se pide. */
function ordenarHoras(meta) {
  if (!meta || !Array.isArray(meta.valid_times)) return meta;
  const vistas = new Set();
  meta.valid_times = meta.valid_times
    .filter(t => { const k = new Date(t).getTime(); if (!Number.isFinite(k) || vistas.has(k)) return false; vistas.add(k); return true; })
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  return meta;
}

/* ── NADA POR DEBAJO DE 5 dBZ (17-09-2026, 13:55, portátil) ──────────
   Suyo, con AguaceroWx al lado: «me gusta más su pintada, el nuestro
   parece más irreal» · «se ven más profesional, ¿verdad? a ver si lo
   igualas». Allí el mapa está NEGRO donde no hay eco y el color arranca
   en 5 dBZ, a corte seco. Aquí la escala era continua de 0 a 5 y el
   verde clarito se fundía desde cero: 0,01 mm/h del modelo salía como
   un velo verdoso sobre medio Atlántico, y «Valores» ponía −9 dBZ.

   Es el convenio del radar: por debajo de 5 dBZ no hay eco y no se
   pinta ni se rotula. NO se toca el dato: al pulsar el punto sigue
   saliendo el número exacto, sea −9 o 3. Solo cambia dónde empieza el
   color. Quince tramos, como antes, para que la barra siga cuadrando. */
/* 18-09-2026, 14:15, sus dos capturas de las 17:00 (la nuestra con ECMWF
   25 km y AguaceroWx con GFS): «esos dibujos verdes no me gustan mucho»
   · «formas raras» · «veo rojos también, el nuestro no marca». Lo que
   pintaba medio Atlántico de verde pálido era el tramo de 5 a 10 dBZ:
   0,07-0,15 mm/h de llovizna del modelo global, que un radar de verdad
   apenas ve. El corte sube a 10 dBZ (0,15 mm/h) SOLO en esta capa: en
   Precipitación (mm/h) sigue saliendo todo desde 0,1. Y los rojos:
   nuestra reflectividad sale de la lluvia MEDIA de una hora en una
   celda de 25 km, y eso nunca llega a 50 dBZ; la de AguaceroWx es la
   reflectividad simulada del propio modelo, instantánea. Con AROME HD
   o ICON-D2 (1-2 km) aquí sí se ven naranjas y rojos en las tormentas. */
const DBZ_SIN_ECO = 9.9;
const ESCALA_DBZ = {
  type: 'breakpoint',
  unit: 'dBZ',
  breakpoints: [0, mmDeDbz(DBZ_SIN_ECO), ...DBZ.slice(2).map(mmDeDbz)],   // 15 tramos, como la barra
  colors: DBZ_COLORES.map((c, i) => hexRGBA(c, i <= 1 ? 0 : 1)),
};


/* ── Reflectividad estimada ─────────────────────────────────────────
   Ningún modelo publica reflectividad de radar. Lo que sí se puede es
   convertir la lluvia prevista a dBZ con la relación de Marshall-Palmer,
   que es la que usan los radares meteorológicos:

        Z = 200 · R^1.6        dBZ = 10 · log10(Z)

   Es la misma cuenta que hace cualquier visor que ofrezca "precipitación
   tipo reflectividad". Se etiqueta SIEMPRE como estimada: no es un eco
   de radar medido, es lluvia del modelo traducida a la escala de dBZ.
   Para reflectividad medida de verdad está la capa «Radar observado».  */



/* ── Quitar el fondo del compuesto de AEMET ──────────────────────────
   MEDIDO sobre radw202608212300_3857.png (962x1079, paleta de 9 colores):

     índice 0  blanco             alfa   0   ·  20,1 % de la imagen
     índice 1  gris azulado claro alfa 178   ·  79,8 %   ← el fondo
     índices 2-8  eco de lluvia   alfa 178   ·   0,07 %

   Es decir: cuatro quintas partes del PNG son un fondo semiopaco que
   tapa el mapa, y el eco de verdad son unos pocos píxeles. Tal cual
   viene, la capa parece rota. Aquí se deja ese fondo en transparente y
   se conserva el eco intacto: no se cambia ni un color de la lluvia,
   solo se quita lo que no es dato.                                   */

const FONDO_AEMET = [
  [239, 242, 249],   // el fondo medido
  [255, 255, 255],   // blanco, por si cambian la paleta
];

async function limpiarRadarAemet(url, señal) {
  const r = await fetch(url, { signal: señal });
  if (!r.ok) throw new Error(`AEMET respondió ${r.status}`);
  const blob = await r.blob();
  const img = await createImageBitmap(blob);

  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0);
  img.close?.();

  const d = cx.getImageData(0, 0, c.width, c.height);
  const px = d.data;
  let eco = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    const esFondo = FONDO_AEMET.some(([R, G, B]) =>
      Math.abs(px[i] - R) < 9 && Math.abs(px[i+1] - G) < 9 && Math.abs(px[i+2] - B) < 9);
    if (esFondo) px[i + 3] = 0;
    else { px[i + 3] = 255; eco++; }   // el eco, a plena opacidad: es el dato
  }
  cx.putImageData(d, 0, 0);
  return { url: c.toDataURL('image/png'), eco, total: c.width * c.height };
}


/* ── Radar oficial de AEMET ──────────────────────────────────────────
   AEMET publica el compuesto nacional como imagen PNG ya proyectada en
   Web Mercator, una cada 10 minutos, con estos límites geográficos fijos.
   Se superpone directamente sobre el mapa: es observación real de radar
   español, no una estimación a partir del modelo.

   Fuente: AEMET · https://www.aemet.es                                */

const AEMET_RADAR = {
  base: 'https://www.aemet.es/es/api-eltiempo/radar/imagen-radar/compo/',
  // Esquina suroeste y noreste de la imagen (las publica la propia AEMET)
  bounds: [[-16.08, 27.22], [12.14, 51.30]],
  /** Por dónde se pide la imagen.
   *
   *  aemet.es NO manda cabecera CORS, así que el navegador puede
   *  enseñar la imagen pero no leer sus píxeles. Y hay que leerlos: el
   *  PNG trae un fondo gris azulado al 70 % de opacidad que ocupa el
   *  80 % de la imagen y tapa el mapa entero. Publicada, la app la pide
   *  por su propio intermediario, que sí da permiso.                */
  via(fichero) {
    /* Antes, en localhost/127.0.0.1 se pedía DIRECTO a aemet.es, y como
       aemet.es no manda CORS el navegador no deja leer los píxeles:
       «Radar AEMET no disponible (Failed to fetch)» en la app del Mac
       (127.0.0.1:8767) el 10-09-2026 a las 11:02 y a las 19:05, con el
       servidor de Vercel contestando en 0,2 s. Ahora, siempre que la app
       venga de un servidor (http/https), va por su intermediario:
       en el Mac lo reenvía servir.js a Vercel, en Pages BACKEND es Vercel
       y en Vercel es el propio origen. Directo solo si se abre como
       fichero (file://), que es donde no hay intermediario posible. */
    const conServidor = location.protocol === 'https:' || location.protocol === 'http:';
    return conServidor ? `${typeof BACKEND !== 'undefined' ? BACKEND : location.origin}/radar-aemet?f=${fichero}`
                       : this.base + fichero;
  },

  /** Nombres de los últimos N fotogramas, de más antiguo a más reciente. */
  ficheros(n = 8, saltar = 2) {
    const p = v => String(v).padStart(2, '0');
    const base = Math.floor(Date.now() / 600000) * 600000;
    const out = [];
    // MEDIDO (22 ago 2026, 20:05Z): AEMET publica con unos 20 MINUTOS de
    // retraso, no 10. Los dos fotogramas más recientes daban 404 y el
    // último de la tira salía siempre en blanco. Se saltan los dos.
    // (21-10-2026: ya NO siempre — ver `vigentes()`, que pregunta.)
    for (let i = n - 1 + saltar; i >= saltar; i--) {
      const d = new Date(base - i * 600000);
      const nombre = `radw${d.getUTCFullYear()}${p(d.getUTCMonth()+1)}${p(d.getUTCDate())}`
                   + `${p(d.getUTCHours())}${p(d.getUTCMinutes())}_3857.png`;
      out.push({ t: d.getTime(), nombre, url: this.via(nombre) });
    }
    return out;
  },

  /** LAS ÚLTIMAS QUE EXISTEN DE VERDAD (21-10-2026). Suyo, a las 10:26: el mapa enseñaba AEMET de las 10:00 y a las 10:27 AEMET
   *  ya tenía la de las 10:20 (MEDIDO: 7 min de retraso, no los 20 de agosto). Saltar dos fijos tiraba 20 minutos sin motivo. Se
   *  piden los huecos más nuevos y se quitan los que AEMET aún no tiene; si no responde nadie, se queda la tira de siempre. */
  async vigentes(n = 8, pedir = fetch) {
    const F = this.ficheros(n + 2, 0);
    for (let k = 0; k < 3 && F.length > n; k++) {
      let hay = false;
      try { hay = (await pedir(F[F.length - 1].url, { cache: 'no-store' })).ok; } catch { /* sin red: se decide abajo */ }
      if (hay) break;
      F.pop();
    }
    return F.slice(-n);
  },
};


/* ── Barbas de viento ────────────────────────────────────────────────
   La librería acepta el parámetro `arrows` pero NO dibuja nada: se
   comprobó pidiendo la misma tesela con y sin él y salen idénticas
   byte a byte. Así que las barbas se dibujan aquí, con las componentes
   U y V reales del modelo leídas punto a punto.

   Convención meteorológica estándar, en nudos:
     media barba =  5 kt      barba entera = 10 kt      banderola = 50 kt
   La barba apunta en la dirección DE DONDE VIENE el viento.           */

const KT_POR_MS = 1.943844;

/* ── EL SEGUNDO CIERRE, POR SI ALGUIEN REENCIENDE LAS BARBAS ──────────
   `componentes()` devuelve null y con eso barbas y motas no llegan ni a
   empezar. Pero su código sigue ahí, entero, para el día que las dos
   componentes se traigan de la API de pronóstico. Si alguien lo
   reenciende sin arreglar el origen, esto lo para: **u y v exactamente
   iguales no son un viento, son la misma componente leída dos veces**,
   que es justo lo que devolvía la librería (medido el 21-09-2026; ver la
   nota larga más abajo). Dos números de coma flotante del modelo no caen
   bit a bit iguales por casualidad.

   `ms` es el módulo en metros por segundo y `desde` los grados de DONDE
   VIENE (180 = del sur), que es como se nombra el viento en tierra. */
function vientoDeUV(u, v) {
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  if (u === v) return null;             // la misma componente dos veces
  return { ms: Math.hypot(u, v),
           desde: (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360 };
}

/* ══════════════════════════════════════════════════════════════════════
   LA COMPONENTE NORTE-SUR NO SE PUEDE LEER, Y POR ESO NO HAY BARBAS
   ──────────────────────────────────────────────────────────────────────
   MEDIDO el 21-09-2026 en producción, con ARPEGE pintando «Viento 50 m»,
   en tres puntos (Bermeo, Vitoria, Donostia):

       wind_u_component_50m ... 2,04229   1,005653   2,354973
       wind_v_component_50m ... 2,04229   1,005653   2,354973   ← LA MISMA

   `OMWeatherMapLayer.getValueFromLatLong` devuelve SIEMPRE la componente
   oeste-este cuando se le pide la norte-sur. No es cosa de qué capa esté
   pintando: con Temperatura pintando pasa igual. Y no es que ignore la
   URL: en el mismo punto `temperature_2m` da 17,0 y `wind_gusts_10m` da
   3,3, cada uno el suyo. Es el par u/v: la librería guarda una sola
   entrada por pareja y la segunda devuelve la primera. Lo mismo con las
   olas: pidiendo `wave_direction` devolvía 1,84, que era la ALTURA (de
   ahí el famoso «del norte (2°)», que era 1,8 m redondeado).

   Consecuencia, y hay que decirla entera: **todas las barbas del mapa han
   apuntado siempre del suroeste**. Con u = v, `atan2(-u,-u)` da 225° fijo.
   Se comprobó contando las 33 barbas en pantalla: las 33 con rotate(225).
   Y el número del globito era `hypot(u,u)`, o sea la componente por 1,41,
   que no es el viento. Las motas de viento, por lo mismo, iban todas en
   la misma diagonal.

   Así que fuera: las cuatro capas de componentes, las barbas y las motas.
   La regla de esta app lleva escrita desde el 21-08: **es preferible no
   tener la capa que tenerla mintiendo**, y ya se aplicó el 20-09 al rumbo
   del clic del mar por esta misma causa, sin saber entonces que era ésta.

   Para la fuerza del viento queda **Ráfagas**, que es una variable de
   verdad (se lee bien, medido arriba) y además es SU dato, con sus
   listones. Y la DIRECCIÓN, que es lo que él miraba en las barbas, la da
   ahora el clic, leída de la API de pronóstico, que sí la publica.

   Para que vuelvan las barbas hace falta traer la rejilla entera de la
   API de pronóstico en una sola petición (como ya se hace con sus veinte
   emplazamientos). Eso está sin hacer.

   CORREGIDO EL 26-10-2026, MIDIENDO: lo de arriba describe bien lo que se
   veía, pero el porqué era otro. La librería no confunde u con v: para
   `wind_u_component_*` lee las DOS y guarda VELOCIDAD en `values` y RUMBO
   en `directions`; getValueFromLatLong solo da `values`, así que se leía
   la velocidad dos veces. El rumbo se puede leer de la tesela (ver
   vientoDeTesela) y las motas salen de ahí desde ese día.
   ══════════════════════════════════════════════════════════════════════ */

/* ══════════════════════════════════════════════════════════════════════
   HECHO EL 29-09-2026: EL RUMBO VUELVE, DE LA API DE PRONÓSTICO
   ──────────────────────────────────────────────────────────────────────
   Suyo, con Windy premium delante: «y viento algo de copiar?» · «dale» ·
   «todo lo que sea mejorar adelante, sin preguntar». Windy pinta el
   rumbo (partículas) y la peor racha de un periodo («Acumulación de
   viento»: 37 km/h frente a Bermeo de 20:00 a 08:00). Aquí no se podía
   por la librería (arriba). Ahora las dos cosas salen de la API de
   pronóstico, que SÍ da la dirección, en UNA petición por vista:

     · una rejilla anclada a múltiplos de su paso (la misma vista pide la
       misma URL, así que la caché del CDN y la del navegador sirven), con
       un anillo de margen y tope de 100 puntos;
     · del MISMO modelo que pinta la capa (`MODELO_EN_API`, nombres
       MEDIDOS el 29-09 contra /om: los doce devolvieron 24/24 horas de
       dirección; `ecmwf_ifs`, el europeo de 9 km, ya lo sirve la API);
     · el día entero de la hora mirada y el siguiente: mover la hora no
       vuelve a pedir nada;
     · con CUPO por hora (`VIENTO_CUPO_HORA`): el vigilante de avisos tira
       del mismo cupo de Open-Meteo, y unas flechas no pueden dejarlo sin
       datos. Si se acaba, se dice y se para.

   Las barbas (viento MEDIO a 10 m, en nudos como manda el símbolo) y las
   motas (el mismo viento, vivo) van en la capa de Ráfagas, cuyo color
   sigue siendo la racha. Y el botón «Peor 12 h» cambia las flechas por la
   racha más fuerte de las 12 horas siguientes en cada punto, en km/h, con
   su hora y el color de SUS listones. */
/* Cada cuánto se vuelve a preguntar a EUMETSAT qué imágenes hay (19-10-2026). Publica cada 5-10 min; /satelite no se guarda en copia. */
const SAT_CATALOGO_MS = 5 * 60e3;

const MODELO_EN_API = {
  ecmwf_ifs: 'ecmwf_ifs', ecmwf_ifs025: 'ecmwf_ifs025',
  meteofrance_arome_france_hd: 'meteofrance_arome_france_hd',
  meteofrance_arpege_europe: 'meteofrance_arpege_europe',
  dwd_icon_d2: 'icon_d2', dwd_icon_eu: 'icon_eu', dwd_icon: 'icon_global',
  knmi_harmonie_arome_europe: 'knmi_harmonie_arome_europe',
  ncep_gfs013: 'gfs_global', ncep_gfs025: 'gfs_global',
  // Olas (API marina), para el rumbo de la ola al pulsar.
  dwd_ewam: 'ewam', ecmwf_wam025: 'ecmwf_wam025', ncep_gfswave016: 'ncep_gfswave016',
};
const modeloEnApi = m => MODELO_EN_API[m] ?? null;
/** Peticiones de rejilla de viento por hora y por aparato (ver arriba). */
/* 20, no 12 (22-10-2026). Suyo: «le doy a flechas y movimiento y nada». Una tarde cambiando de modelo, de hora y de zona gastó
   las 12 y se quedó sin flechas ni movimiento. Cada rejilla son ~100 puntos de la API: 20 a la hora son ~2.000 consultas, lejos
   de lo que comparte con el vigilante. */
const VIENTO_CUPO_HORA = 20;
/** Las motas de la tesela, APAGADAS el 26-10-2026 por la noche: en la agenda, en su móvil, «cambiar a otra capa tarda 1
 *  minuto». La librería tiene UN solo lector de ficheros y setToOmFile() tira el que se está leyendo: la lectura de u/v y la
 *  de la capa se pisaban. Hasta arreglarlo (lector propio) las motas van por la API, como antes. */
const MOTAS_TESELA_ENCENDIDAS = false;
/** Lo que dice el pie de las flechas cuando la API falla pero las motas van de la tesela (26-10-2026). */
const MOTAS_DE_TESELA = ' Las motas sí se mueven: salen de la tesela del modelo, no de la API.';
/** Horas de la «peor racha»: las mismas 12 que enseña Windy por defecto. */
const RACHA_VENTANA_H = 12;

/** u, v (m/s) de un viento dado por su fuerza (m/s) y de DÓNDE viene (°).
 *  La inversa exacta de `vientoDeUV`. */
function uvDeViento(ms, desde) {
  if (!Number.isFinite(ms) || !Number.isFinite(desde)) return null;
  const r = desde * Math.PI / 180;
  return { u: -ms * Math.sin(r), v: -ms * Math.cos(r) };
}

/** Rejilla de puntos para pedir el viento de lo que se ve: anclada a
 *  múltiplos de su paso, con un anillo de margen, un punto cada ~110 px
 *  como mínimo y nunca más de `tope`. `caja` en grados (sur, norte,
 *  oeste, este); el zoom es el de MapLibre (teselas de 512). */
function rejillaViento(caja, zoom, { minPx = 110, tope = 100 } = {}) {
  if (!caja || ![caja.sur, caja.norte, caja.oeste, caja.este, zoom].every(Number.isFinite)) return null;
  const sur = Math.max(-80, caja.sur), norte = Math.min(80, caja.norte);
  const pxPorGrado = 512 * 2 ** zoom / 360;
  const PASOS = [0.0625, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16];
  let k = PASOS.findIndex(p => p * pxPorGrado >= minPx);
  if (k < 0) k = PASOS.length - 1;
  for (; k < PASOS.length; k++) {
    const p = PASOS[k];
    const lon0 = (Math.floor(caja.oeste / p) - 1) * p, lon1 = (Math.ceil(caja.este / p) + 1) * p;
    const lat0 = (Math.floor(sur / p) - 1) * p, lat1 = (Math.ceil(norte / p) + 1) * p;
    const nx = Math.round((lon1 - lon0) / p) + 1, ny = Math.round((lat1 - lat0) / p) + 1;
    if (nx * ny > tope && k < PASOS.length - 1) continue;
    const puntos = [];
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) puntos.push({ lat: +(lat0 + j * p).toFixed(4), lon: +(lon0 + i * p).toFixed(4) });
    return { paso: p, nx, ny, lat0, lon0, puntos };
  }
  return null;
}

/** u, v interpolados (bilineal) en un punto de la rejilla. Si cae fuera
 *  o falta una esquina, null: no se inventa viento donde no lo hay. */
function uvEnRejilla(G, U, V, lat, lon) {
  if (!G || !U || !V) return null;
  const fi = (lon - G.lon0) / G.paso, fj = (lat - G.lat0) / G.paso;
  const i = Math.floor(fi), j = Math.floor(fj);
  if (!(i >= 0 && j >= 0 && i < G.nx - 1 && j < G.ny - 1)) return null;
  const a = fi - i, b = fj - j, k = j * G.nx + i;
  const q = [k, k + 1, k + G.nx, k + G.nx + 1];
  if (q.some(x => Number.isNaN(U[x]) || Number.isNaN(V[x]))) return null;
  const mezcla = A => (A[q[0]] * (1 - a) + A[q[1]] * a) * (1 - b) + (A[q[2]] * (1 - a) + A[q[3]] * a) * b;
  return { u: mezcla(U), v: mezcla(V) };
}

/* ── EL VIENTO DE LA TESELA, ENTERO Y GRATIS (26-10-2026) ───────────────────────────────────────────────────────────
   Suyo, con su captura de Windy (ECMWF, 3-nov 21:00): las borrascas dando vueltas a escala de Europa. Con la rejilla de la
   API (≤100 puntos, cada uno gasta cupo) los puntos quedan a cientos de km y no dibujan remolinos.
   EL FALLO DEL 21-09 NO ERA DE LA TESELA, ERA DE LECTURA. MEDIDO el 26-10 en el navegador: para `wind_u_component_*` la
   librería lee u Y v juntos y guarda `values` = VELOCIDAD y `directions` = RUMBO (de dónde viene). getValueFromLatLong solo
   devuelve `values`: por eso u y v salían iguales —las dos eran la velocidad— y todas las barbas apuntaban del 225°.
   Leyendo `directions` del estado de la librería, contra la API por /om, mismo modelo y hora:
     ECMWF 9 km · Bermeo 125°/127° 12,5/11,2 km/h · Atlántico 50N 20W 284°/283° 64/65 · 55N 15W 235°/236° · Med. 199°/199°
     AROME HD   · Bermeo, Bilbao y Oiz idénticos (0°, 0 km/h) · Golfo 45N 4W 114°/115°
     ICON-EU    · Atlántico y Mediterráneo idénticos · costa 4-9° (interpolado frente al nudo)
   Se lee SOLO la zona que se ve (`caja`, con resolveRequest propio: las demás capas siguen como estaban) y con
   'arrayBuffer' sin flechas la librería no dibuja nada. La velocidad se interpola (lineal); el rumbo se toma del nudo más
   cercano, que interpolar ángulos rompe en el 0/360. Lo que no tiene dato sale NaN: ahí la mota renace en otro sitio. */
/** u, v (m/s) del viento a 10 m en cada punto de `puntos` ([{lat, lon}]), leídos de la tesela .om (sin API ni Vercel).
 *  `urlU`: la om:// de wind_u_component_10m sin marcas propias · `caja`: [oeste, sur, este, norte] que se lee ·
 *  `ajustes`: los del protocolo · `pedir`: por dónde se pide (la cola de teselas). Devuelve { U, V, n } o { error }. */
async function vientoDeTesela(urlU, caja, puntos, ajustes, pedir = f => f()) {
  const P = typeof OMWeatherMapLayer === 'undefined' ? null : OMWeatherMapLayer;
  const m = /^om:\/\/([^?]+)\?(?:.*&)?variable=wind_u_component_10m(?:&|$)/.exec(urlU || '');
  if (!P || !m || !Array.isArray(caja) || caja.length !== 4 || !caja.every(Number.isFinite) || !Array.isArray(puntos))
    return { error: 'sin tesela de viento' };
  const base = m[1], dominio = /\/([^/]+)\/\d{4}\/\d{2}\/\d{2}\/\d{4}Z\/[^/]+\.om$/.exec(base)?.[1];
  const domain = (P.domainOptions || []).find(d => d.value === dominio);
  if (!domain) return { error: `la librería no conoce el modelo ${dominio}` };
  const A = ajustes || P.defaultOmProtocolSettings, inst = P.getProtocolInstance(A), clave = `${base}?variable=wind_u_component_10m`;
  /* Lo leído se guarda (el último): mover el mapa dentro de la misma caja no vuelve a leer. */
  const cubre = C => !!C && C.clave === clave && C.caja[0] <= caja[0] && C.caja[1] <= caja[1] && C.caja[2] >= caja[2] && C.caja[3] >= caja[3];
  let d = cubre(vientoDeTesela.leido) ? vientoDeTesela.leido.datos : null;
  if (!d) {
    const conZona = { ...A, resolveRequest: () => ({ dataOptions: { domain, variable: 'wind_u_component_10m', bounds: caja },
      renderOptions: { drawArrows: false, drawContours: false, drawGrid: false } }) };
    const lon = (caja[0] + caja[2]) / 2, lat = Math.max(-80, Math.min(80, (caja[1] + caja[3]) / 2)), r = lat * Math.PI / 180;
    const x = Math.min(3, Math.max(0, Math.floor((lon + 180) / 90))), y = Math.min(3, Math.max(0, Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) * 2)));
    try { await pedir(() => P.omProtocol({ url: `${urlU}/2/${x}/${y}`, type: 'arrayBuffer' }, new AbortController(), conZona)); }
    catch (e) { return { error: `la tesela del viento no ha llegado (${String(e?.message || e).slice(0, 80)})` }; }
    const st = inst.stateByKey.get(clave);
    /* Dos lecturas a la vez del mismo fichero: la librería las junta en una, y la que acaba primero saca el estado de la
       librería; la otra usa lo que aquella dejó guardado en vez de darse por fallida. */
    d = st?.data?.values && st.data.directions ? st : cubre(vientoDeTesela.leido) ? vientoDeTesela.leido.datos : null;
    /* Fuera del mapa de estados de la librería en cuanto se tiene: así no echa de él a las capas que se están pintando. */
    if (st && st.dataOptions?.bounds === caja) inst.stateByKey.delete(clave);
    if (!d) return { error: 'la tesela del viento no trae el rumbo' };
    if (d === st) vientoDeTesela.leido = { clave, caja, datos: d };
  }
  const kV = `${base}?variable=viento_velocidad`, kR = `${base}?variable=viento_rumbo`;
  inst.stateByKey.set(kV, { ...d, data: { values: d.data.values }, lastAccess: Date.now() });
  inst.stateByKey.set(kR, { ...d, data: { values: d.data.directions }, lastAccess: Date.now() });
  const n = puntos.length, U = new Float32Array(n).fill(NaN), V = new Float32Array(n).fill(NaN);
  try {
    const leer = async (k, interp, q) => (await P.getValueFromLatLong(q.lat, q.lon, `om://${base}?variable=${k}&interpolation=${interp}`))?.value;
    await Promise.all(puntos.map(async (pt, i) => {
      try {
        const [ms, desde] = await Promise.all([leer('viento_velocidad', 'linear', pt), leer('viento_rumbo', 'nearest', pt)]);
        if (Number.isFinite(ms) && Number.isFinite(desde)) { const r = desde * Math.PI / 180; U[i] = -ms * Math.sin(r); V[i] = -ms * Math.cos(r); }
      } catch { /* sin dato en ese punto: NaN */ }
    }));
  } finally { inst.stateByKey.delete(kV); inst.stateByKey.delete(kR); }
  return { U, V, n: d.data.values.length };
}

/** La racha más fuerte de las `horas` siguientes a t0. La racha de cada
 *  hora es la de la hora ANTERIOR, así que la de t0 no entra y la de
 *  t0 + horas sí. Devuelve { v, t, n } —n = cuántas horas ha podido
 *  mirar, que si el modelo se acaba antes hay que decirlo— o null. */
function rachaMaxVentana(T, serie, t0, horas) {
  if (!Array.isArray(T) || !Array.isArray(serie) || !Number.isFinite(t0)) return null;
  const t1 = t0 + horas * 3600e3;
  let mejor = null, n = 0;
  for (let i = 0; i < T.length; i++) {
    if (!(T[i] > t0 && T[i] <= t1)) continue;
    const v = serie[i];
    if (!Number.isFinite(v)) continue;
    n++;
    if (!mejor || v > mejor.v) mejor = { v, t: T[i] };
  }
  return mejor ? { ...mejor, n } : null;
}



/** ¿Es un valor real o la marca de "sin dato" del modelo?
 *
 *  Algunas variables (tope y base de nube convectiva) traen −500 cuando
 *  NO hay nube convectiva. Mostrar −500 m como si fuera una altura sería
 *  inventarse un dato: aquí se descarta y se dice que no hay. */
const valorReal = (v, L_) => {
  if (v === null || v === undefined || Number.isNaN(v)) return false;
  if (L_?.minValido !== undefined && v < L_.minValido) return false;
  if (v <= -400) return false;          // centinela habitual
  return true;
};

/** Dibuja una barba para una velocidad dada en nudos. */
function svgBarba(kt, gradosDesde) {
  const L = 30;                       // largo del asta
  const x = 22, y0 = 22 - L / 2, y1 = 22 + L / 2;
  let e = [`<line x1="${x}" y1="${y0}" x2="${x}" y2="${y1}"/>`];

  if (kt < 3) {                       // calma: circulito
    return `<g stroke="#111" stroke-width="1.6" fill="none">
      <circle cx="${x}" cy="22" r="4"/></g>`;
  }

  let resto = Math.round(kt / 5) * 5; // se redondea a 5 kt, como en los mapas
  let pos = y0;                       // las plumas van en el extremo superior
  const paso = 4.4;

  const banderolas = Math.floor(resto / 50); resto -= banderolas * 50;
  const enteras   = Math.floor(resto / 10); resto -= enteras * 10;
  const medias    = resto >= 5 ? 1 : 0;

  for (let i = 0; i < banderolas; i++) {
    e.push(`<polygon points="${x},${pos} ${x},${pos+7} ${x+11},${pos+3.5}" fill="#111"/>`);
    pos += 9;
  }
  for (let i = 0; i < enteras; i++) {
    e.push(`<line x1="${x}" y1="${pos}" x2="${x+11}" y2="${pos-4}"/>`);
    pos += paso;
  }
  if (medias) {
    e.push(`<line x1="${x}" y1="${pos}" x2="${x+6}" y2="${pos-2.4}"/>`);
  }
  return `<g stroke="#111" stroke-width="1.7" stroke-linecap="round" fill="none"
           transform="rotate(${gradosDesde} ${x} 22)">${e.join('')}</g>`;
}

/* ── Control de peticiones de teselas ────────────────────────────────
   MEDIDO (21 ago 2026): a zoom amplio MapLibre pide cientos de teselas a
   la vez. Cada una abre un fichero .om de unos 42 MB, así que salen
   cientos de peticiones simultáneas y el servidor responde 429 (Too Many
   Requests). MapLibre deja esas teselas EN BLANCO y no dice nada.

   Consecuencia real, comprobada contra AguaceroWx y ECMWF: la borrasca
   del Atlántico (4,6 mm/h medidos en la propia tesela) NO se pintaba.
   En pantalla, "el servidor no me lo ha servido" se veía igual que
   "aquí no llueve". Para decidir si alguien sube a una torre eso no
   puede pasar.

   Por eso: se limita cuántas van a la vez, se reintenta con espera
   creciente, y lo que aun así falle SE AVISA en pantalla.            */
/* ── CUÁNTAS TESELAS A LA VEZ, SEGÚN EL APARATO (14-09-2026) ─────────
   Tres en un ordenador con memoria (≥ 8 GB declarados y sin pinta de
   móvil); dos en el móvil y en todo lo que no diga cuánta memoria tiene
   (Safari no lo dice nunca: en Safari son dos, que es lo prudente).
   El OOM del 23-08 fue con cuatro; el del 25-08, en el Mac con tres Y
   ECMWF HRES, que ahora va topado a dos por `topeAhora()` aunque el
   aparato aguante tres. El castigo por falta de memoria
   (`avisoSinMemoria`) sigue mandando por encima de esto.              */
/* ── BLOQUES DE 256 KB EN LA CACHÉ DE LA LIBRERÍA (14-09-2026) ───────
   La librería lee cada .om por bloques y CADA BLOQUE es una petición de
   ~280 ms por el intermediario. MEDIDO en producción, una tesela z5 de
   ICON-EU por variable (tiempo · peticiones · kB), con bloques de
   64 KB → 256 KB → 1 MB:
     ráfagas        3,0 s · 11 · 643  →  1,0 s · 3 · 513  →  0,9 s · 2 · 1025
     viento u       3,4 s · 13 · 772  →  1,3 s · 4 · 769  →  0,9 s · 2 · 1025
     CAPE           1,7 s ·  6 · 322  →  0,7 s · 2 · 257  →  0,3 s · 1 · —
     precipitación  1,0 s ·  4 · 193  →  0,6 s · 2 · 257  →  0,7 s · 2 · 1025
     abrir la hora  3,1 s · 10 · 579  →  2,4 s · 5 · 1025 →  1,7 s · 3 · 2049
   Con 64 KB la racha de una tesela son once viajes seguidos; con 256 KB
   son tres y los mismos bytes. 1 MB ya no gana tiempo y dobla los bytes
   (y en el móvil los bytes cuestan). Se queda en 256 KB × 128 bloques
   = 32 MB (antes 64 KB × 128 = 8 MB). Es la causa de raíz de «tarda 15 s
   en abrir cualquier capa»: no era la cola, eran los viajes.          */
const BLOQUE_OM = 256 * 1024, BLOQUES_OM = 128;

/* ── LOS MODELOS LIGEROS, DE SEIS EN SEIS (11-10-2026) ──────────────
   Suyo, con GFS 25 km y la T850 avanzando días: «12 segundos» · «tarda
   muuuuucho» · «intolerable». MEDIDO desde su iMac, 8 trozos de 256 KB del
   fichero del domingo 18 (112 MB): de 2 en 2, 5,0 s; de 8 en 8, 1,4 s. El
   mapa no espera a los bytes, espera a las vueltas (0,6-0,7 s cada una).
   El 2 nació del susto de memoria de ECMWF HRES (6,6 millones de puntos);
   GFS 25 km, ECMWF 25 km, ICON-EU o AROME tienen entre 1 y 3 millones y
   nunca han faltado. HRES sigue a 2 en `topeAhora()`. Si hubo un corte de
   memoria en las últimas 24 h, no se sube: manda la marcha atrás. */
function teselasLigeras(nav = globalThis.navigator) {
  try {
    const movil = /Mobi|Android|iPhone|iPad/i.test(String(nav?.userAgent || ''));
    return (!movil && Number(nav?.deviceMemory) >= 8) ? 6 : 3;
  } catch { return 3; }
}

function teselasPorDefecto(nav = globalThis.navigator) {
  try {
    const movil = /Mobi|Android|iPhone|iPad/i.test(String(nav?.userAgent || ''));
    return (!movil && Number(nav?.deviceMemory) >= 8) ? 3 : 2;
  } catch { return 2; }
}

/** La tesela de un punto y sus ocho vecinas a un zoom: lo que el mapa
 *  enseña al abrirse (zoom 5,2 en un móvil son ~2×3 teselas de 256 px).
 *  La del sitio va primero: si se aborta a medias, lo importante ya está. */
function tilesAlrededor(lat, lon, z) {
  const n = 2 ** z;
  const cx = Math.floor((lon + 180) / 360 * n);
  const cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  const out = [[cx, cy]];
  for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = cx + dx, y = cy + dy;
    if (x >= 0 && x < n && y >= 0 && y < n) out.push([x, y]);
  }
  return out;
}

/* Capitales de provincia y ciudades de referencia para los valores del
   mapa (ver valores()). Coordenadas redondeadas a dos decimales, sobran. */
const CIUDADES_VALORES = [
  { nom:'Bermeo', lat:43.42, lng:-2.72 }, { nom:'Bilbao', lat:43.26, lng:-2.93 }, { nom:'Donostia', lat:43.32, lng:-1.98 },
  { nom:'Vitoria', lat:42.85, lng:-2.67 }, { nom:'Santander', lat:43.46, lng:-3.80 }, { nom:'Oviedo', lat:43.36, lng:-5.85 },
  { nom:'Gijón', lat:43.54, lng:-5.66 }, { nom:'A Coruña', lat:43.37, lng:-8.40 }, { nom:'Lugo', lat:43.01, lng:-7.56 },
  { nom:'Ourense', lat:42.34, lng:-7.86 }, { nom:'Pontevedra', lat:42.43, lng:-8.64 }, { nom:'Vigo', lat:42.24, lng:-8.72 },
  { nom:'León', lat:42.60, lng:-5.57 }, { nom:'Burgos', lat:42.34, lng:-3.70 }, { nom:'Logroño', lat:42.47, lng:-2.45 },
  { nom:'Pamplona', lat:42.82, lng:-1.64 }, { nom:'Huesca', lat:42.14, lng:-0.41 }, { nom:'Zaragoza', lat:41.65, lng:-0.88 },
  { nom:'Lleida', lat:41.62, lng:0.63 }, { nom:'Girona', lat:41.98, lng:2.82 }, { nom:'Barcelona', lat:41.39, lng:2.17 },
  { nom:'Tarragona', lat:41.12, lng:1.25 }, { nom:'Soria', lat:41.77, lng:-2.47 }, { nom:'Palencia', lat:42.01, lng:-4.53 },
  { nom:'Valladolid', lat:41.65, lng:-4.72 }, { nom:'Zamora', lat:41.50, lng:-5.75 }, { nom:'Salamanca', lat:40.97, lng:-5.66 },
  { nom:'Segovia', lat:40.95, lng:-4.12 }, { nom:'Ávila', lat:40.66, lng:-4.70 }, { nom:'Madrid', lat:40.42, lng:-3.70 },
  { nom:'Guadalajara', lat:40.63, lng:-3.17 }, { nom:'Teruel', lat:40.34, lng:-1.11 }, { nom:'Castellón', lat:39.99, lng:-0.04 },
  { nom:'Valencia', lat:39.47, lng:-0.38 }, { nom:'Cuenca', lat:40.07, lng:-2.13 }, { nom:'Toledo', lat:39.86, lng:-4.02 },
  { nom:'Cáceres', lat:39.47, lng:-6.37 }, { nom:'Badajoz', lat:38.88, lng:-6.97 }, { nom:'Ciudad Real', lat:38.99, lng:-3.93 },
  { nom:'Albacete', lat:38.99, lng:-1.86 }, { nom:'Alicante', lat:38.35, lng:-0.48 }, { nom:'Murcia', lat:37.98, lng:-1.13 },
  { nom:'Almería', lat:36.83, lng:-2.46 }, { nom:'Granada', lat:37.18, lng:-3.60 }, { nom:'Jaén', lat:37.77, lng:-3.79 },
  { nom:'Córdoba', lat:37.89, lng:-4.78 }, { nom:'Sevilla', lat:37.39, lng:-5.99 }, { nom:'Huelva', lat:37.26, lng:-6.94 },
  { nom:'Cádiz', lat:36.53, lng:-6.29 }, { nom:'Málaga', lat:36.72, lng:-4.42 }, { nom:'Palma', lat:39.57, lng:2.65 },
  { nom:'Lisboa', lat:38.72, lng:-9.14 }, { nom:'Oporto', lat:41.15, lng:-8.61 }, { nom:'Coímbra', lat:40.21, lng:-8.43 },
  { nom:'Braga', lat:41.55, lng:-8.42 }, { nom:'Faro', lat:37.02, lng:-7.93 }, { nom:'Burdeos', lat:44.84, lng:-0.58 },
  { nom:'Biarritz', lat:43.48, lng:-1.56 }, { nom:'Pau', lat:43.30, lng:-0.37 }, { nom:'Toulouse', lat:43.60, lng:1.44 },
  { nom:'Montpellier', lat:43.61, lng:3.88 }, { nom:'Marsella', lat:43.30, lng:5.37 }, { nom:'Lyon', lat:45.76, lng:4.84 },
  { nom:'Nantes', lat:47.22, lng:-1.55 }, { nom:'Andorra', lat:42.51, lng:1.52 }, { nom:'Calpe', lat:38.64, lng:0.04 },
];

const Peticiones = {
  /* CUÁNTAS TESELAS SE DESCODIFICAN A LA VEZ.
     Es lo que marca si el mapa va fluido o a tirones, y también lo que
     puede dejarlo en blanco. Historia medida:

     · 23-08-2026: con 4 a la vez el WebAssembly reventaba con
       Aborted(OOM) encadenando capas, y a partir de ahí el mapa NO
       volvía a pintar NI UNA tesela. Se bajó a 2.
     · Pero bajar de 4 a 2 NO arregló el OOM por sí solo (7 abortos
       igual). La causa real era otra: la librería guardaba los bloques
       descomprimidos y nadie los vaciaba. Eso se arregló con
       `clearBlockCache()` al cambiar de capa o de modelo.

     O sea que el 2 era una precaución tomada contra la causa equivocada,
     y desde entonces se está pagando en lentitud sin necesidad. ECMWF
     HRES tarda ~40 s en pintar el punto de rocío (medido el 24-08-2026),
     y de esa espera buena parte es la cola de dos en dos.

     Se sube a 3. Pero NO a ciegas: si alguna vez vuelve a faltar
     memoria, `avisoSinMemoria()` baja este número y lo recuerda, así que
     el que lo sufra una vez no lo vuelve a sufrir. Rápido por defecto,
     prudente en cuanto haya un motivo real.

     Aitor decide con esto si manda gente a una torre: más vale un mapa
     un poco más lento que un mapa en blanco. Por eso la marcha atrás es
     automática y permanente, no un ajuste que haya que tocar.        */
  max: (() => {
    try {
      const g = +localStorage.getItem('torre.teselasALaVez');
      if (g >= 1 && g <= 4) {
        /* ── EL CASTIGO CADUCA ──────────────────────────────────────
           Cazado el 31-08-2026: sus OOM del sábado le dejaron esto en 1
           PARA SIEMPRE, y con 1 cada capa carga los cuadros de uno en
           uno — 48 segundos mirando un mapa vacío, «tomo un café para
           esperar, poco profesional». Un castigo sin caducidad convierte
           un mal día en una app lenta de por vida.

           Ahora: si el último corte de memoria fue hace más de 24 h, se
           recupera UN punto por arranque, con techo en lo que le toca al
           aparato (`teselasPorDefecto()`: 3 en un Mac con memoria, 2 en
           el móvil). El 3 del 25-08 tumbó el Mac con ECMWF HRES; HRES va
           ahora topado a 2 en `topeAhora()`, así que sí se vuelve. */
        const cuando = +localStorage.getItem('torre.oomCuando') || 0;
        /* ── Y EL CASTIGO DEL 30-08 SE LEVANTA YA, UNA VEZ ────────────
           Su pregunta del 31-08: «hace 1 semana los mapas iban de cine,
           ¿por qué ahora como una patata?». Respuesta con fecha: el
           sábado el OOM de ECMWF HRES lo dejó en 1 PARA SIEMPRE. La
           causa ya no existe —el mapa arranca en ICON-EU y se cambia
           solo si HRES lo tumba—, así que esperarse 24 h a recuperar
           era castigarle un día más por un problema ya resuelto. Se
           sube a 2 una única vez; si volviera a faltar memoria, la
           marcha atrás sigue ahí y vuelve a bajar. */
        if (g === 1 && !localStorage.getItem('torre.castigoLevantado')) {
          localStorage.setItem('torre.castigoLevantado', '1');
          localStorage.setItem('torre.teselasALaVez', '2');
          return 2;
        }
        if (g < teselasPorDefecto() && Date.now() - cuando > 24 * 3600e3) {
          const mas = g + 1;
          localStorage.setItem('torre.teselasALaVez', String(mas));
          return mas;
        }
        return g;
      }
    } catch { /* sin localStorage: el valor de siempre */ }
    // PROBADO EN SU MÁQUINA el 25-08-2026 y REVERTIDO: se subió a 3
    // razonando que el OOM no era culpa de la concurrencia (el 23-08
    // bajar de 4 a 2 no lo había arreglado). A los dos minutos de
    // publicarlo, con punto de rocío y ECMWF HRES, su mapa se quedó sin
    // memoria y se recargó solo. O sea que la concurrencia SÍ influye,
    // aunque no fuera la causa única. Vuelve a 2.
    //
    // Lo que SÍ se queda es la marcha atrás automática de abajo: aquel
    // día hizo su trabajo —detectó, bajó el número, recargó sola y se lo
    // dijo dejándolo en la misma capa y la misma hora—. Sin ella se
    // habría quedado con el mapa muerto y sin enterarse.
    //
    // Si alguien vuelve a intentar subirlo: hay que medirlo EN SU
    // MÁQUINA con el mapa a la vista, no razonarlo. Desde un panel
    // oculto no se piden teselas y la prueba no mide nada.
    //
    // 14-09-2026: subido a 3 SOLO en un ordenador con memoria y con HRES
    // topado a 2 (`topeAhora()`); el móvil sigue en 2. Lo decidió Aitor
    // tras medir el 0924: «lo prudente después del desbordamiento del
    // 23 de agosto».
    return teselasPorDefecto();
  })(),
  enCurso: 0,
  espera: [],
  fallos: 0,
  servidas: 0,
  onCambio: null,

  /** El tope que rige AHORA: el de siempre, salvo con ECMWF HRES, que se
   *  queda en dos aunque el aparato aguante tres (OOM del 25-08-2026). */
  topeAhora(modelo = (typeof Maps !== 'undefined' ? Maps.model : null)) {
    if (modelo === 'ecmwf_ifs') return Math.min(this.max, 2);
    let oomReciente = false;
    try { oomReciente = Date.now() - (+localStorage.getItem('torre.oomCuando') || 0) < 24 * 3600e3; } catch { /* sin almacén: no hubo corte */ }
    return oomReciente ? this.max : Math.max(this.max, teselasLigeras());   // ligeros de 6 en 6 (11-10-2026)
  },
  turno() {
    if (this.enCurso < this.topeAhora()) { this.enCurso++; return Promise.resolve(); }
    return new Promise(r => this.espera.push(r));
  },
  libera() {
    const siguiente = this.espera.shift();
    if (siguiente) siguiente();      // le cede el hueco; enCurso no baja
    else this.enCurso--;
  },

  /** Ejecuta fn con reintentos. No reintenta si se ha abortado a
   *  propósito (cambio de hora o de capa): eso no es un fallo.
   *  `cuenta: false` es para lo que se pide en segundo plano (el
   *  calentador de capas clave): si no entra, no es «un trozo del mapa
   *  sin cargar», porque no se ve; al pulsar esa capa se pide de verdad
   *  y entonces sí cuenta (14-09-2026). */
  async conReintento(fn, ac, intentos = 3, cuenta = true) {
    await this.turno();
    try {
      for (let i = 0; i < intentos; i++) {
        if (ac?.signal?.aborted) throw new Error('abortada');
        try {
          const r = await fn();
          this.servidas++;
          return r;
        } catch (e) {
          if (ac?.signal?.aborted) throw e;            // abortada: no cuenta
          // Abortada por la propia librería (sin `ac` nuestro, al cambiar de
          // capa o de hora): tampoco cuenta ni se reintenta (14-09-2026).
          if (e?.name === 'AbortError' || /abort/i.test(String(e?.message || ''))) throw e;
          if (i === intentos - 1) {
            /* El porqué del último trozo que no llegó, para decirlo en el cartel (19-10-2026: «26 trozos del mapa…» en su Mac y aquí no
               se reproducía; sin el motivo no hay por dónde empezar). */
            this.ultimoFallo = String(e?.message || e).slice(0, 90);
            if (cuenta) {
              this.fallos++;
              this.onCambio?.(this.fallos, this.servidas);
            }
            throw e;
          }
          await new Promise(r => setTimeout(r, 500 * (i + 1) * (i + 1)));
        }
      }
    } finally { this.libera(); }
  },

  reset() { this.fallos = 0; this.servidas = 0; this.onCambio?.(0, 0); },
};



/* ── Escalas propias ─────────────────────────────────────────────────
   Se construyen cuando la librería ya está cargada, porque dos de ellas
   parten de la escala oficial.

   Por qué hacen falta (COMPROBADO en Bermeo, 21 ago 2026):

   · Presión — la tesela trae 101.895 (pascales) y la escala oficial va de
     940 a 1060 (hPa). Todo se salía de rango y la capa quedaba de un color
     plano, sin informar de nada.
   · Visibilidad — la librería le asigna la escala del geopotencial,
     4.600-6.000, y encima etiquetada en W/m². El valor real era 39.792 m.
     Mismo problema: color plano y unidad falsa.

   En ambos casos el mapa pintaba algo. Ese es justo el peligro: no daba
   error, daba un color equivocado.                                    */
let _escalas = null, _escalasCon = '';
function escalasPropias() {
  /* ARRIBA DEL TODO (19-10-2026): «Espesor de nieve» la usa unas 200 líneas antes de donde estaba declarada, y un `const` no se puede
     usar antes de su línea: «Cannot access 'corteSeco' before initialization» y el mapa entero sin escalas. Lo vio él en pantalla. */
  const corteSeco = (bp, cols) => ({
    breakpoints: [bp[0], bp[1] - 1e-3, ...bp.slice(1)],
    colors: [cols[0], cols[0], ...cols.slice(1)],
  });
  /* La escala de racha lleva SUS listones dentro, así que si cambia de
     perfil hay que rehacerla: guardada a secas, el mapa se quedaba con
     los cortes del perfil anterior hasta recargar (26-09-2026). */
  const sello = (typeof listonRafaga === 'function'
    && (l => `${l.warn}/${l.no}`)(listonRafaga())) || '';
  if (_escalas && _escalasCon === sello) return _escalas;
  _escalasCon = sello;

  // Presión. OJO A LA UNIDAD, que ha cambiado por debajo:
  //
  //   · 21-08-2026: la tesela traía 101.895 → PASCALES. Se multiplicaron
  //     los cortes por 100 y se dividió el valor por 100 al leerlo.
  //   · 24-08-2026: la tesela trae 1.008 → hPa. Con la cuenta de antes,
  //     el mapa ponía «10 hPa» en TODAS las ciudades (1008/100 = 10,08) y
  //     salía de un violeta plano, porque 1.008 se cae por debajo del
  //     corte más bajo, que estaba en 94.000. Un número inventado en una
  //     capa de decisión es peor que no tener capa.
  //
  // Los cortes van ya en hPa, que es lo que llega hoy. Y para que no
  // vuelva a colarse en silencio, el valor que se ENSEÑA se adapta:
  // si viene con pinta de pascales (más de 10.000) se pasa a hPa. Si
  // encima el resultado se sale de lo posible en la Tierra (850-1085),
  // `presionRara()` lo canta en la barra de estado.
  /* ── PRESIÓN POR BANDAS DE 4 hPa (14-09-2026) ───────────────────────
     Con la escala de fábrica (940-1060, un degradado) todo el anticiclón
     de hoy (1018-1025) salía del mismo rosa: «no se distingue nada». Y
     las isobaras que pide `isobaras()` a la librería no llegan (medido:
     0 trazos en isoLinea). Las bandas de 4 hPa se leen como isobaras:
     cada cambio de color es una. Por debajo de 976 y por encima de 1044
     se queda el color del extremo. Los cortes siguen en hPa. */
  const hpa = [976, 980, 984, 988, 992, 996, 1000, 1004, 1008, 1012, 1016, 1020, 1024, 1028, 1032, 1036, 1040, 1044];
  const hpc = ['#3b0a6e', '#4b1e8f', '#2447d6', '#1f6fd0', '#20a8d8', '#2fc9b8', '#2fb84a', '#8fd026', '#d7e000',
               '#f5d800', '#ffb000', '#ff9d00', '#f95c00', '#e83a00', '#e11400', '#a80016', '#700024', '#42003a'];
  const presion = {
    scale: { type:'breakpoint', unit:'hPa', breakpoints: hpa, colors: hpc.map(c => hexRGBA(c, 1)) },
    eje: hpa, unidad: 'hPa', pos: hpa.map((_, i) => i),
    conv: v => (v > 10000 ? v / 100 : v),     // pascales → hPa si hiciera falta
  };

  /* ── AGUA PRECIPITABLE (14-09-2026) ──────────────────────────────────
     kg/m² = mm de lluvia si cayera toda. Transparente hasta 10 (aire
     seco), y sube a azules y morados: 30 ya es aire cargado, 40+ es lo
     de las tormentas gordas. Antes iba con el azul plano de la librería.
     SUSTITUIDA el 24-10-2026 por la de AguaceroWx (ver deAguacero, más abajo). */

  /* ── ISOCERO: EL ROJO ABAJO (14-09-2026) ─────────────────────────────
     La escala de fábrica iba de -5200 a 5200 y con el verano a 4500-4900
     todo salía rojo sin matiz. Lo que importa en una torre es el hielo
     cerca del suelo: rojo por debajo de 1000 m, y cuanto más alto, más
     pálido hasta casi no pintar. */
  const izm = [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500];
  const izc = [['#7a0020',1], ['#e11400',1], ['#f95c00',1], ['#ff9d00',1], ['#f5d800',0.95], ['#c8d400',0.85],
               ['#8fd026',0.7], ['#2fc9b8',0.55], ['#7fd0f0',0.45], ['#bfe3ff',0.35], ['#e6f4ff',0.25], ['#ffffff',0.15]];
  const isocero = {
    scale: { type:'breakpoint', unit:'m', breakpoints: izm, colors: izc.map(([c,a2]) => hexRGBA(c, a2)) },
    eje: izm, unidad: 'm', pos: izm.map((_, i) => i),
  };

  /* ── SIN COLOR: para las capas de barbas (14-09-2026) ─────────────────
     La tesela se descodifica igual (la pide MapLibre), pero no pinta nada:
     mandan las barbas y los números de encima. */
  const sinColor = {
    scale: { type:'breakpoint', unit:'km/h', breakpoints: [-1000, 1000],
             colors: [['#000000',0], ['#000000',0]].map(([c,a2]) => hexRGBA(c, a2)) },
    eje: [0, 20, 40, 60, 80, 100], unidad: 'km/h', pos: [0, 1, 2, 3, 4, 5],
  };

  // Humedad. La escala oficial es casi transparente hasta el 85 % y sobre
  // el mapa claro no se veía NADA: Aitor la abrió el 24-08-2026 y solo
  // salían los números, sin color. Y lo que a él le importa no es
  // distinguir 40 de 50, es ver de un golpe dónde el aire está saturado,
  // que es donde hay niebla y rocío y la torre resbala. Por eso el color
  // arranca de verdad en el 70 y el 95-100 salta a la vista.
  // SUSTITUIDA el 24-10-2026 por la de AguaceroWx (ver deAguacero, más abajo).
  /* ── TEMPERATURA CON EL ROJO DONDE QUEMA ────────────────────────────
     Suyo, 31-08-2026, con la ola del viernes en pantalla y Windy al
     lado: *«el color del mapa tristón comparado con Meteored y Windy,
     pálido»* · *«debería estar en rojo con esas altas temperaturas»*.

     Y es que la escala de fábrica va de −80 a +50: un rango para el
     planeta entero, donde los 17 grados que separan un día suave (24°)
     de una ola seria (41°) caben en un palmo de amarillo. Windy comprime
     su escala al rango que se vive aquí, y por eso su 41 GRITA.

     Esta va de −20 a +46, que cubre todo lo que ha pasado y pasará en
     Euskadi (y en Calpe, y en Gijón), con los cortes pegados a lo que
     decide: 30 naranja, 34 rojo, 38 granate, 42+ morado — los colores
     de «día de aires acondicionados sufriendo en las casetas». */
  /* COMO AGUACEROWX (24-10-2026, suyo con las dos capturas al lado: «no se ve nada» · «iguálalo al menos» · «esto es una
     chapuza»). La de antes ponía el amarillo en 20° y con 15° en Bilbao salía un verde pálido. Ahora, como la suya: cian en lo
     frío de montaña (4-8°), verde hacia 12°, amarillo a 18°, naranja a 21-24°, rojo desde 28°. Y sin aclarar en Claro. */
  const tpm = [-20, -10, 0, 4, 8, 12, 15, 18, 21, 24, 28, 32, 36, 40, 46];
  const tpc = [['#4b1e8f',1], ['#2447d6',1], ['#7fc8ff',1], ['#2fc9d8',1], ['#1fb39a',1], ['#3fbf4a',1],
               ['#b9dc2a',1], ['#ffe11a',1], ['#ffb21a',1], ['#ff8a10',1], ['#f5520c',1], ['#e11a0c',1],
               ['#b5001a',1], ['#7a0024',1], ['#3f001f',1]];
  /* ── RÁFAGAS: LA CAPA QUE DECIDE, CON SUS LISTONES DENTRO ──────────
     Suyo, 01-09-2026: *«los colores de los mapas hay que mejorarlos sí o
     sí: más contraste y más vivos»*, comparando con AguaceroWx, Meteored
     y Windy. Y esta capa iba con la escala de fábrica de la librería,
     que es la más pálida de todas — siendo **la capa con la que decide
     si sube alguien a una torre**.

     Pero lo importante no es que sea más viva: es que **el color cambia
     donde le cambia a él la decisión**. Ninguna app del mundo puede hacer
     esto, porque ninguna sabe cuáles son sus límites:

         hasta 40 .... azules y verdes, ahí no pasa nada (transparente de calma)
         40-49 ....... verde-amarillo, se nota pero se trabaja
         **49** ...... AMARILLO, salto seco — aviso del perfil de hierro (0,7 × 70)
         60 .......... naranja — el tope de torre
         **70** ...... ROJO, salto seco — el tope de hierro: por encima, no se sube
         90-120 ...... granate y morado, temporal de verdad
         (15-09-2026: rampa continua entre cortes, como AguaceroWx; antes 45/60 a bandas)

     Así, de un vistazo y sin leer un número, ve dónde se le pasa el
     límite. Los cortes de 45 y 60 salen de SUS umbrales, no de una escala
     de manual. */
  /* 15-09-2026, con AguaceroWx al lado: rampa CONTINUA como la suya (azul →
     verde → amarillo → naranja → rojo → morado), pero con un salto seco en
     49 y en 70 (dos cortes pegados) — los listones del perfil de hierro, el
     que sale por defecto desde el 13-09 — y el 60 (torre) como corte. Así
     se ve suave y sigue cambiando donde le cambia la decisión. */
  /* ── LOS CORTES SALEN DE SUS LISTONES, NO ESCRITOS A MANO ──────────
     26-09-2026: esta mañana subió la racha a 70 de aviso y 90 de límite
     (AEMET/Euskalmet, umbrales del País Vasco). El cambio llegó a las
     tarjetas, al parte y a los avisos… y AQUÍ NO. El mapa seguía
     pintando el ROJO a los 70 —que ahora es su ÁMBAR— y el pie decía
     «naranja a los 45, rojo a los 60», que no era verdad ni antes.
     La capa con la que decide de un vistazo, con los listones de otro.

     Desde hoy los dos saltos secos son los suyos, vengan de donde
     vengan: `listonRafaga()` es quien los sabe. Los azules de abajo van
     en proporción a su aviso, y arriba se sigue subiendo de 20 en 20. */
  const LR = (typeof listonRafaga === 'function' && listonRafaga()) || { warn: 60, no: 90 };
  const creciente = a => a.map((v2, i) => Math.round(v2)).reduce(
    (o, v2) => (o.push(o.length && v2 <= o[o.length - 1] ? o[o.length - 1] + 1 : v2), o), []);
  const rfm = creciente([0, LR.warn * 0.3, LR.warn * 0.45, LR.warn * 0.6, LR.warn - 1, LR.warn,
                         LR.warn + (LR.no - LR.warn) / 2, LR.no - 1, LR.no,
                         LR.no + 20, LR.no + 40, LR.no + 60]);
  /* El «no pasa nada» es transparente y el color sube con el valor hasta
     su listón (14-09-2026): con todo opaco, un día de calma dejaba el mapa
     azul de punta a punta y sin costa —«no se ve nada ni el mapa»—. */
  /* 15-09-2026, 19:00 (portátil): la paleta de AguaceroWx, que él quiere
     igual: azules hasta 48, NARANJA desde 48-49 (justo su listón ámbar, que
     allí también es el primer salto de color), rojo en 70, granate, morado.
     El verde-amarillo del medio se va: en la suya no existe. */
  /* ── ROJO EN SU AVISO, MORADO EN SU LÍMITE, COMO WINDY (22-10-2026) ──
     Suyo, con Windy al lado y la borrasca del viernes encima: «mi mapa no pinta rojo y debería» · «solo naranja» · «rojo y
     morado» · «lo quiero así». Con su aviso en 60 y su límite en 90, el naranja iba de 60 a 89: Bermeo a 83 km/h salía naranja
     y Windy, rojo. Los SALTOS siguen en sus dos listones (eso es suyo y no se toca); lo que cambia es el color de cada tramo:
     verdes-amarillos por debajo, ROJO desde su aviso y MORADO desde su límite, la paleta de Windy (35 amarillo-naranja, 55-70
     rojo, 100 morado). */
  /* Y AFINADO (22-10-2026, el mismo rato: «está apagado el nuestro» · «pálido» → y con verdes y amarillos: «afínalo, eso parece
     un arcoíris» · «morado raro»). Probado en pantalla con sus datos del viernes antes de ponerlo: azules en la calma, un
     naranja suave solo pegado a su aviso, ROJO desde su aviso y un CIRUELA que se va a MORADO desde su límite, sin rosa. */
  /* AMARILLO → NARANJA → ROJO (07-11-2026, suyo con WeatherWise delante: «las rachas de viento quiero en color de amarillo,
     naranja a rojo, ponmelo»). Pisa el «nada de amarillo» del 22-10: azul en la calma, AMARILLO desde el 60 % de su aviso,
     NARANJA pegado al aviso, ROJO en su aviso y morado en su límite. Los saltos siguen en sus listones. */
  const rfc = [['#4a6fd0',0], ['#5a9ee0',0.3], ['#7fbfe8',0.45], ['#f5d63a',0.6],
               ['#f5901e',0.85], ['#e23a3c',1], ['#cf2f3a',1], ['#b0263e',1],
               ['#962a5e',1], ['#7a2c80',1], ['#5e2a86',1], ['#432070',1]];
  /* ── LA TESELA DE RACHA VIENE EN m/s, NO EN km/h (15-09-2026, 19:55) ──
     Cazado desde el portátil comparando con AguaceroWx: a las 16:00 de hoy
     el mapa marcaba «7» en Madrid y «8» en Andorra y salía casi transparente,
     mientras la propia app daba racha 63 km/h en Bermeo. MEDIDO contra la
     API (ICON-EU, 14:00Z): Madrid 27,0 km/h = 7,5 m/s; Andorra 23,0 km/h =
     6,4 m/s; Bermeo 60,5 km/h = 16,8 m/s. El fichero .om trae el viento en
     m/s (como los u/v de las barbas, que ya se multiplican por 3,6), y la
     escala de fábrica lo convertía (`esViento`), pero al poner la escala
     propia `rafagas` (14-09) se perdió esa conversión: los cortes de 49 y
     70 km/h se aplicaban a m/s (= 176 y 252 km/h) y el naranja no salía
     nunca. En la capa que decide si sube alguien.
     Regla, como en presión y visibilidad: los CORTES van en la unidad de
     la tesela (m/s) y el número que se pinta y se lee pasa por `conv`, el
     mismo conversor para color y texto. La barra sigue en km/h (`eje`). */
  const rafagas = {
    scale: { type:'breakpoint', unit:'km/h', breakpoints: rfm.map(k => k / 3.6),   // m/s en la tesela
             colors: rfc.map(([c,a2]) => hexRGBA(c, a2)) },
    conv: v => v * 3.6,                                                            // m/s → km/h en pantalla
    eje: rfm, unidad: 'km/h', pos: rfm.map((_, i) => i),
  };

  /* ── GEOPOTENCIAL 500, CON VIDA (24-10-2026) ──────────────────────────
     Suyo: «esta capa está sosa, desaturada, dale vida». Iba con la escala de fábrica y aclarada en el fondo Claro. Ahora la
     de los mapas sinópticos (Windy, Meteoblue): morado y azul en la vaguada fría (bajo 5.300 m), verde en medio, amarillo,
     naranja y rojo en la dorsal cálida (sobre 5.700). El valor de la tesela viene en metros: los cortes, en metros. */
  /* Y COMO AGUACEROWX (24-10-2026, su captura «Alturas geopotenciales en 500 mb»): azul intenso en la vaguada, cian, casi
     blanco hacia 564 dam, amarillo, naranja, rojo y magenta en la dorsal (588 dam y más). Cortes en metros (1 dam = 10 m). */
  /* La clásica, la de su segunda captura de AguaceroWx (18:12, «woww»): morado y azul en lo frío (450-500 dam), cian hacia
     530-546, amarillo a 564, naranja, rojo a 582 y granate en la dorsal (590+). */
  const gpm = [4500, 4720, 4860, 5040, 5160, 5280, 5400, 5460, 5520, 5580, 5640, 5700, 5760, 5820, 5880, 5950];
  const gpc = ['#b05ad6', '#6a3fd0', '#2c3fd8', '#1f6fff', '#2fa8ff', '#4fd0f5', '#9fe8f0', '#bfeef0', '#e9f2c0', '#f7e04a',
               '#f9b233', '#f47a24', '#e9461c', '#cf231a', '#a8121a', '#7a0a14'];
  const geopot = {
    scale: { type:'breakpoint', unit:'m', breakpoints: gpm, colors: gpc.map(c => hexRGBA(c, 1)) },
    eje: gpm, unidad: 'm', pos: gpm.map((_, i) => i),
  };

  /* ── VIENTO MEDIO A 10 m (18-10-2026, suyo: «en torres falta la capa de viento, solo está la de ráfagas» · «antes había») ──
     Había «Viento 10/20/50/100 m · barbas» y se retiraron el 21-09 porque las barbas apuntaban TODAS al suroeste (la librería no
     da la componente norte-sur). Las flechas ya vuelven por la API en Ráfagas, y enseñan el viento MEDIO: esta capa es la misma
     con el COLOR del viento medio, en los cortes de Beaufort (km/h). Para decidir sigue mandando Ráfagas, que lleva SUS listones. */
  const vkm = [0, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103];
  const vcc = [['#2f5bff',.35], ['#2f8cff',.7], ['#19c6e8',1], ['#25d366',1], ['#a6e22e',1], ['#f2e63a',1],
               ['#f5a623',1], ['#f0583a',1], ['#d6249f',1], ['#8f2bd6',1], ['#4b1f8f',1]];
  const viento = {
    scale: { type:'breakpoint', unit:'km/h', breakpoints: vkm.map(k => k / 3.6),     // m/s en la tesela
             colors: vcc.map(([c,a2]) => hexRGBA(c, a2)) },
    conv: v => v * 3.6,                                                              // m/s → km/h en pantalla
    eje: vkm, unidad: 'km/h', pos: vkm.map((_, i) => i),
  };

  /* ── ESPESOR DE NIEVE EN CENTÍMETROS (18-10-2026: mejora suya sin pedirla, «lo que tiene sentido común lo haces») ──
     La capa iba con la escala de fábrica (0,05-5 m en metros, un verde-rojo de calor) y rotulaba «0,0» en cada punto del mapa; en su
     captura del lunes solo se veían dos motas verdes en el Pirineo. Ahora: la tesela viene en metros y se pinta y se lee en cm (conv),
     transparente por debajo de 1 cm, y de ahí del blanco azulado al azul y al violeta a más de 1 m. */
  const esm = [0, 0.01, 0.05, 0.1, 0.2, 0.4, 0.8, 1.5];                     // metros en la tesela = 0 · 1 · 5 · 10 · 20 · 40 · 80 · 150 cm
  const esc2 = [['#d8ecff',0], ['#d8ecff',.75], ['#a9d3ff',.9], ['#5aa7ff',1], ['#2f78e8',1], ['#6a4de0',1], ['#b04ad0',1], ['#f06ab0',1]];
  const espesor = {
    scale: { type:'breakpoint', unit:'cm', ...corteSeco(esm, esc2.map(([c,a2]) => hexRGBA(c, a2))) },   // corte seco en 1 cm: antes se fundía desde 0 y pintaba 0,5 cm al 38 % (medido con getColor)
    conv: v => v * 100,                                                       // m → cm en pantalla
    eje: esm.map(v => v * 100), unidad: 'cm', pos: esm.map((_, i) => i),
  };

  /* ── CAPE: LA GASOLINA, CON LOS CORTES QUE ÉL USA ──────────────────
     La segunda de las tres con las que decide, y también iba con la
     escala de fábrica. Los cortes NO son de manual, son los suyos y los
     que este proyecto tiene medidos:

         300 ..... su `capeWarn`: a partir de ahí ya se mira
         700 ..... el listón de la COMBINACIÓN (`CAPE_COMBINACION`), el
                   calibrado el 24-08 con Lekeitio y Durango
         1000 .... su `capeNo`
         2000 .... «seria» en la chuleta de la Guía
         3000+ ... lo de Manila de esta tarde

     Por debajo de 300 va en azules apagados a propósito: ahí no hay nada
     que mirar y no tiene que llamarle la atención. El salto de color
     gordo está en el 700, que es donde empieza a importar de verdad. */
  /* ── Y SALEN DE SUS LISTONES, NO ESCRITOS AQUÍ (26-09-2026) ───────
     El comentario de arriba dice «son los suyos» y estaban clavados:
     si él toca el CAPE en Ajustes —o se recalibra la combinación, que
     ya pasó una vez de 800 a 700—, el mapa seguiría pintando con los de
     antes mientras las tarjetas deciden con los nuevos. Lo mismo que
     pasó esta mañana con la capa de ráfagas. Arriba del `capeNo` la
     escala sigue siendo la medida, que ésa no es suya sino del cielo. */
  const CT = {
    warn: (typeof S !== 'undefined' && S?.thr?.capeWarn) ?? 300,
    comb: (typeof CAPE_COMBINACION !== 'undefined' && CAPE_COMBINACION) || 700,
    no:   (typeof S !== 'undefined' && S?.thr?.capeNo) ?? 1000,
  };
  const cpm = creciente([0, CT.warn / 3, CT.warn * 2 / 3, CT.warn,
                         (CT.warn + CT.comb) / 2, CT.comb, CT.no,
                         1500, 2000, 2500, 3000, 4000]);
  /* Por debajo de 300 (su capeWarn) ahora es transparente a medias, no
     azul opaco: ahí no hay nada que mirar y se ve el mapa (14-09-2026). */
  const cpc = [['#101c33',0], ['#16345c',0.3], ['#1d5a94',0.6], ['#2f9bd0',0.9],
               ['#35c9a8',1], ['#f5d800',1], ['#ff9d00',1], ['#f95c00',1],
               ['#e11400',1], ['#a80016',1], ['#700024',1], ['#42003a',1]];
  const capeE = {
    scale: { type:'breakpoint', unit:'J/kg', breakpoints: cpm,
             colors: cpc.map(([c,a2]) => hexRGBA(c, a2)) },
    eje: cpm, unidad: 'J/kg', pos: cpm.map((_, i) => i),
  };

  /* ── LA TAPA: LOS COLORES DICEN LO MISMO QUE LAS PALABRAS ──────────
     La tercera pata del rayo, y la más traicionera de leer: **aquí lo
     BAJO es lo malo**, al revés que todas las demás. Una tapa de 5 con
     CAPE alto es una tormenta esperando; una de 200 es el día tranquilo.

     Así que los cortes son exactamente los de `textoTapa()` en app.js
     —la escala que él ya lee en palabras— para que el mapa y el texto
     digan lo mismo:

         <25 ...... «abierta»  → ROJO: si hay gasolina, rompe
         25-50 .... «floja»    → naranja
         50-75 .... el listón de la combinación (CAPE≥700 y tapa<75)
         75-200 ... «aguanta»  → verdes
         >200 ..... «fuerte»   → azules: puesta de verdad

     Es la única capa donde el rojo está en los números pequeños, y por
     eso el pie de la capa lo dice con todas las letras. */
  const cnm = [0, 10, 25, 50, 75, 100, 150, 200, 300, 500];
  /* 14-09-2026: la tapa CERO no se pinta (Europa entera salía roja «sin
     distinguirse nada»); el color aparece donde hay tapa, de poca (naranja)
     a fuerte (azul). Lo dice el pie de la capa. */
  const cnc = [['#e11400',0], ['#f95c00',0.5], ['#ff9d00',1], ['#f5d800',1],
               ['#c8d400',1], ['#8fd026',1], ['#2fb84a',1], ['#2fc9b8',1],
               ['#2080d8',1], ['#25378f',1]];
  const tapa = {
    scale: { type:'breakpoint', unit:'J/kg', breakpoints: cnm,
             colors: cnc.map(([c,a2]) => hexRGBA(c, a2)) },
    eje: cnm, unidad: 'J/kg', pos: cnm.map((_, i) => i),
  };

  const tempc = {
    scale: { type:'breakpoint', unit:'°C', breakpoints: tpm,
             colors: tpc.map(([c,a]) => hexRGBA(c, a)) },
    eje: tpm.slice(0, -1), unidad: '°C', pos: tpm.slice(0, -1).map((_, i) => i),
  };

  /* ── T850: LA CAPA DE LAS MASAS DE AIRE, CON SUS COLORES ────────────
     Suyo, 31-08-2026, con Meteored al lado: *«en temperatura 850 quisiera
     ver los cambios de verde a rojo como en los demás mapas; ahí se
     aprecia que viene calima de África, aire caliente. En nuestro mapa no
     se nota nada, entonces esa capa no pinta nada — con toda la
     importancia que tiene para los cambios de temperatura»*.

     Y es exactamente para lo que existe esta capa: el aire a ~1500 m es
     la MASA, sin el suelo por medio — el verde→rojo ES el frente, la
     advección africana, el cambio de tiempo. El rango útil aquí va de
     −15 a +30; con la escala planetaria quedaba un amarillo plano.
     Cortes al uso de los mapas de masas: 18 naranja (cálida), 22 rojo
     (africana), 25+ granate (la ola del viernes daba 26). */
  /* 15-09-2026, con AguaceroWx al lado: «y estas quiero como AguaceroWx,
     compara la nuestra y la de ellos, la de ráfaga y la de temp 850». La
     misma rampa que ellos, de −10 (morado) a 30 (rojo oscuro), continua
     (t850 está en ESCALAS_SUAVES). */
  /* 11-10-2026, suyo con el mapa del 18 delante (5° en Bermeo, 0° en París,
     −1° en Alemania, y todo en verde-amarillo): «debería estar en azul,
     frío; con esas temperaturas, no en amarillo». La rampa de AguaceroWx
     ponía el verde en 6-10 y el amarillo ya en 14, y una entrada fría de
     octubre no se veía. Ahora el 0 va azul, 5 azul-verdoso, 10 verde, y
     el amarillo empieza en 15, como en los mapas de masas de aire. Los
     cortes del calor (22 naranja, 26 rojo, 30 granate) no se mueven. */
  const t8m = [-10, -5, 0, 5, 10, 15, 18, 22, 26, 30, 34];
  const t8c = [['#5b2a86',1], ['#2b4fb5',1], ['#1f8fd0',1], ['#2cb5b0',1], ['#4fc46a',1], ['#f2e63a',1],
               ['#f8b62d',1], ['#f0762b',1], ['#d63a2a',1], ['#8f1d1d',1], ['#5a0b0b',1]];
  const t850 = {
    scale: { type:'breakpoint', unit:'°C', breakpoints: t8m,
             colors: t8c.map(([c,a]) => hexRGBA(c, a)) },
    eje: t8m.slice(0, -1), unidad: '°C', pos: t8m.slice(0, -1).map((_, i) => i),
  };

  /* Lluvia acumulada, en litros por m²: la tabla EXACTA de la «Acumulación de lluvia» de Windy, leída de
     windy.com/colors el 16-10-2026 (suyo: «ponme los colores chulos de Windy… contraste»). Azul → cian → verde →
     lima → amarillo → naranja → rojo → granate, todo opaco. Por debajo de 1 litro no se pinta. */
  const acm = [0, 1, 5, 10, 30, 50, 80, 120, 200, 320, 600];
  const acc = [['#4040a3',0], ['#4040a3',1], ['#466ae3',1], ['#29bbec',1], ['#31f199',1], ['#a3fd3d',1],
               ['#edd03b',1], ['#fb8022',1], ['#d23104',1], ['#7a0403',1], ['#300000',1]];
  const acum = {
    scale: { type:'breakpoint', unit:'mm', breakpoints: acm, colors: acc.map(([c,a]) => hexRGBA(c, a)) },
    eje: acm.slice(), unidad: 'litros/m²', pos: acm.map((_, k) => k),     // por tramos, como la lluvia: lineal se comía media barra el 600
  };


  // Visibilidad: escala pensada para trabajo en altura. Lo que importa no
  // es distinguir 30 de 40 km, es ver de un vistazo dónde no se ve la
  // torre. Por eso la niebla va en rojo y el aire limpio, transparente.
  const vm = [0, 200, 500, 1000, 2000, 4000, 8000, 15000, 25000, 50000];
  const vc = [['#7b1020',1], ['#c0203a',1], ['#e8552f',1], ['#f59b35',1],
              ['#ffd33d',.9], ['#dede4a',.75], ['#a8d96a',.5], ['#7fc9b0',.3],
              ['#7fc9b0',0], ['#7fc9b0',0]];
  /* ── LA NIEBLA, BLANCA COMO EN WINDY (17-10-2026) ──────────────────────
     Mismo dato que Visibilidad (metros), otra lectura: Windy la pinta como
     manchas blancas sobre el mapa y se entiende de un vistazo dónde está. De
     2 km para arriba no se pinta nada; 1 km, velo; 500 m, blanca; 200 m o
     menos, blanca casi opaca (niebla cerrada: no se ve la torre). */
  const nim = [0, 200, 500, 1000, 2000, 50000];
  const nic = [['#ffffff',.92], ['#fbfcfd',.85], ['#f4f6f8',.62], ['#eef1f4',.32], ['#eef1f4',0], ['#eef1f4',0]];
  const niebla = {
    scale: { type:'breakpoint', unit:'m', breakpoints: nim, colors: nic.map(([c,a]) => hexRGBA(c, a)) },
    eje: nim.slice(0, 5).map(v => v / 1000), unidad: 'km',
    conv: v => v / 1000,
    pos: nim.slice(0, 5).map((_, i) => i),
  };
  const visibilidad = {
    scale: { type:'breakpoint', unit:'m', breakpoints: vm,
             colors: vc.map(([c,a]) => hexRGBA(c, a)) },
    eje: vm.map(v => v / 1000), unidad: 'km',
    conv: v => v / 1000,                      // metros → km
    pos: vm.map((_, i) => i),                 // por tramos, igual que la lluvia
  };

  // Lluvia en VERDE. La escala oficial de Open-Meteo arranca en azules
  // claros, y con el mar pintado de azul la lluvia floja se confunde con
  // el agua: en el mapa no se distingue si eso es un chubasco o es el
  // Cantábrico. Mismos cortes de intensidad, otros colores.
  const mm = [0, 0.1, 0.3, 0.6, 1, 2, 4, 7, 12, 20, 35, 60];
  /* 15-09-2026, 19:50 (portátil), su pantallazo de «Lluvia, truenos» de
     Windy delante («se ven bien, eh; a ver si nos acercamos»): azul →
     cian → verde → amarillo → rojo → morado, y el suelo gris oscuro
     debajo mientras está esta capa (sueloParaLluvia), que es lo que hace
     que el azul flojo no se confunda con el mar. Mismos cortes. */
  /* 17-09-2026: sobre el suelo negro (como AguaceroWx) el primer azul
     al 55 % se veía apagado; va al 75. Por debajo de 0,1 mm/h sigue sin
     pintarse nada: ese es el corte seco que hace que el mapa no parezca
     «irreal» con velo por todas partes. */
  /* 18-09-2026, 14:18, su captura de Precipitación en ECMWF 25 km («afina
     esta capa, esas pintadas son algo raras»): el tramo 0,1-0,3 iba al
     75 % y cada celda de 25 km con 0,1 salía como un cuadro azul macizo.
     Ahora la llovizna entra como un velo (40 %) y va subiendo: la celda
     sigue ahí —es lo que da el modelo— pero no se lee como un mosaico. */
  /* ── LO FLOJO, COMO VELO; EL COLOR, DESDE 1 mm/h (17-10-2026) ──────────
     Suyo, con Windy al lado a las 11:00: «los mapas de lluvia pintan
     demasiado, a ver si me los afinas». ICON-EU daba 0,1-0,6 mm/h por medio
     norte peninsular (0,6 litros en 6 h frente a Lekeitio) y el mapa lo
     pintaba de azul fuerte; Windy, con lo mismo, casi no pinta. El dato no
     se toca —al pulsar sale el número exacto—: lo que cambia es el peso de
     lo poco. 0,1 al 18 %, 0,3 al 35 %, 0,6 al 60 %; de 1 mm/h para arriba,
     el color pleno de siempre. */
  /* ── LOS CORTES DE WINDY, EN mm/h (17-10-2026) ────────────────────────
     Suyo, con Windy al lado, domingo 18 a las 11:00 en el Mediterráneo:
     «Windy pinta en rojo y el nuestro en amarillo, está mal» · «quiero como
     Windy» · «AEMET también da ese aviso». Windy pinta lo que cae EN EL PASO
     (3 h con ECMWF): rojo con 20 mm en 3 h, magenta con 30. Aquí el dato es
     mm/h, así que sus cortes van entre 3: azul 0,5 · cian 1 · verde 2 ·
     amarillo 3,5 · ROJO 7 · magenta 10 · y morado con los chaparrones de
     20-40. Valencia ese día: ECMWF 25 km 7,8 mm/h (rojo) y ECMWF 9 km
     10,9-13,1 mm/h (magenta), como Windy; con la escala vieja, amarillo.
     Lo flojo sigue como velo (0,1 al 18 %, 0,3 al 35 %). Las PALABRAS de los
     avisos siguen con la escala de AEMET (fuerte desde 15 mm/h): esto es el
     color del mapa. */
  const mmW = [0, 0.1, 0.3, 0.5, 1, 2, 3.5, 7, 10, 20, 40];
  /* 18-10-2026, suyo («hazlo a ver qué tal», tras «¿se pueden mejorar?»): el velo de lo flojo se perdía sobre el fondo
     oscuro junto a un frente como el de la DANA. 0,1 sube del 18 al 30 %, 0,3 del 35 al 50 %, 0,6 del 60 al 75 %. Del 1 mm/h
     para arriba, igual. OJO: el 17-10 había pedido lo contrario («pintan demasiado»); si vuelve a ensuciar, bajar de aquí. */
  const cc = [['#4a7fd8',0], ['#4a7fd8',.3], ['#3f9fe0',.5], ['#3a86e0',.75],
              ['#2fb8c8',.9], ['#3fcf4a',1], ['#d6dc2a',1], ['#e8482a',1],
              ['#c0309a',1], ['#7a1fa0',1], ['#4a1270',1]];
  /* ── CORTE SECO EN 0,1 (18-09-2026, 14:24, su captura de Tipo de
     precipitación a las 14:00 del sábado: «se satura bien a lo primero y
     se desatura después»). Al pasar estas escalas a color_blend, el
     tramo de 0 a 0,1 se fundía de alfa 0 a alfa 0,4-0,85, y 0,02 mm/h de
     traza —que el global pone casi en todo el mar— salía como un velo
     verdoso sobre TODO el mapa: mancha lechosa, colores lavados. Con un
     corte a 0,099 en alfa 0, de 0 a 0,099 no se pinta nada y en 0,1
     entra el primer color de golpe. La barra sigue con sus tramos
     (`desde: 1` deja fuera el corte). */
  const lluvia = {
    scale: { type:'breakpoint', unit:'mm/h', ...corteSeco(mmW, cc.map(([c,a]) => hexRGBA(c, a))) },
    desde: 1,
    eje: mmW, unidad: 'mm/h',
    // Los saltos de lluvia no son regulares (0,1 · 0,3 · 1 · 4 · 20 · 60).
    // Repartidos en milímetros lineales, media barra se la comen los 60 mm
    // y los valores normales quedan amontonados a la izquierda, ilegibles.
    // Se reparten por tramos, que es como se lee una escala de lluvia.
    pos: mmW.map((_, i) => i),
  };

  /* Tipo de precipitación (17-09-2026): la LLUVIA en verdes por intensidad
     y de 7 mm/h para arriba amarillo, naranja, rojo y morado, que es la
     rampa de radar de AguaceroWx pasada a mm/h; la NIEVE en azules. Mismos
     cortes que `mm`, y nada por debajo de 0,1. */
  /* Y aquí lo mismo (17-10-2026): lo flojo, como velo. */
  const lvc = [['#9be3a0',0], ['#9be3a0',.18], ['#6fd46a',.35], ['#46c04a',.6],
               ['#22a63a',.85], ['#128a34',1], ['#0c6e2c',1], ['#d9dd2a',1],
               ['#f2b12a',1], ['#ea6a2a',1], ['#d4232f',1], ['#b0308f',1]];
  const lluviaVerde = {
    scale: { type:'breakpoint', unit:'mm/h', ...corteSeco(mm, lvc.map(([c,a]) => hexRGBA(c, a))) },
    desde: 1,
    eje: mm, unidad: 'mm/h', pos: mm.map((_, i) => i),
  };
  const nvm = [0, 0.1, 0.3, 0.6, 1, 2, 4, 8, 15];
  /* 18-10-2026, revisión del mapa: la rampa iba del azul claro al azul MARINO y el suelo de esta capa es negro, así que la nevada
     más fuerte desaparecía (contraste con el suelo, WCAG: 5,1 a 0,6 mm/h; 2,4 a 2; 1,65 a 4; 1,2 a 8; 1,02 a 15). Justo la celda
     peligrosa se leía como hueco. Ahora AClara con la intensidad —azul, cian, lila, rosa y blanco— y todos pasan de 7. */
  const nvc = [['#a9c8ff',0], ['#a9c8ff',.85], ['#8db6ff',.92], ['#6fc3ff',1],
               ['#4fd6ff',1], ['#9ff0ff',1], ['#d6b0ff',1], ['#f08cff',1], ['#ffffff',1]];
  const nieveAzul = {
    scale: { type:'breakpoint', unit:'mm/h', ...corteSeco(nvm, nvc.map(([c,a]) => hexRGBA(c, a))) },
    desde: 1,
    eje: nvm, unidad: 'mm/h', pos: nvm.map((_, i) => i),
  };

  // Índice de elevación. La librería no conoce esta variable y le encaja
  // la escala de TEMPERATURA, de −80 a +50: con ese rango, toda la
  // península sale del mismo color y no se distingue un +7 (estable) de
  // un −2 (tormentas probables), que es justo la diferencia que importa.
  //
  // Aquí el peligro va hacia los NEGATIVOS, al revés que la temperatura:
  // lo estable no se pinta para no ensuciar el mapa, y el aviso sube por
  // amarillo, naranja, rojo y morado según se hunde el índice.
  const li = [-15, -8, -5, -2, 0, 4, 20];
  const lic = [['#7b2a8c',1], ['#d4232f',1], ['#ea5a2a',1], ['#f2e12a',1],
               ['#9fd7a8',.38], ['#9fd7a8',0], ['#9fd7a8',0]];
  const elevacion = {
    scale: { type:'breakpoint', unit:'°C', breakpoints: li,
             colors: lic.map(([c,a]) => hexRGBA(c, a)) },
    eje: li, unidad: '°C', pos: li.map((_, i) => i),
  };

  // Base convectiva. La escala oficial la pinta al revés de lo que
  // interesa aquí: la base BAJA (peligrosa, nube pegada al suelo) sale
  // con opacidad 0,15-0,6 y casi no se ve, mientras la base alta
  // (inofensiva) sale a todo color. Comprobado leyendo sus tramos.
  //
  // Invertido: lo bajo salta a la vista en rojo y lo alto desaparece.
  // MEDIDO en 12 puntos de la península: 8 devolvían −500. Es el
  // centinela de "aquí no hay nube convectiva". Los números ya lo
  // filtraban, pero el MAPA lo pintaba: sin este primer tramo
  // transparente, media España salía del color más alarmante justo
  // donde no hay ninguna tormenta.
  /* ── EL «SIN NUBE» DE ICON ES −500, Y SE FUNDÍA A ROJO (27-09-2026) ──
     Lo vio él en su captura de las 18:34: media Bizkaia en rojo —«base
     por debajo de 500 m»— con los rótulos en 2.000-4.900 m. MEDIDO por
     /om: ICON marca «sin nube convectiva» con −500, no con NaN. Y con el
     degradado (color_blend) la escala fundía de −9999 (transparente) a 0
     (rojo pleno): un −500 salía rojo al 95 %. Por eso hay DOS cortes
     transparentes: cualquier mezcla entre ellos sigue siendo transparente,
     y el rojo empieza exactamente en 0. En el Tope, lo mismo. */
  const bc  = [-9999, -1, 0, 500, 1000, 1500, 2500, 4000, 9000];
  const bcc = [['#b3122b',0], ['#b3122b',0],        // sin nube (−500): no se pinta
               ['#b3122b',1], ['#e03a1f',.92], ['#f5872a',.82], ['#f2d02a',.6],
               ['#9fd7a8',.32], ['#9fd7a8',0], ['#9fd7a8',0]];
  const basecv = {
    scale: { type:'breakpoint', unit:'m', breakpoints: bc,
             colors: bcc.map(([c,a]) => hexRGBA(c, a)) },
    eje: bc.slice(2), desde: 2, unidad: 'm', pos: bc.slice(2).map((_, i) => i),
  };

  // Tope convectivo: aquí es al revés que la base. Cuanto MÁS ALTO llega
  // el tope, más potente es la tormenta. Sin nube, transparente.
  const tc  = [-9999, -1, 0, 3000, 5000, 7000, 9000, 16000];
  const tcc = [['#9fd7a8',0], ['#9fd7a8',0],        // sin nube (−500): no se pinta
               ['#9fd7a8',.30], ['#f2d02a',.6], ['#f5872a',.8],
               ['#e03a1f',.9], ['#b3122b',1], ['#7b2a8c',1]];
  const topecv = {
    scale: { type:'breakpoint', unit:'m', breakpoints: tc,
             colors: tcc.map(([c,a]) => hexRGBA(c, a)) },
    eje: tc.slice(2), desde: 2, unidad: 'm', pos: tc.slice(2).map((_, i) => i),
  };

  /* ── NUBES COMO EN WINDY (15-09-2026) ─────────────────────────────────
     Suyo, con Windy al lado en su Chrome: «mira qué bien se ve en Windy,
     ¿lo podrías poner en la nuestra? con esa claridad y resolución… me
     encanta». La resolución YA estaba: Windy pinta ECMWF de 9 km, que es
     el HRES que este mapa usa de cerca, y AROME HD es de 1,3 km. Lo que
     no se veía era el color: la escala de fábrica de cloud_cover es un
     azul clarito que sobre el fondo Claro desaparece («no se aprecia
     bien», 13:05, Nubes bajas de AROME HD en su pantalla).

     Nube blanca con cuerpo: transparente donde no hay, blanca casi opaca
     al 100 %. Y debajo, sueloParaNubes() pone la tierra en ocre y el mar
     en azul acero, como Windy, para que lo blanco resalte también en
     Claro y Color. */
  /* ── GRIS CUANDO ESTÁ CERRADO (15-09-2026, 19:40, portátil) ─────────
     Sus fotos de Bermeo a las 19:22: cielo tapado al 85-95 % de nube gris
     con un claro azul, sin llover. La capa lo pintaba blanco, porque solo
     se oscurecía donde el modelo pone agua. Suyo: «nubes grises, por eso
     os decía lo de las nubes; ya no son blancas». Con un tercio de cielo
     tapado la nube ES blanca (claros entre medias); con el cielo cerrado
     es gris. Así que el gris va con la nubosidad total: blanca hasta el
     55 %, gris claro al 70, gris al 85, gris oscuro al 100. Sin pedir una
     variable más (la nube baja): es la total, que ya se pide. */
  const nbm = [0, 10, 25, 40, 55, 70, 85, 100];
  /* Más blancas y más tapadas, como Windy (08-10-2026: «no se parece
     todavía»). Se mantiene su gris del 15-09 con el cielo cerrado, pero un
     gris claro, no el azulado oscuro que se confundía con el suelo. */
  /* Rampa CORTA, como Windy (08-10-2026, «lo sigo viendo borroso»): de 0 a
     25 % casi nada, y del 25 al 55 % se pone blanca de golpe. Con la rampa
     larga, cada tramo entre nodos del modelo era una nube a medio pintar, y
     eso es lo que se veía borroso. Medido antes: las teselas ya llegan a
     512 px, el desenfoque no era de resolución. */
  /* BLANCA TAMBIÉN CON EL CIELO CERRADO (08-10-2026, suyo con Windy al
     lado, tres veces: «a ver si lo igualas» · «no se parece todavía» ·
     «lo sigo viendo borroso»). El gris del 15-09 era lo que lo separaba
     de Windy: allí la nube cerrada es blanca, y la masa se ve como masa.
     Queda un gris muy ligero solo al 100 %, para distinguir el cerrado. */
  /* «Afínalo» (23:37): rampa aún más corta, nada hasta el 20 % y blanca
     del todo al 45 %, para que el borde de la nube sea borde. */
  /* CORREGIDO el 10-10-2026 (suyo, Laredo: «despejado en la nuestra nada,
     según mapa; y Windy hasta las 14 sí»): la rampa de anoche pintaba
     blanco sólido desde el 40 %, y una costa al 44 % salía tapada mientras
     Windy, con el 26-35 %, la pinta casi limpia. Los números eran iguales;
     el blanco empezaba antes. Ahora: nada hasta el 25 %, calima leve al 40,
     blanco de verdad del 70 % en adelante, como Windy. */
  const nbc = [['#ffffff',0], ['#ffffff',0], ['#ffffff',0], ['#ffffff',.25], ['#ffffff',.55],
               ['#fafafa',.85], ['#f2f2f2',.95], ['#e4e4e4',1]];
  const nubes = {
    scale: { type:'breakpoint', unit:'%', breakpoints: nbm, colors: nbc.map(([c,a]) => hexRGBA(c, a)) },
    eje: nbm, unidad: '%', pos: nbm.map((_, i) => i),
  };

  /* ── LA SOMBRA DE LA LLUVIA SOBRE LA NUBE (15-09-2026, 17:52) ─────────
     Suyo, con Windy al lado: «cuando esas nubes lleven agua o sean más
     oscuras, ¿las pintará?» · «blancas, negras donde pinta agua» ·
     «verde donde lloverá» · «así quiero». La nube es un porcentaje de
     cielo tapado: no sabe si lleva agua. Lo sabe la precipitación, que
     va ENCIMA de Nubes total con esta escala: gris oscuro en cuanto
     cae algo, verde donde llueve de verdad, amarillo y rojo con los
     (desde las 19:55 del 15-09 el agua va en AZUL, ver más abajo) —
     chaparrones. Es la misma idea que la capa de nubes de Windy. */
  /* 15-09-2026, 19:00 (portátil), sus dos capturas de las 18:30 delante:
     el verde entraba en 1-2 mm/h y la llovizna de la costa cantábrica
     (0,1-0,3) se quedaba solo en gris; en la otra capa salía verde. Ahora
     como Windy: gris oscuro solo con trazas (0,05-0,2) y verde desde 0,2,
     y de ahí a azul y morado con lo fuerte. */
  /* 15-09-2026, 19:55 (portátil), con su captura de Meteored «Nubes,
     precipitación y nieve» delante: «nubes: este marca agua en azul, que
     sería lo suyo» · «si avecinan lluvia suelen ser más grises y si
     llevan mucha agua y el cielo se pone oscuro pues nubes más negras» ·
     «la realidad de lo que marcan los modelos, punto». Así queda: la
     nube se pone gris en cuanto el modelo le ve agua (trazas), AZUL
     claro donde llueve de verdad, azul más fuerte según cae más y azul
     casi negro con los chaparrones. Todo del mm/h del modelo de cada
     hora; nada fijo. */
  /* SIN EL GRIS DE LAS TRAZAS (10-10-2026, suyo, con Windy al lado y el
     antes y el después delante: «Quita»). Las trazas de 0,05-0,2 mm/h las
     tiene ICON por todo el mar aunque no caiga nada, y pintaban de gris
     toda la masa con rectángulos: ese día en Bermeo, «tapado, sin agua».
     Sin ellas, la nube sale blanca y limpia como en Windy. El agua de
     verdad (≥ 0,2 mm/h) sigue en azul, como la pidió el 15-09. */
  const slm = [0, 0.05, 0.15, 0.2, 1, 3, 8, 20, 40];
  const slc = [['#5c636b',0], ['#4a515a',0], ['#40474f',0], ['#a9ecf6',.8], ['#5fd3f2',.88],
               ['#2fa6e6',.92], ['#1f6fd0',.94], ['#173f9c',.96], ['#0d1f4f',.97]];
  const sombraLluvia = {
    scale: { type:'breakpoint', unit:'mm/h', breakpoints: slm, colors: slc.map(([c,a]) => hexRGBA(c, a)) },
    eje: slm, unidad: 'mm/h', pos: slm.map((_, i) => i),
  };

  /* ── OLAS EN METROS Y PERIODO EN SEGUNDOS (19-09-2026) ─────────────
     Los cortes y colores son los de la leyenda Mar de Ventusky, que él
     puso en pantalla ese día (sus capturas de las 15:23): azul marino en
     calma, azul a 1 m, cian a 2, verde a 2,5, amarillo a 3, naranja a 4,
     rojo a 5, magenta a 6 y morados de 8 para arriba. Como en visibilidad,
     la barra se reparte por tramos: en el Cantábrico casi todo pasa entre
     0,5 y 3 m y ahí es donde hace falta distinguir. */
  const om_ = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 14];
  const oc_ = ['#2b2d6b', '#3a4fb0', '#3c73d6', '#4aa6e0', '#42c9d0', '#5fcf5a', '#e8e23a',
               '#f3a63a', '#e8503a', '#d0308a', '#8a2fa0', '#5e2380', '#3f1a5e', '#2a1140'];
  const ola = {
    scale: { type:'breakpoint', unit:'m', breakpoints: om_, colors: oc_.map(c => hexRGBA(c, 1)) },
    eje: om_, unidad: 'm', pos: om_.map((_, i) => i),
  };
  /* Periodo, también de Ventusky: azul corto (mar de viento, picada),
     verde a 6, amarillo a 8, naranja a 10-12, rojo a 14, morado de 18
     para arriba. El corte de 8 s es el mismo que usa la pestaña Mar
     para decir «mar de fondo». */
  const pm_ = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22];
  const pc_ = ['#2b2d6b', '#3c73d6', '#42c9b0', '#5fcf5a', '#e8e23a', '#f3a63a',
               '#e8703a', '#e8503a', '#df3f60', '#d0308a', '#8a2fa0', '#3f1a5e'];
  const periodo = {
    scale: { type:'breakpoint', unit:'s', breakpoints: pm_, colors: pc_.map(c => hexRGBA(c, 1)) },
    eje: pm_, unidad: 's', pos: pm_.map((_, i) => i),
  };

  /* ── CUATRO ESCALAS COPIADAS DE AGUACEROWX (24-10-2026) ──────────────────────
     Suyo, con su cuenta abierta en el navegador: «copia lo que puedas» · «me gusta su interfaz». Leídas de su propia página
     (su tabla de escalas: valor y color de cada punto, fundido entre puntos, como allí): humedad (`r`), punto de rocío (`d`),
     agua precipitable (`pwat_0`) y radiación (`ssrd_0`). NO se copian CAPE ni tapa, que llevan SUS listones (300, la
     combinación de 700 con tapa < 75 y las palabras de textoTapa), ni la isocero (el rojo en el hielo bajo) ni la presión
     (allí son solo isobaras negras, que ya están en «≈ Isobaras»). */
  const deAguacero = (anclas, unidad) => {
    const bp = anclas.map(a => a[0]);
    return { scale: { type:'breakpoint', unit: unidad, breakpoints: bp, colors: anclas.map(a => hexRGBA(a[1], 1)) },
             eje: bp, unidad, pos: bp.map((_, i) => i) };
  };
  const humedad = deAguacero([[0,'#fbb955'], [10,'#cd683e'], [20,'#9e4539'], [25,'#7f708a'], [50,'#c7dcd0'], [55,'#cddf6c'],
                              [75,'#1fbc73'], [85,'#0c8a8f'], [90,'#4d9be6'], [100,'#8fd3fe']], '%');
  const rocio = deAguacero([[-30,'#966c6c'], [0,'#c7dcd0'], [5,'#cddf6c'], [10,'#1fbc73'], [16,'#4d65b4'], [22,'#4d9be6'], [30,'#8fd3fe']], '°C');
  const agua = deAguacero([[0,'#966c6c'], [10,'#9babb2'], [25,'#c7dcd0'], [35,'#239064'], [55,'#323353'], [65,'#4d9be6'], [75,'#fdcbb0']], 'kg/m²');
  const radiacion = deAguacero([[0,'#1a1a2e'], [50,'#16213e'], [150,'#0f3460'], [300,'#e94560'], [500,'#f9c22b'], [800,'#fff3b0'], [1100,'#ffffff']], 'W/m²');

  _escalas = {
    basecv, topecv, humedad, rocio, radiacion,
    elevacion,
    lluvia, lluviaVerde, nieveAzul,
    // La tesela trae mm/h; lo que se lee es dBZ, así que se convierte con
    // la misma cuenta de Marshall-Palmer con la que está hecha la escala.
    dbz: { scale: ESCALA_DBZ, eje: DBZ, unidad: 'dBZ',
           conv: v => v > 0 ? 10 * Math.log10(200 * Math.pow(v, 1.6)) : 0 },
    presion, visibilidad, niebla, tempc, t850, rafagas, viento, geopot, espesor, capeE, tapa, agua, isocero, sinColor, nubes, sombraLluvia,
    ola, periodo, acum,
  };
  return _escalas;
}


const Maps = {
  /* ── EL MAPA ARRANCA EN EL EUROPEO DE 9 km, COMO WINDY ─────────────
     Suyo, 02-09-2026: *«ponme el mapa como usa windy y vamos a lo seguro
     socio»* · *«windy utiliza el europeo de 9 km»* · *«me dicen los que
     revisan los mapas que para aquí ese es el mejor modelo»*.

     Y es el MISMO: `ecmwf_ifs` son los 9 km del HRES, los que pinta
     Windy. Por la API solo hay el de 25 km (comprobado ese día:
     `ecmwf_ifs025` 0,25°, `ecmwf_ifs04` 0,4°, los `aifs` de IA a 0,25°),
     así que **el de 9 km solo se puede ver aquí, en el mapa**.

     LO QUE HAY QUE SABER, Y ESTÁ MEDIDO: con HRES el mapa se queda sin
     memoria al QUINTO cambio de capa; con ICON-EU aguanta nueve (dos
     series limpias, 30-08-2026). Por eso arrancaba en ICON-EU.

     Se cambia igual porque lo que él pide es acertar, y porque la red de
     seguridad ya está puesta y probada en pantalla: sale el cartel, se
     recarga sola volviendo a la misma capa y hora, y a la tercera se
     planta y le manda a ICON-EU o AROME HD. O sea que el peor caso es
     una recarga, no un mapa en blanco callado.

     Si le molesta, se vuelve a `dwd_icon_eu` en esta misma línea. */
  /* ── Y LE MOLESTÓ ──────────────────────────────────────────────────
     Suyo, 06-09-2026 a las 19:20 desde Calpe, con el cartel rojo de «el
     mapa se había quedado sin memoria y se ha recargado solo» encima de
     la lluvia del jueves: *«va fatal mapas»*. Cuatro días con HRES de
     fábrica y la red de seguridad saltando a diario. Se vuelve a lo
     medido: arranca en ICON-EU (7 km, 5 días, aguanta nueve capas), y el
     europeo de 9 km sigue a un toque en la barra para cuando quiera
     mirar «como Windy» una capa concreta. La elección a mano se guarda
     como siempre; solo se limpia UNA vez la que dejó el arranque de HRES
     (ver `open()`).                                                    */
  map:null, model:'dwd_icon_eu', layer:'precipitation', base:'claro',
  meta:null, t:0, playing:false, verValores:true, verBarbas:true,
  verRayos:true, _rayosTimer:null, _rayosN:0,
  _frames:[], _encima:[], timer:null, radarFrames:null, radarHost:null,
  /* 0,95 y no 0,85: suyo, 31-08-2026, comparando con Meteored — «el
     contraste, sobre todo los mapas apagados». El 15 % de transparencia
     dejaba pasar el fondo claro con su relieve y lavaba TODAS las capas
     a pastel. Los rótulos no sufren: van por encima de la capa de datos
     desde el arreglo del 24-08. El mando de opacidad sigue en la barra
     para quien la quiera suave. */
  /* 0,75 y no 0,95 (14-09-2026): con 0,95 las capas de campo entero
     —ráfagas, viento, CAPE, tapa, isocero, temperatura— tapaban el fondo
     entero: «no se ve nada ni el mapa». Sus siete pantallazos de las 14:55. */
  opacity:0.75,
  terrain:true,

  /** Lleva el mapa al emplazamiento elegido y mueve el marcador. Si el
   *  mapa aún no se ha abierto, no hace nada: open() ya arranca centrado
   *  en S.place. Se llama al cambiar de sitio (buscar una estación) para
   *  que el mapa NO se quede en el punto anterior. */
  irA(p) {
    if (!this.map || !p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
    const clave = `${p.lat},${p.lon}`;
    if (clave === this._centro) return;
    this._centro = clave;
    this._marcador?.setLngLat([p.lon, p.lat])
      .setPopup(new maplibregl.Popup({ offset:16 }).setText(p.name || ''));
    this.map.flyTo({ center:[p.lon, p.lat], zoom: Math.max(this.map.getZoom(), 8), speed:1.4, essential:true });
  },

  async open() {
    // Si se estaba precalentando, se para: el mapa abierto ya pide lo suyo.
    if (this._acCalor) { try { this._acCalor.abort(); } catch {} this._acCalor = null; }
    // Si el mapa ya estaba montado, al volver a la pestaña se recentra en
    // el emplazamiento actual (por si se cambió de sitio con el mapa cerrado).
    if (this.map) { setTimeout(() => this.map.resize(), 60); this.irA(S.place); return; }
    /* ICON-EU de arranque, no ECMWF HRES: medido en SU máquina — HRES
       tumba el mapa a la 5.ª capa por memoria; ICON-EU aguantó 9. El
       modelo pesado sigue a un toque en la barra, pero la app no puede
       abrir por defecto con el que la tira. (31-08-2026, la tarde de
       los tres cuelgues seguidos.) */
    /* El de fábrica es el europeo de 9 km desde el 02-09-2026 (ver la
       nota de `model:` arriba). Lo que él haya elegido a mano manda. */
    /* Una sola vez: quien tuviera guardado HRES por el arranque del 02-09
       vuelve a ICON-EU. Si lo vuelve a elegir a mano, se respeta. */
    if (!LS.get('tmodelLimpio0609', false)) {
      if (LS.get('tmodel', null) === 'ecmwf_ifs') LS.set('tmodel', 'dwd_icon_eu');
      LS.set('tmodelLimpio0609', true);
    }
    this.model = LS.get('tmodel', 'dwd_icon_eu');
    /* Una capa guardada que ya no existe (la acumulada se retiró el 17-10-2026) no puede romper el mapa: cae a Precipitación. */
    /* Las quitadas el 19-10-2026 caen en la que las sustituye, no en otra cualquiera. */
    const QUITADAS = { vis: 'niebla', sat_niebla: 'niebla', sat_vis: 'sat_geo', sat_lluvia: 'radarprev' };
    const guardada = QUITADAS[LS.get('tlayer', 'precipitation')] ?? LS.get('tlayer', 'precipitation');
    this.layer = TLAYERS.some(l => l.id === guardada) ? guardada : 'precipitation';
    this.base  = LS.get('tbase',  'claro');
    this.terrain = LS.get('tterrain', true);
    this.pasoHoras = LS.get('tpaso', 3);
    this.acumHoras = ACUM_HORAS.includes(+LS.get('tacum', 24)) ? +LS.get('tacum', 24) : 24;
    this.verValores = LS.get('tvals', true);
    /* Claves NUEVAS el 29-09-2026: las viejas podían guardar el «apagado»
       de cuando las flechas mentían, y entonces no volverían nunca. */
    this.verBarbas  = LS.get('tbarbs2', true);
    /* Qué líneas van encima de la capa de color (25-10-2026, ver LINEAS); las isobaras del 24-10 siguen encendidas si lo estaban. */
    this.lineas = LS.get('tlineas', LS.get('tiso', false) ? 'iso' : null);
    if (this.lineas && !LINEAS[this.lineas]) this.lineas = null;
    this.verParticulas = LS.get('tpart2', true);
    this.verPeor = LS.get('tpeor', false);
    /* 17-09-2026, 10:50, suyo con el radar, el satélite y la
       reflectividad llenos de puntos rojos de las tormentas de Murcia:
       «en radar AEMET etc. no deberían salir, si no es un lío» · «solo
       en rayos, del resto no» · «si no, no se leen los de AEMET». Los
       rayos del mapa van APAGADOS de serie: solo si él pulsa «⚡ Rayos»
       (y sigue la regla de las capas donde pintan algo). Clave nueva
       para que su «encendido» guardado de antes no mande. */
    this.verRayos   = LS.get('trayos2', false);

    const el = document.querySelector('#mapc');
    /* ── LOS NÚMEROS, DENTRO DEL MAPA (17-10-2026) ──────────────────────
       Su pantallazo de las 10:21: «0,5» y «0» pisando la ventanita de la
       lluvia, otra vez. El arreglo del 15-10 (.omPop z-index 8 > .mvals 4)
       no podía funcionar: `.mapc` lleva `z-index:1`, que hace caja propia,
       y la ventanita vive DENTRO de esa caja mientras los números iban
       FUERA, encima de la caja entera. Ahora las tres capas de encima
       (partículas, números y barbas) se meten dentro del contenedor del
       mapa al crearlo, y ahí el 8 de la ventanita sí gana al 4. Antes de
       vaciar el contenedor se aparcan fuera, para no borrarlas. */
    const CAPAS_ENCIMA = ['mapParticulas', 'mapVals', 'mapBarbs'];
    for (const id of CAPAS_ENCIMA) {
      const n = document.getElementById(id);
      if (n && n.parentElement === el) el.parentElement.insertBefore(n, el.nextSibling);
    }
    el.innerHTML = `<div class="radar__ph">Cargando cartografía…</div>`;
    try {
      await this.libs();
      el.innerHTML = '';
      const p = S.place;

      // Menos peticiones simultáneas: es lo que provocaba los 429.
      if (maplibregl.config) maplibregl.config.MAX_PARALLEL_IMAGE_REQUESTS = 6;

      Peticiones.onCambio = (f) => this.avisoTeselas(f);
      this.vigilarMemoria();

      // La librería SOLO admite el esquema `om://`. Se intentó registrar un
      // segundo esquema `omdbz://` para la reflectividad y lo rechazaba con
      // "Invalid OM protocol URL", así que esa capa no cargaba NI UNA tesela.
      // Ahora hay un único protocolo y la escala de dBZ se pide con un
      // parámetro propio, que se quita antes de entregar la URL a la
      // librería para que no se confunda.
      /* La caché de bloques se cambia ANTES de la primera tesela: la
         instancia del protocolo es única y la crea getProtocolInstance()
         con los ajustes por defecto (los mismos con los que se pide luego,
         con o sin escala propia). Misma clase de caché que trae la
         librería, solo que con bloques de 256 KB (ver BLOQUE_OM). */
      this.ajustarCacheDeBloques();

      maplibregl.addProtocol('om', (params, ac) => {
        if (RE_NUBES_WINDY.test(params.url)) return nubesComoWindy(params, ac);   // la capa «Nubes», como Windy (28-10-2026)
        const { nombre, h } = partirMarca(marcaDe(params.url));
        const url = nombre ? limpiarMarca(params.url) : params.url;
        const E = nombre ? escalasPropias()[nombre] : null;
        // Con paso de 3 h («lluvia_x3») los cortes van ×3: la suma del
        // paso se pinta con el color que le toca por hora.
        const ajustes = E
          ? { ...OMWeatherMapLayer.defaultOmProtocolSettings,
              colorScales: { custom: escalaDelPaso(E.scale, h) } }
          : undefined;
        return Peticiones.conReintento(
          () => OMWeatherMapLayer.omProtocol({ ...params, url }, ac, ajustes), ac);
      });

      // Segundo protocolo idéntico pero con la escala de colores de dBZ:
      // así la misma lluvia se puede pintar como reflectividad de radar.



      this.map = new maplibregl.Map({
        container: el,
        style: (BASEMAPS.find(b => b.id === this.base) || BASEMAPS[0]).url,
        center: [p.lon, p.lat], zoom: 5.2, attributionControl: false,
      });
      for (const id of CAPAS_ENCIMA) { const n = document.getElementById(id); if (n) el.appendChild(n); }
      this.map.addControl(new maplibregl.NavigationControl({ showCompass:false }), 'top-left');
      this.map.addControl(new maplibregl.AttributionControl({ compact:true }), 'bottom-right');
      /* En el móvil MapLibre abre la atribución compacta al cargar y se
         come tres líneas de mapa (su captura del 28-09-2026). Se pliega
         al arrancar; el botón (i) la sigue abriendo. */
      if (typeof matchMedia === 'function' && matchMedia('(max-width: 700px)').matches)
        this.map.once('load', () => this.map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
      this.map.addControl(new maplibregl.ScaleControl({ unit:'metric' }), 'bottom-left');

      // El evento 'load' puede haber saltado ya, o tardar si el estilo va
      // lento. Sin esta salvaguarda el visor se quedaba colgado y no
      // llegaba a pedir los metadatos del modelo.
      await new Promise(r => {
        if (this.map.loaded()) return r();
        this.map.once('load', r);
        setTimeout(r, 9000);
      });

      /* Un PUNTO, no el globo de MapLibre (28-09-2026, suyo: «el globo rojo
         enorme no me deja ver ni los pueblos, como mínimo un puntito»).
         Un círculo de 12 px con borde blanco, centrado en el sitio. */
      const punto = document.createElement('div');
      punto.className = 'mpunto';
      punto.title = p.name;
      this._marcador = new maplibregl.Marker({ element: punto, anchor: 'center' })
        .setLngLat([p.lon, p.lat])
        .setPopup(new maplibregl.Popup({ offset:16 }).setText(p.name))
        .addTo(this.map);
      this._centro = `${p.lat},${p.lon}`;
      // Los rayos, también en la primera apertura, aunque apply() tarde.
      setTimeout(() => this.rayos(), 1500);

      this.relieve(); this.mar();
      // Al mover o ampliar el mapa se sigue precargando, y si estaba
      // reproduciéndose NO se detiene: solo se piden las teselas de la
      // nueva vista.
      this.map.on('moveend', () => { this.precargar(this._dir ?? 1); this.trasPintar(() => { this.valores(); this.barbas(); }); this.rayosPronto(); this.acumPronto(); });
      this.map.on('move', () => { this.limpiarValores(); this.limpiarBarbas(); });
      this.map.on('zoomend', () => { this._pedidas = new Set(); this.precargar(this._dir ?? 1); this.reaplicarPorZoom(); });
      this.map.on('click', e => this.consultar(e.lngLat));
      this.map.on('idle', () => this.vigilarEncima());   // costa, fronteras y relieve encima del color, siempre (25-10-2026)
      this.map.getCanvas().style.cursor = 'crosshair';
      try { sessionStorage.removeItem('mapaSinWebGL'); } catch {}   // ha cargado: la marca de «ya recargué» se borra
      this.ui();
      await elegirOrigenTeselas();
      await this.loadMeta();
    } catch (e) {
      /* ── WEBGL BLOQUEADO POR EL NAVEGADOR (18-09-2026, 14:46, su captura) ──
         Chrome, tras varias pérdidas de contexto en la misma página, deja
         de dar WebGL: «Web page caused context loss and was blocked ·
         Failed to initialize WebGL». Se cura RECARGANDO la página, así
         que se recarga sola UNA vez (marca en sessionStorage para no
         entrar en bucle); si vuelve a fallar, se dice en cristiano y con
         botón, no con el JSON del navegador. */
      const sinWebGL = /WebGL|context/i.test(String(e?.message || e));
      const marca = 'mapaSinWebGL';
      let yaRecargado = false;
      try { yaRecargado = sessionStorage.getItem(marca) === '1'; } catch {}
      if (sinWebGL && !yaRecargado) {
        try { sessionStorage.setItem(marca, '1'); } catch {}
        el.innerHTML = `<div class="radar__ph">El navegador ha cortado el dibujo del mapa (WebGL). Recargando…</div>`;
        setTimeout(() => location.reload(), 800);
        return;
      }
      el.innerHTML = sinWebGL
        ? `<div class="radar__ph"><b>El navegador ha bloqueado el dibujo del mapa (WebGL)</b> y no se ha arreglado recargando.
             Cierra otras pestañas o reinicia el navegador y vuelve a entrar.
             <button type="button" class="mbtn" onclick="location.reload()">Recargar</button>
             <small>${esc(String(e?.message || e).slice(0, 140))}</small></div>`
        : `<div class="radar__ph">No se ha podido cargar el mapa (${esc(e.message)}).</div>`;
    }
  },

  /* Carga diferida: nada de esto pesa en el arranque de la app. */
  /** La caché de bloques de la librería, con bloques de 256 KB (BLOQUE_OM).
   *  La instancia del protocolo es única y la crea getProtocolInstance()
   *  con los ajustes por defecto (64 KB); se cambia ANTES de la primera
   *  tesela. Lo usan open() y calentar(): los dos tienen que pedir los
   *  MISMOS bloques, o lo calentado no sirve (las URL `?rango=` cambian
   *  con el tamaño del bloque). */
  ajustarCacheDeBloques() {
    try {
      const inst = OMWeatherMapLayer.getProtocolInstance(OMWeatherMapLayer.defaultOmProtocolSettings);
      const vieja = inst?.omFileReader?.cache;
      if (vieja?.constructor && typeof vieja.blockSize === 'function' && vieja.blockSize() < BLOQUE_OM) {
        inst.omFileReader.cache = new vieja.constructor(BLOQUE_OM, BLOQUES_OM);
      }
    } catch (e) { console.warn('caché de bloques: se queda la de la librería', e); }
  },

  /* ═══════════════════════════════════════════════════════════════════
     PRECALENTAR EL MAPA AL ABRIR LA APP (14-09-2026)
     ───────────────────────────────────────────────────────────────────
     Suyo, esa noche, tras publicar los bloques por URL: «¿para que el
     mapa tire más rápido? … si es para mejoras, adelante».

     Con los bloques ya cacheables (ver instalarBloquesPorUrl), lo que
     sigue doliendo es el PRIMER toque de cada hora: cada bloque va
     borde → S3 (0,6-3 s) y ECMWF 25 km en frío son 31 bloques, 16,7 s
     medidos. Un calentado desde el servidor no vale: la caché del CDN
     de Vercel es por región, y lo que se pida desde un cron en
     Alemania no calienta el nodo de París que usan sus móviles.

     Así que se calienta DESDE EL PROPIO APARATO, sin abrir el mapa: a
     los 15 s de abrir la app, con la pestaña a la vista, se pide con la
     librería —la misma que usa el mapa, misma caché de bloques de
     256 KB— la tesela del sitio y sus vecinas (3×3 al zoom 5, que es lo
     que enseña el mapa al abrirse) de la hora actual del modelo y la
     capa que él tenga guardados. Eso deja los bloques en la caché HTTP
     del navegador (un día) y en el CDN de su región. Cuando toque
     «Mapa», la capa sale de la caché: milisegundos por bloque.

     Una vez por pasada del modelo y sitio (sello en localStorage), de
     una tesela en una, nunca con «ahorro de datos» activado ni en 2G, y
     se para en seco si abre el mapa (open() aborta). Los fallos se
     tragan: es un extra, no puede romper nada ni avisar de nada.

     Por qué no se hizo el 31-08 (nota en precargar): entonces cada
     bloque iba al origen y calentar EXPULSABA de la caché de 8 MB lo que
     se estaba mirando. Ahora un bloque expulsado vuelve de la caché
     HTTP en 10-30 ms, y la caché de bloques es de 32 MB (BLOQUES_OM).
     ═══════════════════════════════════════════════════════════════════ */
  async calentar() {
    if (this.map || this._calentando) return;
    try {
      if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
      const con = (typeof navigator !== 'undefined' && navigator.connection) || {};
      if (con.saveData || /2g/.test(String(con.effectiveType || ''))) return;
      const modelo = LS.get('tmodel', 'dwd_icon_eu');
      const L_ = TLAYERS.find(l => l.id === LS.get('tlayer', 'precipitation'));
      if (!L_?.v) return;                       // radar, satélite…: no hay .om que calentar
      const p = (typeof S !== 'undefined' && S.place) || null;
      if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
      await elegirOrigenTeselas();
      const meta = await jgetMeta(`${TILES}/${modelo}/latest.json`, { timeout: 12000 });
      const t = this.nowIndex(meta);
      const vt = meta?.valid_times?.[t];
      if (!vt) return;
      const sello = `${modelo}|${L_.v}|${meta.reference_time}|${vt}|${p.lat.toFixed(1)},${p.lon.toFixed(1)}`;
      if (LS.get('calentado', '') === sello) return;
      this._calentando = true;
      await this.libs();
      this.ajustarCacheDeBloques();
      const url = limpiarMarca(this.omUrl(L_.v, t, modelo, meta, L_) || '');
      if (!url) return;
      const ac = this._acCalor = new AbortController();
      const z = 5;
      const t0 = Date.now();
      let bien = 0;
      const tiles = tilesAlrededor(p.lat, p.lon, z);
      for (const [x, y] of tiles) {
        if (ac.signal.aborted) return;
        try {
          await OMWeatherMapLayer.omProtocol({ url: `${url}/${z}/${x}/${y}`, type: 'image' }, ac);
          bien++;
        } catch { /* una tesela que falle no para las demás */ }
      }
      if (bien) LS.set('calentado', sello);
      /* Y LAS DOS HORAS SIGUIENTES DEL DESLIZADOR (15-09-2026, 0:50): la
         tesela del sitio nada más, que es la que abre el fichero (cabecera
         e índice: lo que de verdad tarda). Con el paso que él tenga puesto
         (3 h de fábrica), como hace `precargar()` con el mapa abierto. Así
         mover la hora tampoco espera la primera vez. */
      this.pasoHoras = LS.get('tpaso', 3);
      const idx = this.indices(meta);
      const pos = idx.indexOf(t);
      let vecinas = 0;
      for (const off of [1, 2]) {
        const t2 = pos >= 0 ? idx[pos + off] : undefined;
        if (t2 === undefined || ac.signal.aborted) break;
        const u2 = limpiarMarca(this.omUrl(L_.v, t2, modelo, meta, L_) || '');
        if (!u2) continue;
        try {
          await OMWeatherMapLayer.omProtocol({ url: `${u2}/${z}/${tiles[0][0]}/${tiles[0][1]}`, type: 'image' }, ac);
          vecinas++;
        } catch { /* igual: un extra */ }
      }
      /* Y las dos capas que más mira además de la guardada, solo la tesela
         del sitio de la hora actual: Ráfagas y Temp. 850 (15-09-2026). */
      let otras = 0;
      for (const id of ['gusts', 't850']) {
        const L2 = TLAYERS.find(l => l.id === id);
        if (!L2?.v || L2.id === L_.id || ac.signal.aborted) continue;
        const u3 = limpiarMarca(this.omUrl(L2.v, t, modelo, meta, L2) || '');
        if (!u3) continue;
        try { await OMWeatherMapLayer.omProtocol({ url: `${u3}/${z}/${tiles[0][0]}/${tiles[0][1]}`, type: 'image' }, ac); otras++; }
        catch { /* extra */ }
      }
      console.info(`mapa precalentado: ${bien} teselas de ${modelo} + ${vecinas} horas siguientes + ${otras} capas en ${Math.round((Date.now() - t0) / 100) / 10} s`);
    } catch (e) {
      console.warn('precalentar mapa:', e?.message || e);
    } finally {
      this._calentando = false;
      this._acCalor = null;
    }
  },

  libs() {
    if (window.maplibregl && window.OMWeatherMapLayer) return Promise.resolve();
    const css = u => new Promise(ok => {
      const l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = u; l.onload = ok; l.onerror = ok;
      document.head.appendChild(l);
    });
    const js = u => new Promise((ok, err) => {
      const s = document.createElement('script');
      s.src = u; s.onload = ok;
      s.onerror = () => err(new Error('sin conexión'));
      document.head.appendChild(s);
    });
    // MapLibre venía de unpkg.com, un servidor de terceros. Dos problemas:
    // el service worker NO cachea nada de fuera, así que SIN COBERTURA el
    // mapa no arrancaba —y él trabaja en el monte—; y encima una
    // herramienta con la que se decide subir a una torre no puede
    // depender de que un CDN ajeno esté en pie. Ahora es local.
    return css('vendor/maplibre-gl.css')
      .then(() => js('vendor/maplibre-gl.js'))
      .then(() => js('vendor/openmeteo-weather-map-layer-0.0.20.js'));
  },

  /** Añade a la tira las 24 h anteriores a la pasada (ver `conPasado`) y deja el deslizador en la MISMA hora que se miraba. */
  async anadirPasado(m) {
    try {
      const modelo = this.model, viejas = [...(m.valid_times || [])];
      const antes = m.valid_times.length;
      await conPasado(m, modelo);
      if (this.meta !== m || this.model !== modelo || (this.usando?.meta && this.usando.meta !== m)) return;   // se cambió de modelo
      /* La hora que se mira se lee AHORA, cuando llega el pasado, no al pedirlo (22-10-2026). Suyo: «estás en viernes, cambias
         algo y salta a jueves». Al cambiar de modelo, loadMeta() pedía el pasado con el deslizador aún en «ahora» (jueves) y
         setModel() le llevaba después al viernes; al llegar el pasado se volvía a la hora apuntada al pedirlo: el jueves. */
      const mirada = new Date(viejas[this.t]).getTime();
      const sl = document.querySelector('#mapTime');
      if (sl) sl.max = Math.max(0, m.valid_times.length - 1);
      if (m.valid_times.length === antes) return;
      const i = m.valid_times.findIndex(t => new Date(t).getTime() === mirada);
      if (i >= 0) this.t = i;
      this._idx = null;
      this.ajustarSlider();
      this.ui();                 // los botones de modelo, con los días que llega ahora (ICON-EU: de «1.3d» a 5 días)
      this.stamp?.();
    } catch { /* sin pasado no pasa nada: la tira se queda como estaba */ }
  },

  /* ---------- Metadatos reales del modelo ---------- */
  async loadMeta() {
    this.status('leyendo modelo…');
    try {
      const m = await jgetMeta(`${TILES}/${this.model}/latest.json`, { timeout:15000 });
      this.meta = m;
      this.metaCache[this.model] = m;
      this.precargarMetas();   // el resto de fichas, en paralelo y de fondo
      const n = (m.valid_times || []).length;
      const sl = document.querySelector('#mapTime');
      sl.max = Math.max(0, n - 1);
      this.t = Math.min(this.nowIndex(m), Math.max(0, n - 1));
      sl.value = this.t;
      // Si venimos de una recarga por falta de memoria, a la hora de antes
      if (!this._recuperado) { this._recuperado = true; this.recuperarTrasRecarga(); }
      this.ui();
      this.apply();
      this.ocultarModeloCaido();
      this.anadirPasado(m);      // las 24 h de antes, de fondo: el mapa no espera por ellas
    } catch (e) {
      this.status('no se ha podido leer el modelo: ' + e.message);
      this.avisoModeloCaido(e);
    }
  },

  /** Paso más cercano a una hora concreta dentro de una lista de horas.
   *
   *  Cada modelo publica su propia lista de horas, y una capa sustituida
   *  usa la del modelo que la sirve. El número de paso NO se puede
   *  reutilizar entre listas: hay que buscar la hora equivalente.      */
  indiceDeHora(meta, fecha) {
    const T = meta?.valid_times ?? [];
    if (!T.length || !fecha) return null;
    let best = 0, bd = Infinity;
    T.forEach((t, i) => {
      const d = Math.abs(new Date(t).getTime() - fecha.getTime());
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  },

  /** EN VIVO: si se está en la última imagen de una capa observada, cuando caduque su lista se pide otra y se pasa sola a la
   *  nueva. Si te has ido a una hora pasada, has cambiado de capa o le has dado al play, no se te mueve nada. */
  seguirEnVivo(capa, tira) {
    clearTimeout(this._vivo);
    this._vivo = setTimeout(() => {
      const T = tira() || [];
      if (this.layer === capa && !this.playing && T.length && this.t === T.length - 1) { this._alFinal = true; this.apply(); }
    }, SAT_CATALOGO_MS + 1000);
  },



  /** El sello y la barra de estado de una imagen de satélite: la hora, y CUÁNTO hace, con el número de AHORA. */
  selloSat(L_, hora) {
    const st = document.querySelector('#mapStamp');
    const d = new Date(hora);
    const min = Math.round((Date.now() - d.getTime()) / 60000);
    if (st) {
      st.textContent = d.toLocaleString('es', { weekday:'short', day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
      st.style.color = min > 60 ? 'var(--warn)' : '';
      st.title = `Pasada de hace ${min} minutos`;
    }
    const cat = this._satCat, C = this._sat;
    if (cat && C) this.status(`${esc(cat.fuente)} · ${C.wms} · cada ${C.pasoMin} min · pasada de hace ${min} min`);
    this.avisoNoche(L_, d);
  },

  /** La hora que se está mirando ahora mismo, como fecha real.
   *
   *  Se lee de la lista del modelo QUE PINTA, que en una capa sustituida
   *  no es el que está seleccionado.                                   */
  horaMirada() {
    // Las dos capas de radar llevan su propia tira de imágenes, con sus
    // horas y sus intervalos de 10 minutos. Si se lee el meta de un
    // modelo con un paso de radar sale una hora que no es.
    if (this.layer === 'radar') {
      const t = this.radarFrames?.[this.t]?.time;
      return t ? new Date(t * 1000) : null;
    }
    if (this.layer === 'aemet') {
      const t = this._aemet?.[this.t]?.t;
      return t ? new Date(t) : null;
    }
    if (this.capaSat()) {
      const t = this._sat?.horas?.[this.t];
      return t ? new Date(t) : null;
    }
    const m = this.usando?.meta ?? this.meta;
    const v = m?.valid_times?.[this.t];
    return v ? new Date(v) : null;
  },

  /* ── LAS CAPAS OBSERVADAS VAN POR SU PROPIA TIRA ──────────────────
     Medido leyendo el código el 05-09-2026 (revisión del 04-09, área
     mapa): el deslizador del satélite recorría `_idx`, los índices del
     MODELO con el paso elegido. Con 12 fotogramas cada 15 min y el paso
     de fábrica de 3 h, `_idx = [0,3,6,9,12,…]`: la muesca 3 enseñaba el
     fotograma 9 (+2 h 15 en vez de +45 min) y de la muesca 4 en adelante
     `_sat.horas[12]` no existía y el pulgar saltaba solo al final. Dos
     tercios de la barra muertos. Y mientras se arrastraba, el sello
     escribía una hora de PREVISIÓN del modelo sobre una capa que solo
     tiene las últimas 2 h 45. Los botones ◀ ▶ sí iban fotograma a
     fotograma: dos mandos de la misma barra moviéndose distinto.

     Una sola puerta: si la capa es observada, aquí está su tira de
     horas (en milisegundos) y el deslizador va por ÍNDICE DE FOTOGRAMA;
     si es de modelo, devuelve null y se sigue por posiciones de `_idx`.
     Tira vacía = observada pero aún sin cargar: se queda en el 0 y
     setT() → apply() la carga.                                        */
  tiraObservada() {
    if (this.layer === 'radar') return (this.radarFrames ?? []).map(f => f.time * 1000);
    if (this.layer === 'radarprev') return (this._mixta ?? []).map(x => x.time);
    if (this.layer === 'aemet') return (this._aemet ?? []).map(x => x.t);
    if (this.capaSat())        return (this._sat?.horas ?? []).map(h => new Date(h).getTime());
    return null;
  },

  /** El sello de hora de una capa observada, como lo escribe su apply:
   *  el satélite lleva día y mes (sus pasadas cruzan medianoche y se
   *  miran de un día para otro); radar y AEMET, día de la semana y hora. */
  selloObservado(d) {
    const f = { weekday: 'short', hour: '2-digit', minute: '2-digit' };
    if (this.capaSat()) Object.assign(f, { day: '2-digit', month: 'short' });
    return d.toLocaleString('es', f);
  },

  /** Coloca el paso en la hora pedida dentro de una tira de imágenes.
   *
   *  Vale para radar, donde no hay valid_times sino fotogramas sueltos.
   *  Si la hora pedida cae fuera de la tira (el radar solo tiene pasado
   *  reciente) se queda en el extremo más cercano, que es lo honrado:
   *  nunca se inventa un fotograma que no existe.                     */
  pasoEnTira(horas) {
    if (!horas?.length) return 0;
    if (this._alFinal) { this._alFinal = false; this.horaPedida = null; return horas.length - 1; }   // ver setLayer
    if (!this.horaPedida) return Math.min(this.t, horas.length - 1);
    const objetivo = this.horaPedida.getTime();
    this.horaPedida = null;
    let best = 0, bd = Infinity;
    horas.forEach((h, i) => { const d = Math.abs(h - objetivo); if (d < bd) { bd = d; best = i; } });
    return best;
  },

  /* ── «AHORA» ES DEL MODELO QUE PINTA, NO DEL SELECCIONADO (21-09-2026)
     ──────────────────────────────────────────────────────────────────
     Todo lo demás del deslizador ya iba por `this.usando?.meta ?? this.meta`
     —`indices()`, la tira de horas, el sello, las barbas, los valores—.
     Esto se quedó con `this.meta`, el modelo ELEGIDO. Y en una capa
     sustituida no son el mismo: eliges ECMWF HRES, la capa la pinta
     ICON-EU, y sus listas de horas ni tienen la misma longitud ni el
     mismo paso.

     Dos sitios lo leen, y los dos son de los que él usa:
       · el botón **Ahora**, que calculaba el índice en la lista del
         elegido y lo aplicaba al deslizador del que pinta: te llevaba a
         otra hora, sin decir nada;
       · el sello verde «Hora actual», que se encendía sobre el
         fotograma equivocado — y un «ahora» en verde sobre una previsión
         de dentro de seis horas es peor que no tener sello.

     El arreglo estaba escrito veinte líneas más abajo, en `indices()`, y
     no se había aplicado a esta hermana. `loadMeta()` sí quiere el
     elegido, y por eso se lo pasa a mano: allí acaba de leer su ficha y
     el deslizador ya está dimensionado con ella. */
  nowIndex(meta = this.usando?.meta ?? this.meta) {
    const T = meta?.valid_times ?? [];
    if (!T.length) return 0;
    const now = Date.now();
    let best = 0, bd = Infinity;
    T.forEach((t, i) => {
      const d = Math.abs(new Date(t).getTime() - now);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  },

  /** Todas las capas se ofrecen: las que este modelo no publique se
   *  pintarán con otro modelo, avisando. */
  available() { return TLAYERS; },

  /** ¿Esta capa la publica el modelo elegido? */
  propia(l) {
    // Las capas de mar tienen sus propios modelos: no son «de otro modelo».
    return l.id === 'radar' || l.id === 'aemet' || !!l.sat || !!l.modelos
        || (this.meta?.variables ?? []).includes(l.v);
  },


  /** URL del fichero .om exacto para una variable y un paso de tiempo.
   *
   *  El parámetro `time_step` de la librería recalcula por su cuenta qué
   *  pasada usar y acaba pidiendo carpetas que aún no existen ("File not
   *  found"). Aquí se construye la ruta con los DOS datos que publica el
   *  propio modelo en latest.json — `reference_time` (la pasada) y
   *  `valid_times[t]` (la hora) — así que lo que se pide es siempre un
   *  fichero que el servidor tiene de verdad.
   *
   *    …/{modelo}/AAAA/MM/DD/HH00Z/AAAA-MM-DDTHHMM.om?variable=…
   */
  omUrl(variable, t, modelo = this.model, meta = this.meta, capa = null) {
    const vt  = meta?.valid_times?.[t];
    const ref = meta?.pasadaDe?.[new Date(vt).getTime()] ?? meta?.reference_time;   // las horas de antes, de su pasada (conPasado)
    if (!ref || !vt) return null;
    const R = new Date(ref), V = new Date(vt);
    if (isNaN(R) || isNaN(V)) return null;
    const p2 = n => String(n).padStart(2, '0');
    const dir  = `${R.getUTCFullYear()}/${p2(R.getUTCMonth()+1)}/${p2(R.getUTCDate())}/${p2(R.getUTCHours())}00Z`;
    const file = `${V.getUTCFullYear()}-${p2(V.getUTCMonth()+1)}-${p2(V.getUTCDate())}`
               + `T${p2(V.getUTCHours())}${p2(V.getUTCMinutes())}`;
    // Parámetros de calidad de la librería oficial:
    //  interpolation=cubic → sin escalones entre celdas del modelo
    //  tile_size=512       → el doble de píxeles por tesela
    //  color_blend=true    → degradado continuo en vez de bandas planas
    // MEDIDO: 'cubic' + tile_size 512 multiplicaba por 25 el tiempo de la
    // primera tesela de cada hora (9,4 s frente a 0,37 s). El suavizado
    // final lo hace MapLibre con raster-resampling, que es gratis.
    // Ojo: hay dos capas con la variable `precipitation` (Precipitación y
    // Reflectividad). Buscar por variable devolvía siempre la primera, así
    // que Reflectividad nunca llegaba a usar el protocolo de dBZ.
    const L_ = capa || TLAYERS.find(l => l.id === this.layer && l.v === variable)
            || TLAYERS.find(l => l.v === variable);
    /* ── LA LLUVIA, SIN CUADRADOS (17-09-2026, 14:15, portátil) ────────
       Suyo, con AguaceroWx al lado: «más fino» · «no en cuadrados» · «si
       puedes». La librería admite nearest, linear, cubic y monotone. Con
       `linear` la malla de 25 km del ECMWF se ve a cuadrados redondeados;
       `monotone` (cúbica monótona) redondea entre nodos SIN pasarse por
       encima ni por debajo de lo que dan los nodos —la cúbica normal sí
       rebasa, y eso sería pintar más agua de la que hay—. MEDIDO en
       producción con los datos ya en caché, 4 teselas z5 del ECMWF 25 km:
       linear 194 ms · monotone 260 ms. Nada que ver con la medición vieja
       de 'cubic' + tile_size 512 (×25), que era la tesela doble. Solo en
       las capas de lluvia por ahora, que es lo que pidió. */
    const q = new URLSearchParams({ variable, interpolation: interpolacionDe(L_) });
    if (L_?.arrows)   q.set('arrows', 'true');     // barbas de viento
    if (L_?.contours) q.set('contours', 'true');   // isobaras / isohipsas
    if (L_?.contours && L_?.intervals) q.set('intervals', L_.intervals.join(','));   // dónde van las líneas (ver LINEAS)
    /* Degradado continuo entre cortes en las escalas cuyos cortes NO son
       listones suyos: reflectividad (bandas de 5 dBZ que dibujaban la
       malla, «se ve pixelado lo verde»), base y tope convectivos, tapa,
       agua precipitable e isocero (sus capturas de las 16:21: bloques).
       En Ráfagas y CAPE los cortes son SUS listones y tienen que verse
       como saltos; en Presión las bandas son las isobaras. MEDIDO 14-09:
       en ECMWF HRES (rejilla gaussiana reducida) la librería ignora la
       interpolación —linear y nearest dan la misma imagen— y las celdas se
       ven siempre; el degradado es lo único que las suaviza. */
    if (ESCALAS_SUAVES.has(L_?.escala)) q.set('color_blend', 'true');
    // Las escalas propias se piden con la marca de arriba sobre el mismo
    // esquema `om://`. Registrar un esquema aparte NO funciona: la librería
    // devuelve "Invalid OM protocol URL" y la capa se queda sin una sola
    // tesela, con el mapa en blanco y sin decir nada.
    /* La suma del paso, por hora: con paso de 3 h la marca va como
       «lluvia_x3» y el protocolo escala los cortes (ver ACUMULADAS). */
    const h = esAcumulada(variable) ? horasDelPaso(meta?.valid_times, t) : 1;
    /* «Nubes» como Windy (28-10-2026): las medias y altas que publique el modelo van en la URL y el protocolo junta las tres. */
    if (L_?.comoWindy && variable === L_.v && L_.id === this.layer) {
      const otras = [L_.con, L_.alta].map(x => (x && (!meta?.variables || meta.variables.includes(x))) ? x : '');
      if (otras.some(Boolean)) q.set('nubes_windy', otras.join('.'));
    }
    if (L_?.escala) q.set(MARCA, h > 1 ? `${L_.escala}_x${h}` : L_.escala);  // se retira antes de llamar a la librería
    return `om://${TILES}/${modelo}/${dir}/${file}.om?${q}`;
  },


  /* ---------- Sustitución de modelo por capa ----------
     Si el modelo que has elegido no publica la capa que quieres ver, en
     vez de hacerla desaparecer se busca otro modelo que sí la tenga.

     REGLA: eso SIEMPRE se dice en pantalla. Nunca vas a ver una capa
     creyendo que es ECMWF cuando en realidad es GFS. El aviso sale en
     la barra de estado y en un cartel sobre el mapa.                  */

  metaCache: {},

  async metaDe(modelo) {
    if (this.metaCache[modelo]) return this.metaCache[modelo];
    const m = await jgetMeta(`${TILES}/${modelo}/latest.json`, { timeout: 12000 });
    this.metaCache[modelo] = m;
    return m;
  },

  /** Orden de preferencia para sustituir: primero los globales completos. */
  /** Orden en el que se busca un modelo que sí publique la capa.
   *
   *  Primero los EUROPEOS de área limitada: cubren Euskadi entera y sus
   *  ficheros son mucho más pequeños que los globales. MEDIDO: con
   *  ICON global, «Tope convectivo» tardaba más de 30 s en aparecer; es
   *  el fichero más pesado de todos. ICON-EU publica lo mismo y pesa una
   *  fracción.
   *
   *  ICON-D2 (2 km) iba después de ICON-EU porque se creía que Euskadi le
   *  quedaba «en el borde». MEDIDO el 26-08-2026: no le queda en el borde,
   *  es que NO LLEGA — 0 de 12 emplazamientos con dato. Se saca de la lista
   *  de sustitutos: sustituir una capa por un modelo que aquí no tiene
   *  nada es cambiar un hueco por otro hueco, y encima con nombre nuevo.
   *  Sigue elegible a mano (su botón ya avisa), pero no se elige solo.
   *  Los globales quedan de último recurso. */
  /* ── EL SUSTITUTO TIENE QUE LLEGAR A DONDE ESTÁS MIRANDO ───────────
     Cazado por él el 01-09-2026, siguiendo tifones: puso **GFS** (global),
     pidió **CAPE** —que GFS no publica como capa— y la app se lo
     sustituyó por **ICON-EU**… estando el mapa en Filipinas. Resultado:
     cartel de «capa sustituida», mapa en blanco y, al pinchar, «ICON-EU
     no tiene valor en este punto».

     La sustitución en sí estaba bien y avisaba —eso es correcto—, pero
     **elegía el sustituto mirando solo la calidad, no la cobertura**. Un
     modelo europeo no sirve de sustituto en Asia por muy fino que sea.

     Ahora la lista se ordena según DÓNDE está el mapa: dentro del hueco
     europeo, primero los finos de aquí (que es lo suyo para su trabajo);
     fuera, primero los globales. Los de área limitada quedan detrás, no
     se quitan: si el mapa vuelve a Europa, vuelven a ser los primeros. */
  alternativas() {
    const EUROPEOS = ['dwd_icon_eu', 'meteofrance_arpege_europe',
                      'knmi_harmonie_arome_europe', 'meteofrance_arome_france_hd'];
    const GLOBALES = ['ecmwf_ifs', 'ecmwf_ifs025', 'ncep_gfs013', 'ncep_gfs025', 'dwd_icon'];

    /* Caja generosa de Europa: si el centro del mapa cae fuera, ningún
       modelo de área limitada de los nuestros va a tener dato ahí. */
    let enEuropa = true;
    try {
      const c = this.map?.getCenter?.();
      if (c) enEuropa = c.lat > 27 && c.lat < 72 && c.lng > -32 && c.lng < 45;
    } catch { /* sin mapa todavía: se deja el orden de siempre */ }

    return enEuropa ? [...EUROPEOS, ...GLOBALES] : [...GLOBALES, ...EUROPEOS];
  },

  /** Devuelve con qué modelo y metadatos hay que pintar esta capa. */
  /** Se traen TODAS las fichas de modelo a la vez y se dejan en caché.
   *  Antes se pedían de una en una según hacían falta, y la primera capa
   *  que necesitaba sustituto se comía 1,4 s solo en averiguar con qué
   *  modelo pintarla. Son ficheros pequeños y van a otro servidor
   *  distinto al de las teselas, así que no estorban. */
  precargarMetas() {
    if (this._metasPedidas) return;
    this._metasPedidas = true;
    Promise.allSettled([...this.alternativas(), ...MODELOS_OLAS].map(m => this.metaDe(m))).then(() => this.ui());
  },

  /** Cuántos días de previsión publica un modelo. MEDIDO: va de 2 días
   *  (AROME, ICON-D2) a 16 (GFS). Los de más detalle son los que menos
   *  lejos llegan, y eso hay que verlo ANTES de elegir, no después de
   *  buscar en vano una hora que ese modelo no tiene. */
  diasDe(modelo) {
    const m = modelo === this.model ? this.meta : this.metaCache[modelo];
    const vt = m?.valid_times;
    if (!vt?.length) return null;
    /* Cuánto llega HACIA DELANTE, desde la pasada: con las 24 h de antes (conPasado) contar desde la primera hora daba «AROME HD 3.1d»
       a un modelo que llega a 2 días (19-10-2026). */
    const desde = m.reference_time ? new Date(m.reference_time) : new Date(vt[0]);
    const h = (new Date(vt[vt.length - 1]) - desde) / 3600000;
    return Math.round(h / 24 * 10) / 10;
  },

  /** Al cruzar el zoom 6 con ECMWF HRES cargado se vuelve a pintar: de
   *  lejos con el de 25 km, de cerca con el de 9 km (misma capa, misma hora). */
  reaplicarPorZoom() {
    if (!this.map || this.model !== 'ecmwf_ifs' || !this.usando || this.usando.mar) return;
    const lejos = hresDeLejos(this.model, this.map.getZoom());
    if (!!this.usando.porZoom === lejos) return;
    this.horaPedida = this.horaMirada();
    this.cancelarPrecarga();
    this.soltarMemoria();
    this.apply();
  },

  async resolverModelo(L_) {
    if (!L_?.v) return null;
    /* ── CAPAS DE MAR (19-09-2026) ───────────────────────────────────
       Su lista de modelos es otra: ningún modelo de aire publica olas y
       ningún modelo de olas publica ráfagas. Se busca SOLO en la lista
       de la capa, primero lo que ya esté en caché, y se marca `mar`
       para que el cartel diga con qué modelo de olas se pinta. No es
       una «sustitución» (no hay nada que sustituir), así que
       `sustituido` va en falso y la barra no grita CAPA SUSTITUIDA. */
    if (L_.modelos) {
      /* En ORDEN, no «lo que esté en caché primero»: medido en local el
         19-09, con el segundo en caché y el primero sin pedir, salía el
         segundo. Las fichas van precargadas (precargarMetas), así que
         esperar la del primero no cuesta nada. */
      for (const alt of L_.modelos) {
        let m = this.metaCache[alt];
        if (!m) { try { m = await this.metaDe(alt); } catch { continue; } }
        if (m?.variables?.includes(L_.v)) return { modelo: alt, meta: m, sustituido: false, mar: true };
      }
      return null;
    }
    /* HRES solo de cerca (ver hresDeLejos): de lejos, el de 25 km. */
    if (hresDeLejos(this.model, this.map?.getZoom?.())) {
      let m = this.metaCache['ecmwf_ifs025'];
      if (!m) { try { m = await this.metaDe('ecmwf_ifs025'); } catch { m = null; } }
      if (m?.variables?.includes(L_.v)) return { modelo: 'ecmwf_ifs025', meta: m, sustituido: true, porZoom: true };
    }
    if (this.meta?.variables?.includes(L_.v)) {
      return { modelo: this.model, meta: this.meta, sustituido: false };
    }
    // Primero, lo que ya esté en caché: es instantáneo y evita esperar
    // a una petición por cada modelo que no valga.
    for (const alt of this.alternativas()) {
      if (alt === this.model) continue;
      const m = this.metaCache[alt];
      if (m?.variables?.includes(L_.v)) return { modelo: alt, meta: m, sustituido: true };
    }
    for (const alt of this.alternativas()) {
      if (alt === this.model || this.metaCache[alt]) continue;
      let m = null;
      try { m = await this.metaDe(alt); } catch { continue; }
      if (m?.variables?.includes(L_.v)) {
        return { modelo: alt, meta: m, sustituido: true };
      }
    }
    return null;
  },

  /* ---------- Calentar las capas con las que decides ----------
     MEDIDO: abrir una variable por primera vez cuesta 2 s de media y
     hasta 7,9 s. Una vez abierta, la siguiente tesela son 198 ms.

     Ráfagas, Precipitación y CAPE son las tres con las que se decide si
     alguien sube a una torre, y se salta entre ellas constantemente.
     Se abren en segundo plano, de una en una y por la misma cola que
     limita las peticiones, para que el salto sea inmediato y sin
     saturar el servidor.                                            */

  CLAVES: ['gusts', 'precipitation', 'cape'],

  calentarClaves() {
    clearTimeout(this._cal);
    this._cal = setTimeout(async () => {
      if (!this.map || !this.usando) return;
      const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
      const centro = this.tilesVisibles(z)[0];
      if (!centro) return;
      this._pedidas ??= new Set();

      for (const id of this.CLAVES) {
        if (id === this.layer) continue;
        const L_ = TLAYERS.find(l => l.id === id);
        if (!L_?.v) continue;
        let R = null;
        try { R = await this.resolverModelo(L_); } catch { continue; }
        if (!R) continue;
        const u = this.omUrl(L_.v, this.t, R.modelo, R.meta);
        if (!u) continue;
        const k = `${limpiarMarca(u)}/${z}/${centro[0]}/${centro[1]}`;
        if (this._pedidas.has(k)) continue;
        this._pedidas.add(k);
        try {
          await Peticiones.conReintento(
            () => OMWeatherMapLayer.omProtocol({ url: k, type: 'image' }, new AbortController()), null, 3, false);
        } catch { /* si no entra, la capa se abrirá al pulsarla; y no cuenta como trozo sin cargar */ }
      }
    }, 1800);
  },


  /* ---------- Fotogramas en memoria ----------
     El motivo del retardo: cada hora del modelo es un fichero distinto
     que hay que bajar y descodificar, y antes, al cambiar de hora, se
     tiraba el trabajo ya hecho y había que rehacerlo al volver.

     Ahora cada hora ya vista se queda como una capa propia con opacidad
     0, y cambiar de hora es solo encender una y apagar otra: instantáneo,
     como el radar. Se guardan hasta 14 horas y se van soltando las más
     lejanas para no comerse la memoria.                               */




  /** Enciende la hora pedida y apaga las demás. */




  /** Suelta las horas más alejadas de la que estás viendo. */


  /** Deja listas en segundo plano las horas siguientes, ya como capas. */





  /* ---------- Paso temporal ----------
     Windy y Ventusky animan de 3 en 3 horas, no hora a hora. Por eso
     van fluidos: descargan la tercera parte de ficheros y cada paso
     enseña un cambio de verdad, no un movimiento que casi no se aprecia.

     `pasoHoras` decide cada cuántas horas del modelo se salta. El
     deslizador recorre solo esas horas; las intermedias siguen existiendo
     y se pueden ver poniendo el paso a 1 h.                            */

  pasoHoras: 3,

  /** Índices reales del modelo que recorre el deslizador. */
  indices(meta = this.usando?.meta ?? this.meta) {
    const T = meta?.valid_times ?? [];
    if (!T.length) return [];
    /* ── LA HORA DE ARRANQUE NO TIENE LLUVIA (19-10-2026) ──────────────
       En una capa ACUMULADA (lluvia, nieve) el primer paso de la pasada —su hora de arranque, `reference_time`— no trae la variable:
       no hay nada sumado todavía. Medido en su pantalla: AROME HD a las 05:00, «Variable: precipitation not found» y «6 trozos del
       mapa sin cargar». Ese paso no se ofrece en la tira: no hay dato que enseñar. */
    const L_ = TLAYERS.find(l => l.id === this.layer);
    const arranque = meta?.reference_time ? new Date(meta.reference_time).getTime() : NaN;
    const desde = (esAcumulada(L_?.v) && T.length > 1 && new Date(T[0]).getTime() <= arranque
                   && !meta?.pasadaDe?.[new Date(T[0]).getTime()]) ? 1 : 0;   // si esa hora la sirve una pasada anterior, sí tiene lluvia
    if (this.pasoHoras <= 1) return T.map((_, i) => i).slice(desde);
    const t0 = new Date(T[desde]).getTime();
    const out = [];
    let objetivo = t0;
    for (let i = desde; i < T.length; i++) {
      const ti = new Date(T[i]).getTime();
      if (ti + 1 >= objetivo) { out.push(i); objetivo = ti + this.pasoHoras * 3600e3; }
    }
    return out;
  },

  /** Ajusta el deslizador al paso elegido, conservando la hora mirada. */
  ajustarSlider() {
    const idx = this.indices();
    this._idx = idx;
    const sl = document.querySelector('#mapTime');
    if (!sl || !idx.length) return;
    sl.max = idx.length - 1;
    // Buscar la posición más cercana a la hora que se estaba viendo
    let mejor = 0, d = Infinity;
    idx.forEach((ti, k) => { const dd = Math.abs(ti - this.t); if (dd < d) { d = dd; mejor = k; } });
    this._pos = mejor;
    sl.value = mejor;
    this.t = idx[mejor];
  },

  /** Mueve el deslizador por posiciones, no por horas del modelo.
   *  En una capa observada la posición ES el fotograma (ver
   *  tiraObservada): nada de traducir por `_idx`, que es del modelo. */
  irAPosicion(pos) {
    const T = this.tiraObservada();
    if (T) {
      const t = Math.max(0, Math.min(Math.max(0, T.length - 1), +pos || 0));
      const sl = document.querySelector('#mapTime');
      if (sl) sl.value = t;
      this.setT(t);
      return;
    }
    const idx = this._idx ?? this.indices();
    const p = Math.max(0, Math.min(idx.length - 1, +pos));
    this._pos = p;
    this.setT(idx[p]);
  },

  setPaso(h) {
    if (h === this.pasoHoras) return;
    this.pasoHoras = h; LS.set('tpaso', h);
    this._fuente = null;
    this.ajustarSlider();
    this.ui();
    this.apply();
  },

  /* La descarga completa de la línea de tiempo se ha RETIRADO.
     Motivo medido: cada hora del modelo es un fichero de unos 42 MB.
     Bajarlas todas en segundo plano saturaba la conexión y las teselas
     que el usuario estaba mirando se quedaban esperando detrás. Peor el
     remedio que la enfermedad. Ahora solo se adelantan 2 horas. */

  /* ---------- Pintar ---------- */
  async apply() {
    if (!this.map || !this.meta) return;
    const L_ = TLAYERS.find(l => l.id === this.layer);
    if (!L_) return;
    this._arreglosEncima = 0;   // ver vigilarEncima
    this.rotulo(null);   // solo lo vuelve a poner stamp(), que es de las capas de modelo: nunca la hora de un modelo sobre el satélite

    Peticiones.reset();
    this._fallosCerrados = false;
    // El cartel de «cargando» de la capa ANTERIOR se apaga aquí. Si no,
    // al pasar a Radar observado seguía poniendo «Cargando Reflectividad»,
    // que es otra vez el rótulo diciendo una cosa y la pantalla otra.
    clearInterval(this._relojCarga);
    this.cargando(false);
    this.quitarCapasDeDatos(!!TLAYERS.find(l => l.id === this.layer)?.acum);
    // Y los números de la capa ANTERIOR se borran ya. Si no, mientras
    // carga la nueva se quedan en pantalla bajo el nombre de la nueva:
    // el 24-08-2026 el mapa ponía «Humedad» con los 1013, 1012 de la
    // presión encima. Un número bajo la etiqueta equivocada engaña más
    // que un hueco.
    this.limpiarValores();
    this.limpiarBarbas();
    /* ── Y EL CARTEL DE «CAPA SUSTITUIDA», TAMBIÉN (21-09-2026) ───────
       Se apagaba solo en el camino largo, al final de apply(). Pero
       Radar, Radar+previsión, AEMET y los satélites salen por las cuatro
       líneas de aquí abajo ANTES de llegar allí: venías de una capa
       sustituida —CAPE con ICON, por ejemplo—, pulsabas Radar observado,
       y el cartel «lo pinta ICON porque tu modelo no publica esta capa»
       se quedaba clavado encima del radar, que no lo pinta ningún
       modelo. El mismo fallo que los números de la capa anterior bajo la
       etiqueta de la nueva, y aquí al lado está su arreglo. */
    this.avisoSustitucion(null);

    /* Los rayos van encima de cualquier capa, también de las dos que
       salen por aquí antes de llegar al final de apply() (09-09-2026). */
    /* Windy en directo: su visor encima del mapa; cualquier otra capa lo quita (23-10-2026). */
    if (L_.windy) { this.applyWindy(L_); this.relieveSegunCapa(); return; }
    this.quitarWindy();
    if (L_.id === 'radar') { this.applyRadar(); setTimeout(() => this.rayos(), 600); return; }
    if (L_.id === 'radarprev') { this.applyMixta(); setTimeout(() => this.rayos(), 600); return; }
    if (L_.id === 'aemet') { this.applyAemet(); setTimeout(() => this.rayos(), 600); return; }
    if (L_.sat) { this.applySatelite(L_); setTimeout(() => this.rayos(), 600); return; }

    // ¿Este modelo publica la capa, o hay que ir a buscarla a otro?
    const R = await this.resolverModelo(L_);
    if (!R) {
      this.status(`ningún modelo disponible publica ${L_.name.toLowerCase()}`);
      this.avisoSustitucion(null);
      return;
    }
    const cambioFuente = this._fuente !== `${R.modelo}|${this.layer}`;
    if (cambioFuente) { this._fuente = `${R.modelo}|${this.layer}`; }
    this.usando = R;

    // El paso se ajusta a la lista de horas del modelo que REALMENTE
    // pinta, que en una capa sustituida no es el elegido.
    //
    // OJO con los dos espacios de numeración: `this.t` es el índice de la
    // hora dentro del modelo, pero el deslizador va por POSICIONES, que con
    // paso de 3 h son muchas menos. Traducir de uno a otro es trabajo de
    // ajustarSlider(); tocar sl.value a mano descuadraba el deslizador.
    {
      const n = R.meta.valid_times.length;
      if (this.horaPedida) {
        // Venimos de cambiar de capa: a la hora equivalente, no al mismo paso
        this.t = this.indiceDeHora(R.meta, this.horaPedida) ?? 0;
        this.horaPedida = null;
      } else if (this.t > n - 1) {
        this.t = Math.min(this.nowIndex(R.meta), n - 1);
      }
      this.ajustarSlider();
    }
    this.avisoSustitucion(R.sustituido || R.mar ? R.modelo : null, R.porZoom, !!R.mar);

    this.ajustarSlider();

    // Una sola capa, sin fotogramas superpuestos. El sistema de mantener
    // varias horas montadas a la vez se probó y dejaba el mapa en blanco:
    // más vale una capa que se ve que un truco de velocidad que no pinta.
    /* La lluvia acumulada no usa teselas: se suma sobre una rejilla de la API. */
    if (L_.acum) {
      /* stamp() escribe «AROME HD · pasada…» en la barra: va ANTES, y pintarAcum pone al final el modelo con que SUMA de
         verdad (si el elegido no cubre la zona es otro y la barra decía el equivocado, medido en su panel el 16-10-2026). */
      this.stamp(); this.legend();
      await this.pintarAcum(L_, R);
      this.trasPintar(() => { this.rayos(); });
      return;
    }

    const url = this.omUrl(L_.v, this.t, R.modelo, R.meta);
    if (!url) { this.status('sin hora válida para esta capa'); return; }

    try {
      // Las capas DENSAS (punto de rocío, temperatura, humedad…) pintan
      // todo el mapa de color, y con 0,58 el relieve que va debajo
      // desaparecía. Aitor lo dijo el 25-08-2026: «apenas se ve la tierra,
      // el relieve». En el monte saber dónde está el cordal y dónde el
      // valle importa, porque el viento no es el mismo. Bajado a 0,46:
      // el color se sigue leyendo y la sombra del terreno se transparenta.
      // El deslizador CAPA sigue mandando por encima de esto.
      /* Y el 31-08 pidió lo otro: «el contraste, sobre todo los mapas
         apagados», con Meteored al lado. Las dos peticiones son suyas y
         las dos valen: CON el relieve puesto se transparenta (0,6, algo
         más de color que el 0,46 de entonces) — SIN relieve no hay nada
         que ver debajo y el color va a plena potencia, como Meteored.
         El botón Relieve de la barra es ahora también el mando del
         contraste, y el deslizador CAPA sigue mandando por encima. */
      /* Sus dos peticiones (25-08 «que se vea el relieve» y 31-08 «el
         contraste, mapas apagados») se sirven A LA VEZ con el truco de
         los mapas profesionales: el COLOR va pleno y la SOMBRA del
         terreno se dibuja ENCIMA, suave. Ya no hay que elegir. */
      this.sueloParaNubes(ESCALAS_BLANCAS.has(L_.escala), L_);
      this.sueloParaLluvia(CON_SUELO_NEGRO.has(L_.escala));
      /* La nube blanca a 0,75 sobre el mar azul acero salía lavada (visto
         en su Chrome el 15-09 a las 13:20): las capas de nubes van casi
         opacas. El deslizador CAPA solo puede subirla, no bajarla. */
      /* Y las capas de lluvia sobre el suelo negro van casi opacas (≥ 0,95):
         al 75 % del deslizador el color se lavaba con el fondo y se leía
         sin contraste (suyo, 18-09-2026 14:30, con AguaceroWx al lado:
         «y no el fondo, el contraste en general»). El deslizador CAPA
         solo puede subirla, como en las nubes. */
      const op = opacidadDeCapa(L_, this.base, this.opacity);
      this.map.addSource('omSrc', {
        type:'raster', tiles:[`${url}/{z}/{x}/{y}`], tileSize:256, maxzoom:12,
        attribution:'Datos de modelo: Open-Meteo',
      });
      this.map.addLayer({
        id:'omLayer', type:'raster', source:'omSrc',
        paint:{ 'raster-opacity': op, 'raster-fade-duration': 120,
                'raster-resampling': 'linear', ...(ESCALAS_BLANCAS.has(L_.escala) ? (nubeGrisEnClaro(L_, this.base) ? NUBE_EN_CLARO : {})
                    : CON_SUELO_NEGRO.has(L_.escala) ? VIVOS : COPIADAS_TAL_CUAL.has(L_.escala) ? {} : VIVOS_FUERTES) },
      }, this.firstLabelLayer());
      /* La sombra del terreno, POR ENCIMA del color y rebajada: así el
         cordal y el valle se siguen leyendo sin lavar la capa. */
      if (this.terrain && this.map.getLayer('hillLayer')) {
        try {
          this.map.moveLayer('hillLayer', this.firstLabelLayer());
          /* Bajo las capas de lluvia la sombra se apaga: sobre el suelo
             negro dejaba la tierra gris y el verde flojo se leía como
             musgo (sus capturas del 18-09 a las 17:00). El botón Relieve
             no cambia, y en las demás capas la sombra sigue al 32 %. */
          /* Sin relieve también bajo las nubes (08-10-2026, «no se parece
             todavía» a Windy): el sombreado blanquecino aclaraba el suelo
             marrón y lo despejado parecía velo. */
          this.map.setPaintProperty('hillLayer', 'raster-opacity', (this.base !== 'claro' && (CON_SUELO_NEGRO.has(L_.escala) || ESCALAS_BLANCAS.has(L_.escala))) ? 0 : 0.32);   // en Claro no hay suelo que tape el relieve
        } catch {}
      }

      /* La de encima solo si ESTE modelo publica esa variable: AROME no
         trae nieve en teselas, y pedirla era una capa de «trozos sin
         cargar». Se dice abajo, en el sello, qué falta. */
      /* Las nubes medias y altas ya no van en capas aparte (omLayer3 y omLayer4, del 26 y 27-10-2026): desde el 28-10 la capa
         «Nubes» las junta con las bajas en UNA imagen y la pinta con la rampa de Windy (ver nubesComoWindy). */
      const publicaEncima = !!L_.encima && (!R.meta?.variables || R.meta.variables.includes(L_.encima));
      /* Se guarda para el sello (stamp), que es lo que se lee: un status
         suelto aquí lo pisaba el sello un instante después (visto en
         producción con AROME, build 1432). */
      this._sinEncima = (L_.encima && !publicaEncima) ? L_.encima : null;
      if (publicaEncima) {
        const u2 = this.omUrl(L_.encima, this.t, R.modelo, R.meta, L_.encimaEscala ? { escala: L_.encimaEscala } : null);
        if (u2) {
          this.map.addSource('omSrc2', {
            type:'raster', tiles:[`${u2}/{z}/{x}/{y}`], tileSize:256, maxzoom:12 });
          /* ENCIMA de verdad: firstLabelLayer() devuelve la capa que sigue al
             último relleno, y en este punto esa capa es omLayer, así que la
             segunda quedaba DEBAJO de la primera (medido el 15-09-2026 en su
             Chrome: sombra de lluvia invisible bajo la nube blanca). */
          this.map.addLayer({ id:'omLayer2', type:'raster', source:'omSrc2',
            paint:{ 'raster-opacity':0.9, 'raster-resampling':'linear' } },
            this.encimaDe(this.map.getLayer('omLayer3') ? 'omLayer3' : 'omLayer'));
        }
      }

      /* ISOBARAS ENCIMA DE CUALQUIER CAPA (24-10-2026). Suyo, con Meteoblue delante: «las isobaras me gustaría que tenga».
         Las de Presión y Geopotencial salen solas; en el resto, con el botón «Isobaras»: presión a nivel del mar del MISMO
         modelo y la MISMA hora que pinta la capa. Si ese modelo no la publica, no se dibujan y se dice. */
      if (L_.contours) this.isobaras(url);
      else if (this.lineas) {
        /* Si el modelo no publica esa variable se piden las del europeo, y su catálogo puede no estar cargado aún (25-10-2026:
           con AROME HD las isotermas no salían y NO SE DECÍA). Se carga; y si ni así hay líneas, la barra lo dice. */
        let u = this.isoUrl(R);
        const prestada = LINEAS[this.lineas].prestada || ISO_PRESTADAS;
        if (!u && !this.metaCache?.[prestada]) { try { await this.metaDe(prestada); } catch { /* sin catálogo: se dice abajo */ } u = this.isoUrl(R); }
        this._sinLineas = u ? null : LINEAS[this.lineas].corto;
        if (u) this.isobaras(u, ISO_ZMAX, LINEAS[this.lineas]);
      } else this._sinLineas = null;
      this.costaEncima();
      /* Los nombres, legibles en cualquier capa: se rehacen aquí porque
         al cambiar de capa o de fondo el estilo se vuelve a montar. */
      this.etiquetasLegibles();
    } catch (e) {
      this.status('la capa no ha podido dibujarse: ' + e.message);
      return;
    }

    this.vigilarCarga(L_);
    this.precargar(this._dir ?? 1);
    this.calentarClaves();
    this.stamp();
    this.legend();
    this.trasPintar(() => { this.valores(); this.barbas(); this.rayos(); });
  },

  /** Altura del sol sobre el horizonte, en grados, en un punto y momento.
   *
   *  Fórmula astronómica estándar (declinación y ángulo horario). No hace
   *  falta más precisión: aquí solo se quiere saber si hay luz o no.   */
  alturaSol(fecha, lat, lon) {
    const rad = Math.PI / 180;
    const d = (fecha.getTime() / 86400000) + 2440587.5 - 2451545.0;
    const g = (357.529 + 0.98560028 * d) * rad;
    const q = 280.459 + 0.98564736 * d;
    const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
    const e = (23.439 - 0.00000036 * d) * rad;
    const dec = Math.asin(Math.sin(e) * Math.sin(L));
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / rad / 15;
    const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
    const h = (gmst + lon / 15 - ra) * 15 * rad;
    const sen = Math.sin(lat * rad) * Math.sin(dec)
              + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(h);
    return Math.asin(Math.max(-1, Math.min(1, sen))) / rad;
  },

  /** Aviso cuando una capa que necesita sol se está mirando de noche.
   *
   *  Tormentas y Visible se hacen con los canales solares. De noche el
   *  satélite sigue mandando imagen, pero sale NEGRA. Y un mapa negro se
   *  lee como "aquí no hay nubes", que puede ser exactamente lo contrario
   *  de lo que está pasando. Así que se dice con todas las letras y se le
   *  manda al infrarrojo, que sí ve de noche.                          */
  avisoNoche(L_, cuando) {
    if (!L_?.sol || !this.map) { this.avisoSustitucion(null); return false; }
    const c = this.map.getCenter();
    const alt = this.alturaSol(cuando, c.lat, c.lng);
    if (alt > 3) { this.avisoSustitucion(null); return false; }
    // ¿Amanece o anochece? Media hora más tarde lo dice. Sin esto el
    // aviso ponía «el sol está casi puesto» a las 8 de la mañana, con el
    // sol saliendo: Aitor lo vio el 24-08-2026 a las 08:15. El número
    // era bueno (3°) y la frase, al revés.
    const luego = this.alturaSol(new Date(cuando.getTime() + 1800e3), c.lat, c.lng);
    const sube  = luego > alt;
    const grados = `${alt.toFixed(0)}°`;
    const titular = alt < 0
      ? (sube ? 'Todavía es de noche: esta capa no ve nada.'
              : 'De noche esta capa no ve nada.')
      : 'Con el sol tan bajo, esta capa apenas ve.';
    const donde = alt < 0
      ? (sube ? `el sol aún no ha salido (${grados})`
              : `el sol ya se ha puesto (${grados})`)
      : (sube ? `el sol acaba de salir (${grados} sobre el horizonte)`
              : `el sol está a punto de ponerse (${grados})`);
    const el = document.querySelector('#mapSust');
    if (el) {
      el.hidden = false; el.dataset.k = 'noche';
      el.innerHTML = `<b>${titular}</b> Funciona con luz del sol, y a esta hora `
        + `${donde}. <b>Lo negro no es «sin nubes», es «sin luz».</b> `
        + (sube ? 'Según suba el sol irá mejorando. ' : '')
        + 'Para ver la nube ahora, usa <b>Nubes (infrarrojo)</b>.';
    }
    return true;
  },

  /** La clave de satélite de la capa activa, o null si no es de satélite. */
  capaSat() {
    return TLAYERS.find(l => l.id === this.layer)?.sat ?? null;
  },

  /** Satélite de EUMETSAT: la nube que HAY, no la que calcula un modelo.
   *
   *  Va como fuente WMS de MapLibre. Dos cuidados que no son adorno:
   *
   *  · SE FIJA LA HORA en cada petición. Sin `time`, el servidor sirve
   *    cada cuadro de la pasada que le pilla más a mano y la imagen sale
   *    con COSTURAS: trozos de mapa de momentos distintos pegados. Se vio
   *    al probarlo el 23-08-2026.
   *
   *  · LAS HORAS VIENEN DE /satelite, no se calculan aquí. Medido el
   *    05-09-2026: el catálogo de EUMETSAT declara un INTERVALO
   *    (inicio/fin/PT15M), a más de 15 min del fin el WMS devuelve un
   *    502 vacío —que pintado es «no hay nubes»— y a menos, la pasada
   *    vecina con otra etiqueta. Por eso /satelite recorta el intervalo
   *    a lo que ya ha pasado y comprueba con un GetMap que la última
   *    hora se sirve antes de dársela a este mapa.                     */
  async applySatelite(L_) {
    const st = document.querySelector('#mapStamp');
    const sl = document.querySelector('#mapTime');
    try {
      /* El catálogo vale para todas las capas, pero CADUCA (19-10-2026). Antes se pedía una vez por sesión: con la app abierta
         una hora, la última imagen era la de cuando entraste. EUMETSAT publica cada 5-10 min. */
      if (this._satCat && !(Date.now() - (this._satCatT ?? 0) < SAT_CATALOGO_MS)) this._satCat = null;
      if (!this._satCat) {
        /* Mientras llega (la primera vez, ~6 s medidos el 06-10-2026) no
           se deja la leyenda ni la hora de la capa de ANTES encima del
           mapa en blanco: su captura de las 19:14 enseñaba «Tormentas»
           con la barra de «Precipitación · mm/h» y «20:00» —una hora que
           el satélite aún no tiene—. Se dice que está cargando. */
        document.querySelector('#mapLegend').hidden = true;
        if (st) { st.textContent = 'cargando…'; st.style.color = ''; st.title = ''; }
        this.status('leyendo el catálogo de EUMETSAT…');
        this._satCat = await jget(API.sat, { n: 12 }, { timeout: 15000 });
        this._satCatT = Date.now();
      }
      const cat = this._satCat;
      if (cat?.error || !cat?.capas?.[L_.sat]) {
        throw new Error(cat?.reason || 'EUMETSAT no ofrece esta capa ahora');
      }
      const C = cat.capas[L_.sat];
      this._sat = C;

      sl.max = C.horas.length - 1;
      this.t = this.pasoEnTira(C.horas.map(h => new Date(h).getTime()));
      if (this.t >= C.horas.length) this.t = C.horas.length - 1;
      sl.value = this.t;

      const hora = C.horas[this.t];
      const q = new URLSearchParams({
        service: 'WMS', version: '1.1.1', request: 'GetMap',
        layers: C.wms, styles: L_.satEstilo || '', format: 'image/png', transparent: 'true',
        srs: 'EPSG:3857', width: '512', height: '512', time: hora,
      });
      const url = `${cat.wms}?${q}&bbox={bbox-epsg-3857}`;

      ['satLayer'].forEach(id => { if (this.map.getLayer(id)) this.map.removeLayer(id); });
      ['satSrc'].forEach(id => { if (this.map.getSource(id)) this.map.removeSource(id); });

      this.map.addSource('satSrc', { type: 'raster', tiles: [url], tileSize: 512 });
      /* Los rayos del satélite vienen en tonos pálidos y a la escala de Europa se perdían; opacos y más vivos se leen (19-10-2026,
         probado en pantalla antes de ponerlo). */
      const vivo = L_.sat === 'rayos'   // «más tirando a rojo» (suyo, visto en pantalla): EUMETSAT ignora un estilo propio (SLD_BODY, medido), así que se retoca aquí
        ? { 'raster-opacity': 1, 'raster-saturation': 1, 'raster-contrast': 0.45, 'raster-hue-rotate': -22, 'raster-brightness-max': 0.85 }
        : { 'raster-opacity': this.opacity };
      this.map.addLayer({ id: 'satLayer', type: 'raster', source: 'satSrc',
        paint: { ...vivo, 'raster-fade-duration': 0 } },
        this.firstLabelLayer());

      document.querySelector('#mapLegend').hidden = true;
      this.selloSat(L_, hora);   // lo que se ve es de hace un rato: la última pasada tarda en salir
      this.relieveSegunCapa();

      /* EN VIVO: si estás en la última imagen, cuando caduque el catálogo se pide otra vez y se pasa sola a la nueva. Si te has
         ido a una hora pasada o le has dado al play, no se te mueve nada. */
      this.seguirEnVivo(this.layer, () => (this._sat === C ? C.horas : []));
    } catch (err) {
      ['satLayer'].forEach(id => { if (this.map.getLayer(id)) this.map.removeLayer(id); });
      ['satSrc'].forEach(id => { if (this.map.getSource(id)) this.map.removeSource(id); });
      document.querySelector('#mapLegend').hidden = true;
      if (st) { st.textContent = '—'; st.style.color = 'var(--warn)'; }
      // Nunca un mapa en blanco callado
      this.status(`No se ha podido traer el satélite (${String(err.message || err).slice(0, 70)}). `
        + `No se pinta nada: un mapa sin nubes NO significa que el cielo esté despejado.`);
      this._satCat = null;      // que se reintente al volver a entrar
    }
  },

  /* ── LLUVIA ACUMULADA: LA REJILLA, LA SUMA Y LA IMAGEN (16-10-2026) ───── */
  acumPronto() {
    if (!TLAYERS.find(l => l.id === this.layer)?.acum) return;
    clearTimeout(this._acumDeb);
    this._acumDeb = setTimeout(() => this.apply(), 700);
  },
  setAcumHoras(h) {
    if (!ACUM_HORAS.includes(h) || h === this.acumHoras) return;
    this.acumHoras = h; LS.set('tacum', h);
    this.ui();
    if (TLAYERS.find(l => l.id === this.layer)?.acum) this.apply();
  },
  /** Pide la lluvia de las `n` horas que terminan en `fin` a una rejilla que cubre lo que se ve, y la suma. */
  async rejillaAcum(R, fin, n) {
    const om = modeloEnApi(R.modelo);
    if (!om) throw new Error('este modelo no se puede acumular: elige otro en la barra de modelos');
    const b = this.map.getBounds();
    /* La caja se ajusta HACIA FUERA a grados enteros: mover el mapa un poco o cambiar de hora da la MISMA petición
       y no se vuelve a pedir nada. Pedir de nuevo en cada gesto agotó el cupo por minuto (429) y la capa se quedó vacía. */
    const lat0 = Math.min(85, Math.ceil(Math.max(b.getNorth(), b.getSouth()))), lat1 = Math.max(-85, Math.floor(Math.min(b.getNorth(), b.getSouth())));
    const lon0 = Math.floor(b.getWest()), lon1 = Math.ceil(b.getEast());
    const ancho = lon1 - lon0, m0 = mercY(lat0), m1 = mercY(lat1);
    const prop = Math.abs(m0 - m1) / (ancho * Math.PI / 180) || 1;
    let nx = Math.round(Math.sqrt(ACUM_PUNTOS / prop)); nx = Math.max(6, Math.min(40, nx));
    let ny = Math.round(nx * prop);                     ny = Math.max(6, Math.min(40, ny));
    while (nx * ny > ACUM_PUNTOS) { if (nx >= ny) nx--; else ny--; }
    const finMs = new Date(fin).getTime();
    const clave = [om, lat0, lat1, lon0, lon1, nx, ny].join('|');   // SIN la hora: la serie guardada vale para cualquier hora que cubra
    this._acumMem ??= new Map();
    let E = this._acumMem.get(clave);
    if (!(E && finMs - (n - 1) * 3600e3 >= E.t0 && finMs <= E.t1)) {
      if (this._acumFrio && Date.now() < this._acumFrio) throw new Error('Open-Meteo pide esperar un minuto; se reintenta solo');
      const lats = [], lons = [];
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        lats.push(latDeMerc(m0 + (m1 - m0) * (j / (ny - 1))).toFixed(3));
        lons.push((lon0 + ancho * (i / (nx - 1))).toFixed(3));
      }
      const hh = d => d.toISOString().slice(0, 13) + ':00';
      /* Una sola petición para 72 h hacia atrás y 96 hacia delante (tope: la última hora del modelo): el peso por punto
         no cambia hasta 14 días, así que cuanto más cubra, menos veces se pide. */
      const ultimo = new Date(R.meta?.valid_times?.at(-1) || fin).getTime();
      const t0 = finMs - 71 * 3600e3, t1 = Math.max(finMs, Math.min(ultimo, finMs + 96 * 3600e3));
      const pedir = o => jget(API.fc, { latitude: lats.join(','), longitude: lons.join(','), models: o, hourly: 'precipitation',
        timezone: 'UTC', start_hour: hh(new Date(t0)), end_hour: hh(new Date(t1)) }, { timeout: 20000 });
      const alLimite = e => {
        this._acumFrio = Date.now() + 61000;
        clearTimeout(this._acumReint);
        this._acumReint = setTimeout(() => { if (TLAYERS.find(l => l.id === this.layer)?.acum) this.apply(); }, 62000);
        return new Error('Open-Meteo ha pedido esperar un minuto (límite por minuto); se reintenta solo');
      };
      let d, omUsado = om, sustituido = null;
      try { d = await pedir(om); }
      catch (e) {
        if (/429/.test(String(e.message))) throw alLimite(e);
        /* 400 «No data for this location»: el modelo (AROME HD, ICON-D2…) solo cubre parte de la caja y la API rechaza
           TODA la petición. Se suma con el modelo global y se DICE en la barra; en blanco no se deja (16-10-2026). */
        const alt = modeloEnApi(ACUM_RESPALDO);
        if (!/400/.test(String(e.message)) || !alt || alt === om) throw e;
        try { d = await pedir(alt); omUsado = alt; sustituido = ACUM_RESPALDO; }
        catch (e2) { throw /429/.test(String(e2.message)) ? alLimite(e2) : e2; }
      }
      const L = Array.isArray(d) ? d : [d];
      E = { t0, t1, series: L.map(p => p?.hourly?.precipitation), om: omUsado, sustituido };
      this._acumMem.set(clave, E);
      if (this._acumMem.size > 4) this._acumMem.delete(this._acumMem.keys().next().value);
    }
    const val = E.series.map(s => acumDeSerie(s, E.t0, finMs, n));
    return { nx, ny, val, lat0, lat1, lon0, lon1, om: E.om, n, sustituido: E.sustituido };
  },
  async pintarAcum(L_, R) {
    const fin = R.meta?.valid_times?.[this.t];
    const n = this.acumHoras;
    if (!fin) { this.status('sin hora válida para esta capa'); return; }
    this.status(`Sumando la lluvia de las ${n} horas hasta la hora del mapa…`);
    const pedido = this._acumN = (this._acumN || 0) + 1;
    let G;
    try { G = await this.rejillaAcum(R, fin, n); }
    catch (e) {
      if (pedido !== this._acumN) return;
      ['acumLayer'].forEach(id => { if (this.map.getLayer(id)) this.map.removeLayer(id); });
      ['acumSrc'].forEach(id => { if (this.map.getSource(id)) this.map.removeSource(id); });
      this.status(`Lluvia acumulada: no se ha podido calcular (${String(e.message || e).slice(0, 80)}). `
        + `No se pinta nada: un mapa en blanco no significa que no llueva.`);
      return;
    }
    if (pedido !== this._acumN || this.layer !== L_.id) return;       // llegó tarde
    const E = escalasPropias().acum;
    const url = imagenAcum(G, E.scale.breakpoints, E.scale.colors);
    this._acumUsado = { om: G.om, sustituido: G.sustituido };          // el popup pregunta a ESTE modelo, el mismo que pintó
    const coords = [[G.lon0, G.lat0], [G.lon1, G.lat0], [G.lon1, G.lat1], [G.lon0, G.lat1]];
    /* SIN PARPADEO: si la imagen ya está puesta se le CAMBIA la foto; nunca se quita y se vuelve a montar
       (eso dejaba el mapa en blanco un instante en cada cambio de hora). */
    const src = this.map.getSource('acumSrc');
    if (src && this.map.getLayer('acumLayer')) src.updateImage({ url, coordinates: coords });
    else {
      if (src) this.map.removeSource('acumSrc');
      this.map.addSource('acumSrc', { type: 'image', url, coordinates: coords });
      this.map.addLayer({ id: 'acumLayer', type: 'raster', source: 'acumSrc',
        paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'linear', ...VIVOS } },   // colores fuertes, suyo (16-10-2026; un poco más el 24-10)
        this.firstLabelLayer());
    }
    if (!this.map.getLayer('sueloLluviaLayer')) this.sueloParaLluvia(true);
    const validos = G.val.filter(Number.isFinite), maxv = validos.length ? Math.max(...validos) : null;
    const nombre = TMODELS.find(m => m.id === (G.sustituido || R.modelo))?.name || G.sustituido || R.modelo;
    const aviso = G.sustituido ? ` · ${esc(TMODELS.find(m => m.id === R.modelo)?.name || R.modelo)} no cubre toda esta zona: sumado con ${esc(nombre)}` : '';
    this.status(`Lluvia acumulada · litros por m² (1 mm = 1 litro) en las ${n} h hasta la hora del mapa · suma de la previsión de ${esc(nombre)}`
      + `${aviso} en una rejilla de ${G.nx}×${G.ny} puntos${maxv !== null ? ` · lo más alto de lo que se ve: ${coma(maxv, maxv < 10 ? 1 : 0)}` : ''}`);
  },
  /** Al pulsar: lo caído en ese punto en 6, 12, 24, 48 y 72 horas hasta la hora del mapa. */
  async consultarAcum(lngLat) {
    const R = this.usando;
    if (!R?.meta) return;
    const fin = R.meta.valid_times[this.t];
    const nombre = TMODELS.find(m => m.id === R.modelo)?.name || R.modelo;
    this.cerrarPopups();
    const pop = new maplibregl.Popup({ offset: 10, closeButton: true, className: 'omPop' })
      .setLngLat(lngLat).setHTML('<b>Sumando la lluvia…</b>').addTo(this.map);
    (this._pops ||= []).push(pop);
    try {
      /* El MISMO modelo con que se pintó la imagen: si la zona obligó a sumar con otro, preguntar al elegido daba 0,0 litros
         bajo una mancha azul (medido en su panel el 16-10-2026). */
      const om = this._acumUsado?.om || modeloEnApi(R.modelo);
      if (!om) throw new Error('este modelo no se puede acumular');
      const f = new Date(fin), i = new Date(f.getTime() - 71 * 3600e3);
      const hh = d => d.toISOString().slice(0, 13) + ':00';
      const pedir = o => jget(API.fc, { latitude: lngLat.lat.toFixed(4), longitude: lngLat.lng.toFixed(4), models: o,
        hourly: 'precipitation', timezone: 'UTC', start_hour: hh(i), end_hour: hh(f) }, { timeout: 12000 });
      let d, quien = this._acumUsado?.sustituido
        ? `${TMODELS.find(x => x.id === this._acumUsado.sustituido)?.name || this._acumUsado.sustituido} (${nombre} no cubre toda la zona del mapa)` : nombre;
      try { d = await pedir(om); }
      catch (e) {                      // punto fuera del dominio del modelo: se suma con el global y se dice
        const alt = modeloEnApi(ACUM_RESPALDO);
        if (!/400/.test(String(e.message)) || !alt || alt === om) throw e;
        d = await pedir(alt);
        quien = `${TMODELS.find(x => x.id === ACUM_RESPALDO)?.name || ACUM_RESPALDO} (${nombre} no llega a este punto)`;
      }
      const sr = d?.hourly?.precipitation;
      const filas = ACUM_HORAS.map(h => [h, sumaAcum(Array.isArray(sr) ? sr.slice(sr.length - h) : null, h)]);
      const cuando = f.toLocaleString('es', { weekday:'short', day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
      pop.setHTML(`<b>Lluvia acumulada</b> <span class="pa__r">hasta ${esc(cuando)}</span>`
        + `<div class="pa"><table>${filas.map(([h, v]) => `<tr><td${h === this.acumHoras ? ' class="pa__on"' : ''}>últimas ${h} horas</td>`
          + `<td><b>${Number.isFinite(v) ? coma(v, v < 10 ? 1 : 0) : '—'}</b> litros</td></tr>`).join('')}</table>`
        + `<div class="pa__p">litros por metro cuadrado (1 mm = 1 litro) · ${esc(quien)}<br>${lngLat.lat.toFixed(3)}, ${lngLat.lng.toFixed(3)}</div></div>`);
    } catch (e) {
      pop.setHTML(`<b>No se ha podido sumar</b><br><small>${esc(String(e.message || e).slice(0, 90))}</small>`);
    }
  },

  /** Radar de AEMET como superposición de imagen, dentro de la app. */
  async applyAemet() {
    try {
      /* La lista CADUCA (21-10-2026): antes se hacía una vez por sesión y con la app abierta una hora se quedaba en la de entrar. */
      if (!this._aemet || !(Date.now() - (this._aemetT ?? 0) < SAT_CATALOGO_MS)) {
        this._aemet = await AEMET_RADAR.vigentes(8); this._aemetT = Date.now();
      }
      const F = this._aemet;
      const sl = document.querySelector('#mapTime');
      sl.max = F.length - 1;
      this.t = this.pasoEnTira(F.map(x => x.t));
      if (this.t >= F.length) this.t = F.length - 1;
      sl.value = this.t;

      const f = F[this.t];
      ['aemetLayer'].forEach(id => { if (this.map.getLayer(id)) this.map.removeLayer(id); });
      ['aemetSrc'].forEach(id => { if (this.map.getSource(id)) this.map.removeSource(id); });

      // Se limpia el fondo antes de pintar: si no, tapa el mapa entero.
      // Si la limpieza falla, NO se pinta la imagen cruda haciendo como
      // si nada: se dice que no se ha podido y se deja el mapa limpio.
      let limpia;
      /* Un «Failed to fetch» suelto (red que parpadea, función de Vercel
         arrancando) no es que AEMET no esté: el 10-09-2026 a las 11:02
         salió el cartel con el servidor respondiendo en 0,2 s. Se
         reintenta una vez a los 1,5 s antes de decir que no hay radar. */
      try { limpia = await limpiarRadarAemet(f.url); }
      catch (err1) {
        this.status('Radar AEMET: primer intento fallido, reintentando…');
        await new Promise(r => setTimeout(r, 1500));
        try { limpia = await limpiarRadarAemet(f.url); }
        catch (err) {
          /* 18-10-2026: AEMET dejó de publicar el radar a las 03:30 (su propio catálogo se quedó ahí, 17 horas) y el cartel decía
             «respondió 404», que suena a fallo de la app. Se dice de quién es la falta y qué mirar mientras. */
          this.status(`Radar AEMET no disponible ahora mismo (${err.message}): AEMET no tiene la imagen más reciente del radar. `
                    + `Es cosa suya, no de la app. Mientras, mira Radar observado, Radar + previsión o Reflectividad (esta es estimada). `
                    + `No se pinta nada: un mapa en blanco no significa que no llueva.`);
          document.querySelector('#mapLegend').hidden = true;
          return;
        }
      }
      this._ecoAemet = limpia;

      const [[w, s2], [e, n]] = AEMET_RADAR.bounds;
      this.map.addSource('aemetSrc', {
        type: 'image', url: limpia.url,
        coordinates: [[w, n], [e, n], [e, s2], [w, s2]],   // NO, NE, SE, SO
      });
      this.map.addLayer({ id:'aemetLayer', type:'raster', source:'aemetSrc',
        paint:{ 'raster-opacity': this.opacity, 'raster-fade-duration': 0 } },
        this.firstLabelLayer());

      const d = new Date(f.t);
      const st = document.querySelector('#mapStamp');
      st.textContent = d.toLocaleString('es', { weekday:'short', hour:'2-digit', minute:'2-digit' });
      st.style.color = '';
      document.querySelector('#mapLegend').hidden = true;
      this.avisoSustitucion(null);
      // Distinguir "no llueve" de "no hay dato" es lo que más importa aquí.
      const pc = (100 * this._ecoAemet.eco / this._ecoAemet.total);
      const cuanto = this._ecoAemet.eco === 0
        ? 'sin eco en los radares de AEMET'
        : `eco de lluvia en el ${pc < 0.1 ? '<0,1' : pc.toFixed(1)} % del territorio`;
      /* Su captura del 20-12-2026, 21:25: WeatherWise (EUMETNET) con lluvia en
         Euskadi y tormentas en el sur de Francia, y esta capa casi en blanco.
         No era fallo: AEMET solo junta SUS radares. En blanco ahí se leía
         «no llueve», así que se dice en la barra. */
      this.status(`Radar AEMET · compuesto nacional · observación real, no previsión · ${cuanto}`
        + ' · OJO: solo radares de España — Francia no sale y en Euskadi la lluvia baja se escapa; para eso, «Radar + previsión»');
      this.relieveSegunCapa(); this.costaEncima();
      this.seguirEnVivo('aemet', () => this._aemet);
    } catch (e) {
      this.status('radar de AEMET no disponible: ' + e.message);
    }
  },

  /* ── RADAR + PREVISIÓN: la tira mixta ──────────────────────────────
     Fotogramas del radar observado (RainViewer: pasado + media hora de
     extrapolación) y, a continuación, las horas del modelo de
     reflectividad hasta 24 h. Cada paso sabe lo que es. */
  async applyMixta() {
    try {
      if (!this.radarFrames || !(Date.now() - (this._radarT ?? 0) < SAT_CATALOGO_MS)) {
        const d = await jget(API.rain, {}, { timeout:12000 });
        this.radarHost = d.host;
        this.radarFrames = [...(d.radar?.past ?? []), ...(d.radar?.nowcast ?? [])];
        this._radarT = Date.now();
      }
      const LR = TLAYERS.find(l => l.id === 'refl');
      const R = await this.resolverModelo(LR);
      if (!R) throw new Error('ningún modelo publica la reflectividad');
      this.usando = R;
      const radar = (this.radarFrames || []).map(f => ({ kind:'radar', time: f.time * 1000, f }));
      const ultimoRadar = radar.length ? radar[radar.length - 1].time : Date.now();
      const T = R.meta?.valid_times ?? [];
      const modelo = [];
      T.forEach((iso, i) => {
        const ms = new Date(iso).getTime();
        if (ms > ultimoRadar && ms <= ultimoRadar + 24 * 3600e3) modelo.push({ kind:'modelo', time: ms, i });
      });
      this._mixta = [...radar, ...modelo];
      if (!this._mixta.length) throw new Error('sin imágenes');
      const sl = document.querySelector('#mapTime');
      sl.max = this._mixta.length - 1;
      /* Se abre en el ÚLTIMO fotograma observado (el «ahora» del radar), o
         en la hora que se estaba mirando si vienes de otra capa. */
      const tiempos = this._mixta.map(x => x.time);
      if (this.horaPedida) this.t = this.pasoEnTira(tiempos);
      else { const fut = tiempos.findIndex(h => h > Date.now()); this.t = fut < 0 ? tiempos.length - 1 : Math.max(0, fut - 1); }
      if (this.t >= this._mixta.length) this.t = this._mixta.length - 1;
      sl.value = this.t;
      this.frameMixta(this.t);
      this.legend();
    } catch (e) {
      this.status('radar + previsión no disponible: ' + e.message);
    }
  },

  frameMixta(t) {
    const x = this._mixta?.[t];
    if (!x || !this.map) return;
    const st = document.querySelector('#mapStamp');
    const d = new Date(x.time);
    const hora = d.toLocaleString('es', { weekday:'short', hour:'2-digit', minute:'2-digit' });
    const M = TMODELS.find(m => m.id === this.usando?.modelo);
    const nombre = M?.name || this.usando?.modelo || 'modelo';
    try {
      if (x.kind === 'radar') {
        const url = `${this.radarHost}${x.f.path}/256/{z}/{x}/{y}/4/1_1.png`;
        if (this.map.getSource('radarSrc')) this.map.getSource('radarSrc').setTiles([url]);
        else {
          /* RainViewer solo sirve teselas hasta z7: de z8 en adelante
           devuelve una imagen «Zoom Level Not Supported» (medido el
           10-09-2026 en 256 y 512 px). Con maxzoom 12 el mapa las pedía y
           al acercarse a Calpe el radar se quedaba en blanco o con
           cajitas grises. Con 7, el mapa estira la de z7. */
        this.map.addSource('radarSrc', { type:'raster', tileSize:256, maxzoom:RAINVIEWER_ZMAX, tiles:[url] });
          this.map.addLayer({ id:'radarLayer', type:'raster', source:'radarSrc',
            paint:{ ...RADAR_FUERTE, 'raster-opacity': Math.max(this.opacity, RADAR_OPACIDAD_MIN) } }, this.firstLabelLayer());
        }
        if (this.map.getLayer('omLayer')) this.map.setLayoutProperty('omLayer', 'visibility', 'none');
        this.map.setLayoutProperty('radarLayer', 'visibility', 'visible');
        const pasado = x.time <= Date.now();
        if (st) { st.textContent = `${hora} · ${pasado ? 'radar' : 'radar, extrapolado'}`; st.style.color = pasado ? '' : 'var(--warn)';
                  st.title = pasado ? 'Observado (RainViewer)' : 'Extrapolación a corto plazo'; }
      } else {
        const LR = TLAYERS.find(l => l.id === 'refl');
        const url = this.omUrl('precipitation', x.i, this.usando.modelo, this.usando.meta, LR);
        if (!url) return;
        if (this.map.getSource('omSrc')) this.map.getSource('omSrc').setTiles([`${url}/{z}/{x}/{y}`]);
        else {
          this.map.addSource('omSrc', { type:'raster', tiles:[`${url}/{z}/{x}/{y}`], tileSize:256, maxzoom:12,
                                        attribution:'Datos de modelo: Open-Meteo' });
          /* Con la pintura de la Reflectividad, que es el mismo dato (27-10-2026, suyo con la previsión de ECMWF delante: «más
             saturación a esto también»): esta capa se montaba sin saturación ni contraste y con la opacidad del deslizador sin el
             mínimo de las capas de lluvia, y salía más pálida que la Reflectividad pintando lo mismo. */
          this.map.addLayer({ id:'omLayer', type:'raster', source:'omSrc',
            paint:{ 'raster-opacity': opacidadDeCapa(LR, this.base, this.opacity), 'raster-fade-duration': 120, 'raster-resampling': 'linear', ...VIVOS } },
            this.firstLabelLayer());
        }
        if (this.map.getLayer('radarLayer')) this.map.setLayoutProperty('radarLayer', 'visibility', 'none');
        this.map.setLayoutProperty('omLayer', 'visibility', 'visible');
        if (st) { st.textContent = `${hora} · previsión ${nombre}`; st.style.color = 'var(--acc)'; st.title = 'Previsión del modelo, reflectividad estimada'; }
      }
      const nRadar = this._mixta.filter(y => y.kind === 'radar').length;
      this.status(`radar observado (${nRadar} imágenes, RainViewer) y después previsión ${nombre} (${this._mixta.length - nRadar} h)`);
    } catch (e) {
      this.status('radar + previsión: ' + e.message);
    }
  },

  /* Radar observado, dentro del mismo mapa (sin salir de la app). */
  async applyRadar() {
    try {
      /* La lista CADUCA (21-10-2026), como la del satélite: RainViewer saca imagen cada 10 min. */
      if (!this.radarFrames || !(Date.now() - (this._radarT ?? 0) < SAT_CATALOGO_MS)) {
        const d = await jget(API.rain, {}, { timeout:12000 });
        this.radarHost = d.host;
        this.radarFrames = [...(d.radar?.past ?? []), ...(d.radar?.nowcast ?? [])];
        this._radarT = Date.now();
      }
      const F = this.radarFrames;
      if (!F.length) throw new Error('sin imágenes');
      const sl = document.querySelector('#mapTime');
      sl.max = F.length - 1;
      this.t = this.pasoEnTira(F.map(x => x.time * 1000));
      if (this.t >= F.length) this.t = F.length - 1;
      sl.value = this.t;

      const f = F[this.t];
      this.map.addSource('radarSrc', {
        // maxzoom 7: RainViewer no sirve más (ver RAINVIEWER_ZMAX)
        type:'raster', tileSize:256, maxzoom:RAINVIEWER_ZMAX,
        tiles:[`${this.radarHost}${f.path}/256/{z}/{x}/{y}/4/1_1.png`],
      });
      this.map.addLayer({ id:'radarLayer', type:'raster', source:'radarSrc',
        paint:{ ...RADAR_FUERTE, 'raster-opacity': Math.max(this.opacity, RADAR_OPACIDAD_MIN) } }, this.firstLabelLayer());

      const d = new Date(f.time * 1000);
      const st = document.querySelector('#mapStamp');
      st.textContent = d.toLocaleString('es', { weekday:'short', hour:'2-digit', minute:'2-digit' });
      const pasado = f.time * 1000 <= Date.now();
      st.style.color = pasado ? '' : 'var(--warn)';
      st.title = pasado ? 'Observado' : 'Extrapolación a corto plazo';
      this.status(`radar observado · ${F.length} imágenes · RainViewer`);
      this.costaEncima();
      this.seguirEnVivo('radar', () => this.radarFrames);
      document.querySelector('#mapLegend').hidden = true;
    } catch (e) {
      this.status('radar no disponible: ' + e.message);
    }
  },

  /* ---------- Isobaras (y las isohipsas del geopotencial) ────────────
     La app YA le pedía las líneas a la librería con `contours=true` en la
     dirección, pero nunca salían. MEDIDO el 24-08-2026: la misma tesela
     pedida como IMAGEN sale idéntica con y sin ese parámetro —ni un píxel
     de diferencia sobre 262.144—. La librería no las dibuja encima del
     color: las entrega aparte, como tesela VECTORIAL, en una capa que se
     llama `contours` y con el valor en la propiedad `value`. Pedida así
     devuelve 8.192 bytes de líneas.

     Así que van en su propia fuente vectorial, encima del color y debajo
     de los nombres del mapa. Tres capas:

       · isoBorde  — trazo claro por debajo, para que la línea se vea
                     igual sobre el fondo Claro que sobre el Oscuro.
       · isoLinea  — la isobara.
       · isoLbl    — su valor (1012, 1016…), que es lo que te dice de un
                     vistazo dónde está el anticiclón y dónde la borrasca.

     Los números salen de los glifos de CARTO, que son de fuera: sin
     cobertura se quedan las líneas sin etiquetar. Las líneas, que son el
     dato, se dibujan igual.                                            */
  isobaras(url, zmax = 12, lineas = null) {
    try {
      if (this.map.getSource('isoSrc')) return;
      this.map.addSource('isoSrc', {
        type:'vector', tiles:[`${url}/{z}/{x}/{y}`], maxzoom:zmax });
      /* ENCIMA del color (25-10-2026). Con `firstLabelLayer()` entraban detrás del mapa base, o sea DEBAJO de la capa de color:
         medido en pantalla «isoBorde > isoLinea > isoLbl > hillLayer > omLayer», y con el color opaco no se veían. Era el
         segundo fallo, además de la letra. Un solo ancla para las tres, para que no se den la vuelta entre ellas. */
      const antes = this.firstLabelLayer(true);
      /* COMO WINDY Y METEOBLUE (24-10-2026, suyo: «las isobaras más profesionales, tipo Windy o Meteoblue», con sus capturas):
         línea FINA, sin el borde blanco grueso de antes, y el número pequeño encima. Oscura sobre el fondo claro (Meteoblue) y
         clara sobre el oscuro (Windy). El 1013, la presión media, un pelo más marcada, como hace Meteoblue. */
      /* BLANCAS, como Windy (25-10-2026). Oscuras eran iguales que la costa negra y se confundían con ella: «el relieve del mapa,
         costas etc no se ven». Blanca con un borde oscuro fino se distingue de la costa en los tres fondos. */
      /* Y el 25-10 por la tarde, otra vuelta: blancas sobre el amarillo de la temperatura NO SE VEÍAN; las negras gruesas de una
         prueba suya sí («aquí sí se veía»). Gris azulado oscuro y gruesas, con borde claro: se ven sobre cualquier color y no se
         confunden con la costa, que es negra pura y sin número. */
      const tinta = this.base === 'oscuro' ? '#e8eef8' : '#1f2a44', halo = this.base === 'oscuro' ? 'rgba(10,16,30,.85)' : 'rgba(255,255,255,.75)';
      const media = lineas?.capa === 't850' ? ['==', ['to-number', ['get', 'value']], 0]   // en las isotermas, la del 0 °C
                  : ['all', ['>=', ['to-number', ['get', 'value']], 1012], ['<=', ['to-number', ['get', 'value']], 1014]];
      this.map.addLayer({ id:'isoBorde', type:'line', source:'isoSrc',
        'source-layer':'contours',
        layout:{ 'line-join':'round' },
        paint:{ 'line-color':halo, 'line-width':['case', media, 4.2, 3.4], 'line-opacity':0.5 } }, antes);
      this.map.addLayer({ id:'isoLinea', type:'line', source:'isoSrc',
        'source-layer':'contours',
        layout:{ 'line-join':'round', 'line-cap':'round' },
        paint:{ 'line-color':tinta, 'line-width':['case', media, 2.6, 1.9], 'line-opacity':0.95 } }, antes);   // 1,0 no se veía sobre el color opaco (25-10)
      this.map.addLayer({ id:'isoLbl', type:'symbol', source:'isoSrc',
        'source-layer':'contours',
        layout:{ 'symbol-placement':'line', 'symbol-spacing':320,
                 'text-field': lineas?.rotulo ?? ['to-string', ['get','value']], 'text-size':12,
                 /* La letra de CARTO, que es la que su servidor tiene. Con «Open Sans Semibold» el servidor daba 404, MapLibre
                    tiraba la tesela ENTERA —también las líneas— y NO SALIÓ NI UNA ISOBARA desde el 14-09 hasta el 25-10-2026
                    (medido: la misma tesela pintaba 152 líneas con esta letra y 0 con la otra). */
                 'text-font': this.letraBase(),
                 'text-allow-overlap':false, 'text-padding':6, 'text-keep-upright':true },
        paint:{ 'text-color':tinta, 'text-halo-color':halo, 'text-halo-width':2 } },
        antes);
    } catch (e) {
      // Sin isobaras se sigue viendo el color: no se tira la capa entera.
      this.status('las isobaras no han podido dibujarse: ' + e.message);
    }
  },

  /* Quita TODAS las capas de datos antes de pintar la nueva.
     Antes cada capa solo se borraba a sí misma, y la lista de `apply()`
     se dejaba fuera el satélite y el radar de AEMET. Resultado, medido
     el 24-08-2026: pasando por Radar AEMET → Nubes → Ráfagas, el mapa
     enseñaba el eco del radar sobre el satélite mientras la leyenda
     ponía «Ráfagas · kt» y las ráfagas quedaban debajo, tapadas. Leer
     una capa creyendo que es otra es peor que no tener mapa. */
  /** Windy en directo, como capa (23-10-2026): su visor oficial para incrustar, encima del mapa y centrado donde se mira. */
  applyWindy(L_) {
    const cont = this.map?.getContainer?.();
    if (!cont) return;
    const c = this.map.getCenter(), z = Math.max(4, Math.min(11, Math.round(this.map.getZoom())));
    const q = new URLSearchParams({ lat: c.lat.toFixed(3), lon: c.lng.toFixed(3), zoom: String(z), level: 'surface',
      overlay: L_.windy, product: L_.windy, menu: '', message: 'true', marker: '', calendar: 'now', type: 'map',
      location: 'coordinates', metricWind: 'km/h', metricTemp: '°C' });
    const url = `https://embed.windy.com/embed2.html?${q}`;
    let el = cont.querySelector('.mapa-windy');
    if (!el) { el = document.createElement('div'); el.className = 'mapa-windy'; cont.appendChild(el); }
    if (el.dataset.en !== url) {
      el.dataset.en = url;
      el.innerHTML = `<iframe src="${esc(url)}" loading="lazy" referrerpolicy="no-referrer" title="${esc(L_.name)}"></iframe>`;
    }
    document.querySelector('#mapLegend').hidden = true;
    const st = document.querySelector('#mapStamp');
    if (st) { st.textContent = 'en directo'; st.style.color = ''; st.title = 'Windy, al minuto'; }
    this.status(`Windy · ${L_.windy === 'radar' ? 'radar' : 'satélite'} en directo, su visor oficial, centrado donde mirabas. `
      + 'Para moverte o ver la hora que viene, sus propios mandos; la barra de horas de abajo no lo mueve.');
  },
  quitarWindy() { this.map?.getContainer?.()?.querySelector('.mapa-windy')?.remove(); },

  quitarCapasDeDatos(conservarAcum = false) {
    const CAPAS  = ['omLayer', 'omLayer2', 'omLayer3', 'omLayer4', 'radarLayer', 'satLayer', 'aemetLayer', 'acumLayer',
                    'isoLbl', 'isoLinea', 'isoBorde', 'sueloLayer', 'marLayer'];
    const FUENTES = ['omSrc', 'omSrc2', 'omSrc3', 'omSrc4', 'radarSrc', 'satSrc', 'aemetSrc', 'acumSrc', 'isoSrc'];
    /* Repintando la lluvia acumulada NO se quita su imagen ni su suelo: se le cambia la foto encima (sin parpadeo). */
    CAPAS.forEach(id => { if (conservarAcum && id === 'acumLayer') return; if (this.map.getLayer(id)) this.map.removeLayer(id); });
    if (!conservarAcum) ['sueloLluviaLayer', 'marLluviaLayer'].forEach(id => { if (this.map.getLayer(id)) this.map.removeLayer(id); });
    FUENTES.forEach(id => { if (conservarAcum && id === 'acumSrc') return; if (this.map.getSource(id)) this.map.removeSource(id); });
    this.rayasParaNubes(false);   // con el suelo ocre se van también sus rayas oscuras
  },

  /* ── EL SUELO EN TONO TIERRA BAJO LAS NUBES (15-09-2026) ─────────────
     Windy pinta la tierra ocre y el mar azul acero, y por eso su nube
     blanca se ve a la primera. En nuestro fondo Claro la tierra es blanca
     (#fafaf8): una nube blanca encima no existe. Solo con las capas de
     nubes (escala «nubes») y solo en Claro y Color: un fondo ocre justo
     debajo del agua del propio estilo (tapa los rellenos de suelo, deja
     carreteras y nombres encima) y un azul acero sobre el agua. En
     Oscuro no hace falta. Se quita con las demás capas propias. */
  sueloParaNubes(on, L_ = null) {
    if (!this.map) return;
    const quitar = () => { ['sueloLayer', 'marLayer'].forEach(id => { if (this.map.getLayer(id)) this.map.removeLayer(id); }); this.rayasParaNubes(false); };
    /* SOLO EN COLOR (19-10-2026, suyo: «en color y oscuro déjalo como está» — que Claro se distinga). En Claro se ve el mapa claro debajo y
       la nube va oscurecida a gris (`raster-brightness-max`, en la capa), que blanca sobre blanco no existe; en Oscuro nunca hizo falta. */
    if (!on || this.base === 'oscuro' || nubeGrisEnClaro(L_, this.base)) { quitar(); return; }   // la capa «Nubes», también en Claro (27-10-2026)
    try {
      quitar();
      const ls = this.map.getStyle()?.layers || [];
      const agua = ls.find(l => l.id === 'water') || ls.find(l => l.type === 'fill' && /water/.test(l.id));
      this.map.addLayer({ id:'sueloLayer', type:'background',
        /* Marrón oliva de Windy, opaco (08-10-2026, suyo con Windy al lado:
           «se ve mejor dónde hay nubes y dónde no»). El ocre claro de antes,
           al 80 %, dejaba ver el mapa claro debajo y la nube fina se perdía. */
        paint:{ 'background-color':'#8a773a', 'background-opacity':1 } }, agua?.id || this.firstLabelLayer());
      if (agua && this.fuenteBase()) {
        /* EL MAR DESPEJADO, OCRE COMO LA TIERRA (06-10-2026). Suyo, con
           Windy al lado a las 19:16: «la nuestra marca en todo el mundo que
           hay nubes». Los datos estaban bien —medido en su Chrome con GFS:
           0-6 % frente a Canarias, Mauritania, Chile o el Índico; 96 % en
           el golfo de Bizkaia—, pero el mar sin nubes iba en gris azulado
           (#6f8aa0) y la nube cerrada en gris (#98a2ae): casi el mismo
           color. Ahora el despejado es ocre en tierra y en mar, como en
           Windy, y el mar un tono más oscuro para que se vea la costa. Lo
           gris o blanco es nube, siempre. */
        this.map.addLayer({ id:'marLayer', type:'fill', source:this.fuenteBase(), 'source-layer':'water',
          paint:{ 'fill-color':'#7a6932', 'fill-opacity':1 } }, this.firstLabelLayer());
      }
      this.rayasParaNubes(true);
    } catch (e) { console.warn('suelo para nubes: no se ha podido poner', e); }
  },

  /* ── NADA BLANCO ENCIMA DE LA NUBE NI DE LA NIEBLA (17-10-2026) ─────────
     Visto al estrenar la capa Niebla: la frontera de CARTO va casi blanca
     (#f3efed) y ancha, y sobre el ocre salía una banda blanca siguiendo el
     Pirineo desde Hendaia que parecía niebla —o nube, en «Nubes total»—;
     las carreteras (#fff) y los ríos, igual. Donde lo blanco quiere decir
     niebla o nube, nada más puede ir en blanco: mientras el suelo ocre está
     puesto, fronteras, carreteras y ríos pasan a ocres oscuros, y al quitarlo
     recuperan su color. El original se guarda la primera vez, por estilo
     (al cambiar de fondo llega un estilo nuevo, con sus propios colores).
     Y los embalses: la sombra del agua de CARTO (`water_shadow`) va corrida
     1 px y asomaba en azul claro junto a cada lago —el del Ebro, Itoiz…—
     como motas de niebla; el agua del estilo pasa al ocre del mar. Los
     edificios (blancos de cerca, desde zoom 15), a ocre oscuro. */
  rayasParaNubes(on) {
    if (!this.map) return;
    if (this._rayasEstilo !== this.map.style) { this._rayasEstilo = this.map.style; this._rayasOriginales = {}; }
    const orig = this._rayasOriginales;
    const RAYAS = ['boundary', 'transportation', 'waterway', 'aeroway', 'boundaries', 'roads'];   // las dos últimas, de Protomaps (25-10-2026)
    const tono = l => l.type === 'fill' ? (l['source-layer'] === 'building' ? '#6b5c2c' : '#7a6932')
      : (l['source-layer'] === 'boundary' || l['source-layer'] === 'boundaries') ? '#3a3117'
      : l['source-layer'] === 'waterway' ? '#6a5a2a'
      : /case/.test(l.id) ? '#6b5c2c' : '#a8935a';
    for (const l of this.map.getStyle()?.layers || []) {
      const raya = l.type === 'line' && RAYAS.includes(l['source-layer']);
      const relleno = l.type === 'fill' && ['water', 'building'].includes(l['source-layer']) && !/Layer$/.test(l.id);   // las nuestras acaban en «Layer»
      if (l.source !== this.fuenteBase() || !(raya || relleno)) continue;
      const prop = raya ? 'line-color' : 'fill-color';
      try {
        if (on) {
          if (!(l.id in orig)) orig[l.id] = this.map.getPaintProperty(l.id, prop);
          this.map.setPaintProperty(l.id, prop, tono(l));
        } else if (l.id in orig) {
          this.map.setPaintProperty(l.id, prop, orig[l.id]);
          delete orig[l.id];
        }
      } catch {}
    }
  },

  /* ── EL SUELO GRIS OSCURO BAJO LA LLUVIA (15-09-2026, 19:50) ─────────
     Como en Windy: con la capa de lluvia, tierra gris oscuro y mar gris
     azulado, para que el azul de la lluvia floja no se pierda en el mar
     ni en la tierra clara. Mismo mecanismo que sueloParaNubes, con sus
     propias capas (ids distintos) para que una no quite la otra. Solo en
     Claro y Color; en Oscuro ya está oscuro. */
  /* Negro como AguaceroWx bajo TODA la lluvia, en mm/h y en dBZ: tierra
     casi negra y mar negro, que es lo que hace que el primer color se lea
     como agua y no como velo. El gris de Windy del 15-09 se fue el 17-09
     con su «y si es de lluvia prefiero en mm»: la misma pintada negra,
     pero leyendo milímetros. `on`: true con capa de lluvia, false quita. */
  /* ── Y LOS NOMBRES, QUE SE PUEDAN LEER ENCIMA ────────────────────
     Suyo, 27-09-2026, con el mapa de lluvia abierto: *«no se leen bien
     los pueblos y ciudades»*. Y no se leían: el suelo de aquí abajo
     pinta un casi negro sobre el fondo CLARO —para que los colores del
     agua se vean— y las etiquetas seguían siendo las del mapa claro,
     gris oscuro sobre negro. Amorebieta, Durango y Gernika se perdían.

     Se les pone color de noche mientras el suelo está puesto y se les
     devuelve el suyo al quitarlo. El original se guarda la primera vez,
     que si no, al restaurar se inventaría un color que no era. */
  etiquetasLegibles() {
    if (!this.map) return;
    this.masNombres();
    /* ── UNA SOLA REGLA, QUE VALE EN TODAS LAS CAPAS ─────────────────
       El primer intento fue «claro cuando el suelo de la lluvia está
       puesto», y con sus cinco pantallazos delante se ve que no basta:
       en Tope convectivo, CAPE e Índice de elevación los nombres se
       leen, y en Inhibición y en Precipitación no — y la Inhibición no
       pasa por ese suelo, es que su propia escala pinta azul oscuro.
       Una lista de «capas oscuras» se queda vieja en cuanto se añada
       otra, que es la avería de esta semana.

       Así que van SIEMPRE en blanco con un borde oscuro grueso, que es
       lo que hacen Windy y Ventusky y lo único que se lee encima de un
       naranja, de un negro y de un azul. Si en los fondos claros te
       gustan más como estaban, se cambia en esta línea y ya. */
    for (const id of this.capasEtiqueta()) {
      try {
        this.map.setPaintProperty(id, 'text-color', '#ffffff');
        this.map.setPaintProperty(id, 'text-halo-color', 'rgba(10,14,20,0.9)');
        this.map.setPaintProperty(id, 'text-halo-width', 2);
        this.map.setPaintProperty(id, 'text-halo-blur', 0.3);
      } catch { /* una capa sin texto: se salta */ }
    }
  },

  sueloParaLluvia(on) {
    if (!this.map) return;
    const quitar = () => ['sueloLluviaLayer', 'marLluviaLayer'].forEach(id => { if (this.map.getLayer(id)) this.map.removeLayer(id); });
    if (!on || this.base === 'oscuro' || this.base === 'claro') { quitar(); this.etiquetasLegibles(); return; }   // en Claro, la lluvia sobre el mapa claro (19-10-2026)
    const tono = { tierra: '#1b1d21', tierraOp: 0.94, mar: '#0b0c0f', marOp: 0.96 };
    try {
      quitar();
      const ls = this.map.getStyle()?.layers || [];
      const agua = ls.find(l => l.id === 'water') || ls.find(l => l.type === 'fill' && /water/.test(l.id));
      this.map.addLayer({ id:'sueloLluviaLayer', type:'background',
        paint:{ 'background-color':tono.tierra, 'background-opacity':tono.tierraOp } }, agua?.id || this.firstLabelLayer());
      if (agua && this.fuenteBase()) {
        this.map.addLayer({ id:'marLluviaLayer', type:'fill', source:this.fuenteBase(), 'source-layer':'water',
          paint:{ 'fill-color':tono.mar, 'fill-opacity':tono.marOp } }, this.firstLabelLayer());
      }
      this.etiquetasLegibles();
    } catch (e) { console.warn('suelo para lluvia: no se ha podido poner', e); }
  },

  /* Dónde insertar el dato meteorológico dentro del mapa base.
     Tiene que quedar ENCIMA de todo lo que rellena (fondo, mar, terreno,
     manzanas) y DEBAJO de lo que orienta (fronteras, carreteras, nombres).

     Buscar «la primera línea de frontera» NO vale: el 24-08-2026 se
     comprobó que en el mapa de CARTO `boundary_county` va en la posición 9
     de 95, ANTES del relleno de agua y del terreno. La capa de ráfagas se
     insertaba ahí y quedaba enterrada bajo la cartografía: teselas
     descargadas, decodificadas y en color —comprobado, 512x512 y ni un
     píxel transparente— pero en pantalla el mapa salía en blanco. Ese es
     exactamente el fallo que no puede pasar: parecía que no soplaba nada.

     Lo que sí vale es mirar el ORDEN, no el nombre: se busca el último
     relleno del mapa base y se entra justo detrás. Así funciona con
     cualquier estilo (Claro, Color, Oscuro) sin depender de cómo se
     llamen sus capas. Las capas propias no cuentan, que si no cada una
     empujaría a la siguiente. */
  /* ── LA COSTA POR ENCIMA DEL COLOR (14-09-2026) ──────────────────────
     Sus pantallazos de las 14:55: Ráfagas, Viento 10 m, CAPE, Inhibición,
     Isocero y Temperatura, «todo pintado sin verse las ciudades, España».
     Las capas de campo entero tapan el fondo y sin costa no se sabe dónde
     está uno. Los nombres ya iban por encima; ahora también la línea de
     costa: el contorno del agua del propio fondo (CARTO), como hacen Windy
     y Ventusky. Se vuelve a poner en cada apply(): al cambiar de capa se
     tiran las capas propias y al cambiar de fondo se rehace el estilo. */
  /* ── EL RELIEVE ENCIMA DEL COLOR, COMO AGUACEROWX (24-10-2026) ──────────
     Suyo: «fallo grave, no se ve relieve» · «así tienen que quedar todos los mapas y capas». Al quitar el aclarado para dar
     color (rachas, temperatura, geopotencial…) la capa quedaba opaca y tapaba el relieve, que iba DEBAJO. Ahora, en las
     capas de modelo y de radar, el sombreado va ENCIMA del color, oscuro y a media opacidad: solo deja las sombras de los
     montes sin lavar el color (probado en su pantalla: 0,5 de opacidad, brillo máximo 0,55). En satélite y Windy, que ya
     traen su propia foto, vuelve debajo como siempre. */
  relieveSegunCapa() {
    const m = this.map;
    if (!m?.getLayer('hillLayer')) return;
    const L_ = TLAYERS.find(l => l.id === this.layer);
    const encima = !!L_ && !L_.sat && !L_.windy && !CON_SUELO_NEGRO.has(L_.escala) && (m.getLayer('omLayer') || m.getLayer('radarLayer') || m.getLayer('aemetLayer'));
    /* La lluvia, con el relieve DEBAJO, como el sábado por la mañana (25-10-2026, suyo: «me has desaturado la capa de
       precipitación, pon como estaba el sábado»): el gris de Esri encima la apagaba. */
    const lluvia = false;
    const nuevo = encima && !lluvia;
    try {
      const P = lluvia ? RELIEVE_ENCIMA : RELIEVE_DEBAJO;
      for (const k of Object.keys(P)) m.setPaintProperty('hillLayer', k, P[k]);
      /* Encima: el de Esri se apaga (su velo lavaba el color) y se enciende el sombreado transparente en lo llano. */
      m.setLayoutProperty('hillLayer', 'visibility', nuevo ? 'none' : 'visible');
      if (m.getLayer('sombraLayer')) {
        m.setLayoutProperty('sombraLayer', 'visibility', nuevo ? 'visible' : 'none');
        if (nuevo) m.moveLayer('sombraLayer', this.firstLabelLayer(true));
      }
      if (lluvia) m.moveLayer('hillLayer', this.firstLabelLayer(true));
      else if (!encima) {
        /* Justo DEBAJO de la capa de datos que haya (satélite, Windy…); si no hay ninguna, antes de la primera línea del mapa. */
        const ls = m.getStyle().layers || [];
        const datos = ['satLayer', 'omLayer', 'radarLayer', 'aemetLayer'].find(id => m.getLayer(id));
        const pl = ls.find(l => l.type === 'line' || l.type === 'symbol');
        m.moveLayer('hillLayer', datos || pl?.id);
      }
    } catch (e) { console.warn('relieve: no se ha podido colocar', e); }
  },

  /* ── EL VIGILANTE DE LO DE ENCIMA (25-10-2026) ────────────────────────────────────────────────────────────
     Suyo, con su app instalada sin costa, ni fronteras, ni relieve en NINGUNA capa, mientras en el panel de Claude salían, con el
     mismo código: «¿por qué pasa esto?». Desde aquí no se reproduce y no se puede ver su pantalla. Así que, cada vez que el mapa
     termina de pintar, se comprueba que estén y que vayan ENCIMA del color; si no, se recolocan y SE APUNTA qué había mal
     (en la barra de abajo y en localStorage 'torre.capasMal'), para que su captura diga el porqué. Tope de 5 por capa pintada. */
  /* ── EL MAPA BASE, SE LLAME COMO SE LLAME (25-10-2026) ───────────────────────────────────────────────────
     EL PORQUÉ de «sin costa, ni fronteras, ni relieve en ninguna capa» en su app y bien en el panel de Claude: CARTO cambió sus
     estilos (versión del 01-10-2026) a datos de Protomaps. La fuente pasó de «carto» a «protomaps», las fronteras de
     `boundary`/`admin_level` a `boundaries`/`kind_detail`, y la letra de sus rótulos. Su navegador cargó el estilo NUEVO y el
     panel tenía el VIEJO en caché (un día de vida). Todo lo que estaba escrito a mano con «carto» se saltaba en silencio.
     Ahora se lee del estilo cargado: la fuente, el filtro de cada frontera (copiado de sus propias capas) y la letra. */
  fuenteBase() {
    const src = this.map?.getStyle()?.sources || {};
    for (const n of ['carto', 'protomaps', 'openmaptiles']) if (src[n]?.type === 'vector') return n;
    const propias = /^(omSrc[23]?|isoSrc|hillSrc|demSrc|radarSrc|satSrc|aemetSrc|acumSrc|ciudadesSrc|costaNE|rayosSrc)$/;
    return Object.keys(src).find(k => src[k]?.type === 'vector' && !propias.test(k)) || null;
  },
  /** La capa de datos y el filtro de una frontera del mapa base (2 país, 4 comunidad, 6 provincia), copiados de su propio estilo. */
  fronteraBase(nivel) {
    const id = { 2: 'boundary_country_inner', 4: 'boundary_state', 6: 'boundary_county' }[nivel];
    const l = (this.map?.getStyle()?.layers || []).find(x => x.id === id);
    if (l?.['source-layer'] && l.filter) return { capa: l['source-layer'], filtro: l.filter };
    return this.fuenteBase() === 'protomaps' ? { capa: 'boundaries', filtro: ['==', ['get', 'kind_detail'], nivel] }
      : { capa: 'boundary', filtro: ['all', ['==', 'admin_level', nivel], ['==', 'maritime', 0]] };
  },
  /** La letra de los rótulos del propio mapa base: la que su servidor tiene seguro (una que no tenga tira la tesela entera). */
  letraBase() {
    const l = (this.map?.getStyle()?.layers || []).find(x => x.type === 'symbol' && /^place_(town|city)/.test(x.id) && Array.isArray(x.layout?.['text-font']));
    return l?.layout['text-font'] || LETRA_CARTO;
  },

  vigilarEncima() {
    const m = this.map;
    if (!m?.getStyle) return;
    const ls = m.getStyle()?.layers || [], pos = id => ls.findIndex(l => l.id === id);
    const color = ['omLayer', 'radarLayer', 'aemetLayer', 'acumLayer'].map(pos).filter(i => i >= 0);
    if (!color.length) return;
    const arriba = Math.max(...color), L_ = TLAYERS.find(l => l.id === this.layer), lluvia = CON_SUELO_NEGRO.has(L_?.escala);
    const mal = [];
    if (!this.fuenteBase()) mal.push('el mapa base no ha cargado');
    else {
      for (const id of ['costaLayerNE', ...(lluvia ? [] : ['fronteraPaisLayer'])]) {
        const i = pos(id);
        if (i < 0) mal.push(`${id} no está`); else if (i < arriba) mal.push(`${id} debajo del color`);
      }
      if (this.terrain && !L_?.sat && !L_?.windy && !lluvia) {
        const i = pos('sombraLayer');
        if (i < 0) mal.push('relieve no está');
        else if (m.getLayoutProperty('sombraLayer', 'visibility') === 'none') mal.push('relieve apagado');
        else if (i < arriba) mal.push('relieve debajo del color');
      }
    }
    if (!mal.length) return;
    if ((this._arreglosEncima = (this._arreglosEncima || 0) + 1) > 5) return;
    const hora = new Date().toTimeString().slice(0, 5);
    this._encimaMal = `${hora} ${mal.join(', ')}`;
    try {
      const prev = JSON.parse(localStorage.getItem('torre.capasMal') || '[]');
      localStorage.setItem('torre.capasMal', JSON.stringify([...prev.slice(-4), { t: new Date().toISOString(), capa: this.layer, mal }]));
    } catch { /* sin almacén: se dice igual en la barra */ }
    if (!this.fuenteBase()) return;
    if (this.terrain && pos('sombraLayer') < 0) this.relieve();
    this.costaEncima();
    this.status(this._statusBase ?? '');
  },

  costaEncima() {
    if (!this.fuenteBase()) return;
    this.relieveSegunCapa();
    const oscuro = this.base === 'oscuro';
    const lluvia = CON_SUELO_NEGRO.has(TLAYERS.find(l => l.id === this.layer)?.escala);   // la lluvia, como estaba
    /* Negra y más gruesa en Claro y Color, como AguaceroWx (24-10-2026, su captura: «así quiero»): la azul marino de 0,7 px
       se perdía sobre los verdes y azules de la temperatura. */
    const paint = {
      'line-color': oscuro ? 'rgba(225,235,245,0.9)' : lluvia ? 'rgba(18,38,66,0.85)' : 'rgba(0,0,0,0.9)',
      /* 1,1 px se perdía sobre el amarillo a toda pantalla (25-10-2026, «sigo sin ver las comarcas, líneas de costa»): más gruesa. */
      'line-width': lluvia ? ['interpolate', ['linear'], ['zoom'], 4, 0.7, 7, 1.2, 10, 1.9] : ['interpolate', ['linear'], ['zoom'], 4, 1.6, 7, 2.1, 10, 2.8],
    };
    this.fronterasEncima(oscuro, lluvia);
    /* ── SIN LAS RAYAS DE LOS CORTES DE TESELA (17-10-2026) ──────────────
       Con el mapa alejado (zoom ≤ 6) salía una raya recta en el mar, de la
       costa hacia arriba (sus capturas del 10-10 y del 17-10, junto a
       Bermeo). La costa era el borde de los polígonos de agua de CARTO, y a
       esos zooms vienen cortados por los bordes de tesela sin margen: el
       corte se pintaba como costa. Desde zoom 7 los polígonos ya no traen
       ese corte (medido a 7, 8 y 9). Así que la costa va en dos tramos: la
       de CARTO desde zoom 7, detallada, y por debajo la de Natural Earth
       1:10M (dominio público, data/costa.geojson), que a esa escala sobra
       y no tiene cortes. */
    try {
      if (!this.map.getSource('costaNE'))
        this.map.addSource('costaNE', { type: 'geojson', data: 'data/costa.geojson' });
      for (const id of ['costaLayer', 'costaLayerNE']) {
        if (this.map.getLayer(id)) {
          for (const k of Object.keys(paint)) this.map.setPaintProperty(id, k, paint[k]);
          this.map.moveLayer(id, this.firstLabelLayer(true));
        }
      }
      if (this.map.getLayer('costaLayer')) return;
      /* Solo el borde de los polígonos de agua: en el esquema de Protomaps 'water' trae también los ríos como líneas (25-10-2026). */
      this.map.addLayer({ id: 'costaLayer', type: 'line', source: this.fuenteBase(), 'source-layer': 'water', filter: ['==', ['geometry-type'], 'Polygon'],
        minzoom: COSTA_DETALLE_DESDE, paint }, this.firstLabelLayer(true));
      this.map.addLayer({ id: 'costaLayerNE', type: 'line', source: 'costaNE',
        maxzoom: COSTA_DETALLE_DESDE, paint }, this.firstLabelLayer(true));
    } catch (e) { console.warn('costa: no se ha podido poner encima', e); }
  },

  /* ── LAS FRONTERAS, ENCIMA DEL COLOR (24-10-2026) ─────────────────────────
     Las de CARTO van en rosa pálido y las de comunidad, DEBAJO de la capa de color (posición 8 de 95): sobre T850 no se veía
     dónde acababa España ni Euskadi. Como en AguaceroWx: país en negro, comunidad en gris oscuro fino, encima del color y
     debajo de los nombres. En Oscuro, en claro. */
  fronterasEncima(oscuro, lluvia = false) {
    const m = this.map;
    if (!this.fuenteBase()) return;
    if (lluvia) {   // la lluvia, como estaba: sin estas líneas
      for (const id of ['fronteraPaisLayer', 'fronteraRegionLayer', 'fronteraProvLayer']) if (m.getLayer(id)) m.removeLayer(id);
      return;
    }
    const capas = [
      ['fronteraPaisLayer', 2, oscuro ? 'rgba(235,240,245,0.9)' : 'rgba(0,0,0,0.9)', ['interpolate', ['linear'], ['zoom'], 4, 1.3, 7, 1.8, 10, 2.4]],
      ['fronteraRegionLayer', 4, oscuro ? 'rgba(235,240,245,0.65)' : 'rgba(0,0,0,0.6)', ['interpolate', ['linear'], ['zoom'], 4, 0.8, 7, 1.2, 10, 1.6]],
      /* Y las provincias, como AguaceroWx (25-10-2026: «sigo sin ver las comarcas»), más finas y desde el zoom 5. */
      ['fronteraProvLayer', 6, oscuro ? 'rgba(235,240,245,0.4)' : 'rgba(0,0,0,0.35)', ['interpolate', ['linear'], ['zoom'], 5, 0.5, 8, 0.9, 10, 1.2]],
    ];
    try {
      for (const [id, nivel, color, ancho] of capas) {
        if (m.getLayer(id)) {
          m.setPaintProperty(id, 'line-color', color); m.setPaintProperty(id, 'line-width', ancho);
          m.moveLayer(id, this.firstLabelLayer(true));
        } else {
          const fb = this.fronteraBase(nivel);
          m.addLayer({ id, type: 'line', source: this.fuenteBase(), 'source-layer': fb.capa, minzoom: nivel === 6 ? 5 : nivel === 4 ? 4 : 0,
            filter: fb.filtro,
            layout: { 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': ancho } }, this.firstLabelLayer(true));
        }
      }
    } catch (e) { console.warn('fronteras: no se han podido poner encima', e); }
  },

  firstLabelLayer(porEncimaDeLasPropias = false) {
    const ls = this.map.getStyle()?.layers || [];
    const PROPIAS = /^(omLayer[23]?|satLayer|radarLayer|aemetLayer|acumLayer|hillLayer|sombraLayer)$/;
    const RELLENO = new Set(['background', 'fill', 'fill-extrusion', 'raster']);
    let ultimo = -1;
    ls.forEach((x, i) => { if (!PROPIAS.test(x.id) && RELLENO.has(x.type)) ultimo = i; });
    // Detrás del último relleno. Si no hubiera nada más, arriba del todo.
    // Con `porEncimaDeLasPropias`, además se saltan las capas de datos ya
    // montadas (nube, sombra, relieve): es lo que necesita la costa, que
    // tiene que verse POR ENCIMA del color (15-09-2026).
    if (!porEncimaDeLasPropias) return ls[ultimo + 1]?.id;
    /* DETRÁS DE LA ÚLTIMA CAPA PROPIA, no de la primera (24-10-2026). Buscaba «la primera que no sea propia» desde el último
       relleno del mapa base, y la costa ya colocada antes (debajo del color) se devolvía a sí misma: costa y relieve
       quedaban DEBAJO de la capa de color. Medido en su pantalla: hillLayer, costaLayerNE, costaLayer, omLayer. */
    let ultPropia = ultimo;
    ls.forEach((x, i) => { if (PROPIAS.test(x.id) && i > ultPropia) ultPropia = i; });
    return ls.slice(ultPropia + 1).find(x => !PROPIAS.test(x.id))?.id;
  },

  /** La capa que va justo detrás de `id`: para montar algo ENCIMA de ella. */
  encimaDe(id) {
    const ls = this.map.getStyle()?.layers || [];
    const i = ls.findIndex(l => l.id === id);
    return i >= 0 ? ls[i + 1]?.id : this.firstLabelLayer();
  },

  stamp() {
    const T = (this.usando?.meta ?? this.meta)?.valid_times ?? [];
    const iso = T[this.t];
    const st = document.querySelector('#mapStamp');
    if (!iso) { st.textContent = '—'; this.rotulo(null); return; }
    const d = new Date(iso);
    st.textContent = d.toLocaleString('es', { weekday:'short', day:'2-digit', month:'short',
                                              hour:'2-digit', minute:'2-digit' });
    const ahora = this.t === this.nowIndex();
    st.style.color = ahora ? 'var(--go)' : '';
    st.title = ahora ? 'Hora actual' : 'Previsión';

    const usado = this.usando?.modelo ?? this.model;
    const metaUsada = this.usando?.meta ?? this.meta;
    const M = TMODELS.find(m => m.id === usado);
    const ref = metaUsada.reference_time
      ? new Date(metaUsada.reference_time).toLocaleString('es',
          { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' })
      : '—';
    const dias = (T.length && new Date(T[T.length-1]) - new Date(metaUsada.reference_time ?? T[0])) / 864e5;   // hacia delante, desde la pasada
    // Paso de 3 h en una capa de lluvia o nieve: se dice que va por hora.
    const L_ = TLAYERS.find(l => l.id === this.layer);
    const h = (esAcumulada(L_?.v) || esAcumulada(L_?.encima)) ? horasDelPaso(T, this.t) : 1;
    /* Una hora de ANTES de la pasada se dice: es lo que preveía una pasada anterior, no lo que cayó (19-10-2026). */
    const vtAhora = new Date(T[this.t]).getTime();
    const deAntes = metaUsada.pasadaDe?.[vtAhora] && vtAhora < new Date(metaUsada.reference_time).getTime()
      ? ` · HORA PASADA: lo que PREVEÍA la pasada de las ${new Date(metaUsada.pasadaDe[vtAhora]).toLocaleString('es', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' })}, no lo que cayó (lo medido, en las estaciones)`
      : '';
    this.rotulo(`${M.name} · ${L_?.name ?? ''} · pasada ${ref}`,
      `${deAntes ? 'HORA PASADA · ' : ''}Válido: ${d.toLocaleString('es', { weekday:'short', day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' })}`);
    this.status(`${M.name} · ${M.res} · pasada de las ${ref} · ${T.length} pasos (${dias.toFixed(0)} días)${deAntes}`
      + (h > 1 ? ` · paso de ${h} h: ${this.layer === 'nieve' ? 'la nieve' : this.layer === 'tipo' ? 'la lluvia y la nieve' : 'la lluvia'} se enseña POR HORA (la suma de ${h} h ÷ ${h})` : '')
      + (this.usando?.sustituido ? ' · CAPA SUSTITUIDA' : '')
      + (this.lineas && this._isoDe ? ` · ${LINEAS[this.lineas].corto} de ${this._isoDe} (${M.name} no ${this.lineas === 'iso' ? 'publica la presión' : 'la publica'})` : '')
      + (this.lineas && this._sinLineas ? ` · SIN ${this._sinLineas.toUpperCase()}: ni ${M.name} ni ${TMODELS.find(m => m.id === (LINEAS[this.lineas].prestada || ISO_PRESTADAS))?.name || 'el europeo'} las tienen a esta hora` : '')
      /* Un modelo de ZONA deja en blanco lo que no cubre (22-10-2026: HARMONIE, media España sin color en «Viento 10 m»). */
      + (M.zona ? ' · modelo de zona: donde no pinta es que NO LLEGA, no que haya calma' : '')
      + (this._sinEncima ? ` · SIN ${this._sinEncima === 'snowfall_water_equivalent' ? 'NIEVE' : this._sinEncima.toUpperCase()}: este modelo no la publica, solo se pinta la lluvia` : ''));
  },

  /* ---------- El modelo no llega hasta donde él trabaja ──────────────
     MEDIDO el 26-08-2026. ICON-D2 está en la barra de modelos del mapa
     descrito como «DWD alemán de área limitada — 2 días, muy fino para
     tormentas · 2 km». Es el reclamo perfecto para Aitor, porque su veto
     es el rayo. Y NO cubre NINGUNO de sus doce emplazamientos.

     Comprobado por dos vías que coinciden:
       · la app, pulsando en Bermeo → «ICON-D2 no tiene valor de ráfagas
         en este punto»
       · la API de Open-Meteo con models=icon_d2 en Bermeo →
         «No data is available for this location»
       · y por puntos, 0 de 12 emplazamientos con dato.

     Lo grave no era eso: era que en el mapa se veía EUSKADI ENTERA EN
     BLANCO con la barra de estado diciendo lo de siempre —«ICON-D2 ·
     2 km · pasada de las 17:00 · 49 pasos»—, sin una palabra. El color
     empezaba en Cataluña. Un mapa en blanco encima de sus torres se lee
     como calma, que es exactamente la regla 2 rota. Solo se enteraba si
     pulsaba encima.

     NO vale mirar el BBOX del modelo: el de ICON-D2 es
     BBOX[43.18,-3.94,58.08,20.34] y Bermeo (43.41, -2.72) cae DENTRO,
     porque la rejilla va rotada y el borde de verdad es curvo. Hay que
     leer el valor en SU punto, que es lo que se hace aquí.

     Y si su emplazamiento no está a la vista, esto se calla: sin la
     tesela descargada, «sin dato» sería afirmar algo que no se ha
     mirado.                                                            */
  async avisoSinDominio(L_) {
    const el = document.querySelector('#mapSust');
    if (!el || !this.map || !L_?.v || !this.usando?.meta) return;
    if (el.dataset.k === 'sust' || el.dataset.k === 'noche') return;

    const p = (typeof S !== 'undefined') ? S.place : null;
    const quitar = () => {
      if (el.dataset.k === 'dominio') { el.hidden = true; el.dataset.k = ''; el.innerHTML = ''; }
    };
    /* ── SE MIRA SU SITIO, Y SI NO ESTÁ A LA VISTA, EL CENTRO ─────────
       Cazado el 01-09-2026 probando su idea de seguir tifones: con
       ICON-EU puesto y el mapa en Filipinas, **la app no decía nada** —
       mapa en blanco y la barra tan tranquila con «ICON-EU · 7 km». El
       aviso solo miraba su emplazamiento, y Bermeo no estaba en pantalla,
       así que se callaba.

       Un mapa en blanco se lee «aquí no hay viento», y es «este modelo no
       llega aquí». Es la regla 2 de esta app en la pantalla más grande.
       Ahora: si su sitio está a la vista, se mira su sitio; si no, el
       CENTRO de lo que está mirando. */
    const centro = this.map.getCenter();
    const enVista = p && p.lat != null && p.lon != null
                 && this.map.getBounds().contains([p.lon, p.lat]);
    const punto = enVista ? { lat: p.lat, lon: p.lon, suyo: true }
                          : { lat: centro.lat, lon: centro.lng, suyo: false };
    if (!Number.isFinite(punto.lat) || !Number.isFinite(punto.lon)) { quitar(); return; }

    const url = this.omUrl(L_.v, this.t, this.usando.modelo, this.usando.meta);
    if (!url) { quitar(); return; }

    // La lectura puntual solo funciona si la librería tiene ese fichero
    // abierto; si no, lanza «State not found for key» — que NO es «sin
    // dato», es «no lo he mirado». Así que primero se carga la tesela de
    // su punto, igual que hace consultar() al pulsar, y solo se avisa
    // cuando la lectura sale bien y de verdad no hay valor. Si ni así se
    // puede leer, esto se calla: afirmar un hueco sin haberlo comprobado
    // es el mismo fallo por el otro lado.
    const leer = () => OMWeatherMapLayer.getValueFromLatLong(punto.lat, punto.lon, limpiarMarca(url));
    let r = null;
    try { r = await leer(); } catch { /* sin abrir: se carga su tesela aquí abajo */ }
    /* ── UNA LECTURA VACÍA TAMPOCO ES «NO LLEGA» SIN MIRAR BIEN (17-10-2026) ──
       Con la DANA delante: «AROME HD no llega hasta lo que estás mirando»
       encima de Gandia pintada de rojo, con 3,4 mm/h al pulsar. Recargando
       la capa ya no salía: la primera lectura, justo al llegar las teselas
       (con S3 lento), volvió vacía aunque había dato. Antes de afirmar un
       hueco se carga la tesela del punto y se vuelve a leer, igual que
       cuando la lectura falla. */
    if (!Number.isFinite(r?.value)) {
      const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
      const n = 2 ** z;
      const x = Math.floor((punto.lon + 180) / 360 * n);
      const y = Math.floor((1 - Math.asinh(Math.tan(punto.lat * Math.PI / 180)) / Math.PI) / 2 * n);
      try {
        await OMWeatherMapLayer.omProtocol(
          { url: `${url}/${z}/${x}/${y}`, type: 'image' }, new AbortController());
        r = await leer();
      } catch { return; }        // no se ha podido mirar: no se dice nada
    }
    /* ── UNA LECTURA VIEJA NO HABLA DEL MODELO NUEVO (06-10-2026) ──────
       Su captura de las 19:16: «GFS no llega hasta BI BERMEO» con GFS
       13 km puesto y su propio «100» de nubes pintado encima de Bermeo.
       La lectura es asíncrona: si mientras tanto cambia de capa, de
       modelo o de hora, lo leído es de lo de ANTES, pero el cartel se
       escribía con el nombre del modelo de AHORA. Si ya no es lo mismo,
       se calla: ya mirará la llamada de lo que hay ahora en pantalla. */
    const sigue = L_.id === this.layer && this.usando?.meta
      && this.omUrl(L_.v, this.t, this.usando.modelo, this.usando.meta) === url;
    if (!sigue) return;
    const v = r?.value;
    if (v !== null && v !== undefined && !Number.isNaN(v)) { quitar(); return; }

    const mod = TMODELS.find(m => m.id === this.usando.modelo);
    el.hidden = false; el.dataset.k = 'dominio';
    /* El texto cambia según DÓNDE mira: su emplazamiento o media España
       de distancia. Y no se recomienda un modelo que tampoco llegue —
       antes decía «Para Euskadi: AROME HD…» aunque estuviera mirando
       Filipinas, que es un consejo inútil y encima confunde. */
    /* ── EL CONSEJO SE DECIDE POR DÓNDE ESTÁ, NO POR DE QUIÉN ES ────
       En su pantallazo del 01-09-2026 salía «ICON-EU no llega hasta
       Manila… Para Euskadi: AROME HD, ICON-EU, ARPEGE». Manila era su
       sitio ABIERTO, así que se trataba como «suyo» y le recomendaba
       modelos de aquí estando en Filipinas. El nombre del sitio sí sale
       de quién es; **el consejo sale de la geografía**.

       Él lo tenía claro antes que yo: *«yo, saliendo de Europa, miraré
       todo con GFS: es el mejor para esos lugares»*. */
    const dentroDeEuropa = punto.lat > 27 && punto.lat < 72
                        && punto.lon > -32 && punto.lon < 45;
    const donde = punto.suyo ? esc(p.name || 'tu emplazamiento') : 'lo que estás mirando';
    /* Los nombres salen de TMODELS, no escritos a mano: si un modelo se
       renombra, este texto le sigue. Lo exige el guardia
       `sin-modelos-a-mano.cjs`, y con razón — ya pasó con ICON-D2. */
    const nombresDe = ids => ids
      .map(id => TMODELS.find(m => m.id === id)?.name)
      .filter(Boolean).join(', ');
    /* GFS delante a propósito: es el americano y el que se mira para
       huracanes y tifones. Suyo, 01-09-2026: «creo que los expertos miran
       con GFS, el americano, siempre». */
    const globales = nombresDe(['ncep_gfs013', 'ncep_gfs025', 'ecmwf_ifs025', 'dwd_icon']);
    const europeos = nombresDe(['meteofrance_arome_france_hd', 'dwd_icon_eu',
                                'meteofrance_arpege_europe', 'ecmwf_ifs025']);
    el.innerHTML = `<b>${esc(mod?.name || this.usando.modelo)} no llega hasta ${donde}.</b> `
      + `El mapa sale en blanco ahí porque ese modelo no tiene dato, `
      + `<b>no porque no pase nada</b>. `
      + (dentroDeEuropa
          ? `Para Euskadi: ${europeos}.`
          : `Ese es de área limitada y aquí no llega. Fuera de Europa, <b>${globales}</b> — `
            + `y para huracanes y tifones, el primero.`);
  },

  /** Cartel visible cuando la capa NO viene del modelo que elegiste. */
  /** Teselas que el servidor no ha llegado a servir.
   *
   *  Se avisa SIEMPRE. Un hueco sin pintar no significa que no haya
   *  fenómeno: puede ser que no haya llegado el dato, y eso hay que
   *  saberlo antes de mandar a nadie a trabajar en altura.           */
  avisoTeselas(fallos) {
    const el = document.querySelector('#mapFallos');
    if (!el) return;
    if (this._sinMemoria) return;          // hay un aviso más grave puesto
    if (this._avisoRecarga) return;        // "me he recargado solo": no pisarlo
    /* ── Y NO SE DICE DOS VECES ─────────────────────────────────────
       Cazado con su pantallazo del móvil del 31-08-2026 a las 00:14:
       los DOS carteles a la vez, montados uno sobre otro y sobre los
       mandos de la hora, tapando el mapa entero y sin poder leer
       ninguno de los dos.

       Y el segundo es consecuencia del primero: si el modelo no llega
       hasta su sitio —el cartel de arriba—, **claro que faltan trozos**.
       Contarlo aparte no añade nada y encima esconde el que sí explica
       lo que pasa. Es la misma regla que ya rige en `Petardazo` con los
       errores de teselas y en `assess()` con las frases de tormenta:
       una sola frase por cosa. */
    const dom = document.querySelector('#mapSust');
    if (dom && !dom.hidden && dom.dataset.k === 'dominio') {
      el.hidden = true; el.innerHTML = '';
      return;
    }
    if (!fallos) { el.hidden = true; el.innerHTML = ''; return; }
    if (this._fallosCerrados) return;      // lo ha cerrado él a mano
    el.hidden = false;
    // "Tesela" es jerga. El mapa se descarga a cuadros y lo que falla es
    // un cuadro; se dice así, que es lo que se ve en pantalla.
    el.innerHTML = `<b>${fallos} trozo${fallos > 1 ? 's' : ''} del mapa sin cargar.</b>
      Donde no hay color puede ser que no haya llegado el dato, no que no pase nada.${Peticiones.ultimoFallo
        ? ` <small>Motivo: ${esc(Peticiones.ultimoFallo)}</small>` : ''}
      <span class="msust__acc"><button type="button" data-acc="reintentar">Reintentar</button><button
        type="button" data-acc="cerrar" aria-label="Cerrar aviso">✕</button></span>`;
    el.onclick = (ev) => {
      const acc = ev.target.closest('[data-acc]')?.dataset.acc;
      if (acc === 'cerrar')     { this._fallosCerrados = true; this.avisoTeselas(0); }
      if (acc === 'reintentar') { this.recargarCapa(); }
    };
  },

  /** Vuelve a pedir la capa desde cero, borrando lo que ya hay pintado. */
  recargarCapa() {
    this._fallosCerrados = false;
    FRESCO_HASTA = Date.now() + 60e3;                         // ver instalarBloquesPorUrl: un minuto sin cachés
    try { OMWeatherMapLayer.clearBlockCache?.(); } catch {}   // y sin los bloques ya guardados en memoria
    Peticiones.reset();
    this._fuente = null;
    this.apply();
  },

  avisoSustitucion(modeloAlt, porZoom = false, mar = false) {
    const el = document.querySelector('#mapSust');
    if (!el) return;
    if (!modeloAlt) {
      // No se borra el cartel de «cargando»: ese lo quita quien lo puso.
      if (el.dataset.k === 'carga') return;
      el.hidden = true; el.innerHTML = ''; el.dataset.k = '';
      return;
    }
    const alt = TMODELS.find(m => m.id === modeloAlt);
    const sel = TMODELS.find(m => m.id === this.model);
    el.hidden = false; el.dataset.k = 'sust';
    if (mar) {
      // Capa de mar: no es una sustitución, es que las olas tienen sus modelos.
      el.innerHTML = `<b>Mar:</b> olas de <b>${esc(alt?.name || modeloAlt)}</b>${alt?.res ? ` · ${alt.res}` : ''}${alt?.desc ? ` · ${esc(alt.desc)}` : ''}.
        Los modelos de aire (<b>${esc(sel?.name || this.model)}</b>) no publican olas; en tierra no hay dato.`;
      return;
    }
    if (porZoom) {
      el.innerHTML = `<b>${esc(sel?.name || this.model)}</b> (9 km) solo de cerca: a esta escala se pinta con
        <b>${esc(alt?.name || modeloAlt)}</b>, que se ve igual y no tarda 15 s ni se queda sin memoria.
        Acerca el mapa (zoom ${HRES_ZOOM_MIN}) para ver el de 9 km.`;
      return;
    }
    el.innerHTML = `<b>Ojo:</b> esta capa no la publica <b>${esc(sel?.name || this.model)}</b>.
      Se está mostrando con <b>${esc(alt?.name || modeloAlt)}</b>${alt?.res ? ` · ${alt.res}` : ''}.`;
  },

  /* ---------- Que un mapa vacío no parezca «aquí no pasa nada» ────────
     MEDIDO el 24-08-2026: el punto de rocío con ECMWF HRES tarda cerca de
     40 segundos en pintar. No está roto —su rejilla son 6,6 millones de
     puntos y solo se descargan 2 teselas a la vez, que es lo que evita el
     Aborted(OOM)—, pero durante esos 40 s el mapa se queda BLANCO y sin
     decir nada. Aitor le hizo una foto creyendo que la capa fallaba.

     Un hueco callado en una app con la que se decide subir a una torre es
     el fallo de siempre: no sabes si es que no hay dato o es que no ha
     llegado. Así que mientras faltan teselas, se dice.                  */
  cargando(on, texto) {
    const el = document.querySelector('#mapSust');
    if (!el) return;
    if (on) {
      // 'dominio' («este modelo no llega hasta aquí») es más grave que
      // «cargando»: si se pisa, vuelve a parecer que solo falta esperar.
      if (el.dataset.k === 'sust' || el.dataset.k === 'noche'
          || el.dataset.k === 'dominio') return;  // ya hay aviso
      el.hidden = false; el.dataset.k = 'carga'; el.innerHTML = texto;
    } else if (el.dataset.k === 'carga') {
      el.hidden = true; el.dataset.k = ''; el.innerHTML = '';
    }
  },

  /** Modelos de rejilla grande: son los que se hacen esperar de verdad. */
  /** Vigila las teselas de la capa y avisa mientras no estén todas. */
  vigilarCarga(L_) {
    clearInterval(this._relojCarga);
    if (!this.map || !L_) return;
    const mod = TMODELS.find(m => m.id === (this.usando?.modelo ?? this.model));
    const listo = () => {
      const sc = this.map.style?.sourceCaches?.omSrc;
      const t = sc ? Object.values(sc._tiles || {}) : [];
      return t.length > 0 && t.every(x => x.state === 'loaded' || x.state === 'errored');
    };
    if (listo()) { this.cargando(false); this.avisoSinDominio(L_);
      return; }
    let visto = 0;                 // milisegundos con la pestaña DELANTE
    let ultimo = Date.now();
    const pinta = () => {
      const seg = Math.round(visto / 1000);
      // Lo de «tarda» solo se dice de los que de verdad tardan. MEDIDO el
      // 24-08-2026: ECMWF HRES cerca de 40 s con el punto de rocío, por su
      // rejilla de 6,6 millones de puntos. ICON-EU va en 2 s.
      const lento = LENTOS.has(mod?.id) ? ` ${esc(mod.name)} es de los que más tardan.` : '';
      this.cargando(true,
        `<b>Cargando ${esc(L_.name)}…</b> ${seg} s.${lento} `
        + `<b>El mapa está vacío porque aún no ha llegado el dato, no porque no lo haya.</b>`);
    };
    // Nada de parpadeos: si la capa entra rápida, el cartel no llega a
    // salir. Solo aparece cuando de verdad se está haciendo esperar.
    const ESPERA_MIN = 1500;
    this._relojCarga = setInterval(() => {
      // Solo cuenta el tiempo con la pestaña a la vista. Si te vas a por
      // un café, el navegador congela las descargas: contar ese rato
      // haría saltar el aviso de «no ha llegado» sin que pase nada.
      const ahora = Date.now();
      if (!document.hidden) visto += ahora - ultimo;
      ultimo = ahora;
      if (listo()) {
        clearInterval(this._relojCarga);
        this.cargando(false);
        this.avisoSinDominio(L_);
        return;
      }
      if (visto < ESPERA_MIN) return;
      if (visto > 120000) {
        clearInterval(this._relojCarga);
        this.cargando(true, `<b>Esta capa no ha llegado en 2 minutos.</b> `
          + `Prueba con otro modelo o dale a Reintentar. `
          + `<b>No des por bueno un mapa vacío.</b>`);
        return;
      }
      pinta();
    }, 1000);
  },

  /** Suelta los bloques ya descodificados que la librería guarda dentro.
   *
   *  CAUSA DEL OOM: la librería mantiene un Map de ficheros abiertos y sus
   *  bloques descomprimidos, y NUNCA lo vaciaba nadie. Cada capa y cada
   *  modelo abren ficheros distintos, así que encadenando capas la memoria
   *  del WebAssembly solo subía hasta reventar con Aborted(OOM).
   *
   *  Se vacía al cambiar de capa o de modelo, no al mover la hora: dentro
   *  de una misma capa esos bloques son justo lo que hace que el
   *  deslizador vaya rápido, y la velocidad es prioridad. Al cambiar de
   *  capa, en cambio, no vale ni uno: son otros ficheros.               */
  async soltarMemoria() {
    /* ── SOLO SE VACÍA CUANDO HACE FALTA DE VERDAD ───────────────────
       Cazado el 31-08-2026 cronometrando su queja («cargando, se tira
       un café»): la limpieza total al cambiar de capa TAMBIÉN borraba
       lo que el precalentado del ratón acababa de bajar — el clic
       llegaba con la despensa recién vaciada, y volver a una capa ya
       vista se pagaba entera otra vez.

       La caché está topada en 8 MB desde el 23-08, así que dejarla
       viva no es el OOM del pasado: aquel lo disparaba ECMWF HRES
       (6,6 millones de puntos). Se vacía solo con HRES delante o si ya
       ha faltado memoria; con los modelos ligeros se conserva, y volver
       a una capa vista o clicar tras el precalentado es casi gratis. */
    if (this.model !== 'ecmwf_ifs' && !this._sinMemoria) return;
    try { await OMWeatherMapLayer.clearBlockCache?.(); } catch {}
  },

  /** Vigila si el descodificador del mapa se queda sin memoria.
   *
   *  MEDIDO (23 ago 2026, tras encadenar muchos cambios de capa y de hora):
   *  la consola escupe `Aborted(OOM)` desde el WebAssembly de la librería
   *  de Open-Meteo. El montón de JavaScript estaba en 98 MB de 4 GB, así
   *  que no es memoria del navegador: es la del propio descodificador.
   *
   *  Lo peligroso no es el fallo, es cómo se presentaba: a partir de ahí
   *  NINGUNA tesela vuelve a pintarse, pero la app seguía enseñando la
   *  capa anterior, con su hora y su leyenda, como si todo fuese bien.
   *  Un mapa en blanco que parece "aquí no pasa nada" es exactamente lo
   *  que no puede ocurrir en una herramienta con la que se decide subir
   *  a una torre. Así que se dice, se dice fuerte, y se ofrece recargar. */
  vigilarMemoria() {
    if (this._vigilandoMem) return;
    this._vigilandoMem = true;
    const esOOM = (m) => /aborted\(oom\)|out of memory|memory access out of bounds/i.test(String(m || ''));
    const caer = (m) => { if (esOOM(m)) this.avisoSinMemoria(); };
    window.addEventListener('error', (e) => caer(e?.message || e?.error?.message));
    window.addEventListener('unhandledrejection', (e) => caer(e?.reason?.message || e?.reason));
    // La librería aborta escribiendo por consola, sin lanzar nada que se
    // pueda capturar, así que también se escucha ahí.
    const orig = console.error;
    console.error = (...a) => { try { caer(a.join(' ')); } catch {} return orig.apply(console, a); };
  },

  /** Cartel de "el mapa ha dejado de pintar", y recuperación sola.
   *
   *  Cuando el WebAssembly aborta no hay vuelta atrás dentro de la página:
   *  el módulo queda muerto y ninguna tesela vuelve a descodificarse. La
   *  única cura real es recargar. Así que se recarga solo, guardando capa,
   *  modelo y hora, y al volver se le dice lo que ha pasado.
   *
   *  Se recarga como mucho DOS veces por sesión. Si a la tercera sigue
   *  cayendo, se para y se le dice a las claras que cambie de modelo: una
   *  app que se recarga en bucle mientras alguien decide si sube a una
   *  torre es peor que una app que reconoce que no puede.               */
  avisoSinMemoria() {
    if (this._sinMemoria) return;
    this._sinMemoria = true;

    /* MARCHA ATRÁS: si ha faltado memoria, se descodifica de una en una
       menos a partir de ahora, y se recuerda entre sesiones. Así el que
       lo sufra una vez no lo vuelve a sufrir, sin tener que tocar nada.
       Nunca baja de 1. */
    try {
      const ahora = Peticiones.max;
      const menos = Math.max(1, ahora - 1);
      if (menos < ahora) {
        localStorage.setItem('torre.teselasALaVez', String(menos));
        localStorage.setItem('torre.oomCuando', String(Date.now()));
        Peticiones.max = menos;
      }
    } catch { /* si no se puede guardar, al menos baja en esta sesión */ }
    const el = document.querySelector('#mapFallos');
    if (!el) return;
    el.hidden = false;
    el.classList.add('msust--muerto');

    let veces = 0;
    try { veces = +(sessionStorage.getItem('om_recargas') || 0); } catch {}

    if (veces < 2) {
      try {
        const h = this.horaMirada();
        if (h) sessionStorage.setItem('om_hora', h.toISOString());
        sessionStorage.setItem('om_vista', LS.get('view', 'models'));
        sessionStorage.setItem('om_recargas', String(veces + 1));
        sessionStorage.setItem('om_aviso', '1');
      } catch {}
      el.innerHTML = `<b>El mapa se ha quedado sin memoria.</b>
        Recargando para arreglarlo — vuelves a la misma capa y a la misma hora.`;
      setTimeout(() => location.reload(), 1600);
      return;
    }

    /* ── A LA SEGUNDA CAÍDA NO SE SUGIERE: SE ACTÚA ──────────────────
       Suyo, 31-08-2026, con el cartel delante y el mapa cayéndose por
       tercera vez: *«intolerable»* · *«así no, eh»*. Y tiene razón: el
       cartel le pedía A ÉL que pulsara ICON-EU mientras la app seguía
       intentando lo que ya sabía que la tumbaba. Una herramienta seria
       se defiende sola.

       MEDIDO el 30-08 en su máquina: ECMWF HRES tumba el mapa a la 5.ª
       capa; ICON-EU aguantó 9 sin caer. Así que a la segunda recarga se
       pasa SOLO a ICON-EU, se dice bien claro, y ECMWF HRES sigue en la
       barra por si lo quiere a propósito. */
    if (this.model === 'ecmwf_ifs') {
      try {
        LS.set('tmodel', 'dwd_icon_eu');
        const h = this.horaMirada();
        if (h) sessionStorage.setItem('om_hora', h.toISOString());
        sessionStorage.setItem('om_vista', LS.get('view', 'models'));
        sessionStorage.setItem('om_recargas', '0');
        sessionStorage.setItem('om_cambiado', '1');
      } catch {}
      el.innerHTML = `<b>ECMWF HRES ha tumbado el mapa dos veces: te paso a ICON-EU,</b>
        que aguanta y es más fino aquí (7 km). ECMWF HRES sigue en la barra si lo quieres.`;
      setTimeout(() => location.reload(), 1800);
      return;
    }

    el.innerHTML = `<b>El mapa se ha vuelto a quedar sin memoria y ha dejado de dibujar.</b>
      Ya se ha recargado dos veces y sigue cayendo. Lo que ves puede estar
      incompleto: <b>no decidas con esto</b>. Prueba con <b>ICON-EU</b> o
      <b>AROME HD</b>, que gastan mucha menos memoria que ECMWF HRES.
      <span class="msust__acc"><button type="button" data-acc="recargar">Recargar igualmente</button></span>`;
    el.onclick = (ev) => {
      if (ev.target.closest('[data-acc]')?.dataset.acc === 'recargar') {
        try { sessionStorage.setItem('om_recargas', '0'); } catch {}
        location.reload();
      }
    };
  },

  /** Al volver de una recarga por falta de memoria: misma hora y aviso. */
  recuperarTrasRecarga() {
    let iso = null, aviso = false, cambiado = false;
    try {
      iso = sessionStorage.getItem('om_hora');
      aviso = sessionStorage.getItem('om_aviso') === '1';
      cambiado = sessionStorage.getItem('om_cambiado') === '1';
      sessionStorage.removeItem('om_hora');
      sessionStorage.removeItem('om_aviso');
      sessionStorage.removeItem('om_cambiado');
    } catch {}
    if (iso) { const d = new Date(iso); if (!isNaN(d)) this.horaPedida = d; }

    /* ── SI SE LE CAMBIÓ EL MODELO, SE LE DICE AL VOLVER ──────────────
       `om_cambiado` se escribía y NO LO LEÍA NADIE: el cartel de «te paso
       a ICON-EU» duraba 1,8 s antes de la recarga y al volver no quedaba
       rastro — si estaba mirando otra cosa, se encontraba en otro modelo
       sin saber por qué. Es el patrón de `fueraDeRango()` declarado y sin
       llamar, y lo cazó el guardia nuevo de «nada se queda obsoleto» en
       su primer arranque (31-08-2026, con él delante). */
    if (cambiado) {
      const elC = document.querySelector('#mapFallos');
      if (elC) {
        this._avisoRecarga = true;
        setTimeout(() => { this._avisoRecarga = false;
          if (elC.textContent.includes('te he pasado')) { elC.hidden = true; elC.innerHTML = ''; }
        }, 25000);
        elC.hidden = false;
        elC.innerHTML = `<b>Tumbó el mapa dos veces por memoria, así que te he pasado a otro modelo.</b>
          Estás en la misma capa y en la misma hora. El de antes sigue en la barra si lo quieres.
          <span class="msust__acc"><button type="button" data-acc="cerrar" aria-label="Cerrar aviso">✕</button></span>`;
        elC.onclick = (ev) => {
          if (ev.target.closest('[data-acc]')?.dataset.acc === 'cerrar') {
            this._avisoRecarga = false; elC.hidden = true; elC.innerHTML = '';
          }
        };
      }
      return;
    }
    if (!aviso) return;
    const el = document.querySelector('#mapFallos');
    if (!el) return;
    this._avisoRecarga = true;
    // Se queda 25 segundos: lo justo para leerlo sin estorbar el mapa
    setTimeout(() => {
      this._avisoRecarga = false;
      if (el.textContent.includes('recargado solo')) { el.hidden = true; el.innerHTML = ''; }
    }, 25000);
    el.hidden = false;
    el.innerHTML = `<b>El mapa se había quedado sin memoria y se ha recargado solo.</b>
      Estás en la misma capa y en la misma hora. Ya está dibujando de nuevo.
      <span class="msust__acc"><button type="button" data-acc="cerrar" aria-label="Cerrar aviso">✕</button></span>`;
    el.onclick = (ev) => {
      if (ev.target.closest('[data-acc]')?.dataset.acc === 'cerrar') {
        this._avisoRecarga = false; el.hidden = true; el.innerHTML = '';
      }
    };
  },

  /** Cierra los globitos de consulta abiertos.
   *
   *  Uno de la capa anterior es un dato falso: llegó a verse "4081 m ·
   *  Isocero" con la capa de Viento 10 m ya puesta.                   */
  cerrarPopups() {
    (this._pops ||= []).forEach(p => { try { p.remove(); } catch {} });
    this._pops = [];
  },

  /** El catálogo del modelo (latest.json) no ha llegado tras varios
   *  intentos. Como se pide DIRECTO al origen S3 de Open-Meteo, si esa red
   *  falla el mapa no arranca. En vez de un "Failed to fetch" mudo abajo,
   *  se dice claro y se da un botón para reintentar SIN recargar la app. */
  avisoModeloCaido(e) {
    const el = document.querySelector('#mapFallos');
    if (!el) return;
    this._modeloCaido = true;
    const msg = String(e?.message || '');
    const red = /fetch|network|failed|load failed|timeout|abort/i.test(msg);
    /* ── DE QUIÉN ES EL FALLO, DICHO CON SU NOMBRE ──────────────────
       Suyo, 04-09-2026 a las 16:12, con el mapa en blanco y teniendo que
       irse a Windy: *«tener que mirar en otra app teniendo el mío,
       porque no va»*, *«ni mirar mi mapa puedo, qué tristeza»*, *«se
       repara una cosa y se jode otra»*.

       Y esa vez **no se había roto nada aquí**: `map-tiles.open-meteo.com`
       no respondía —ni desde su móvil ni desde Vercel—, mientras
       `api.open-meteo.com` iba perfecta. El fichero del mapa llevaba sin
       tocarse desde el 24-08.

       Pero el cartel decía «el servicio de mapas ha respondido con un
       error», que no dice de QUIÉN es el servicio. Y cuando lleva una
       mañana entera saliendo fallos, un aviso así se lee como «otra
       más», y encima le deja pensando que igual es su cobertura.

       Un 502/503/504 es del servidor de enfrente. Se dice, se dice que
       el resto de la app sigue en pie, y se le manda a Windy sin
       vergüenza: mejor que se quede sin mirar el cielo. */
    const caido = /50[0234]|internal error|no se ha podido llegar|bad gateway/i.test(msg);
    el.hidden = false;
    el.classList.remove('msust--muerto');
    el.innerHTML = `<b>No se ha podido leer el modelo.</b> `
      + (caido
          ? `<b>El servidor de mapas de Open-Meteo no contesta</b> — no es tu cobertura ni un fallo de esta app: la cartografía la sirven ellos y ahora mismo está caída. <b>El resto de la app sigue funcionando</b> (Ahora, Horas, 10 días, Radar y Rayos van por otra vía). Para ver capas mientras tanto, Windy tiene servidores propios. `
          : red
          ? `No se ha llegado a <b>openmeteo.s3.amazonaws.com</b> — la cartografía se pide directa al origen de Open-Meteo, no por esta app. Suele ser cobertura floja o el servidor. `
          : `El servicio de mapas ha respondido con un error. `)
      + `<span class="msust__acc"><button type="button" data-acc="remodelo">Reintentar</button></span>`;
    el.onclick = (ev) => {
      if (ev.target.closest('[data-acc]')?.dataset.acc === 'remodelo') {
        el.hidden = true; el.innerHTML = ''; el.onclick = null;
        this.status('leyendo modelo…');
        this.loadMeta();
      }
    };
  },

  /** Quita el aviso anterior cuando una lectura posterior SÍ funciona.
   *  No toca el cartel de "sin memoria" (msust--muerto), que es otra cosa. */
  ocultarModeloCaido() {
    if (!this._modeloCaido) return;
    this._modeloCaido = false;
    const el = document.querySelector('#mapFallos');
    if (el && !el.classList.contains('msust--muerto')) {
      el.hidden = true; el.innerHTML = ''; el.onclick = null;
    }
  },

  /* La barra de estado lleva DOS cosas y no pueden pisarse:
     el modelo y su pasada (lo de siempre), y el aviso de que un número
     de la capa es imposible. `status()` puede llamarse después de
     `valores()`, así que el aviso se guarda aparte y se vuelve a poner
     cada vez que se reescribe la línea. */
  /** El rótulo grande de encima del mapa (24-10-2026, como AguaceroWx). null lo quita. */
  rotulo(l1, l2 = '') {
    const r = document.querySelector('#mapRotulo');
    if (!r) return;
    r.hidden = !l1;
    document.querySelector('#mapRotulo1').textContent = l1 || '';
    document.querySelector('#mapRotulo2').textContent = l2 || '';
  },

  status(t) {
    this._statusBase = t;
    const e = document.querySelector('#mapStatus');
    if (e) e.textContent = (this._avisoRango ? `${t} · ${this._avisoRango}` : t)
      + (this._encimaMal ? ` · ⚠ recolocado (${this._encimaMal})` : '');   // ver vigilarEncima: qué faltaba en su pantalla
  },

  /** Pone o quita el aviso de valor imposible sin tocar el resto de la línea. */
  avisoRango(txt) {
    if ((this._avisoRango || null) === (txt || null)) return;
    this._avisoRango = txt || null;
    this.status(this._statusBase ?? '');
  },




  /* ---------- Precarga ----------
     Cada hora del modelo es un fichero distinto en el servidor: al
     moverte había que descargarlo y descodificarlo entero, y se notaba
     mucho. Aquí se piden por lo bajo las horas de alrededor de la que
     estás viendo, para que al pulsar ◀ ▶ o arrastrar ya estén listas.
     Solo se piden las teselas que caben en pantalla.                 */

  tilesVisibles(z) {
    const b = this.map.getBounds();
    const n = 2 ** z;
    const x1 = Math.floor((b.getWest()  + 180) / 360 * n);
    const x2 = Math.floor((b.getEast()  + 180) / 360 * n);
    const y1 = Math.floor((1 - Math.asinh(Math.tan(b.getNorth() * Math.PI/180)) / Math.PI) / 2 * n);
    const y2 = Math.floor((1 - Math.asinh(Math.tan(b.getSouth() * Math.PI/180)) / Math.PI) / 2 * n);
    const out = [];
    for (let x = Math.max(0,x1); x <= Math.min(n-1,x2); x++)
      for (let y = Math.max(0,y1); y <= Math.min(n-1,y2); y++) out.push([x,y]);
    return out;
  },

  /** Cancela la precarga. SOLO al cambiar de capa o de modelo: lo ya
   *  pedido para otras horas de la misma capa sigue sirviendo. */
  cancelarPrecarga() {
    if (this._ac) { try { this._ac.abort(); } catch {} this._ac = null; }
    clearTimeout(this._lineaTimer);
    if (this._lineaAC) { this._lineaAC.cortado = true; this._lineaAC = null; }   // por turno, no abortando (ver calentarLinea)
    clearTimeout(this._pre);
    this._pedidas = new Set();
    this._enCurso = 0;
    this._cola = [];
  },

  /** Precarga en la DIRECCIÓN en la que te estás moviendo.
   *
   *  Antes se abortaba todo en cada paso, así que al pulsar ▶ varias
   *  veces seguidas se cancelaba precisamente la hora que ibas a ver a
   *  continuación y había que descargarla de cero: de ahí las esperas.
   *  Ahora no se aborta nada, no se pide dos veces lo mismo y como
   *  mucho hay 4 descargas simultáneas.                              */
  /** Calienta el fichero de las horas siguientes.
   *
   *  MEDIDO: abrir por primera vez el .om de una hora cuesta unos 9 s
   *  (son ficheros de ~42 MB y hay que leer su índice). Una vez abierto,
   *  cualquier otra tesela de esa misma hora tarda ~0,35 s.
   *
   *  Por eso aquí se pide UNA SOLA tesela de cada hora próxima: con eso
   *  el fichero queda abierto y al llegar allí ya no se espera. Pedir
   *  nueve teselas por hora, como se hacía antes, solo servía para
   *  saturar la conexión.                                              */
  precargar(dir = 1) {
    const L_ = TLAYERS.find(l => l.id === this.layer);
    if (!L_?.v || L_.acum || !this.usando || !this.map) return;
    clearTimeout(this._pre);
    this._pre = setTimeout(() => {
      const R = this.usando;
      const total = R.meta.valid_times.length;
      const d = dir >= 0 ? 1 : -1;
      const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
      const centro = this.tilesVisibles(z)[0];
      if (!centro) return;
      if (!this._ac) this._ac = new AbortController();
      this._pedidas ??= new Set(); this._cola ??= []; this._enCurso ??= 0;

      const idx = this._idx ?? this.indices();
      const pos = this._pos ?? 0;
      /* MEDIDO OTRA VEZ el 31-08-2026, cronómetro en mano sobre lo
         publicado (ECMWF 25 km + T850), porque él lo sufría: «mueves 1
         hora, esperas 10 segundos».

           · pasos seguidos con el deslizador: 1,7 s y 0,4 s  ← bien
           · tras 9 s quieto mirando el mapa:  5,3 s          ← ¡PEOR!

         La versión anterior calentaba OCHO horas hacia delante (nota del
         22-08 abajo), pero solo la tesela del CENTRO de cada una, y la
         caché de bloques está topada en 8 MB desde el 23-08: al calentar
         la octava hora, expulsaba los bloques de la primera — justo la
         que ibas a pedir. Cuanto más aire le dabas, más se saboteaba.

         Ahora se calienta POCO Y BIEN: la hora siguiente ENTERA (todas
         las teselas que estás viendo, que es lo que el mapa va a pedir),
         la de detrás por si vuelves, y solo el centro de la siguiente.
         Cabe en la caché y es lo que el dedo va a tocar. */
      const visibles = this.tilesVisibles(z);
      const pedir = (t, tiles) => {
        const u = this.omUrl(L_.v, t, R.modelo, R.meta);
        if (!u) return;
        for (const xy of tiles) {
          const k = `${u}/${z}/${xy[0]}/${xy[1]}`;
          if (this._pedidas.has(k)) continue;
          this._pedidas.add(k);
          this._cola.push(k);
        }
      };
      const en = off => { const t = idx[pos + off]; return (t === undefined || t < 0 || t >= total) ? null : t; };
      /* 15-09-2026, 19:00 (portátil), suyo: «la de Temp. 850 al mover el
         deslizador tarda». Con los bloques ya guardados en el CDN (build
         2032), calentar más por delante es casi gratis: las DOS horas
         siguientes enteras, el centro de la tercera y, detrás, casi una. */
      /* 15-09-2026, 19:20 (portátil), MEDIDO EN SU CHROME: con dos horas
         enteras por delante más la línea de tiempo recorrida de seguido,
         «Cargando Ráfagas… 34 s» y sin barbas — la precarga le robaba las
         descargas a la capa que estaba mirando. Es la lección del 31-08
         otra vez. Vuelve lo medido: la siguiente entera, el centro de la de
         después, casi la de detrás. Lo demás lo hace calentarLinea(), pero
         SOLO con la capa pintada y de una hora en una, con respiro. */
      if (en(d)  !== null) pedir(en(d),  visibles);          // la siguiente, entera
      if (en(-d) !== null) pedir(en(-d), visibles.slice(0, 2)); // la de detrás, casi
      if (en(2*d) !== null) pedir(en(2*d), [centro]);        // la de después, el centro
      if (this._pedidas.size > 400) this._pedidas = new Set();
      this.bombear();
      /* La línea de tiempo, solo con el mapa quieto 3 s y la capa pintada. */
      if (this._lineaAC) { this._lineaAC.cortado = true; this._lineaAC = null; }   // por turno, no abortando (ver calentarLinea)
      clearTimeout(this._lineaTimer);
      this._lineaTimer = setTimeout(() => this.calentarLinea(), 3000);
    }, 500);
  },

  /** Calienta la línea de tiempo entera de la capa abierta: el centro de
   *  cada hora, de una en una, primero hacia delante y luego hacia atrás.
   *  Se para sola al cambiar de capa o de modelo (cancelarPrecarga) y no
   *  compite con lo que se está viendo: una petición a la vez y solo
   *  cuando el mapa lleva 3 s quieto. Con los bloques por URL (build
   *  2032) cada hora son 5-10 bloques y, calientes, milisegundos. */
  async calentarLinea() {
    if (this._lineaAC || !this.map || !this.usando) return;
    const L_ = TLAYERS.find(l => l.id === this.layer);
    if (!L_?.v) return;
    /* Solo cuando lo que se ve está pintado del todo: si la capa sigue
       cargando, esto espera y vuelve a mirar, en vez de competir con ella. */
    const sc = this.map.style?.sourceCaches?.omSrc;
    const t = sc ? Object.values(sc._tiles || {}) : [];
    if (!t.length || !t.every(x => x.state === 'loaded' || x.state === 'errored')) {
      clearTimeout(this._lineaTimer);
      this._lineaTimer = setTimeout(() => this.calentarLinea(), 3000);
      return;
    }
    const R = this.usando;
    const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
    const centro = this.tilesVisibles(z)[0];
    if (!centro) return;
    const idx = this._idx ?? this.indices();
    const pos = this._pos ?? 0;
    /* Doce pasos por delante (con paso 3 h, día y medio) y seis por
       detrás: lo que el dedo puede tocar en un rato, no las 93 horas. */
    const orden = idx.slice(pos + 3, pos + 15).concat(idx.slice(Math.max(0, pos - 6), pos).reverse());
    /* CORTAR POR TURNO, NO ABORTANDO (26-10-2026). Abortar la lectura a medias hacía que la librería lanzara un «Uncaught (in
       promise) AbortError» que nadie podía recoger (visto en el móvil ×4 al cambiar de hora; la agenda lo arregló igual el mismo
       día, §83). La lectura en curso termina sola y sus trozos sirven igual; lo que no se pide es la siguiente. */
    const ac = this._lineaAC = { cortado: false }, sinCortar = new AbortController();
    const respiro = ms => new Promise(r => setTimeout(r, ms));
    let n = 0;
    const t0 = Date.now();
    try {
      for (const th of orden) {
        if (ac.cortado || document.hidden) return;
        const u = this.omUrl(L_.v, th, R.modelo, R.meta);
        if (!u) continue;
        const k = `${u}/${z}/${centro[0]}/${centro[1]}`;
        if (this._pedidas?.has(k)) continue;
        this._pedidas?.add(k);
        try { await OMWeatherMapLayer.omProtocol({ url: k, type: 'image' }, sinCortar); n++; }
        catch { /* una hora que falle no para las demás */ }
        await respiro(500);
      }
      if (n) console.info(`línea de tiempo calentada: ${n} horas de ${L_.name} en ${Math.round((Date.now() - t0) / 100) / 10} s`);
    } finally {
      if (this._lineaAC === ac) this._lineaAC = null;
    }
  },

  /* ── PRECALENTAR OTROS MODELOS: PROBADO Y RETIRADO (31-08-2026) ─────
     La idea era buena y encajaba: si el CDN sirve helado el fichero de un
     modelo la primera vez (10,3 s medidos), tocarlo de antemano con una
     tesela debería dejarlo caliente. Se montó, se publicó y SE MIDIÓ en
     su propio navegador. Resultado:

         ARPEGE en frío, ANTES del precalentado ......  10,3 s
         ARPEGE con el precalentado puesto ...........  20,1 s   ← PEOR
         ICON-EU, que iba a 1,2 s .................... 20,7 s   ← PEOR

     O sea que **empeoraba todo**: una tesela suelta no calienta un
     fichero de 32 MB en el origen —la librería pide decenas de rangos—,
     y mientras tanto la cola de precarga compite con lo que él está
     mirando y desaloja los bloques de la caché (topada en 8 MB desde el
     23-08). Retirado el mismo día, con los números apuntados para que no
     se le ocurra a nadie más.

     LO QUE SÍ FUNCIONÓ hoy y se queda: precarga de la hora siguiente
     ENTERA (el cursor pasó de 5-10 s a ~1 s), caché que solo se vacía con
     el modelo pesado, y arranque en ICON-EU.

     Lo que queda por probar para el modelo frío, en este orden: (a) pedir
     el .om con Range de la CABECERA completa (los primeros ~256 KB traen
     el índice, que es lo que la librería relee) en vez de una tesela;
     (b) si (a) tampoco, aceptar que es del origen y avisarlo en el cartel
     de carga —que ya distingue modelos LENTOS— sin fingir que se arregla. */
  bombear() {
    // De dos en dos: una sola iba demasiado lenta para adelantarse al dedo,
    // y más de dos empiezan a estorbar a las teselas que se están viendo.
    const LIMITE = 2;
    while (this._enCurso < LIMITE && this._cola.length) {
      const u = this._cola.shift();
      this._enCurso++;
      OMWeatherMapLayer.omProtocol({ url: u, type: 'image' }, this._ac)
        .catch(() => {})
        .then(() => { this._enCurso--; this.bombear(); });
    }
  },


  /* ---------- Valores sobre el mapa ----------
     Números del modelo en las ciudades visibles, como en un visor
     profesional. Se leen con la misma función que usa la consulta al
     pulsar: son valores del modelo, no etiquetas decorativas. Si un
     punto no tiene dato, no se pinta nada — no se rellena con el vecino. */

  /* ── PRIMERO LA CAPA, LUEGO LOS NÚMEROS Y LAS BARBAS (14-09-2026) ────
     Medido en su iMac con ICON-EU, caché vaciada: lluvia 3,0 s, reflectividad
     2,9 s, ráfagas 8,0 s. La diferencia eran las barbas: a los 500 ms de
     pintar se lanzaban valores() y barbas(), y en Ráfagas las barbas
     descodifican DOS variables más (u y v) que se ponían en la misma cola
     de dos en dos que las teselas. Ahora se piden cuando el mapa ha
     terminado de pintar (evento idle); si el idle no llega (mapa oculto),
     a los 6 s igual, una sola vez. */
  trasPintar(fn, tope = 6000) {
    if (!this.map) return;
    let hecho = false;
    const una = () => { if (hecho) return; hecho = true; try { this.map.off('idle', una); } catch {} clearTimeout(reloj); fn(); };
    const reloj = setTimeout(una, tope);
    this.map.once('idle', una);
  },

  async valores() {
    if (!this.map || !this.meta || !this.verValores) { this.limpiarValores(); return; }
    const L_ = TLAYERS.find(l => l.id === this.layer);
    if (!L_?.v || L_.id === 'radar' || L_.acum) { this.limpiarValores(); return; }
    // Con «Peor 12 h» los números son los de la peor racha: nunca dos juegos a la vez.
    if (L_?.vientoApi && this.verPeor) { this.limpiarValores(); return; }
    const R = this.usando;
    const url = this.omUrl(L_.v, this.t, R?.modelo, R?.meta);
    if (!url) return;
    /* Turno: si mientras se descodifican las teselas (segundos) el
       usuario cambia de hora, capa o modelo, esta pasada ya no vale y
       NO debe pintar. Sin esto, la pasada vieja podía terminar después
       de la nueva y dejar los números de otra hora bajo el sello de
       esta (10-09-2026). */
    const turno = (this._turnoVal = (this._turnoVal || 0) + 1);
    const vigente = () => turno === this._turnoVal && url === this.omUrl(L_.v, this.t, this.usando?.modelo, this.usando?.meta);

    // Ciudades que el propio mapa base ya está etiquetando
    let puntos = [];
    try {
      const feats = this.map.queryRenderedFeatures({ layers: this.capasEtiqueta() });
      const vistos = new Set();
      for (const f of feats) {
        const nom = f.properties?.name;
        if (!nom || vistos.has(nom)) continue;
        if (f.geometry?.type !== 'Point') continue;
        vistos.add(nom);
        puntos.push({ nom, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] });
        if (puntos.length >= 26) break;
      }
    } catch { puntos = []; }

    /* ── MÁS CIUDADES CON SU VALOR, COMO WINDY (15-09-2026, 19:50) ──────
       El mapa base etiqueta pocas ciudades de lejos (diez en toda la
       península); Windy pone cuarenta. Se completan con las capitales de
       provincia y ciudades de referencia que estén a la vista, sin
       pisarse (60 px entre etiquetas) y hasta 48 en total. */
    try {
      const b = this.map.getBounds();
      const vistos = new Set(puntos.map(p => p.nom));
      const px = ll => this.map.project([ll.lng, ll.lat]);
      const lejos = (a, q) => { const A = px(a), Q = px(q); return Math.hypot(A.x - Q.x, A.y - Q.y) >= 60; };
      for (const c of CIUDADES_VALORES) {
        if (puntos.length >= 48) break;
        if (vistos.has(c.nom) || !b.contains([c.lng, c.lat])) continue;
        if (!puntos.every(q => lejos(c, q))) continue;
        vistos.add(c.nom);
        puntos.push({ nom: c.nom, lng: c.lng, lat: c.lat });
      }
    } catch { /* sin mapa medible, se queda con lo que haya */ }

    // Si el mapa no da ciudades (poco zoom, estilo sin etiquetas…), se
    // reparten los valores en una rejilla regular sobre lo que se ve.
    if (puntos.length < 6) {
      const c = this.map.getCanvas();
      const W = c.clientWidth, H = c.clientHeight;
      // Mapa sin tamaño (pestaña oculta, candado puesto): no hay dónde
      // repartir puntos; sin esto salían seis etiquetas iguales en (0,0).
      if (!W || !H) { this.limpiarValores(); return; }
      const cols = Math.max(3, Math.min(7, Math.round(W / 190)));
      const filas = Math.max(2, Math.min(6, Math.round(H / 170)));
      puntos = [];
      for (let i = 1; i <= cols; i++) {
        for (let j = 1; j <= filas; j++) {
          const px = W * i / (cols + 1), py = H * j / (filas + 1);
          const ll = this.map.unproject([px, py]);
          puntos.push({ nom: '', lat: ll.lat, lng: ll.lng });
        }
      }
    }
    if (!puntos.length) { this.limpiarValores(); return; }

    const e = this.escala();
    const f = e?.factor ?? 1;
    // Algunas capas no se leen en las unidades de la tesela (pascales →
    // hPa, metros → km, mm/h → dBZ). Se convierte SIEMPRE con el mismo
    // conversor que usa la escala, para que el número y el color cuadren.
    // Y la lluvia de un paso de 3 h, por hora ANTES de convertir (ACUMULADAS).
    const h = horasDelPaso(R?.meta?.valid_times, this.t);
    const aTexto = v => { const w = porHora(v, L_.v, h); return e?.conv ? e.conv(w) : w * f; };
    /* mm/h con UN decimal: con cero decimales, 0,3 mm/h salía como «0»
       encima de una mancha azul, que es un número que miente. */
    const dec = (e?.unidad === 'm' || e?.unidad === 'mm' || e?.unidad === 'mm/h') ? 1 : 0;

    const cap = document.querySelector('#mapVals');
    if (!cap) return;
    const frag = [];
    // Asegurar que las teselas visibles están descodificadas: si no, la
    // lectura puntual devolvería nulo y no saldría ningún número.
    const zc = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
    await Promise.all(this.tilesVisibles(zc).slice(0, 9).map(([x, y]) =>
      OMWeatherMapLayer.omProtocol({ url: `${url}/${zc}/${x}/${y}`, type: 'image' },
        new AbortController()).catch(() => {})));
    /* Y las de las nubes medias, si la capa las lleva (ver «clouds»): el número es la mayor de bajas y medias. */
    const urlCon = L_.con ? this.omUrl(L_.con, this.t, R?.modelo, R?.meta, { escala: L_.escala }) : null;
    if (urlCon) await Promise.all(this.tilesVisibles(zc).slice(0, 9).map(([x, y]) =>
      OMWeatherMapLayer.omProtocol({ url: `${urlCon}/${zc}/${x}/${y}`, type: 'image' }, new AbortController()).catch(() => {})));
    const urlAlta = L_.alta ? this.omUrl(L_.alta, this.t, R?.modelo, R?.meta, { escala: L_.escala }) : null;   // y las altas (27-10-2026)
    if (urlAlta) await Promise.all(this.tilesVisibles(zc).slice(0, 9).map(([x, y]) =>
      OMWeatherMapLayer.omProtocol({ url: `${urlAlta}/${zc}/${x}/${y}`, type: 'image' }, new AbortController()).catch(() => {})));
    if (!vigente()) return;

    // Lo peor que puede hacer una capa NO es quedarse en blanco: es dar
    // un número creíble y equivocado. El 24-08-2026 la Presión ponía
    // «10 hPa» en toda Europa —la tesela había pasado de pascales a hPa y
    // la app seguía dividiendo por 100— y no saltó ningún error, porque
    // no lo había: había un número. Aquí se compara CADA valor con lo
    // posible en la Tierra, y el peor se canta en la barra de estado.
    let imposible = null;
    for (const p of puntos) {
      let v = null;
      try { v = (await OMWeatherMapLayer.getValueFromLatLong(p.lat, p.lng, limpiarMarca(url)))?.value; } catch {}
      if (L_.con && urlCon) {   // las nubes que tapan: la mayor de bajas y medias
        let vc = null; try { vc = (await OMWeatherMapLayer.getValueFromLatLong(p.lat, p.lng, limpiarMarca(urlCon)))?.value; } catch {}
        if (Number.isFinite(vc)) v = Math.max(Number.isFinite(v) ? v : 0, vc);
      }
      if (urlAlta) {   // con las altas: un 0 % debajo del gris clarito diría «despejado» con el cielo tapado
        let va = null; try { va = (await OMWeatherMapLayer.getValueFromLatLong(p.lat, p.lng, limpiarMarca(urlAlta)))?.value; } catch {}
        if (Number.isFinite(va)) v = Math.max(Number.isFinite(v) ? v : 0, va);
      }
      if (!vigente()) return;
      if (!valorReal(v, L_)) continue;
      const pt = this.map.project([p.lng, p.lat]);
      const simbolo = e?.unidad === '°C' ? '°' : '';
      const txt = aTexto(v);
      /* Radar: por debajo de 5 dBZ no hay eco. Un «−9» encima del mar
         no es un dato que se lea, es ruido de conversión (ver DBZ_SIN_ECO). */
      if (e?.unidad === 'dBZ' && txt < DBZ_SIN_ECO) continue;
      /* Y en mm/h, donde no se pinta (menos de 0,1) tampoco se rotula un
         «0,0» en cada punto del mar. Al pulsar sigue saliendo el número. */
      if (e?.unidad === 'mm/h' && txt < 0.1) continue;
      if (e?.unidad === 'cm' && txt < 1) continue;                  // espesor de nieve: bajo 1 cm no se pinta y no se rotula un «0,0»
      imposible ||= fueraDeRango(L_, txt);
      const d = Math.abs(txt) >= 100 ? 0 : dec;
      frag.push(`<span class="mval" style="left:${pt.x.toFixed(0)}px;top:${pt.y.toFixed(0)}px">${coma(txt, d)}${simbolo}</span>`);
    }
    if (!vigente()) return;
    cap.innerHTML = frag.join('');
    this.avisoRango(imposible);
  },

  /* ── MÁS CIUDADES Y PUEBLOS, EN TODOS LOS MAPAS (24-10-2026) ───────────────────────────
     Suyo, con AguaceroWx al lado: «igual hay que meter más ciudades, pueblos» · «en general en todos los mapas». CARTO
     esconde los pueblos (Gernika, Durango, Mungia son «town») hasta el zoom 8 y las aldeas hasta el 10, y a escala de
     España solo pone punto a las ciudades de rango ≤ 7: León, Soria o Huesca no salían. Se adelantan; los que se pisan
     los quita el propio mapa (detección de choques), así que no se amontonan. Es del mapa base: vale en todas las capas y
     en los tres fondos. */
  masNombres() {
    const m = this.map;
    const zoom = (id, a, b) => { if (m.getLayer(id)) m.setLayerZoomRange(id, a, b); };
    try {
      zoom('place_town', NOMBRES_DESDE.pueblo, 14);
      zoom('place_villages', NOMBRES_DESDE.aldea, 16);
      zoom('place_city_dot_r4', 4, 7);
      /* El filtro por `class`/`rank` es del esquema viejo de CARTO; con el de Protomaps (25-10-2026) dejaría la capa vacía. */
      if (m.getLayer('place_city_dot_r7') && JSON.stringify(m.getFilter('place_city_dot_r7') || '').includes('"class"')) {
        m.setFilter('place_city_dot_r7', ['all', ['==', 'class', 'city'], ['<=', 'rank', NOMBRES_DESDE.rangoCiudad]]);
        m.setLayerZoomRange('place_city_dot_r7', 5, 7);
      }
      /* Las regiones (CANTABRIA, LA RIOJA, ARAGON…) en grande les quitaban el sitio a León, Soria o Huesca: AguaceroWx no
         las pone. Desde el zoom 7, cuando ya caben. */
      zoom('place_state', NOMBRES_DESDE.regiones, 10);
      /* Y en el nombre del SITIO, no en inglés: CARTO ponía «Seville», «Lisbon», «Castile-La Mancha». `name:latin` es el
         nombre local en letra latina (Sevilla, Lisboa, A Coruña, Donostia / San Sebastián, Vitoria-Gasteiz, Casablanca sin
         el árabe y el tifinag que trae `name`); `name:es` daba exónimos viejos (Orense, La Coruña, Santurce). */
      const local = ['coalesce', ['get', 'name:latin'], ['get', 'name']];
      for (const l of m.getStyle().layers || [])
        if (l.type === 'symbol' && /^place_/.test(l.id)) m.setLayoutProperty(l.id, 'text-field', local);
      /* ── ALEJADO, LAS CIUDADES SON NUESTRAS ──────────────────────────────────────────────────
         Medido el 24-10-2026: a zoom 4 las teselas de CARTO solo traen las ciudades de rango 1-5 — NUEVE en toda la
         península—; no es que se tapen, es que no vienen. Por debajo del zoom de los pueblos se pinta data/ciudades.geojson
         (las ciudades que el propio CARTO trae de cerca, recogidas de su mapa: 127 en la península, todas las capitales de
         provincia), con prioridad a las grandes (`symbol-sort-key` = rango) y quitando las que chocan. Los puntos de
         ciudad de CARTO pasan a salir solo desde ese zoom, para no rotular dos veces. */
      for (const id of ['place_city_dot_r2', 'place_city_dot_r4', 'place_city_dot_r7']) zoom(id, NOMBRES_DESDE.pueblo, 7);
      if (!m.getSource('ciudadesSrc')) m.addSource('ciudadesSrc', { type: 'geojson', data: 'data/ciudades.geojson' });
      if (!m.getLayer('ciudadesPlace')) {
        m.addLayer({ id: 'ciudadesPlace', type: 'symbol', source: 'ciudadesSrc', maxzoom: NOMBRES_DESDE.pueblo,
          layout: { 'text-field': ['get', 'n'], 'text-font': this.letraBase(),
                    'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 6, 12], 'symbol-sort-key': ['get', 'r'],
                    'icon-image': 'circle-11', 'icon-size': 0.4, 'text-anchor': 'left', 'text-offset': [0.6, 0], 'text-padding': 1 } });
      }
    } catch (e) { console.warn('nombres: no se han podido adelantar', e); }
  },

  capasEtiqueta() {
    return (this.map.getStyle().layers || [])
      .filter(l => l.type === 'symbol' && /place|city|town|village/i.test(l.id))
      .map(l => l.id);
  },

  limpiarValores() {
    const c = document.querySelector('#mapVals'); if (c) c.innerHTML = '';
    // Sin números leídos no hay nada comprobado: el aviso de la capa
    // anterior no puede quedarse colgado bajo otra etiqueta.
    this.avisoRango(null);
  },

  /* ---------- Relieve y mar ----------
     Sombreado del terreno de Esri/USGS por debajo del dato del modelo:
     en trabajo de monte importa ver dónde está el cordal y dónde el
     valle, porque el viento no es el mismo. El mar se tiñe de azul
     porque los mapas base claros lo dejan casi blanco y no se
     distingue de la tierra.                                          */

  relieve() {
    if (!this.map || !this.terrain) return;
    try {
      if (!this.map.getSource('hillSrc')) {
        this.map.addSource('hillSrc', {
          type:'raster', tileSize:256, maxzoom:14,
          tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}'],
          attribution:'Sombreado del terreno © Esri, USGS',
        });
      }
      if (!this.map.getLayer('hillLayer')) {
        // Justo encima del agua/tierra del mapa base, debajo de todo lo demás
        const ls = this.map.getStyle().layers || [];
        const primeraLinea = ls.find(l => l.type === 'line' || l.type === 'symbol');
        this.map.addLayer({
          id:'hillLayer', type:'raster', source:'hillSrc',
          paint:{ ...RELIEVE_DEBAJO },
        }, primeraLinea ? primeraLinea.id : undefined);
      }
      if (!this.map.getSource('demSrc')) {
        ponerProtocoloTierra();
        this.map.addSource('demSrc', { type:'raster-dem', tiles:[DEM_TESELAS], encoding:'terrarium', tileSize:256, maxzoom:12,
          attribution:'Relieve: Terrain Tiles (AWS Open Data)' });
      }
      if (!this.map.getLayer('sombraLayer')) {
        this.map.addLayer({ id:'sombraLayer', type:'hillshade', source:'demSrc', layout:{ visibility:'none' },
          paint:{ ...SOMBRA_ENCIMA } }, this.firstLabelLayer(true));
      }
      this.relieveSegunCapa();
    } catch (e) { console.warn('relieve: no se ha podido poner', e); }
  },

  quitarRelieve() {
    try {
      if (this.map?.getLayer('hillLayer')) this.map.removeLayer('hillLayer');
      if (this.map?.getSource('hillSrc'))  this.map.removeSource('hillSrc');
      if (this.map?.getLayer('sombraLayer')) this.map.removeLayer('sombraLayer');
      if (this.map?.getSource('demSrc'))  this.map.removeSource('demSrc');
    } catch {}
  },

  /** El mar en azul: los estilos claros lo dejan casi blanco. */
  mar() {
    if (!this.map) return;
    const azul = '#a9cfe6';
    for (const l of (this.map.getStyle().layers || [])) {
      if (!/water|ocean|sea/i.test(l.id)) continue;
      try {
        if (l.type === 'fill') this.map.setPaintProperty(l.id, 'fill-color', azul);
        if (l.type === 'background' && /water|ocean/i.test(l.id))
          this.map.setPaintProperty(l.id, 'background-color', azul);
      } catch {}
    }
  },

  /* ---------- Leyenda y consulta de valores ----------
     La escala de color la da la propia librería, así que la leyenda
     que ves es EXACTAMENTE la que se ha usado para pintar: no es una
     barra decorativa inventada aparte.

     Ojo con las unidades: el viento viene del modelo en m/s. Se
     convierte a km/h para mostrarlo, porque es la unidad con la que se
     trabaja aquí, y se indica siempre cuál se está mostrando.        */

  escala() {
    const L_ = TLAYERS.find(l => l.id === this.layer);
    if (!L_?.v) return null;

    /* «Nubes» como Windy (28-10-2026): la barra con la rampa con que se pinta (el despejado, en el ocre del suelo). */
    if (L_.comoWindy) {
      const R = NUBES_WINDY_RAMPA;
      return { unidad: '%', factor: 1, breakpoints: R.map(x => x[0]), colors: R.map(x => [x[1], x[2], x[3], 1]),
               convertida: false, etiquetas: R.map(x => x[0]) };
    }

    // Escala propia: la barra se reparte sobre el eje que se lee de verdad
    // (dBZ, hPa o km), no sobre los valores internos de la tesela.
    if (L_.escala) {
      const E = escalasPropias()[L_.escala];
      if (E) return { unidad: E.unidad, factor: 1, conv: E.conv,
                      breakpoints: (E.pos ?? E.eje).slice(),
                      colors: E.scale.colors.slice(E.desde ?? 0),
                      convertida: false, etiquetas: E.eje };
    }

    let cs;
    try { cs = OMWeatherMapLayer.getColorScale(L_.v, false); } catch { return null; }
    if (!cs?.breakpoints?.length) return null;
    // El modelo publica el viento en m/s. Se convierte a la MISMA unidad
    // que use el resto de la app (km/h, kt o m/s), para no leer un número
    // en una unidad en el mapa y en otra en la pestaña Torre.
    const esViento = cs.unit === 'm/s';
    if (esViento) {
      const f = 3.6 * (typeof wu === 'function' ? wu().f : 1);   // m/s → km/h → unidad activa
      return {
        unidad: (typeof wu === 'function' ? wu().lbl : 'km/h'),
        factor: f, breakpoints: cs.breakpoints, colors: cs.colors,
        convertida: true, origen: 'm/s',
      };
    }
    return {
      unidad: cs.unit || L_.unit || '', factor: 1,
      breakpoints: cs.breakpoints, colors: cs.colors, convertida: false,
    };
  },

  legend() {
    const el = document.querySelector('#mapLegend');
    if (!el) return;
    const e = this.escala();
    if (!e) { el.innerHTML = ''; el.hidden = true; return; }
    el.hidden = false;

    const bp = e.breakpoints, n = bp.length;
    const min = bp[0], max = bp[n - 1], span = (max - min) || 1;
    const rgba = c => `rgba(${c[0]},${c[1]},${c[2]},${c[3]})`;

    // Un color por tramo: se reparten los colores sobre los cortes reales
    const stops = bp.map((v, i) => {
      const c = e.colors[Math.min(i, e.colors.length - 1)];
      return `${rgba(c)} ${((v - min) / span * 100).toFixed(2)}%`;
    }).join(',');

    /* ── SUS LISTONES SE ROTULAN SIEMPRE (27-09-2026) ────────────────
       Las etiquetas se elegían «una de cada dos», y con eso la barra
       caía justo al lado de lo que él necesita leer: en Ráfagas
       rotulaba el **69** —que no es ningún listón suyo, es su aviso
       menos uno— y se saltaba el **70**; en CAPE rotulaba el 200 y el
       500, que son de relleno, y no el **300** ni el **700**, que es
       donde el propio comentario dice que está el salto de color gordo.
       En la capa con la que decide si sube alguien, la barra no dejaba
       leer dónde está su límite.

       Ahora sus listones van rotulados siempre y lo demás se adelgaza
       alrededor. Los números salen de donde viven, no escritos aquí. */
    const suyos = new Set();
    {
      const L = (typeof listonRafaga === 'function' && listonRafaga()) || null;
      const thr = (typeof S !== 'undefined' && S?.thr) || null;
      const añade = x => { if (x !== null && x !== undefined && isFinite(x)) suyos.add(Number(x)); };
      if (this.layer === 'gusts' && L) { añade(L.warn); añade(L.no); }
      if (this.layer === 'cape') {
        añade(thr?.capeWarn ?? 300); añade(thr?.capeNo ?? 1000);
        añade(typeof CAPE_COMBINACION !== 'undefined' ? CAPE_COMBINACION : 700);
      }
    }
    const esSuyo = i => {
      const val = e.etiquetas ? e.etiquetas[i] : bp[i] * e.factor;
      return suyos.has(Math.round(val));
    };
    // Etiquetas: como mucho 7, repartidas — y las suyas, siempre
    /* En pantalla estrecha, cinco rótulos y no siete: con siete, «700» y
       «1000» se pisaban en la barra de CAPE (su captura del 28-09-2026,
       14:26: «7001000», «30004000»). Sus listones se enseñan igual. */
    const estrecha = typeof matchMedia === 'function' && matchMedia('(max-width: 700px)').matches;
    const paso = Math.max(1, Math.ceil(n / (estrecha ? 5 : 7)));
    const ticks = bp.map((v, i) => {
      if (i % paso && i !== n - 1 && !esSuyo(i)) return '';
      /* Y si un corte cae pegado a un listón suyo, manda el listón: dos
         números a un milímetro no se leen. */
      if (!esSuyo(i) && suyos.size
          && [i - 1, i + 1].some(j => j >= 0 && j < n && esSuyo(j))) return '';
      /* DOS LISTONES SUYOS PEGADOS se escriben juntos y una sola vez (04-10-2026:
         «7001000» en la barra de CAPE del móvil, el 700 y el 1000 a 9 % de
         distancia). El de la izquierda se calla y el de la derecha lleva los dos. */
      const pegado = j => j >= 0 && j < n && esSuyo(j) && Math.abs(bp[j] - v) / span < 0.12;
      if (esSuyo(i) && pegado(i + 1)) return '';
      const val = e.etiquetas ? e.etiquetas[i] : v * e.factor;
      const num = x => (x === 0 ? '0' : Math.abs(x) >= 10 ? x.toFixed(0) : Math.abs(x) >= 1 ? x.toFixed(1) : x.toFixed(2)).replace('.', ',');
      const txt = esSuyo(i) && pegado(i - 1) ? `${num(e.etiquetas ? e.etiquetas[i - 1] : bp[i - 1] * e.factor)}·${num(val)}` : num(val);
      return `<span style="left:${((v - min) / span * 100).toFixed(2)}%">${txt}</span>`;
    }).join('');

    el.innerHTML = `
      <div class="lgtop__bar" style="background:linear-gradient(90deg,${stops})">
        <div class="lgtop__ticks">${ticks}</div>
      </div>
      <div class="lgtop__u">${esc(TLAYERS.find(l=>l.id===this.layer)?.name || '')}
        · <b>${e.unidad}</b>${e.convertida ? ` <span class="lgtop__nota">convertido de ${e.origen}</span>` : ''}</div>`;

    if (typeof ajustarAltoMapa === 'function') requestAnimationFrame(ajustarAltoMapa);
  },

  /** Pulsar el mapa: valor exacto del modelo en ese punto.
   *
   *  Importante: la lectura puntual solo encuentra valor si la tesela
   *  que cubre ese punto ya está descodificada. Antes se contestaba
   *  "sin dato" cuando en realidad solo faltaba cargarla — justo lo
   *  contrario de lo que esta app promete. Ahora se carga primero esa
   *  tesela concreta y solo se dice "sin dato" cuando de verdad no lo hay.
   */
  async consultar(lngLat) {
    if (TLAYERS.find(l => l.id === this.layer)?.acum) return this.consultarAcum(lngLat);
    const L_ = TLAYERS.find(l => l.id === this.layer);
    // SIEMPRE el modelo que está pintando, no el que está seleccionado.
    // En una capa sustituida no son el mismo, y preguntar al seleccionado
    // devolvía "sin dato" encima de una zona con color.
    const R = this.usando;
    if (!L_?.v || !R?.meta) return;
    /* Radar + previsión: this.t es la posición en la tira mezclada, no un paso del modelo. Se leía el modelo en ese índice
       (pulsando el radar de las 08:20 salía «ICON global · vie 14:00», medido el 07-11-2026). */
    let ti = this.t;
    if (this.layer === 'radarprev') {
      const x = this._mixta?.[this.t];
      if (!x) return;
      if (x.kind === 'radar') {
        this.cerrarPopups();
        const h = new Date(x.time).toLocaleString('es', { weekday:'short', day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
        const pop = new maplibregl.Popup({ offset: 10, closeButton: true, className: 'omPop' }).setLngLat(lngLat)
          .setHTML(`<b>Radar observado · ${esc(h)}</b><br><small>Imagen de RainViewer: es una foto, no trae el número, así que la app
            no puede darte los dBZ exactos de este punto. Guíate por el color y la leyenda.<br>Con mañana fría y en calma el radar
            puede pintar ecos que no son lluvia: contrasta con una estación.<br>${lngLat.lat.toFixed(3)}, ${lngLat.lng.toFixed(3)}</small>`)
          .addTo(this.map);
        (this._pops ||= []).push(pop);
        return;
      }
      ti = x.i;
    }
    const url = this.omUrl(L_.v, ti, R.modelo, R.meta);
    if (!url) return;
    const nombreModelo = TMODELS.find(m => m.id === R.modelo)?.name || R.modelo;

    this.cerrarPopups();
    const pop = new maplibregl.Popup({ offset: 10, closeButton: true, className: 'omPop' })
      .setLngLat(lngLat).setHTML('<b>Leyendo el modelo…</b>').addTo(this.map);
    (this._pops ||= []).push(pop);

    const leerUna = async () => (await OMWeatherMapLayer.getValueFromLatLong(
      lngLat.lat, lngLat.lng, limpiarMarca(url)))?.value;
    /* En «Nubes»: la mayor de bajas y medias, que son las que tapan el sol (26-10-2026). */
    const urlConC = L_?.con ? this.omUrl(L_.con, this.t, this.usando?.modelo, this.usando?.meta, { escala: L_.escala }) : null;
    const urlAltaC = L_?.alta ? this.omUrl(L_.alta, this.t, this.usando?.modelo, this.usando?.meta, { escala: L_.escala }) : null;
    const leerOtra = async (u, v) => {   // la mayor con otra capa de nubes (las altas, 27-10-2026)
      if (!u) return v;
      const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom()))), n = 2 ** z, r = lngLat.lat * Math.PI / 180;
      const x = Math.floor((lngLat.lng + 180) / 360 * n), y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
      await OMWeatherMapLayer.omProtocol({ url: `${u}/${z}/${x}/${y}`, type: 'image' }, new AbortController()).catch(() => {});
      let w = null; try { w = (await OMWeatherMapLayer.getValueFromLatLong(lngLat.lat, lngLat.lng, limpiarMarca(u)))?.value; } catch {}
      return Number.isFinite(w) ? Math.max(Number.isFinite(v) ? v : 0, w) : v;
    };
    const leer = async () => {
      const v = await leerOtra(urlAltaC, await leerUna());
      if (!urlConC) return v;
      const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom()))), n = 2 ** z, r = lngLat.lat * Math.PI / 180;
      const x = Math.floor((lngLat.lng + 180) / 360 * n), y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
      await OMWeatherMapLayer.omProtocol({ url: `${urlConC}/${z}/${x}/${y}`, type: 'image' }, new AbortController()).catch(() => {});
      let vc = null; try { vc = (await OMWeatherMapLayer.getValueFromLatLong(lngLat.lat, lngLat.lng, limpiarMarca(urlConC)))?.value; } catch {}
      return Number.isFinite(vc) ? Math.max(Number.isFinite(v) ? v : 0, vc) : v;
    };

    try {
      let v = null;
      try { v = await leer(); } catch {}

      if (v === null || v === undefined || Number.isNaN(v)) {
        // Cargar la tesela exacta de ese punto y volver a intentarlo
        const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
        const n = 2 ** z;
        const x = Math.floor((lngLat.lng + 180) / 360 * n);
        const y = Math.floor((1 - Math.asinh(Math.tan(lngLat.lat * Math.PI/180)) / Math.PI) / 2 * n);
        pop.setHTML('<b>Descargando ese punto…</b>');
        try {
          await OMWeatherMapLayer.omProtocol(
            { url: `${url}/${z}/${x}/${y}`, type: 'image' }, new AbortController());
          v = await leer();
        } catch {}
      }

      const e = this.escala();
      const f = e?.factor ?? 1, u = e?.unidad ?? (L_.unit || '');
      const hora = new Date(R.meta.valid_times[ti])
        .toLocaleString('es', { weekday:'short', day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });

      if (!valorReal(v, L_)) {
        const sinFenomeno = L_.minValido !== undefined && has(v);
        pop.setHTML(sinFenomeno
          ? `<b>Sin nube convectiva</b><br><small>El modelo no sitúa aquí ninguna
             nube de desarrollo vertical a esta hora
             <br>${lngLat.lat.toFixed(3)}, ${lngLat.lng.toFixed(3)}</small>`
          : `<b>Sin dato</b><br><small>El modelo
          ${esc(nombreModelo)} no tiene valor de
          ${esc(L_.name.toLowerCase())} en este punto
          <br>${lngLat.lat.toFixed(3)}, ${lngLat.lng.toFixed(3)}</small>`);
        return;
      }

      // La lluvia de un paso de 3 h, por hora ANTES de convertir (ACUMULADAS).
      const h = horasDelPaso(R.meta?.valid_times, ti);
      const vh = porHora(v, L_.v, h);
      /* «Tipo de precipitación» apila la nieve (azul) sobre la lluvia (verde). Pulsar sobre azul leía solo la precipitación TOTAL
         y la rotulaba como agua (suyo, 18-10-2026: «si pincho en azul nieve, ¿por qué lee como agua?»). Se lee también la nieve en
         el mismo punto, hora y modelo, y el popup dice qué cae. */
      let tipoP = null;
      if (L_.v === 'precipitation' && L_.encima === 'snowfall_water_equivalent' && !this._sinEncima) {   // solo la capa que apila NIEVE sobre lluvia (en Nubes total la «encima» es la lluvia y el valor es un % de nubes)
        const urlN = this.omUrl(L_.encima, ti, R.modelo, R.meta);
        if (urlN) {
          const leerN = async () => (await OMWeatherMapLayer.getValueFromLatLong(lngLat.lat, lngLat.lng, limpiarMarca(urlN)))?.value;
          let vn = null;
          try { vn = await leerN(); } catch {}
          if (!has(vn)) {
            try {
              const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom()))), n2 = 2 ** z;
              const x = Math.floor((lngLat.lng + 180) / 360 * n2);
              const y = Math.floor((1 - Math.asinh(Math.tan(lngLat.lat * Math.PI / 180)) / Math.PI) / 2 * n2);
              await OMWeatherMapLayer.omProtocol({ url: `${urlN}/${z}/${x}/${y}`, type: 'image' }, new AbortController());
              vn = await leerN();
            } catch {}
          }
          tipoP = tipoDePrecipitacion(vh, has(vn) ? porHora(vn, L_.encima, h) : null);
        }
      }
      if (L_.v === 'snowfall_water_equivalent') tipoP = tipoDePrecipitacion(vh, vh);   // la capa «Nieve que cae»: todo lo que lee es nieve
      const nieveAqui = tipoP && (tipoP.tipo === 'nieve' || tipoP.tipo === 'aguanieve');
      const val = e?.conv ? e.conv(vh) : vh * f;
      const uTxt = u;
      const delPaso = (h > 1 && esAcumulada(L_.v))
        ? `<br><small>el modelo da ${coma(v, 1)} mm en un paso de ${h} h: se enseña por hora</small>` : '';
      // Con los números apagados esta es la única lectura que hay, así
      // que el aviso de «esto no puede ser» va también aquí. Un número
      // imposible dado sin más se lee como un dato bueno.
      const imposible = fueraDeRango(L_, val);
      /* Capas de mar (19-09-2026): la ola también se lee de DÓNDE viene.
         La librería no pinta flechas sin componentes u/v, así que la
         dirección se lee aquí, en el clic, de la variable hermana
         (`direccion` en la capa) del MISMO modelo y hora. Si ese modelo
         no la publica, no se pone nada: no se inventa un rumbo. */
      /* ── Y DE DÓNDE VIENE EL VIENTO, LEÍDO DONDE SÍ ESTÁ (21-09-2026)
         ──────────────────────────────────────────────────────────────
         Esto es lo que él miraba en las barbas, y las barbas llevaban
         desde siempre apuntando las 33 del suroeste porque la librería de
         teselas no sabe dar la componente norte-sur (ver la medición
         arriba del todo). Así que el rumbo se pide donde SÍ existe: la
         API de pronóstico, la misma que alimenta Ahora y Horas.

         Va sin `models=`, o sea con el Automático de Open-Meteo, y se
         DICE en pantalla. Pedirlo con el modelo que pinta obligaría a
         traducir su nombre de teselas al de la API, y un nombre mal
         traducido devuelve un error que aquí se leería como «sin rumbo».
         Antes de inventar un mapa de nombres, el dato con su etiqueta. */
      let deDonde = '';
      /* 29-09-2026: el rumbo sale del MISMO modelo que pinta (MODELO_EN_API),
         no del automático: las flechas son de ese modelo y el clic no puede
         decir otra cosa. Y se pide SU hora exacta (start_hour = end_hour),
         que con `forecast_days=4` las horas de GFS a 10 días se quedaban sin
         rumbo. Parámetros por objeto: en local la URL sin proxy también vale. */
      const hIso = R.meta?.valid_times?.[ti]
        ? new Date(R.meta.valid_times[ti]).toISOString().slice(0, 13) + ':00' : null;
      if (L_.rumbo && hIso) {
        try {
          const d = await jget(API.fc, { latitude: lngLat.lat.toFixed(4), longitude: lngLat.lng.toFixed(4),
            timezone: 'UTC', models: modeloEnApi(R.modelo) || 'best_match',
            hourly: 'wind_direction_10m,wind_speed_10m', start_hour: hIso, end_hour: hIso }, { timeout: 9000 });
          const gr = d?.hourly?.wind_direction_10m?.[0];
          const vel = d?.hourly?.wind_speed_10m?.[0];
          const nombreRumbo = modeloEnApi(R.modelo) ? nombreModelo
            : (typeof nombreDeModelo === 'function' ? nombreDeModelo('best_match') : 'el que elija Open-Meteo');
          // Solo si es la MISMA hora: un rumbo de otra hora no es el rumbo.
          if (has(gr) && d?.hourly?.time?.[0] === hIso) {
            const r2 = typeof rumboLargo === 'function' ? rumboLargo(gr) : null;
            deDonde = ` · viento <b>del ${r2 ? esc(r2) + ' ' : ''}(${Math.round(gr)}°)</b>`
              + (has(vel) && L_.v !== 'wind_speed_10m' ? `, ${Math.round(vel)} km/h` : '')   // en «Viento 10 m» el número de arriba YA es el viento medio: dos velocidades en la misma frase (7,2 y 5) confundían (18-10-2026)
              + ` <small>a 10 m, ${esc(nombreRumbo)}</small>`;
          }
        } catch { /* sin rumbo: antes eso que uno inventado */ }
      }
      /* ── Y LA OLA, CON SU RUMBO (29-09-2026) ─────────────────────────
         Windy la da «1 m 300°» y aquí salía la altura sola: la librería de
         teselas no sabe leer direcciones (ver NO_LAS_SABE_DAR). La API
         marina sí, con el mismo modelo de olas y la misma hora. */
      if (L_.direccion && !puedeLeerse(L_.direccion) && hIso) {
        try {
          const d = await jget(API.mar, { latitude: lngLat.lat.toFixed(4), longitude: lngLat.lng.toFixed(4),
            timezone: 'UTC', models: modeloEnApi(R.modelo) || 'best_match',
            hourly: L_.direccion, start_hour: hIso, end_hour: hIso }, { timeout: 9000 });
          const g = d?.hourly?.[L_.direccion]?.[0];
          if (has(g) && d?.hourly?.time?.[0] === hIso) {
            const r2 = typeof rumboLargo === 'function' ? rumboLargo(g) : null;
            deDonde = ` · del ${r2 ? esc(r2) + ' ' : ''}(${Math.round(g)}°) <small>de la API marina, ${esc(nombreModelo)}</small>`;
          }
        } catch { /* sin rumbo: se enseña la altura sola */ }
      }
      if (puedeLeerse(L_.direccion) && R.meta?.variables?.includes(L_.direccion)) {
        try {
          const uD = limpiarMarca(this.omUrl(L_.direccion, this.t, R.modelo, R.meta) || '');
          const leerD = async () => (await OMWeatherMapLayer.getValueFromLatLong(lngLat.lat, lngLat.lng, uD))?.value;
          let d = null;
          try { d = await leerD(); } catch {}
          if (uD && !Number.isFinite(d)) {
            const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
            const n = 2 ** z;
            const x = Math.floor((lngLat.lng + 180) / 360 * n);
            const y = Math.floor((1 - Math.asinh(Math.tan(lngLat.lat * Math.PI/180)) / Math.PI) / 2 * n);
            await OMWeatherMapLayer.omProtocol({ url: `${uD}/${z}/${x}/${y}`, type: 'image' }, new AbortController());
            d = await leerD();
          }
          if (Number.isFinite(d)) {
            const r = typeof rumboLargo === 'function' ? rumboLargo(d) : null;
            deDonde = ` · del ${r ? esc(r) + ' ' : ''}(${Math.round(d)}°)`;
          }
        } catch { /* sin dirección: se enseña la altura sola */ }
      }
      /* ── LO QUE CAERÍA: 1, 3, 6 Y 24 HORAS DESDE ESA HORA (17-10-2026) ────
         Suyo, mirando el domingo de la DANA desde el sábado: «eso de agua
         caída hasta esa hora no lo tengo claro, si es domingo y ahora es
         sábado, un poco lioso» · «yo quiero saber lo que daría en 1 h, 3 h,
         6 h y 24 h, el agua que caería». Antes (15-10, con AguaceroWx al lado)
         eran 1, 3 y 6 horas HASTA esa hora. Ahora se pide a la API del MISMO
         modelo la hora del mapa y las 24 siguientes, y se suman con
         aguaQueCaeria(); cada fila dice hasta qué hora va, y donde el modelo
         no llega se dice hasta dónde llega. 1 mm = 1 litro por m², y se dice. */
      let acum = '';
      const deNieve = L_.v === 'snowfall_water_equivalent';        // en la capa de nieve la tablita va en CENTÍMETROS de nieve (variable `snowfall`)
      if (((L_.v === 'precipitation' && !L_.dbz) || deNieve) && hIso && modeloEnApi(R.modelo)) {
        try {
          const ini = new Date(hIso + ':00Z').getTime();
          const fin = new Date(ini + 24 * 3600e3).toISOString().slice(0, 13) + ':00';
          const d = await jget(API.fc, { latitude: lngLat.lat.toFixed(4), longitude: lngLat.lng.toFixed(4),
            timezone: 'UTC', models: modeloEnApi(R.modelo), hourly: deNieve ? 'snowfall' : 'precipitation', start_hour: hIso, end_hour: fin }, { timeout: 9000 });
          const filas = d?.hourly?.time?.[0] === hIso ? aguaQueCaeria((d.hourly[deNieve ? 'snowfall' : 'precipitation'] || []).slice(1), ini) : [];
          if (has(filas[0]?.litros)) {
            /* EN UNA TABLITA, QUE SE LEA DE UN TIRÓN (15-10-2026, suyo: «el texto
               un poco más entendible, que lo pueda leer bien de un tirón»). */
            const f1 = x => (has(x) ? String(x.toFixed(x < 10 ? 1 : 0)).replace('.', ',') : '—');
            const dia0 = new Date(ini).toDateString();
            const hhmm = ms => new Date(ms).toLocaleTimeString('es', { hour:'2-digit', minute:'2-digit' });
            /* Día COMPLETO («martes»), no «mar»: «hasta el mar a las 05:00» se leía como el mar (18-10-2026, sus capturas del lunes). */
            const diaDe = ms => new Date(ms).toLocaleDateString('es', { weekday:'long' });
            const cuando = ms => new Date(ms).toDateString() === dia0 ? `las ${hhmm(ms)}` : `el ${diaDe(ms)} a las ${hhmm(ms)}`;
            const fila = f => `<tr><td>en ${f.n === 1 ? '1 hora' : f.n + ' horas'}<small${f.corta ? ' class="pa__c"' : ''}>${
                !has(f.litros) ? 'sin dato'
                : f.corta ? `${esc(nombreModelo)} solo llega hasta ${cuando(f.hasta)}`
                : `hasta ${cuando(f.hasta)}`}</small></td><td><b>${f1(f.litros)}</b> ${deNieve ? 'cm' : 'litros'}</td></tr>`;
            /* ENSEMBLE (18-10-2026, suyo, tras ver WXCharts y Meteologix: «saca provecho de lo que puedas»): no un número, la
               probabilidad de que lo que caiga en esas 24 h pase de 10, 30, 50 y 100 litros, contando los miembros del ensemble. */
            let ens = '';
            if (!deNieve) try {
              const dE = await jget(API.ens, { latitude: lngLat.lat.toFixed(4), longitude: lngLat.lng.toFixed(4), timezone: 'UTC',
                models: ENSEMBLE_MODELO, hourly: 'precipitation', start_hour: new Date(ini + 3600e3).toISOString().slice(0, 13) + ':00', end_hour: fin }, { timeout: 8000 });
              const pe = probEnsemble(dE?.hourly);
              if (pe) {
                const nomE = TMODELS.find(x => x.id === ENSEMBLE_MODELO)?.name || ENSEMBLE_MODELO;
                const nE = x => String(x.toFixed(x < 10 ? 1 : 0)).replace('.', ',');
                ens = `<div class="pa__e"><div class="pa__t">Probabilidad en esas 24 h</div>`
                  + pe.probs.map(([u, p]) => `<span><b>${p} %</b> más de ${u}</span>`).join('')
                  + `<div class="pa__p">${pe.n} miembros del ensemble de ${esc(nomE)}: lo más probable ${nE(pe.mediana)} litros (de ${nE(pe.min)} a ${nE(pe.max)})</div></div>`;
              }
            } catch { /* sin ensemble: se enseña lo demás, que es verdad */ }
            acum = `<div class="pa"><div class="pa__t">${deNieve ? 'La nieve que caería' : 'Lo que caería'} desde el ${diaDe(ini)} a las ${hhmm(ini)}</div>`
              + `<table>${filas.map(fila).join('')}</table>`
              + `<div class="pa__p">${deNieve ? `centímetros de nieve fresca que da el modelo · ${esc(nombreModelo)}` : `litros por metro cuadrado (1 mm = 1 litro) · ${esc(nombreModelo)}${nieveAqui ? '. En nieve cuenta su agua: 1 litro ≈ 0,7 cm de nieve fresca (el factor del modelo)' : ''}`}</div>${ens}</div>`;
          }
        } catch { /* sin acumulado: se enseña la intensidad sola, que es verdad */ }
      }
      /* Qué cae aquí, con palabras (solo en «Tipo de precipitación»): nieve con su equivalente en centímetros (1 mm de agua ≈ 0,7 cm
         de nieve fresca, el factor del modelo), aguanieve con las dos partes, lluvia. Sin dato de nieve del modelo, no se afirma el tipo. */
      let tituloP = `<b>${coma(val, Math.abs(val) < 10 ? 1 : 0)} ${esc(uTxt)}</b>`;
      if (tipoP && tipoP.tipo === 'nieve')
        tituloP = `<b>Nieve · ${coma(tipoP.nieve, 1)} mm/h</b> <span class="pa__r">de agua (≈ ${coma(tipoP.nieve * CM_NIEVE_POR_MM, 1)} cm de nieve por hora, como la cuenta el modelo)</span>`;
      else if (tipoP && tipoP.tipo === 'aguanieve')
        tituloP = `<b>Aguanieve · ${coma(tipoP.nieve + tipoP.lluvia, 1)} mm/h</b> <span class="pa__r">(${coma(tipoP.nieve, 1)} de nieve y ${coma(tipoP.lluvia, 1)} de lluvia)</span>`;
      else if (tipoP && tipoP.tipo === 'lluvia')
        tituloP = `<b>Lluvia · ${coma(val, Math.abs(val) < 10 ? 1 : 0)} ${esc(uTxt)}</b>`;
      pop.setHTML(`${tituloP}${acum && !(tipoP && ['nieve', 'aguanieve'].includes(tipoP.tipo)) ? ' <span class="pa__r">ritmo a esa hora</span>' : ''}${deDonde}${delPaso}${acum}
         ${imposible ? `<small style="color:var(--no);font-weight:700">${esc(imposible)}</small>` : ''}
         <br><small>${esc(L_.name)} · ${esc(hora)}
         <br>${lngLat.lat.toFixed(3)}, ${lngLat.lng.toFixed(3)}
         <br>${esc(nombreModelo)}${R.sustituido ? ' · capa sustituida' : ''}</small>`);
      this.avisoRango(imposible);
    } catch (err) {
      pop.setHTML(`<b>No se ha podido leer</b><br><small>${esc(String(err.message||err).slice(0,90))}</small>`);
    }
  },


  /* ---------- Barbas de viento sobre el mapa ---------- */

  /** Nombre de las componentes U y V de la capa de viento activa. */
  componentes(L_) {
    /* ── LAS RÁFAGAS TAMBIÉN LLEVAN DIRECCIÓN ────────────────────────
       Cazado el 01-09-2026 midiendo el mapa: la capa de Ráfagas declara
       `arrows: true` desde siempre y NO dibujaba ni una barba, porque
       aquí se exigía que la variable empezara por `wind_u_component_` y
       la suya es `wind_gusts_10m`. Un interruptor encendido que no
       encendía nada — el mismo patrón que `fueraDeRango()` y que
       `cancelarPrecarga()`.

       PROBADO Y RETIRADO EL MISMO DÍA: se hizo que devolviera las dos
       componentes de 10 m para la capa de ráfagas y **no salió ni una
       barba**. El motivo, medido en pantalla: `getValueFromLatLong`
       responde *«State not found for key: …?variable=wind_u_component_10m»*,
       que en esta librería significa «ese fichero no lo tengo abierto»,
       no «no hay dato». La precarga de teselas de arriba no llega a
       registrarlas cuando la variable no es la de la capa. Y así, además
       de no pintar nada, se pedían doce teselas de más que fallaban.

       Así que se deja como está —sin barbas en ráfagas— y lo que se quita
       es la MENTIRA: el `arrows: true` de esa capa, que prometía flechas
       desde siempre. Cuando alguien resuelva lo de la precarga por
       variable, se vuelve a poner: la dirección del golpe SÍ le importa
       (de costado a la torre o de frente al camino no es lo mismo). */
    /* 15-09-2026, 19:30 (portátil): RESUELTO lo de arriba. El «State not
       found» no era de la precarga por variable: era la MARCA. `omUrl()`
       busca la capa por variable, y para wind_u_component_10m encuentra
       «Viento 10 m · barbas» (escala sinColor), así que la URL salía con
       `escala_propia=sinColor`; el manejador de maplibre la quita antes de
       llamar a la librería, pero barbas() llama a omProtocol() DIRECTO con
       la URL sucia, la librería la rechaza y luego getValueFromLatLong no
       encuentra el fichero. Ahora barbas() limpia la marca (limpiarMarca) y
       las ráfagas llevan dirección: la de 10 m, que es la que hay. */
    /* Devuelve null SIEMPRE desde el 21-09-2026: la librería no sabe dar
       la componente norte-sur (ver la medición arriba). Con esto, barbas
       y motas se apagan solas por el camino que ya tenían, sin tocar su
       código, y no se dibuja ni una flecha inventada. La función se queda
       —y no se borra— porque es el ÚNICO sitio donde se decide si se
       pueden sacar u y v: el día que se traigan de la API, se cambia aquí. */
    return null;
  },

  async barbas() {
    this.particulas();                                 // las motas van con las barbas (y se paran con ellas)
    const cont = document.querySelector('#mapBarbs');
    if (!cont) return;
    const L_ = TLAYERS.find(l => l.id === this.layer);
    if (L_?.vientoApi) return this.barbasDeApi(cont, L_);
    const pieV = document.querySelector('#mapViento');
    if (pieV) pieV.textContent = '';
    const C = this.componentes(L_);
    if (!this.verBarbas || !C || !puedeLeerse(C.v) || !this.usando) { cont.innerHTML = ''; return; }

    const R = this.usando;
    /* Sin la marca de escala: estas URL van DIRECTAS a la librería (ver componentes). */
    const uUrl = limpiarMarca(this.omUrl(C.u, this.t, R.modelo, R.meta) || '');
    const vUrl = limpiarMarca(this.omUrl(C.v, this.t, R.modelo, R.meta) || '');
    if (!uUrl || !vUrl) { cont.innerHTML = ''; return; }
    // Mismo turno que valores(): barbas de otra hora son un dato falso.
    const turnoB = (this._turnoBarb = (this._turnoBarb || 0) + 1);
    const vigenteB = () => turnoB === this._turnoBarb && uUrl === limpiarMarca(this.omUrl(C.u, this.t, this.usando?.modelo, this.usando?.meta) || '');

    // Rejilla regular sobre lo que se ve, con separación cómoda.
    //
    // MEDIDO (23 ago 2026): con separación de 78 px, una pantalla de
    // portátil da 25 × 8 = 200 barbas, y cada barba son DOS lecturas
    // punto a punto del modelo. 400 consultas sobre la rejilla gaussiana
    // de ECMWF HRES (6,6 millones de puntos) tumbaban el descodificador
    // con Aborted(OOM), siempre en esta capa y en ninguna otra. Con 96 px
    // y un tope de 96 barbas el mapa aguanta, y encima se lee mejor:
    // 200 flechas en un mapa de toda España es una maraña.
    const c = this.map.getCanvas();
    const W = c.clientWidth, H = c.clientHeight;
    const sep = 96;
    let cols = Math.max(3, Math.floor(W / sep));
    let filas = Math.max(2, Math.floor(H / sep));
    const TOPE = 96;
    while (cols * filas > TOPE) { if (cols >= filas) cols--; else filas--; }

    // Asegurar que las teselas están descodificadas para poder leer puntos
    const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
    const tiles = this.tilesVisibles(z).slice(0, 6);
    await Promise.all([uUrl, vUrl].flatMap(u => tiles.map(([x, y]) =>
      OMWeatherMapLayer.omProtocol({ url:`${u}/${z}/${x}/${y}`, type:'image' },
        new AbortController()).catch(() => {}))));
    if (!vigenteB()) return;

    const marca = `${R.modelo}|${this.layer}|${this.t}`;
    this._marcaBarbas = marca;
    const piezas = [];
    /* ── LAS BARBAS, EN TANDAS Y NO DE UNA EN UNA ────────────────────
       MEDIDO el 01-09-2026 con cronómetro sobre lo publicado, en su capa
       de RÁFAGAS —la que más mira, la que decide— con ICON-EU:

           con barbas .......... 20,3 s
           sin barbas ..........  0,7 s   ← veintinueve veces más rápido

       O sea que las barbas eran TODO el tiempo de espera de esa capa. Y
       no era el dato ni la red: eran 96 barbas × 2 lecturas = **192
       `await` encadenados**, cada uno esperando al anterior. Las teselas
       ya están descodificadas antes del bucle, así que las lecturas
       pueden ir a la vez sin pedir nada nuevo.

       Van en tandas de 12 para no despertar al `Aborted(OOM)` del 23-08
       —que vino de saturar el descodificador— y entre tanda y tanda se
       conserva el abandono por `_marcaBarbas`, que es lo que corta
       cuando él cambia de capa o mueve el mapa. */
    const puntos = [];
    for (let i = 1; i <= cols; i++)
      for (let j = 1; j <= filas; j++)
        puntos.push({ px: W * i / (cols + 1), py: H * j / (filas + 1) });

    const TANDA = 12;
    for (let k = 0; k < puntos.length; k += TANDA) {
      if (this._marcaBarbas !== marca) return;        // cambió algo: abandonar
      const leidos = await Promise.all(puntos.slice(k, k + TANDA).map(async ({ px, py }) => {
        const ll = this.map.unproject([px, py]);
        try {
          const [ru, rv] = await Promise.all([
            OMWeatherMapLayer.getValueFromLatLong(ll.lat, ll.lng, uUrl),
            OMWeatherMapLayer.getValueFromLatLong(ll.lat, ll.lng, vUrl),
          ]);
          return { px, py, u: ru?.value, v: rv?.value };
        } catch { return { px, py, u: null, v: null }; }
      }));
      for (const { px, py, u, v } of leidos) {
        const W = vientoDeUV(u, v);
        if (!W) continue;                            // sin dato: no se dibuja nada
        const ms = W.ms;
        const kt = ms * KT_POR_MS;
        // Dirección DE DONDE viene, en grados meteorológicos: vientoDeUV
        const desde = W.desde;
        /* El globito va en KM/H: su norma desde el 27-08 y sin matices.
           El DIBUJO de la barba se sigue calculando en nudos, que es
           como está definido el símbolo — pero el número que él lee, no. */
        piezas.push(`<svg class="barb" style="left:${px.toFixed(0)}px;top:${py.toFixed(0)}px"
          viewBox="0 0 44 44" title="${(ms * 3.6).toFixed(0)} km/h">${svgBarba(kt, desde)}</svg>`);
      }
    }
    if (this._marcaBarbas === marca) cont.innerHTML = piezas.join('');
    // Las lecturas punto a punto dejan bloques abiertos que ya no sirven
    this.soltarMemoria();
  },

  limpiarBarbas() { this.pararParticulas(); const c = document.querySelector('#mapBarbs'); if (c) c.innerHTML = ''; },

  /* ── LA REJILLA DE VIENTO, DE LA API (29-09-2026; ver MODELO_EN_API) ──
     Una petición por vista y día, compartida por flechas, motas y «Peor
     12 h». La promesa se guarda ANTES de esperar, así que las tres piden
     lo mismo una sola vez. Un fallo no se guarda: se reintenta la próxima. */
  async rejillaDeApi(R) {
    if (!this.map || !R?.meta) return { error: 'sin mapa' };
    const b = this.map.getBounds();
    const G = rejillaViento({ sur: b.getSouth(), norte: b.getNorth(), oeste: b.getWest(), este: b.getEast() }, this.map.getZoom());
    if (!G) return { error: 'sin rejilla' };
    const vt = R.meta.valid_times?.[this.t];
    const tMs = vt ? new Date(vt).getTime() : NaN;
    if (!Number.isFinite(tMs)) return { error: 'sin hora', G };
    const dia = Math.floor(tMs / 864e5) * 864e5;
    const d0 = new Date(dia).toISOString().slice(0, 10), d1 = new Date(dia + 864e5).toISOString().slice(0, 10);
    const propio = modeloEnApi(R.modelo);
    const modelo = propio || 'best_match';
    const clave = `${modelo}|${G.paso}|${G.lat0},${G.lon0}|${G.nx}x${G.ny}|${d0}`;
    this._vientoCache ??= new Map();
    if (this._vientoCache.has(clave)) return this._vientoCache.get(clave);
    const ahora = Date.now();
    this._vientoCupo = (this._vientoCupo || []).filter(x => ahora - x < 3600e3);
    if (this._vientoCupo.length >= VIENTO_CUPO_HORA) return { pausa: true, G };
    this._vientoCupo.push(ahora);
    const p = jget(API.fc, {
        latitude: G.puntos.map(q => q.lat).join(','), longitude: G.puntos.map(q => q.lon).join(','),
        hourly: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m', models: modelo,
        wind_speed_unit: 'ms', timezone: 'UTC', start_hour: `${d0}T00:00`, end_hour: `${d1}T23:00`,
      }, { timeout: 15000 })
      .then(j => {
        const L = Array.isArray(j) ? j : [j];
        if (L.length !== G.puntos.length) throw new Error(`la API devolvió ${L.length} puntos de ${G.puntos.length}`);
        const T = (L[0]?.hourly?.time || []).map(x => new Date(`${x}Z`).getTime());
        return { G, T, modelo, prestado: !propio,
                 vel: L.map(x => x?.hourly?.wind_speed_10m || []),
                 dir: L.map(x => x?.hourly?.wind_direction_10m || []),
                 rac: L.map(x => x?.hourly?.wind_gusts_10m || []) };
      })
      .catch(e => { this._vientoCache.delete(clave); return { error: String(e?.message || e), G }; });
    this._vientoCache.set(clave, p);
    while (this._vientoCache.size > 30) this._vientoCache.delete(this._vientoCache.keys().next().value);
    return p;
  },

  /** Flechas (o la peor racha de 12 h) de la capa de Ráfagas, con la
   *  rejilla de la API. Lo que no se pueda pintar se DICE en el pie: un
   *  mapa sin flechas no puede leerse como calma. */
  async barbasDeApi(cont, L_) {
    const pie = document.querySelector('#mapViento');
    const decir = t => { if (pie) pie.textContent = t; };
    const R = this.usando;
    if (!R || !this.map || (!this.verBarbas && !this.verPeor)) { cont.innerHTML = ''; decir(''); return; }
    const turno = (this._turnoBarb = (this._turnoBarb || 0) + 1);
    const vigente = () => turno === this._turnoBarb;
    const D = await this.rejillaDeApi(R);
    if (!vigente()) return;
    if (D?.pausa) {
      /* EN EL MAPA, no solo en el pie (22-10-2026): el pie le quedaba fuera de la pantalla y pulsaba Flechas y Movimiento sin
         que pasara nada ni le dijera nada. Se dice encima del mapa y con la hora a la que vuelven. */
      const vuelve = new Date(Math.min(...(this._vientoCupo || [Date.now()])) + 3600e3)
        .toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
      /* Desde el 26-10-2026 las motas salen de la tesela y no gastan este cupo: si ya van de ahí, no se dice que estén en pausa. */
      const conMotas = this._motasDe === 'tesela';
      cont.innerHTML = `<div class="barbas-pausa">↗ Flechas${conMotas ? '' : ' y movimiento'} en pausa hasta las ${vuelve} · el rumbo sale al pulsar</div>`;
      decir(`↗ Flechas${conMotas ? '' : ' y movimiento'} en pausa hasta las ${vuelve}: ya se han pedido muchas rejillas de viento esta hora y el vigilante de avisos `
        + 'tira del mismo cupo de la API. Vuelven solas; el rumbo sigue saliendo al pulsar.' + (conMotas ? MOTAS_DE_TESELA : ''));
      return;
    }
    if (!D || D.error || !D.T) {
      cont.innerHTML = '';
      decir(`↗ Sin flechas: la API de pronóstico no ha contestado (${D?.error || 'sin respuesta'}). `
        + 'No es calma: el rumbo sigue saliendo al pulsar.' + (this._motasDe === 'tesela' ? MOTAS_DE_TESELA : ''));
      return;
    }
    const vt = R.meta?.valid_times?.[this.t];
    const tMs = vt ? new Date(vt).getTime() : NaN;
    const nombre = TMODELS.find(m => m.id === R.modelo)?.name || R.modelo;
    const quien = D.prestado ? `el automático de Open-Meteo (${nombre} no está en la API)` : nombre;
    const c = this.map.getCanvas();
    const W = c.clientWidth, H = c.clientHeight;
    const dentro = pt => pt.x >= 10 && pt.y >= 10 && pt.x <= W - 10 && pt.y <= H - 10;
    const hh = ms => new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    const piezas = [];
    const colorEs = this.layer === 'viento10' ? 'el viento medio' : 'la racha';   // en «Viento 10 m» el color NO es la racha
    if (this.verPeor) {
      const lis = typeof listonRafaga === 'function' ? listonRafaga() : null;
      let corta = Infinity;
      D.G.puntos.forEach((p, k) => {
        const pt = this.map.project([p.lon, p.lat]);
        if (!dentro(pt)) return;
        const P = rachaMaxVentana(D.T, D.rac[k], tMs, RACHA_VENTANA_H);
        if (!P) return;
        corta = Math.min(corta, P.n);
        const kmh = Math.round(P.v * 3.6);
        const clase = lis && kmh >= lis.no ? 'no' : lis && kmh >= lis.warn ? 'warn' : 'go';
        piezas.push(`<span class="mpeor mpeor--${clase}" style="left:${pt.x.toFixed(0)}px;top:${pt.y.toFixed(0)}px">${kmh}<i>${hh(P.t)}</i></span>`);
      });
      cont.innerHTML = piezas.join('');
      decir(`Números: la PEOR racha de ${hh(tMs)} a ${hh(tMs + RACHA_VENTANA_H * 3600e3)} en cada punto, en km/h y con su hora `
        + `(${quien}, a 10 m, de la API). El color del mapa es ${colorEs} de las ${hh(tMs)}. `
        + (lis ? `Verde por debajo de tu aviso (${lis.warn}), ámbar desde ${lis.warn}, rojo desde ${lis.no}.` : '')
        + (corta < RACHA_VENTANA_H ? ` OJO: el modelo se acaba antes y en algún punto solo hay ${corta} h.` : '')
        + (piezas.length ? '' : ' Ningún punto con dato en lo que ves.'));
      return;
    }
    const i = D.T.indexOf(tMs);
    if (i < 0) {
      cont.innerHTML = '';
      decir(`↗ Sin flechas a las ${Number.isFinite(tMs) ? hh(tMs) : '—'}: esa hora no viene en la API de ${quien}.`);
      return;
    }
    D.G.puntos.forEach((p, k) => {
      const pt = this.map.project([p.lon, p.lat]);
      if (!dentro(pt)) return;
      const ms = D.vel[k]?.[i], desde = D.dir[k]?.[i];
      if (!Number.isFinite(ms) || !Number.isFinite(desde)) return;
      piezas.push(`<svg class="barb" style="left:${pt.x.toFixed(0)}px;top:${pt.y.toFixed(0)}px" viewBox="0 0 44 44">${svgBarba(ms * KT_POR_MS, desde)}</svg>`);
    });
    cont.innerHTML = piezas.join('');
    decir(`↗ Flechas: viento MEDIO a 10 m de ${quien}, de la API de pronóstico; las motas, del mismo modelo leído de su tesela. `
      + 'Apuntan de DONDE viene; cada pluma entera son 10 nudos (18 km/h). El color es ' + colorEs + '.'
      + (piezas.length ? '' : ' Ningún punto con dato en lo que ves.'));
  },

  /** Las motas de la capa de Ráfagas, con el viento LEÍDO DE LA TESELA (vientoDeTesela, 26-10-2026): una muestra cada
   *  ~18 px de pantalla del modelo entero, que es lo que dibuja los remolinos de las borrascas a escala de Europa. Gratis:
   *  sin API ni Vercel. Si la tesela no llega o el modelo no publica u/v, se cae a la rejilla de la API (particulasDeApi). */
  async particulasDeTeselas(cv, L_) {
    if (!this.verParticulas || !this.usando || !this.map || document.hidden) { this.pararParticulas(); return; }
    const R = this.usando;
    const vars = R.meta?.variables || [];
    /* SIEMPRE directo de Amazon, nunca por el intermediario /omtiles aunque la carrera lo haya elegido para las capas: leer u y v
       de media Europa son varios MB por vista y por Vercel serían gasto (Hobby al 80 % el 26-10; su norma «ojo con lo de
       Vercel»). Si Amazon no se alcanza desde esa red, las motas caen a la API, como antes. */
    const urlU = vars.includes('wind_u_component_10m') && vars.includes('wind_v_component_10m')
      ? limpiarMarca(this.omUrl('wind_u_component_10m', this.t, R.modelo, R.meta) || '').replace(`om://${TILES_PROXY}/`, `om://${TILES_DIRECTO}/`) : '';
    /* Con ▶ en marcha, cada hora sería un fichero nuevo que leer y le quitaría turno a la hora siguiente: ahí, como antes, la
       rejilla de la API, que trae dos días de una vez. */
    if (!urlU || this.playing || !MOTAS_TESELA_ENCENDIDAS) { this._motasDe = 'api'; return this.particulasDeApi(cv, L_); }
    const turno = (this._turnoPart = (this._turnoPart || 0) + 1);
    const c = this.map.getCanvas();
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    const PASO = 18;
    let nx = Math.max(4, Math.ceil(W / PASO) + 1), ny = Math.max(4, Math.ceil(H / PASO) + 1);
    while (nx * ny > 4000) { if (nx >= ny) nx--; else ny--; }
    const dx = W / (nx - 1), dy = H / (ny - 1);
    const puntos = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const ll = this.map.unproject([i * dx, j * dy]); puntos.push({ lat: ll.lat, lon: ll.lng }); }
    /* La caja que se lee: lo que se ve con un margen, redondeada hacia fuera (moverse un poco no vuelve a leer). */
    const zoom = this.map.getZoom(), s = zoom < 4.5 ? 5 : zoom < 6.5 ? 2 : 0.5, b = this.map.getBounds();
    const caja = [Math.max(-180, (Math.floor(b.getWest() / s) - 1) * s), Math.max(-85, (Math.floor(b.getSouth() / s) - 1) * s),
                  Math.min(180, (Math.ceil(b.getEast() / s) + 1) * s), Math.min(85, (Math.ceil(b.getNorth() / s) + 1) * s)];
    const D = await vientoDeTesela(urlU, caja, puntos, OMWeatherMapLayer.defaultOmProtocolSettings,
      f => Peticiones.conReintento(f, null, 2, false));
    if (turno !== this._turnoPart) return;
    if (D.error || !D.U.some(Number.isFinite)) { this._motasDe = `api (${D.error || 'la tesela no tiene viento en lo que se ve'})`; return this.particulasDeApi(cv, L_); }
    this._motasDe = 'tesela';
    /* Si las flechas ya dijeron que la API no contesta (o que van en pausa), se añade que las motas sí van: si no, el pie
       diría «movimiento en pausa» con las motas moviéndose debajo. */
    const pie = document.querySelector?.('#mapViento'), aviso = document.querySelector?.('#mapBarbs .barbas-pausa');
    if (pie && /^↗ (Sin flechas|Flechas y movimiento en pausa)/.test(pie.textContent) && !pie.textContent.includes(MOTAS_DE_TESELA))
      pie.textContent = pie.textContent.replace('Flechas y movimiento en pausa', 'Flechas en pausa') + MOTAS_DE_TESELA;
    if (aviso) aviso.textContent = aviso.textContent.replace('Flechas y movimiento en pausa', 'Flechas en pausa');
    const z = Math.min(12, Math.max(0, Math.round(zoom)));
    this.animarParticulas(cv, { W, H, nx, ny, dx, dy, U: D.U, V: D.V, z, turno });
  },

  /** Las motas de la capa de Ráfagas, con la misma rejilla de la API
   *  interpolada a la pantalla. Solo de RESPALDO desde el 26-10-2026 (si
   *  la tesela no da el viento). Si no hay rejilla se paran: el porqué ya
   *  lo dice el pie de las flechas. */
  async particulasDeApi(cv, L_) {
    if (!this.verParticulas || !this.usando || !this.map || document.hidden) { this.pararParticulas(); return; }
    const R = this.usando;
    const turno = (this._turnoPart = (this._turnoPart || 0) + 1);
    const vigente = () => turno === this._turnoPart;
    const D = await this.rejillaDeApi(R);
    if (!vigente()) return;
    if (!D || D.error || D.pausa || !D.T) { this.pararParticulas(); return; }
    const vt = R.meta?.valid_times?.[this.t];
    const i = D.T.indexOf(vt ? new Date(vt).getTime() : NaN);
    if (i < 0) { this.pararParticulas(); return; }
    const n = D.G.puntos.length;
    const UL = new Float32Array(n).fill(NaN), VL = new Float32Array(n).fill(NaN);
    for (let k = 0; k < n; k++) {
      const w = uvDeViento(D.vel[k]?.[i], D.dir[k]?.[i]);
      if (w) { UL[k] = w.u; VL[k] = w.v; }
    }
    const c = this.map.getCanvas();
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    const PASO = 40;
    let nx = Math.max(4, Math.ceil(W / PASO) + 1), ny = Math.max(4, Math.ceil(H / PASO) + 1);
    while (nx * ny > 600) { if (nx >= ny) nx--; else ny--; }
    const dx = W / (nx - 1), dy = H / (ny - 1);
    const U = new Float32Array(nx * ny).fill(NaN), V = new Float32Array(nx * ny).fill(NaN);
    for (let j = 0; j < ny; j++)
      for (let ii = 0; ii < nx; ii++) {
        const ll = this.map.unproject([ii * dx, j * dy]);
        const w = uvEnRejilla(D.G, UL, VL, ll.lat, ll.lng);
        if (w) { U[j * nx + ii] = w.u; V[j * nx + ii] = w.v; }
      }
    const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
    this.animarParticulas(cv, { W, H, nx, ny, dx, dy, U, V, z, turno });
  },

  /* ── PARTÍCULAS DE VIENTO (15-09-2026, 20:00, portátil) ─────────────
     Suyo, a las 19:22, con la bandera del puerto de Bermeo tiesa: «viento
     movimiento bandera»; y sus capturas de Windy y de Meteored, las dos
     con «Animación de partículas» encendida. Es la barba, pero viva: el
     viento de 10 m (u, v) del modelo que pinta la capa, leído en una
     rejilla de la pantalla (una muestra cada 40 px, tope 600) e
     interpolado entre muestras, y unas motas que lo recorren dejando
     estela. CERO peticiones nuevas: las mismas teselas que las barbas,
     ya descodificadas. Se para al mover el mapa, al cambiar de capa o de
     hora, con la pestaña oculta (el navegador congela el fotograma) y
     con el botón. Va en las capas de viento: ráfagas y las de barbas. */
  async particulas() {
    const cv = document.querySelector('#mapParticulas');
    if (!cv) return;
    if (!this._partVis) {                             // al volver a la pestaña del navegador, arrancan solas
      this._partVis = true;
      document.addEventListener('visibilitychange', () => { if (!document.hidden && this.verParticulas && this.map) this.particulas(); });
    }
    const L_ = TLAYERS.find(l => l.id === this.layer);
    if (L_?.vientoApi) return this.particulasDeTeselas(cv, L_);
    const C = this.componentes(L_);
    if (!this.verParticulas || !C || !puedeLeerse(C.v) || !this.usando || !this.map || document.hidden) { this.pararParticulas(); return; }
    const R = this.usando;
    const uUrl = limpiarMarca(this.omUrl(C.u, this.t, R.modelo, R.meta) || '');
    const vUrl = limpiarMarca(this.omUrl(C.v, this.t, R.modelo, R.meta) || '');
    if (!uUrl || !vUrl) { this.pararParticulas(); return; }
    const turno = (this._turnoPart = (this._turnoPart || 0) + 1);
    const vigente = () => turno === this._turnoPart;

    const c = this.map.getCanvas();
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;

    const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
    const tiles = this.tilesVisibles(z).slice(0, 6);
    await Promise.all([uUrl, vUrl].flatMap(u => tiles.map(([x, y]) =>
      OMWeatherMapLayer.omProtocol({ url:`${u}/${z}/${x}/${y}`, type:'image' },
        new AbortController()).catch(() => {}))));
    if (!vigente()) return;

    const PASO = 40;
    let nx = Math.max(4, Math.ceil(W / PASO) + 1), ny = Math.max(4, Math.ceil(H / PASO) + 1);
    while (nx * ny > 600) { if (nx >= ny) nx--; else ny--; }
    const dx = W / (nx - 1), dy = H / (ny - 1);
    const U = new Float32Array(nx * ny).fill(NaN), V = new Float32Array(nx * ny).fill(NaN);
    const celdas = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) celdas.push([i, j]);
    const TANDA = 24;                                 // como las barbas: en tandas, sin despertar al OOM
    for (let k = 0; k < celdas.length; k += TANDA) {
      if (!vigente()) return;
      await Promise.all(celdas.slice(k, k + TANDA).map(async ([i, j]) => {
        const ll = this.map.unproject([i * dx, j * dy]);
        try {
          const [ru, rv] = await Promise.all([
            OMWeatherMapLayer.getValueFromLatLong(ll.lat, ll.lng, uUrl),
            OMWeatherMapLayer.getValueFromLatLong(ll.lat, ll.lng, vUrl),
          ]);
          if (has(ru?.value) && has(rv?.value)) { U[j * nx + i] = ru.value; V[j * nx + i] = rv.value; }
        } catch { /* sin dato: la mota que caiga ahí renace en otro sitio */ }
      }));
    }
    if (!vigente()) return;
    this.soltarMemoria();
    this.animarParticulas(cv, { W, H, nx, ny, dx, dy, U, V, z, turno });
  },

  animarParticulas(cv, G) {
    if (this._partRAF) { cancelAnimationFrame(this._partRAF); this._partRAF = null; }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(G.W * dpr); cv.height = Math.round(G.H * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, G.W, G.H);
    /* Cuántas: una por cada 350 px² (un iPhone ~700, un Mac grande ~3.000), y MÁS al alejar (26-10-2026, su captura de
       Windy a escala de Europa): con zoom 4 o menos una por cada 200 px², con zoom 5-6 una por cada 270, que si no los
       remolinos de las borrascas se quedan en cuatro rayas sueltas. */
    const N = Math.round(Math.min(5000, Math.max(600, G.W * G.H / (G.z <= 4 ? 200 : G.z <= 6 ? 270 : 350))));
    const P = new Float32Array(N * 3);                // x, y, edad
    const VIDA = 110;
    const nacer = i => { P[i * 3] = Math.random() * G.W; P[i * 3 + 1] = Math.random() * G.H; P[i * 3 + 2] = Math.random() * VIDA; };
    for (let i = 0; i < N; i++) nacer(i);
    /* Píxeles por fotograma y m/s: con zoom 6 (Euskadi entera) 0,10; a
       más zoom más deprisa, que el mismo viento recorre más pantalla. */
    const esc = Math.min(0.4, Math.max(0.05, 0.10 * Math.pow(1.25, G.z - 6)));
    const TOPE = 4;                                   // px por fotograma, que un huracán no teletransporte
    const { nx, U, V, dx, dy } = G;
    const viento = (x, y, out) => {
      const fi = x / dx, fj = y / dy;
      const i = Math.floor(fi), j = Math.floor(fj);
      if (i < 0 || j < 0 || i >= nx - 1 || j >= G.ny - 1) return false;
      const a = fi - i, b = fj - j, k = j * nx + i;
      const u00 = U[k], u10 = U[k + 1], u01 = U[k + nx], u11 = U[k + nx + 1];
      const v00 = V[k], v10 = V[k + 1], v01 = V[k + nx], v11 = V[k + nx + 1];
      if (Number.isNaN(u00 + u10 + u01 + u11 + v00 + v10 + v01 + v11)) return false;   // alguna esquina sin dato
      out[0] = (u00 * (1 - a) + u10 * a) * (1 - b) + (u01 * (1 - a) + u11 * a) * b;
      out[1] = (v00 * (1 - a) + v10 * a) * (1 - b) + (v01 * (1 - a) + v11 * a) * b;
      return true;
    };
    const w = [0, 0];
    let ultimo = 0;
    const paso = (tms) => {
      this._partRAF = null;
      if (this._turnoPart !== G.turno) return;        // ya hay otra ronda (o se paró)
      if (cv.offsetParent === null) {                 // el mapa no está a la vista (otra pestaña de la app): sin gastar batería
        setTimeout(() => { if (this._turnoPart === G.turno && !this._partRAF) this._partRAF = requestAnimationFrame(paso); }, 1000);
        return;
      }
      if (tms - ultimo < 28) { this._partRAF = requestAnimationFrame(paso); return; }   // ~33 fps, de sobra
      ultimo = tms;
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.93)';             // la estela se apaga poco a poco
      ctx.fillRect(0, 0, G.W, G.H);
      ctx.globalCompositeOperation = 'source-over';
      const path = new window.Path2D();
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const x = P[o], y = P[o + 1];
        if (P[o + 2]++ > VIDA || !viento(x, y, w)) { nacer(i); continue; }
        let vx = w[0] * esc, vy = -w[1] * esc;      // v positivo = hacia el norte = hacia arriba
        const mod = Math.hypot(vx, vy);
        if (mod > TOPE) { vx *= TOPE / mod; vy *= TOPE / mod; }
        const x2 = x + vx, y2 = y + vy;
        path.moveTo(x, y); path.lineTo(x2, y2);
        P[o] = x2; P[o + 1] = y2;
      }
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.6; ctx.strokeStyle = 'rgba(8,12,20,0.38)'; ctx.stroke(path);   // halo oscuro: se ve sobre el mapa claro
      ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke(path); // la mota, blanca: se ve sobre la capa
      this._partRAF = requestAnimationFrame(paso);
    };
    this._partRAF = requestAnimationFrame(paso);
  },

  pararParticulas() {
    this._turnoPart = (this._turnoPart || 0) + 1;     // invalida la ronda en marcha y la que esté leyendo
    if (this._partRAF) { cancelAnimationFrame(this._partRAF); this._partRAF = null; }
    const cv = document.querySelector('#mapParticulas');
    if (cv && cv.width) { const ctx = cv.getContext('2d'); if (ctx) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); } }
  },

  /* ── RAYOS ENCIMA DEL MAPA (09-09-2026) ─────────────────────────────
     Suyo, en Calpe con la tormenta subiendo por la costa, mirando Windy:
     «los rayos encima del radar». Las descargas son las de AEMET que ya
     lee la pestaña Rayos (Rayos.leer, pixel a pixel del mapa oficial), de
     las dos últimas horas publicadas: ROJO la última, ÁMBAR la anterior;
     borde blanco las positivas. Se leen para lo que se ve en pantalla,
     se vuelven a pedir al mover el mapa y cada 5 minutos, y van encima de
     cualquier capa. AEMET publica por horas y con retraso: el pie del
     mapa dice hasta qué hora hay dato, que no es «ahora». */
  setRayos(on) {
    this.verRayos = !!on; LS.set('trayos2', this.verRayos);
    this.ui(); this.verRayos ? this.rayos() : this.limpiarRayos();
  },
  limpiarRayos() {
    clearTimeout(this._rayosTimer); this._rayosTimer = null;
    if (!this.map) return;
    for (const id of ['rayosLayer', 'rayosHalo']) if (this.map.getLayer(id)) this.map.removeLayer(id);
    if (this.map.getSource('rayosSrc')) this.map.removeSource('rayosSrc');
    const el = document.querySelector('#mapRayos'); if (el) el.textContent = '';
    this.pastillaRayos('');
  },
  /* ── LOS RAYOS MEDIDOS NO SE PINTAN EN OTRA HORA (06-10-2026) ──────
     Suyo, 20:57, con AROME en CAPE a las 11:00 de MAÑANA y el mapa lleno
     de puntos rojos: «¿por qué rayos pinta tanto aquí a las 11 am?». Eran
     las descargas de ESTA tarde encima de una previsión de mañana: se leía
     como «mañana a las 11 caen rayos aquí», y nadie puede medir un rayo
     del futuro. Si la hora del mapa se aleja de la última hora publicada
     de AEMET (más de 90 min después, o más de 3 h antes), no se pintan y
     se dice por qué. Devuelve el texto del pie, o null si se pintan. */
  rayosAEstaHora(mira, hasta) {
    const fin = hasta ? Date.parse(hasta) : NaN;
    if (!(mira instanceof Date) || Number.isNaN(mira.getTime()) || Number.isNaN(fin)) return null;
    const t = mira.getTime();
    if (t <= fin + 90 * 60e3 && t >= fin - 3 * 3600e3) return null;
    const hh = typeof horaHM === 'function' ? horaHM(hasta) : '';
    return `⚡ Los rayos son MEDIDOS y llegan hasta las ${hh}: no se pintan sobre otra hora. `
      + (t > fin ? 'Nadie mide los rayos del futuro: para lo que puede venir, mira CAPE y tapa.'
                 : 'Para los de entonces, la pestaña Rayos y su «por dónde pasó».');
  },
  /* La razón de que NO haya rayos, DENTRO del mapa (17-10-2026). Suyo, mirando el domingo con «⚡ Rayos» puesto y el mapa
     limpio: «la opción de rayos en el mapa de lluvia, ¿no va?». Iba: el texto «los rayos son MEDIDOS y llegan hasta las
     18:00» estaba en la franja de abajo, fuera de su pantalla. Un mapa sin rayos sin decir por qué se lee como «no cae
     ninguno». */
  /* QUITADA EL 27-10-2026: suyo, con el recuadro negro tapando la tira de horas: «eso negro molesta» · «fuera». El
     motivo sigue en el pie del mapa (#mapRayos); la pastilla ya no se pone, solo se borra la que hubiera. */
  pastillaRayos(txt) {
    const cont = this.map?.getContainer?.(); if (!cont) return;
    let p = cont.querySelector('.mapRayosPill');
    if (!PASTILLA_RAYOS_ENCENDIDA) txt = '';
    if (!txt) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('div'); p.className = 'mapRayosPill'; cont.appendChild(p); }
    p.textContent = txt;
  },
  rayosPronto() {
    clearTimeout(this._rayosDeb);
    this._rayosDeb = setTimeout(() => this.rayos(), 700);
  },
  /* ── LOS RAYOS SOLO DONDE PINTAN ALGO (17-09-2026, 09:45) ─────────
     Suyo, con la capa de viento a 10 m llena de puntos rojos de las
     tormentas de Murcia: «aunque ponga capa de viento siempre salen
     esos puntos rojos, no debería ser así, ¿no?». No: las descargas van
     con la lluvia, el radar, el satélite y la tormenta (CAPE, tapa…);
     sobre viento, temperatura o nubes solo estorban. El botón se queda
     como está, pero solo actúa en esos grupos. */
  rayosProceden() {
    const L_ = TLAYERS.find(l => l.id === this.layer);
    return !L_ || ['Lluvia', 'Tormenta', 'Satélite'].includes(L_.g);
  },
  async rayos() {
    if (!this.map || !this.verRayos || typeof Rayos === 'undefined') return;
    if (!this.rayosProceden()) { this.limpiarRayos(); return; }
    clearTimeout(this._rayosTimer);
    this._rayosTimer = setTimeout(() => this.rayos(), 5 * 60e3);
    const pedido = ++this._rayosN;
    const el = document.querySelector('#mapRayos');
    // La primera lectura tarda (dos mapas de toda España, pixel a pixel): que se sepa.
    if (el && !this.map.getSource('rayosSrc')) el.textContent = '⚡ leyendo las descargas de AEMET…';
    try {
      const cat = await Rayos.catalogo();
      const c = this.map.getCenter();
      const amb = Rayos.ambito(cat, { lat: c.lat, lon: c.lng });
      if (!amb) { if (el) el.textContent = '⚡ AEMET no cubre esta zona'; return; }
      const b = this.map.getBounds();
      const caja = { lat0: b.getSouth(), lat1: b.getNorth(), lon0: b.getWest(), lon1: b.getEast() };
      const marcos = cat.ambitos[amb].marcos.slice(-2);
      const hastaUlt = marcos[marcos.length - 1]?.hasta;
      const fuera = this.rayosAEstaHora(this.horaMirada(), hastaUlt);
      if (fuera) {
        for (const id of ['rayosLayer', 'rayosHalo']) if (this.map.getLayer(id)) this.map.removeLayer(id);
        if (this.map.getSource('rayosSrc')) this.map.removeSource('rayosSrc');
        if (el) el.textContent = fuera;
        this.pastillaRayos(fuera);
        return;
      }
      const feats = [];
      for (let k = 0; k < marcos.length; k++) {
        const ds = await Rayos.leer(amb, marcos[k], caja, cat);
        const edad = marcos.length - 1 - k;        // 0 = la última hora publicada
        for (const d of ds) feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
                                         properties: { edad, pos: d.pos ? 1 : 0 } });
      }
      if (pedido !== this._rayosN || !this.verRayos || !this.map) return;   // llegó tarde
      const data = { type: 'FeatureCollection', features: feats };
      const src = this.map.getSource('rayosSrc');
      if (src) src.setData(data);
      else {
        this.map.addSource('rayosSrc', { type: 'geojson', data });
        /* EL TAMAÑO VA CON EL ZOOM (19-10-2026, suyo: «pinta demasiados puntos, ¿no?»). Eran 876 descargas reales en la tormenta de
           Ibiza, cada una de 4,5 px con halo de 7,5: de lejos, un manchón que tapaba el radar. Ahora de lejos son puntitos y de cerca
           crecen; no se quita ninguna. Probado en pantalla antes de ponerlo. */
        this.map.addLayer({ id: 'rayosHalo', type: 'circle', source: 'rayosSrc',
          paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 2.2, 6, 3.4, 8, 5, 11, 7.5], 'circle-color': '#000', 'circle-opacity': 0.22 } });
        this.map.addLayer({ id: 'rayosLayer', type: 'circle', source: 'rayosSrc',
          paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 1.4, 6, 2.2, 8, 3.2, 11, 5],
                   'circle-color': ['case', ['==', ['get', 'edad'], 0], '#ff3b30', '#ffb020'],
                   'circle-stroke-color': ['case', ['==', ['get', 'pos'], 1], '#ffffff', '#1a1a1a'],
                   'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 4, 0, 7, 0.6, 10, 1.2], 'circle-opacity': 0.95 } });
      }
      this.pastillaRayos('');
      const hasta = marcos[marcos.length - 1]?.hasta;
      const hh = hasta && typeof horaHM === 'function' ? horaHM(hasta) : '—';
      if (el) el.textContent = feats.length
        ? `⚡ ${feats.length} descargas AEMET en lo que ves · rojo última hora, ámbar la anterior · publicado hasta las ${hh}`
        : `⚡ sin descargas AEMET en lo que ves · publicado hasta las ${hh}`;
    } catch (e) {
      /* Con el estilo del mapa a medio cargar, addSource revienta: se
         reintenta unas veces antes de darlo por perdido. */
      if (/style|load/i.test(String(e?.message || e)) && (this._rayosRe = (this._rayosRe || 0) + 1) <= 6) {
        setTimeout(() => this.rayos(), 1200); return;
      }
      this._rayosRe = 0;
      if (el) el.textContent = '⚡ rayos AEMET no disponibles: ' + (e?.message || e);
    }
  },

/* `setBarbas` y `setParticulas` se retiraron el 21-09-2026 con sus
   botones, porque no podían encender nada verdadero. VUELVEN el 29-09-2026
   con el rumbo traído de la API de pronóstico (ver MODELO_EN_API), y con
   ellos «Peor 12 h». Los tres botones solo salen en la capa que los usa. */
  /** La plantilla de la presión con isobaras (`contours=true`) del modelo que pinta, a la hora mirada. */
  isoUrl(R) {
    const def = LINEAS[this.lineas] || LINEAS.iso;
    const base = TLAYERS.find(l => l.id === def.capa);
    if (!R?.meta || !base) return null;
    /* Solo las líneas: sin la escala de color de la capa (no se pinta) y con sus valores, si los lleva. */
    const LP = { id: base.id, v: base.v, contours: true, intervals: def.intervals };
    /* SI EL MODELO NO PUBLICA LA PRESIÓN, LA DEL EUROPEO (24-10-2026). Su captura: AROME HD con «Isobaras» y «Variable:
       pressure_msl not found» en el cartel de trozos sin cargar, y el mapa lentísimo de reintentos. AROME HD y GFS no la dan
       en las teselas (MEDIDO en sus latest.json). Se piden las de ECMWF HRES a la MISMA hora, y se dice en la barra. */
    const tiene = m => !Array.isArray(m?.variables) || m.variables.includes(LP.v);
    this._isoDe = null;
    if (tiene(R.meta)) return this.omUrl(LP.v, this.t, R.modelo, R.meta, LP);
    const prestada = def.prestada || ISO_PRESTADAS;
    const alt = this.metaCache?.[prestada], vt = R.meta.valid_times?.[this.t];
    if (!alt || !tiene(alt) || !vt) return null;
    const i = (alt.valid_times || []).findIndex(x => new Date(x).getTime() === new Date(vt).getTime());
    if (i < 0) return null;
    this._isoDe = TMODELS.find(m => m.id === prestada)?.name || prestada;
    return this.omUrl(LP.v, i, prestada, alt, LP);
  },
  /** Elige las líneas de encima (iso, t850, z500) o ninguna; pulsar la que ya está la quita. */
  setLineas(cual) {
    this.lineas = (cual && cual !== this.lineas && LINEAS[cual]) ? cual : null;
    LS.set('tlineas', this.lineas); LS.set('tiso', false);
    this.ui(); this.apply();
  },
  setBarbas(on) {
    this.verBarbas = !!on; LS.set('tbarbs2', this.verBarbas);
    this.ui(); this.barbas();
  },
  setParticulas(on) {
    this.verParticulas = !!on; LS.set('tpart2', this.verParticulas);
    this.ui(); this.verParticulas ? this.particulas() : this.pararParticulas();
  },
  setPeor(on) {
    this.verPeor = !!on; LS.set('tpeor', this.verPeor);
    this.ui(); this.valores(); this.barbas();
  },

  /* ---------- Controles ---------- */
  ui() {
    const disp = this.available();
    const L_act = TLAYERS.find(l => l.id === this.layer);


    const grupos = [...new Set(disp.map(l => l.g))];
    document.querySelector('#mapLayers').innerHTML = grupos.map(g =>
      `<div class="lgrp" data-g="${g.toLowerCase().replace(/[^a-z]/g,'')}">
         <span class="lgrp__k">${g}</span>` +
      disp.filter(l => l.g === g).map(l =>
        `<button class="ovb${l.id === this.layer ? ' is-on' : ''}${this.propia(l) ? '' : ' is-alt'}"
           data-l="${l.id}" title="${esc(l.desc)}${this.propia(l) ? '' : ' · no la publica este modelo: se mostrará con otro'}"
           >${l.name}${this.propia(l) ? '' : '<i>*</i>'}</button>`).join('') +
      `</div>`).join('');
    /* Qué es el asterisco, dicho a la vista (25-10-2026, sus capturas de «Radiación solar *»): solo lo decía el título al pasar
       el ratón, y en el móvil no hay ratón. En su propio renglón: dentro de la fila de capas, que se desplaza de lado, no se vería. */
    const nota = document.querySelector('#mapLayersNota');
    if (nota) {
      nota.hidden = !disp.some(l => !this.propia(l));
      /* «esa capa» se leía como la que tiene puesta (28-10-2026: debajo de «AROME HD · Precipitación», que AROME sí publica). */
      nota.innerHTML = `<i>*</i> Las capas con asterisco no las publica ${esc(TMODELS.find(m => m.id === this.model)?.name || 'este modelo')}: se pintan con otro, y abajo se dice con cuál.`;
    }

    /* ── EL RATÓN AVISA ANTES QUE EL CLIC ─────────────────────────────
       Suyo, 31-08-2026: *«pero tarda en cargar mucho»* — cambiar de capa
       con un modelo gordo son 6-10 s de mapa vacío, porque cada variable
       es otro trozo del fichero y no se pide hasta el clic.

       En el Mac, el puntero pasa por encima del botón un instante antes
       de pulsar. Ese instante se aprovecha: al posarse, se pide YA la
       tesela del centro de esa capa (una sola petición, por la misma
       cola con tope que usa la precarga de horas). Cuando llega el clic,
       la cabecera del fichero y el primer bloque ya están en la caché.
       En el móvil no hay puntero y esto simplemente no se dispara. */
    if (!this._hoverPre) { this._hoverPre = true;
    document.querySelector('#mapLayers').addEventListener('pointerover', (e) => {
      const b = e.target.closest('.ovb'); if (!b || b.classList.contains('is-on')) return;
      const L_ = TLAYERS.find(l => l.id === b.dataset.l);
      if (!L_?.v || L_.sat || L_.id === 'radar' || L_.id === 'aemet' || !this.usando) return;
      // Una capa de mar no está en un modelo de aire, ni al revés: no se pide en vano.
      if (!!L_.modelos !== !!this.usando.mar) return;
      const u = this.omUrl(L_.v, this.t, this.usando.modelo, this.usando.meta);
      if (!u || !this.map) return;
      const z = Math.min(12, Math.max(0, Math.round(this.map.getZoom())));
      const centro = this.tilesVisibles(z)[0]; if (!centro) return;
      const k = `${u}/${z}/${centro[0]}/${centro[1]}`;
      this._pedidas ??= new Set(); this._cola ??= []; this._enCurso ??= 0;
      if (this._pedidas.has(k)) return;
      this._pedidas.add(k); this._cola.push(k); this.bombear();
    }); }

    document.querySelector('#mapModels').innerHTML =
      `<span class="msel__k">Modelo</span>` +
      TMODELS.filter(m => !m.mar).map(m => {
        const d = this.diasDe(m.id);
        return `<button class="mbtn${m.id === this.model ? ' is-on' : ''}" data-tm="${m.id}"
          title="${esc(m.desc)} · ${m.res}${d ? ` · llega a ${d} días` : ''}">${m.name}${
          d ? `<i class="mbtn__d">${d < 10 ? d.toFixed(d % 1 ? 1 : 0) : Math.round(d)}d</i>` : ''}</button>`;
      }).join('') +
      `<span class="msel__k" style="margin-left:auto">Fondo</span>` +
      BASEMAPS.map(b => `<button class="mbtn${b.id === this.base ? ' is-on' : ''}" data-tb="${b.id}">${b.name}</button>`).join('') +
      `<button class="mbtn${this.terrain ? ' is-on' : ''}" data-tr="1" title="Sombreado del terreno (Esri/USGS)">Relieve</button>` +
      `<button class="mbtn${this.verValores ? ' is-on' : ''}" data-tv="1" title="Números del modelo sobre las ciudades">Valores</button>` +
      /* Isobaras encima de cualquier capa del modelo (24-10-2026); en las observadas (radar, satélite, Windy) no hay modelo que las dé. */
      (L_act?.v && !L_act?.contours
        /* Con su rótulo «Líneas», como Fondo y Paso: «Geopotencial 500 viene en 2 sitios» (suyo, 25-10). Uno es la capa de color y
           este, sus LÍNEAS para poner encima de otra; sin el rótulo parecía la misma cosa repetida. */
        ? `<span class="msel__k">Líneas</span>` + Object.entries(LINEAS).filter(([, d]) => d.capa !== L_act.id)
            .map(([k, d]) => `<button class="mbtn${this.lineas === k ? ' is-on' : ''}" data-tlin="${k}" title="${esc(d.titulo)}. Del mismo modelo y la misma hora que la capa. Pulsa otra vez para quitarlas">${d.nombre}</button>`).join('')
        : '') +
      /* Flechas, Movimiento y Peor 12 h (29-09-2026): SOLO en la capa que
         los usa. Un botón que no hace nada es de los que hacen dudar de
         todo lo demás (por eso se quitaron el 21-09, cuando mentían). */
      (L_act?.vientoApi
        ? `<button class="mbtn${this.verBarbas ? ' is-on' : ''}" data-tbb="1" title="Flechas del viento MEDIO a 10 m, del mismo modelo que pinta la capa (de la API de pronóstico). Apuntan de donde viene">↗ Flechas</button>`
        + `<button class="mbtn${this.verParticulas ? ' is-on' : ''}" data-tmv="1" title="El mismo viento, en movimiento (como las partículas de Windy)">〰 Movimiento</button>`
        + `<button class="mbtn${this.verPeor ? ' is-on' : ''}" data-tpr="1" title="En cada punto, la racha MÁS FUERTE de las 12 horas siguientes a la hora del mapa, con su hora y el color de tus listones (como la «Acumulación de viento» de Windy)">Peor 12 h</button>`
        : '') +
      `<button class="mbtn${this.verRayos && this.rayosProceden() ? ' is-on' : ''}" data-tl="1" title="Descargas detectadas por AEMET en las dos últimas horas publicadas, encima del mapa. Solo en las capas de lluvia, radar, satélite y tormenta">⚡ Rayos</button>` +
      (TLAYERS.find(l => l.id === this.layer)?.acum
        ? `<span class="msel__k" style="margin-left:12px">Acumulado</span>`
          + ACUM_HORAS.map(h => `<button class="mbtn${h === this.acumHoras ? ' is-on' : ''}" data-ta="${h}"
              title="Litros por m² caídos en las ${h} horas que terminan a la hora del mapa">${h} h</button>`).join('') : '') +
      `<span class="msel__k" style="margin-left:12px">Paso</span>` +
      [1,3,6].map(h => `<button class="mbtn${h === this.pasoHoras ? ' is-on' : ''}" data-tp="${h}"
         title="${h === 3 ? 'Como Windy y Ventusky: fluido' : h === 1 ? 'Máximo detalle, más lento' : 'Muy fluido, menos detalle'}">${h} h</button>`).join('');

    // Selector de móvil: mismos datos, presentados en lista
    const mm = document.querySelector('#mmobModelo');
    const mc = document.querySelector('#mmobCapa');
    if (mm) mm.textContent = TMODELS.find(m => m.id === this.model)?.name ?? this.model;
    if (mc) mc.textContent = TLAYERS.find(l => l.id === this.layer)?.name ?? '—';
    if (!document.querySelector('#mapHoja').hidden) this.hoja(this._hoja);

    // Las chapas y la leyenda cambian de alto al pintarse; hay que volver a
    // encajar el mapa o el deslizador se sale de la pantalla.
    if (typeof ajustarAltoMapa === 'function') requestAnimationFrame(ajustarAltoMapa);

    const bR = document.querySelector('#mapRayosBtn');
    if (bR) bR.classList.toggle('is-on', !!this.verRayos && this.rayosProceden());
    const L_ = TLAYERS.find(l => l.id === this.layer);
    document.querySelector('#mapDesc').textContent =
      L_ ? `${L_.name}${L_.unit ? ` · ${L_.unit}` : ''} — ${L_.desc}` : '';
  },

  /* ---------- Selector de móvil ----------
     En el teléfono, una tira horizontal con 29 capas se convierte en un
     barrido a ciegas. Aquí se abre una lista vertical con los grupos
     separados y por colores, que es como se lee de un vistazo.

     No hay datos nuevos ni distintos: es la misma lista de arriba. */

  hoja(tipo) {
    const el = document.querySelector('#mapHoja');
    if (!el) return;
    this._hoja = tipo;
    el.hidden = false;

    let cuerpo;
    if (tipo === 'modelo') {
      cuerpo = `<div class="hoja__g"><span class="hoja__k">Modelo</span>` +
        TMODELS.filter(m => !m.mar).map(m => {
          const d = this.diasDe(m.id);
          return `<button class="hoja__i${m.id === this.model ? ' is-on' : ''}" data-tm="${m.id}">
            <b>${esc(m.name)}</b><small>${esc(m.res || '')}${
              d ? ` · llega a <b>${d} días</b>` : ''}${m.desc ? ` · ${esc(m.desc)}` : ''}</small>
          </button>`;
        }).join('') + `</div>`;
    } else {
      const disp = this.available();
      const grupos = [...new Set(disp.map(l => l.g))];
      cuerpo = grupos.map(g =>
        `<div class="hoja__g" data-g="${g.toLowerCase().replace(/[^a-z]/g,'')}">
           <span class="hoja__k">${esc(g)}</span>` +
        disp.filter(l => l.g === g).map(l =>
          `<button class="hoja__i${l.id === this.layer ? ' is-on' : ''}${this.propia(l) ? '' : ' is-alt'}" data-l="${l.id}">
             <b>${esc(l.name)}${this.propia(l) ? '' : ' <i>*</i>'}</b><small>${esc(l.desc || '')}</small>
           </button>`).join('') + `</div>`).join('') +
        `<p class="hoja__n">Las marcadas con <i>*</i> no las publica el modelo
           elegido: se muestran con otro y el mapa te avisa de cuál.</p>`;
    }

    el.innerHTML = `<div class="hoja__c">
        <div class="hoja__t">${tipo === 'modelo' ? 'Elegir modelo' : 'Elegir capa'}
          <button class="hoja__x" data-cerrar="1" aria-label="Cerrar">✕</button></div>
        <div class="hoja__s">${cuerpo}</div>
      </div>`;
  },

  cerrarHoja() {
    const el = document.querySelector('#mapHoja');
    if (el) { el.hidden = true; el.innerHTML = ''; }
    this._hoja = null;
  },

  setLayer(id) {
    if (id === this.layer) return;
    // LA HORA NO SE MUEVE AL CAMBIAR DE CAPA. Si estás en el domingo a
    // las 18:00 mirando CAPE y pasas a Viento 10 m, sigues en el domingo
    // a las 18:00. Comparar dos capas solo tiene sentido a la misma hora,
    // y saltar solo al "ahora" obligaba a recolocar el deslizador cada vez.
    // La resuelve apply(), que es quien sabe qué modelo acaba pintando.
    this.horaPedida = this.horaMirada();
    /* ── AL SATÉLITE, SI MIRABAS LO ÚLTIMO, SE ENTRA EN LO ÚLTIMO (19-10-2026) ──
       Suyo: «lleva 1 hora de retraso» · «media hora de retraso». Cada capa de satélite acaba a una hora distinta (medido a las
       13:02 UTC: lluvia 12:10, GeoColour 12:40, rayos 12:50), y pasar de Lluvia a GeoColour te dejaba en las 12:10 —la hora de
       la otra— con GeoColour teniendo media hora más. Si estabas en la última imagen (o en el «ahora» del modelo), se entra en
       la última de la capa nueva; si estabas mirando una hora pasada a propósito, se respeta esa hora. */
    /* SIEMPRE en lo último (23-10-2026). Suyo: «quiero ver lo que viene y como mucho lo que está en directo, el resto no me sirve».
       Su captura de las 16:08: Radar observado en las 14:00, la imagen más vieja, porque venía de una hora del modelo que no era
       «ahora». En las capas observadas no se arrastra la hora de antes: se entra en la última imagen. */
    this._alFinal = !!TLAYERS.find(l => l.id === id)?.sat || id === 'radar' || id === 'aemet';
    /* 21-10-2026: lo mismo con los dos radares. Su captura de las 10:26: de Radar AEMET (10:00) a Radar observado, y RainViewer
       se quedaba en las 10:00 teniendo la de las 10:20. */
    this.cerrarPopups();
    /* ── SE CORTA LA PRECARGA DE LA CAPA QUE DEJAS ────────────────────
       `cancelarPrecarga()` llevaba escrita desde el principio —con su
       comentario diciendo «SOLO al cambiar de capa o de modelo»— y NO LA
       LLAMABA NADIE (cazado el 01-09-2026, el mismo patrón que
       `fueraDeRango()` y que `om_cambiado`). Efecto: al cambiar de capa,
       la cola seguía bajando y descodificando teselas de la ANTERIOR,
       compitiendo con lo que él está mirando y desalojando la caché de
       bloques, que está topada en 8 MB. Es exactamente lo que este
       proyecto tiene medido como la causa de que el mapa vaya lento. */
    this.cancelarPrecarga();
    this.soltarMemoria();
    const anterior = this.layer;
    this.layer = id; LS.set('tlayer', id);
    this.pause();
    /* ── LA LLUVIA, CON EL QUE MEJOR LA ACIERTA (17-10-2026) ─────────────
       Suyo: «lo más importante, saber con exactitud que va a llover, dónde
       y cuánto» · «a vuestro criterio, lo más preciso quiero». El registro
       de aciertos del vigilante (16 días, 11.054 horas en sus sitios contra
       AEMET): AROME HD 53 % y caza la mitad de la lluvia fuerte; ICON 49 %
       (26 % de la fuerte), GFS y ECMWF 45 %, y ECMWF pinta agua en 3 de cada
       4 horas secas. Su captura de la mañana estaba en ICON-EU sin saberlo.
       Al ENTRAR en una capa de lluvia el mapa se pone en AROME HD y lo dice;
       si luego él cambia de modelo, manda él (no se vuelve a forzar hasta
       que salga de la lluvia y vuelva). Donde AROME no llega, el mapa ya
       enseña ECMWF y lo avisa. */
    const esLluvia = l => CAPAS_LLUVIA_AROME.has(TLAYERS.find(x => x.id === l)?.escala);
    const esNiebla = l => TLAYERS.find(x => x.id === l)?.escala === 'niebla';
    const esTipo = l => ['lluviaVerde', 'nieveAzul'].includes(TLAYERS.find(x => x.id === l)?.escala);   // las dos capas que necesitan un modelo con NIEVE
    if (esNiebla(id) && !esNiebla(anterior) && !CON_VISIBILIDAD.has(this.model)) {
      this.ui();
      this.setModel(MODELO_NIEBLA).then(() => { this.ui(); this.apply(); });
      return;
    }
    if (esTipo(id) && !esTipo(anterior) && !CON_NIEVE.has(this.model)) {
      this.ui();
      this.setModel(MODELO_TIPO).then(() => { this.ui(); this.apply(); });
      return;
    }
    if (esLluvia(id) && !esLluvia(anterior) && this.model !== MODELO_LLUVIA) {
      this.ui();
      /* Sin cartel (suyo, 17-10: «el aviso rojo sobra»): el modelo elegido ya se ve marcado arriba, así que no se
         elige en silencio. */
      this.setModel(MODELO_LLUVIA).then(() => { this.ui(); this.apply(); });
      return;
    }
    this.ui(); this.apply();
  },

  async setModel(id, hora) {
    if (id === this.model) return;
    // Se recuerda QUÉ HORA se estaba mirando, no el número de paso: cada
    // modelo tiene su propia lista de horas y su propio alcance. Cambiar
    // de ECMWF (15 días) a AROME (2) y quedarse en el paso 40 llevaba a
    // una hora que ese modelo no tiene. `hora` la pasa paso() cuando se
    // sale del final de AROME en la lluvia (ver SIGUE_LLUVIA).
    const horaMirada = hora ?? this.horaMirada();
    this.cerrarPopups();
    this.cancelarPrecarga();     // igual que en setLayer: ver el porqué allí
    this.soltarMemoria();

    this.model = id; LS.set('tmodel', id);
    /* Con castigo guardado se respeta el castigo; si no, lo del aparato.
       El freno de HRES ya no va aquí: lo pone `Peticiones.topeAhora()`
       en cada turno, así vale también para el modelo con el que arranca
       (14-09-2026). */
    try {
      const g = +localStorage.getItem('torre.teselasALaVez');
      Peticiones.max = (g >= 1 && g <= 4) ? g : teselasPorDefecto();
    } catch {}
    this.pause();
    await this.loadMeta();

    if (horaMirada && this.meta?.valid_times?.length) {
      const vt = this.meta.valid_times.map(v => new Date(v));
      const ultima = vt[vt.length - 1];
      if (horaMirada > ultima) {
        if (id === MODELO_LLUVIA && this.esCapaLluvia()) {
          await this.setModel(SIGUE_LLUVIA, horaMirada);
          this.avisoSigueLluvia(ultima);
          return;
        }
        const nom = TMODELS.find(m => m.id === id)?.name || id;
        const d = this.diasDe(id);
        const ult = ultima.toLocaleString('es', { weekday:'short', day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
        this.avisoAlcance(`<b>${esc(nom)} solo llega a ${String(d).replace('.', ',')} días</b>,
          hasta el ${esc(ult)}. Estabas mirando más lejos, así que te he traído a la
          hora actual. Para ir a 7 días, usa <b>ECMWF</b> o <b>GFS</b>.`);
      } else {
        this.avisoAlcance(null);
        /* Ir a la hora equivalente, no al mismo número de paso, y EN LA LISTA DEL MODELO QUE PINTA (22-10-2026). Suyo: «cambias
           modelo y se va a donde le da la gana el slider de horas». MEDIDO en su panel con Ráfagas el viernes a las 09:00: GFS y
           ECMWF 25 km no publican la racha en teselas y la capa la pinta ICON-EU; el índice se sacaba de la lista de GFS y se
           aplicaba a la de ICON-EU → jueves 13:00 con GFS, miércoles 20:00 con ECMWF 25 km. Ahora la hora la resuelve apply()
           sobre la lista del que pinta (`horaPedida`), igual que al cambiar de capa. */
        this.horaPedida = horaMirada;
        this.apply();
      }
    }
  },

  esCapaLluvia() { return CAPAS_LLUVIA_AROME.has(TLAYERS.find(l => l.id === this.layer)?.escala); },

  /** La lluvia pasó del final de AROME HD a ECMWF HRES: se dice desde cuándo (ver SIGUE_LLUVIA). */
  avisoSigueLluvia(ultima) {
    const ult = ultima.toLocaleString('es', { weekday:'short', day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
    const nom = id => esc(TMODELS.find(m => m.id === id)?.name || id);
    this.avisoAlcance(`<b>${nom(MODELO_LLUVIA)} llega hasta el ${esc(ult)}</b>. Desde ahí la lluvia sigue con <b>${nom(SIGUE_LLUVIA)}</b>,
      el europeo (como Windy), en su versión rápida. Para volver a ${nom(MODELO_LLUVIA)}, vuelve a antes de esa hora y púlsalo arriba.`);
  },

  /** Aviso de que el modelo elegido no llega tan lejos. */
  avisoAlcance(html) {
    const el = document.querySelector('#mapAlcance');
    if (!el) return;
    if (!html) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = html;
  },

  setBase(id) {
    if (id === this.base || !this.map) return;
    this.base = id; LS.set('tbase', id);
    this._fuente = null;
    this.map.setStyle((BASEMAPS.find(b => b.id === id) || BASEMAPS[0]).url);
    this.map.once('idle', () => { this.relieve(); this.mar(); this.apply(); });
    setTimeout(() => { this.relieve(); this.mar(); this.apply(); }, 2500);
    this.ui();
  },

  /** Cambia solo la hora. Si la capa ya está montada, se le cambia la
   *  plantilla de teselas en caliente; reconstruirla en cada paso del
   *  slider era lo que lo dejaba en blanco y a tirones. */
  setValores(on) {
    this.verValores = !!on; LS.set('tvals', this.verValores);
    this.ui(); this.verValores ? this.valores() : this.limpiarValores();
  },

  setTerrain(on) {
    this.terrain = !!on; LS.set('tterrain', this.terrain);
    if (this.terrain) this.relieve(); else this.quitarRelieve();
    this.ui();
  },

  /** Avanza o retrocede n horas del modelo, sin salirse del rango. */
  paso(n) {
    this.pause();
    if (this.capaSat()) {
      const total = this._sat?.horas?.length ?? 0;
      if (!total) return;
      const t = Math.max(0, Math.min(total - 1, this.t + n));
      document.querySelector('#mapTime').value = t;
      this.setT(t);
      return;
    }
    if (this.layer === 'aemet') {
      const total = this._aemet?.length ?? 0;
      if (!total) return;
      const t = Math.max(0, Math.min(total - 1, this.t + n));
      document.querySelector('#mapTime').value = t;
      this.setT(t);
      return;
    }
    if (this.layer === 'radarprev') {
      const total = this._mixta?.length ?? 0;
      if (!total) return;
      const t = Math.max(0, Math.min(total - 1, this.t + n));
      document.querySelector('#mapTime').value = t;
      this.setT(t);
      return;
    }
    if (this.layer === 'radar') {
      const total = this.radarFrames?.length ?? 0;
      if (!total) return;
      const t = Math.max(0, Math.min(total - 1, this.t + n));
      document.querySelector('#mapTime').value = t;
      this.setT(t);
      return;
    }
    const idx = this._idx ?? this.indices();
    if (!idx.length) return;
    const quiere = (this._pos ?? 0) + n;
    // Pasado el final de AROME en la lluvia no se queda clavado: sigue con ECMWF HRES a la hora que tocaba (ver SIGUE_LLUVIA).
    const vt = (this.usando?.meta ?? this.meta)?.valid_times;
    if (quiere > idx.length - 1 && this.model === MODELO_LLUVIA && this.esCapaLluvia() && vt?.[idx[idx.length - 1]]) {
      const ultima = new Date(vt[idx[idx.length - 1]]);
      const objetivo = new Date(+ultima + (quiere - (idx.length - 1)) * (this.pasoHoras || 1) * 3600e3);
      this.setModel(SIGUE_LLUVIA, objetivo).then(() => {
        this.ui(); this.avisoSigueLluvia(ultima);
        // ECMWF 25 km va de 3 en 3 h: la más cercana a las 14:00 es la misma 13:00 y el «›» parecía no hacer nada (medido el 28-10)
        if (this.horaMirada() <= ultima) { const k = this._idx ?? this.indices(); this.irAPosicion(Math.min(k.length - 1, (this._pos ?? 0) + 1)); }
      });
      return;
    }
    const p = Math.max(0, Math.min(idx.length - 1, quiere));
    document.querySelector('#mapTime').value = p;
    this.irAPosicion(p);
  },

  /** Vuelve a la hora en curso.
   *  En una capa observada, «ahora» es el ÚLTIMO FOTOGRAMA OBSERVADO:
   *  el de antes de la primera hora futura (el radar lleva extrapolación
   *  por delante) o, si todos son pasados, el último de la tira. Antes
   *  satélite y AEMET pasaban por nowIndex(), que es un índice del
   *  modelo y no tiene nada que ver con sus fotogramas (05-09-2026). */
  ahora() {
    this.pause();
    const T = this.tiraObservada();
    let t;
    if (T) {
      const fut = T.findIndex(h => h > Date.now());
      t = !T.length ? 0 : fut < 0 ? T.length - 1 : Math.max(0, fut - 1);
    } else {
      t = this.nowIndex();
    }
    document.querySelector('#mapTime').value = t;
    this.setT(t);
  },

  setT(t) {
    const dirMov = (+t >= this.t) ? 1 : -1;
    this._dir = dirMov;
    if (+t !== this.t) this.cerrarPopups();
    this.t = +t;
    if (this.verRayos) this.rayosPronto();   // los rayos dependen de la hora que miras (ver rayosAEstaHora)
    const L_ = TLAYERS.find(l => l.id === this.layer);

    // Satélite: si la capa ya está montada, solo se le cambia la hora en
    // la plantilla de teselas. Tirarla y rehacerla en cada fotograma daba
    // un parpadeo blanco que hacía la animación inservible.
    if (L_?.sat && this._sat?.horas?.[this.t] && this.map?.getSource('satSrc')) {
      try {
        const hora = this._sat.horas[this.t];
        const src = this.map.getSource('satSrc');
        const nueva = src.tiles[0].replace(/time=[^&]*/, 'time=' + encodeURIComponent(hora));
        src.setTiles([nueva]);
        /* Antes solo cambiaba la hora del sello: abajo seguía el «pasada de hace 144 min» de la imagen de antes con «14:30»
           encima (su captura del 19-10-2026 a las 15:04). */
        this.selloSat(L_, hora);
        return;
      } catch { /* si falla, se rehace entera abajo */ }
    }

    // Radar + previsión: solo cambia el fotograma, sin rehacer la capa.
    if (L_?.id === 'radarprev' && this._mixta?.length) { this.frameMixta(this.t); return; }
    if (!L_ || L_.id === 'radar' || L_.id === 'aemet' || L_.sat || L_.acum || !this.usando || !this.map?.getSource('omSrc')) {
      this.apply(); return;
    }
    const url = this.omUrl(L_.v, this.t, this.usando.modelo, this.usando.meta);
    if (!url) return;
    try {
      this.map.getSource('omSrc').setTiles([`${url}/{z}/{x}/{y}`]);
      // Las isobaras son del mismo fichero: se mueven con la hora.
      if (this.map.getSource('isoSrc')) { const ui = L_.contours ? url : this.isoUrl(this.usando); if (ui) this.map.getSource('isoSrc').setTiles([`${ui}/{z}/{x}/{y}`]); }
      if (L_.encima && this.map.getSource('omSrc2')) {
        const u2 = this.omUrl(L_.encima, this.t, this.usando.modelo, this.usando.meta, L_.encimaEscala ? { escala: L_.encimaEscala } : null);
        if (u2) this.map.getSource('omSrc2').setTiles([`${u2}/{z}/{x}/{y}`]);
      }
      this.stamp();
      this.precargar(dirMov);
      /* Los números y las barbas son de la hora ANTERIOR hasta que
         lleguen los nuevos, y con ECMWF HRES eso son 17-24 s. El
         10-09-2026 a las 11:05 Aitor tenía dos capturas de «14:00» con
         Argel al 77 % y al 37 %: una era de otra hora. Se borran YA y
         se vuelven a pintar cuando estén descodificados los de esta. */
      this.limpiarValores();
      this.limpiarBarbas();
      clearTimeout(this._tv);
      this.trasPintar(() => { this.valores(); this.barbas(); });
    } catch { this.apply(); }
  },

  /** Solo mueve la etiqueta de la hora: se usa mientras se arrastra.
   *  En las capas observadas (radar, AEMET, satélite) el deslizador va
   *  por FOTOGRAMAS de su tira y el sello es la hora de ese fotograma.
   *  En las de modelo va por POSICIONES del paso elegido (1 h / 3 h /
   *  6 h), no por horas del modelo. El comentario de antes decía «fuera
   *  del radar» y era de cuando el radar era la única observada: AEMET y
   *  satélite entraban por la rama del modelo y el sello enseñaba una
   *  fecha de PREVISIÓN sobre una imagen de hace un rato (05-09-2026). */
  previewT(t) {
    const T = this.tiraObservada();
    if (T) {
      this.t = Math.max(0, Math.min(Math.max(0, T.length - 1), +t || 0));
      const h = T[this.t];
      const st = document.querySelector('#mapStamp');
      if (h && st) st.textContent = this.selloObservado(new Date(h));
      return;
    }
    const idx = this._idx ?? this.indices();
    const p = Math.max(0, Math.min(idx.length - 1, +t));
    this._pos = p;
    this.t = idx[p] ?? this.t;
    this.stamp();
  },

  setOpacity(o) {
    this.opacity = o;
    const L_ = TLAYERS.find(l => l.id === this.layer);
    // (el velo de las densas murió el 31-08: la sombra va encima del color)
    if (this.map?.getLayer('omLayer')) this.map.setPaintProperty('omLayer', 'raster-opacity', opacidadDeCapa(L_, this.base, o));   // la misma cuenta que al pintar
    if (this.map?.getLayer('radarLayer')) this.map.setPaintProperty('radarLayer', 'raster-opacity', Math.max(o, RADAR_OPACIDAD_MIN));
  },

  /** Cuántos pasos tiene la capa activa. Cada tipo lleva su propia tira. */
  totalPasos() {
    if (this.layer === 'radar') return this.radarFrames?.length ?? 0;
    if (this.layer === 'radarprev') return this._mixta?.length ?? 0;
    if (this.layer === 'aemet') return this._aemet?.length ?? 0;
    if (this.capaSat())        return this._sat?.horas?.length ?? 0;
    return this._idx?.length ?? this.meta?.valid_times?.length ?? 0;
  },

  play() {
    const n = this.totalPasos();
    if (!n) return;
    this.playing = true;
    document.querySelector('#mapPlayIco').innerHTML = '<path d="M8.5 4.5v15M15.5 4.5v15"/>';
    clearInterval(this.timer);
    const observada = this.layer === 'radar' || this.layer === 'radarprev' || this.layer === 'aemet' || this.capaSat();
    this.timer = setInterval(() => {
      const total = this.totalPasos();
      if (!total) { this.pause(); return; }
      // En el modelo el deslizador va por POSICIONES, no por horas
      if (observada) {
        this.t = (this.t + 1) % total;
        document.querySelector('#mapTime').value = this.t;
        this.setT(this.t);
      } else {
        this._pos = ((this._pos ?? 0) + 1) % total;
        document.querySelector('#mapTime').value = this._pos;
        this.irAPosicion(this._pos);
      }
    }, observada ? 600 : 900);
  },

  pause() {
    this.playing = false;
    const i = document.querySelector('#mapPlayIco');
    if (i) i.innerHTML = '<path d="M7 4.5v15l13-7.5Z"/>';
    clearInterval(this.timer);
  },
};

/* El precalentado arranca solo a los 15 s de cargar la app (ver
   Maps.calentar): tiempo de sobra para que la pantalla principal esté
   pintada y sus datos pedidos, y antes de que a él le dé por tocar «Mapa». */
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  setTimeout(() => { try { Maps.calentar(); } catch (e) { console.warn('precalentar mapa:', e); } }, 15000);
}
