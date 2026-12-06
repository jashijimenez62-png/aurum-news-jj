const CACHE_TTL_MS = 15 * 60 * 1000;
const memoryCache = new Map();

function hasValidApiKey(key) {
  return Boolean(
    key &&
      key !== 'tu_clave_real_aqui' &&
      key !== 'tu_clave_de_newsdata_aqui'
  );
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ status: 'error', message: 'Método no permitido.' });
    return;
  }

  const apiKey = (process.env.NEWSDATA_API_KEY || '').trim();
  const {
    category = 'top',
    q = '',
    country = 'all',
    language = 'all',
    image = '',
    page = ''
  } = req.query || {};

  const params = new URLSearchParams();
  if (category && category !== 'all') params.set('category', String(category).trim());
  if (q && String(q).trim()) params.set('q', String(q).trim());
  if (country && country !== 'all') params.set('country', String(country).trim());
  if (language && language !== 'all') params.set('language', String(language).trim());
  if (String(image) === '1') params.set('image', '1');
  if (page && String(page).trim()) params.set('page', String(page).trim());

  const cacheKey = params.toString() || 'default';
  const existing = memoryCache.get(cacheKey);
  if (existing && Date.now() - existing.timestamp < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=300');
    res.status(200).json({ ...existing.data, cached: true });
    return;
  }

  if (!hasValidApiKey(apiKey)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'demo',
      demoMode: true,
      cached: false,
      results: [],
      nextPage: null,
      message: 'Configura NEWSDATA_API_KEY en Vercel para habilitar noticias en vivo.'
    });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const url = `https://newsdata.io/api/1/latest?apikey=${encodeURIComponent(
      apiKey
    )}&${params.toString()}`;

    const upstream = await fetch(url, { signal: controller.signal });
    const payload = await upstream.json().catch(() => ({}));

    if (!upstream.ok || payload.status === 'error') {
      const code = upstream.status || 502;
      const friendlyMap = {
        401: 'Clave de NewsData.io no autorizada (401). Revisa NEWSDATA_API_KEY en Vercel.',
        403: 'Acceso denegado por NewsData.io (403).',
        422: 'Parámetros de búsqueda no válidos (422).',
        429: 'Cuota de NewsData.io alcanzada (429).'
      };
      res.status(code >= 400 ? code : 502).json({
        status: 'error',
        code,
        message:
          friendlyMap[code] ||
          (payload.results && payload.results.message) ||
          payload.message ||
          'Error al obtener noticias desde NewsData.io.'
      });
      return;
    }

    const body = {
      status: 'success',
      demoMode: false,
      cached: false,
      totalResults: payload.totalResults || 0,
      results: Array.isArray(payload.results) ? payload.results : [],
      nextPage: payload.nextPage || null
    };

    memoryCache.set(cacheKey, { timestamp: Date.now(), data: body });
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=300');
    res.status(200).json(body);
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    res.status(isTimeout ? 504 : 500).json({
      status: 'error',
      code: isTimeout ? 504 : 500,
      message: isTimeout
        ? 'Tiempo de espera agotado al consultar NewsData.io (504).'
        : 'Error interno en la función serverless /api/news.'
    });
  } finally {
    clearTimeout(timeout);
  }
};