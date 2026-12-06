require('dotenv').config();
const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const NEWSDATA_API_KEY = (process.env.NEWSDATA_API_KEY || '').trim();
const CACHE_TTL_MS = 15 * 60 * 1000;

const newsCache = new Map();
const articleCache = new Map();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function hasValidApiKey() {
  return Boolean(
    NEWSDATA_API_KEY &&
      NEWSDATA_API_KEY !== 'tu_clave_real_aqui' &&
      NEWSDATA_API_KEY !== 'tu_clave_de_newsdata_aqui'
  );
}

function getCachedValue(map, key) {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return entry.data;
}

function setCachedValue(map, key, data) {
  if (map.size > 120) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
  map.set(key, { timestamp: Date.now(), data });
}

function decodeHtmlEntities(str = '') {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16) || 32));
}

function stripTags(html = '') {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractArticleContent(html = '', sourceUrl = '') {
  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '')
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, '')
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, '')
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/gi, '');

  const authorMatch =
    cleaned.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i) ||
    cleaned.match(/<meta[^>]+property=["']article:author["'][^>]+content=["']([^"']+)["']/i) ||
    cleaned.match(/(?:class|itemprop)=["'][^"']*author[^"']*["'][^>]*>([\s\S]{1,120}?)<\/(?:span|a|p|div)>/i);

  const author = authorMatch ? stripTags(authorMatch[1]).slice(0, 90) : '';

  const articleMatch = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const scopeHtml = articleMatch ? articleMatch[1] : cleaned;

  const paragraphMatches = [...scopeHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
  const paragraphs = [];
  const seen = new Set();

  for (const match of paragraphMatches) {
    const text = stripTags(match[1]);
    if (text.length < 45) continue;
    const lower = text.toLowerCase();
    if (
      lower.includes('cookie') ||
      lower.includes('subscribe') ||
      lower.includes('privacy policy') ||
      lower.includes('terms of use') ||
      lower.includes('all rights reserved')
    ) {
      continue;
    }
    const key = lower.slice(0, 80);
    if (!seen.has(key)) {
      seen.add(key);
      paragraphs.push(text);
    }
    if (paragraphs.length >= 25) break;
  }

  return {
    url: sourceUrl,
    author,
    paragraphs,
    wordCount: paragraphs.join(' ').split(/\s+/).filter(Boolean).length
  };
}

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'AURUM NEWS Local Server',
    hasApiKey: hasValidApiKey(),
    mode: hasValidApiKey() ? 'live' : 'demo',
    cacheEntries: newsCache.size,
    timestamp: new Date().toISOString()
  });
});

app.get('/api/news', async (req, res) => {
  const {
    category = 'top',
    q = '',
    country = 'all',
    language = 'all',
    image = '',
    page = ''
  } = req.query;

  const params = new URLSearchParams();
  if (category && category !== 'all') params.set('category', String(category).trim());
  if (q && String(q).trim()) params.set('q', String(q).trim());
  if (country && country !== 'all') params.set('country', String(country).trim());
  if (language && language !== 'all') params.set('language', String(language).trim());
  if (String(image) === '1') params.set('image', '1');
  if (page && String(page).trim()) params.set('page', String(page).trim());

  const cacheKey = params.toString() || 'default';
  const cached = getCachedValue(newsCache, cacheKey);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  if (!hasValidApiKey()) {
    return res.status(200).json({
      status: 'demo',
      demoMode: true,
      cached: false,
      results: [],
      nextPage: null,
      message: 'Modo demostración activo: configura NEWSDATA_API_KEY en .env para noticias en vivo.'
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const url = `https://newsdata.io/api/1/latest?apikey=${encodeURIComponent(
      NEWSDATA_API_KEY
    )}&${params.toString()}`;

    const upstream = await fetch(url, { signal: controller.signal });
    const payload = await upstream.json().catch(() => ({}));

    if (!upstream.ok || payload.status === 'error') {
      const code = upstream.status || 502;
      const friendlyMap = {
        401: 'Clave de NewsData.io no autorizada (401). Verifica NEWSDATA_API_KEY.',
        403: 'Acceso denegado por NewsData.io (403). Revisa el plan o permisos de tu clave.',
        422: 'Parámetros de consulta inválidos en NewsData.io (422).',
        429: 'Límite de peticiones alcanzado en NewsData.io (429). Usando caché o modo respaldo.'
      };
      return res.status(code >= 400 ? code : 502).json({
        status: 'error',
        code,
        message:
          friendlyMap[code] ||
          (payload.results && payload.results.message) ||
          payload.message ||
          'Error al consultar NewsData.io.'
      });
    }

    const responseBody = {
      status: 'success',
      demoMode: false,
      cached: false,
      totalResults: payload.totalResults || 0,
      results: Array.isArray(payload.results) ? payload.results : [],
      nextPage: payload.nextPage || null
    };

    setCachedValue(newsCache, cacheKey, responseBody);
    return res.json(responseBody);
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    return res.status(isTimeout ? 504 : 500).json({
      status: 'error',
      code: isTimeout ? 504 : 500,
      message: isTimeout
        ? 'Tiempo de espera agotado al conectar con NewsData.io (504).'
        : 'Error interno del servidor proxy al consultar noticias.'
    });
  } finally {
    clearTimeout(timeout);
  }
});

app.get('/api/article-full', async (req, res) => {
  const targetUrl = String(req.query.url || '').trim();
  if (!targetUrl) {
    return res.status(400).json({ error: 'Falta el parámetro url.' });
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return res.status(400).json({ error: 'URL inválida.' });
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return res.status(400).json({ error: 'Solo se permiten URLs HTTP o HTTPS.' });
  }

  const cached = getCachedValue(articleCache, targetUrl);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    const resp = await fetch(targetUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8,fr;q=0.7'
      }
    });

    if (!resp.ok) {
      return res.status(502).json({
        error: `El sitio de origen respondió con estado ${resp.status}.`,
        paragraphs: []
      });
    }

    const html = await resp.text();
    const extracted = extractArticleContent(html, targetUrl);
    const result = { ...extracted, cached: false };
    setCachedValue(articleCache, targetUrl, result);
    return res.json(result);
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    return res.status(isTimeout ? 504 : 502).json({
      error: isTimeout
        ? 'Tiempo de espera agotado al extraer el artículo.'
        : 'No fue posible extraer el contenido completo desde la fuente.',
      paragraphs: []
    });
  } finally {
    clearTimeout(timeout);
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`AURUM NEWS ejecutándose en http://localhost:${PORT} (Modo: ${hasValidApiKey() ? 'LIVE API' : 'DEMO'})`);
});