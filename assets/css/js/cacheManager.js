(function (global) {
  'use strict';

  const PAGE_SIZE = 16;
  const CACHE_TTL_MS = 15 * 60 * 1000;
  const MAX_ACCUMULATE_FETCHES = 5;

  class NewsCacheManager {
    constructor(options = {}) {
      this.pageSize = options.pageSize || PAGE_SIZE;
      this.ttlMs = options.ttlMs || CACHE_TTL_MS;
      this.maxFetches = options.maxFetches || MAX_ACCUMULATE_FETCHES;
      this.memoryCache = new Map();
    }

    static truncateToWords(text = '', maxWords = 20) {
      const clean = String(text || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) return '';
      const words = clean.split(' ');
      if (words.length <= maxWords) return clean;
      return `${words.slice(0, maxWords).join(' ')}...`;
    }

    buildQueryKey(filters = {}) {
      return JSON.stringify({
        category: filters.category || 'top',
        q: String(filters.q || '').trim().toLowerCase(),
        country: filters.country || 'all',
        language: filters.language || 'all',
        image: filters.image ? '1' : '0'
      });
    }

    _readSession(key) {
      try {
        const raw = global.sessionStorage.getItem(`aurum_cache_${key}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || Date.now() - parsed.timestamp > this.ttlMs) {
          global.sessionStorage.removeItem(`aurum_cache_${key}`);
          return null;
        }
        return parsed.state;
      } catch {
        return null;
      }
    }

    _writeSession(key, state) {
      try {
        global.sessionStorage.setItem(
          `aurum_cache_${key}`,
          JSON.stringify({ timestamp: Date.now(), state })
        );
      } catch {
        // Ignorar límites de cuota de sessionStorage
      }
    }

    getState(filters) {
      const key = this.buildQueryKey(filters);
      const mem = this.memoryCache.get(key);
      if (mem && Date.now() - mem.timestamp <= this.ttlMs) {
        return mem.state;
      }
      if (mem) {
        this.memoryCache.delete(key);
      }

      const sess = this._readSession(key);
      if (sess) {
        this.memoryCache.set(key, { timestamp: Date.now(), state: sess });
        return sess;
      }

      const fresh = {
        items: [],
        seenIds: new Set(),
        nextPage: null,
        exhausted: false,
        demoMode: false,
        totalPagesKnown: 1
      };
      this.setState(filters, fresh);
      return fresh;
    }

    setState(filters, state) {
      const key = this.buildQueryKey(filters);
      const serializable = {
        items: state.items,
        seenIds: Array.from(state.seenIds || []),
        nextPage: state.nextPage || null,
        exhausted: Boolean(state.exhausted),
        demoMode: Boolean(state.demoMode),
        totalPagesKnown: Math.max(1, state.totalPagesKnown || 1)
      };

      const normalized = {
        ...serializable,
        seenIds: new Set(serializable.seenIds)
      };

      this.memoryCache.set(key, { timestamp: Date.now(), state: normalized });
      this._writeSession(key, serializable);
      return normalized;
    }

    appendArticles(state, incoming = [], nextPageToken = null, demoMode = false) {
      state.demoMode = Boolean(demoMode);
      if (!state.seenIds) state.seenIds = new Set();

      for (const article of incoming || []) {
        if (!article || typeof article !== 'object') continue;
        const idKey = String(article.article_id || article.link || article.title || '').trim();
        if (!idKey || state.seenIds.has(idKey)) continue;
        state.seenIds.add(idKey);
        state.items.push(article);
      }

      state.nextPage = nextPageToken || null;
      if (!state.nextPage || (Array.isArray(incoming) && incoming.length === 0)) {
        state.exhausted = true;
      }

      const fullPages = Math.ceil(state.items.length / this.pageSize);
      state.totalPagesKnown = Math.max(
        1,
        state.exhausted ? fullPages : fullPages + (state.items.length >= fullPages * this.pageSize ? 1 : 0)
      );
      return state;
    }

    hasEnoughForPage(state, pageNumber) {
      const requiredCount = pageNumber * this.pageSize;
      return state.items.length >= requiredCount || state.exhausted;
    }

    getPageSlice(state, pageNumber) {
      const start = (pageNumber - 1) * this.pageSize;
      const end = start + this.pageSize;
      return state.items.slice(start, end);
    }

    async loadPage({ pageNumber = 1, filters = {}, fetchBatchFn, fallbackFn }) {
      const safePage = Math.max(1, Number(pageNumber) || 1);
      const state = this.getState(filters);
      const requiredCount = safePage * this.pageSize;

      let fetchesDone = 0;
      let servedFromCache = state.items.length >= requiredCount && requiredCount > 0;
      let demoMode = state.demoMode;
      let errorMessage = '';

      while (
        state.items.length < requiredCount &&
        !state.exhausted &&
        fetchesDone < this.maxFetches
      ) {
        if (safePage > 1 && !state.nextPage && state.items.length > 0) {
          state.exhausted = true;
          break;
        }

        servedFromCache = false;
        fetchesDone += 1;

        try {
          const cursor = state.items.length === 0 ? '' : state.nextPage;
          const batch = await fetchBatchFn({ ...filters, page: cursor || '' });

          if (batch && batch.demoMode) {
            demoMode = true;
          }

          const results = (batch && batch.results) || [];
          const nextCursor = (batch && batch.nextPage) || null;
          this.appendArticles(state, results, nextCursor, demoMode);

          if (!nextCursor && results.length === 0) {
            state.exhausted = true;
            break;
          }
        } catch (err) {
          errorMessage = (err && err.message) || 'Error al cargar noticias.';
          if (typeof fallbackFn === 'function') {
            const fallbackItems = fallbackFn(filters) || [];
            demoMode = true;
            this.appendArticles(state, fallbackItems, null, true);
          }
          state.exhausted = true;
          break;
        }
      }

      if (state.items.length === 0 && typeof fallbackFn === 'function') {
        const fallbackItems = fallbackFn(filters) || [];
        demoMode = true;
        this.appendArticles(state, fallbackItems, null, true);
      }

      this.setState(filters, state);

      const slice = this.getPageSlice(state, safePage);
      const totalPages = Math.max(1, Math.ceil(state.items.length / this.pageSize));
      const clampedPage = Math.min(safePage, totalPages);
      const finalSlice = clampedPage === safePage ? slice : this.getPageSlice(state, clampedPage);

      return {
        articles: finalSlice,
        page: clampedPage,
        totalPages,
        totalAccumulated: state.items.length,
        hasNextPage: clampedPage < totalPages || (!state.exhausted && Boolean(state.nextPage)),
        hasPrevPage: clampedPage > 1,
        fromCache: servedFromCache && fetchesDone === 0,
        fetchesDone,
        demoMode,
        errorMessage
      };
    }
  }

  global.NewsCacheManager = NewsCacheManager;
  global.AURUM_PAGE_SIZE = PAGE_SIZE;
})(window);