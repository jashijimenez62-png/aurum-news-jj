const CACHE_TTL_MS = 15 * 60 * 1000;
const articleCache = new Map();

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

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const targetUrl = String((req.query && req.query.url) || '').trim();
  if (!targetUrl) {
    res.status(400).json({ error: 'Falta el parámetro url.' });
    return;
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    res.status(400).json({ error: 'URL inválida.' });
    return;
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    res.status(400).json({ error: 'Solo se permiten URLs HTTP o HTTPS.' });
    return;
  }

  const existing = articleCache.get(targetUrl);
  if (existing && Date.now() - existing.timestamp < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=300');
    res.status(200).json({ ...existing.data, cached: true });
    return;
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
      res.status(502).json({
        error: `El sitio de origen respondió con estado ${resp.status}.`,
        paragraphs: []
      });
      return;
    }

    const html = await resp.text();
    const extracted = extractArticleContent(html, targetUrl);
    const body = { ...extracted, cached: false };
    articleCache.set(targetUrl, { timestamp: Date.now(), data: body });
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=300');
    res.status(200).json(body);
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    res.status(isTimeout ? 504 : 502).json({
      error: isTimeout
        ? 'Tiempo de espera agotado al extraer el artículo.'
        : 'No fue posible extraer el contenido completo desde la fuente.',
      paragraphs: []
    });
  } finally {
    clearTimeout(timeout);
  }
};