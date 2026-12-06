document.addEventListener("DOMContentLoaded", () => {
  const state = {
    category: "top",
    lang: "es",
    query: "",
    articles: [],
    currentArticle: null
  };

  const CATEGORY_NAMES = {
    top: "Portada Internacional",
    world: "Mundo",
    business: "Negocios y Economía",
    technology: "Tecnología",
    science: "Ciencia",
    health: "Salud",
    sports: "Deportes",
    entertainment: "Cultura y Entretenimiento"
  };

  const heroSection = document.getElementById("hero-section");
  const newsGrid = document.getElementById("news-grid");
  const sectionTitle = document.getElementById("section-title");
  const newsCounter = document.getElementById("news-counter");
  const statusBanner = document.getElementById("status-banner");
  const liveDate = document.getElementById("live-date");
  const searchForm = document.getElementById("search-form");
  const searchInput = document.getElementById("search-input");

  // Modal
  const modal = document.getElementById("article-modal");
  const modalBackdrop = document.getElementById("modal-backdrop");
  const closeModalBtn = document.getElementById("close-modal-btn");
  const modalCategory = document.getElementById("modal-category");
  const modalTitle = document.getElementById("modal-title");
  const modalMeta = document.getElementById("modal-meta");
  const modalImage = document.getElementById("modal-image");
  const modalText = document.getElementById("modal-text");
  const ttsBtn = document.getElementById("tts-btn");
  const webviewBtn = document.getElementById("webview-btn");
  const readerView = document.getElementById("modal-reader-view");
  const webviewContainer = document.getElementById("modal-webview-container");
  const modalIframe = document.getElementById("modal-iframe");

  if (liveDate) {
    liveDate.textContent = new Date().toLocaleDateString("es-ES", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric"
    }).toUpperCase();
  }

  function showStatus(msg, isWarning = false) {
    if (!statusBanner) return;
    if (!msg) {
      statusBanner.classList.add("hidden");
      return;
    }
    statusBanner.textContent = msg;
    statusBanner.classList.remove("hidden");
    statusBanner.style.borderLeftColor = isWarning ? "#B22222" : "#C5A059";
  }

  function getFallbackArticles(category, query) {
    const all = Array.isArray(window.MOCK_NEWS) ? window.MOCK_NEWS : [];
    let filtered = all;

    if (query && query.trim() !== "") {
      const q = query.toLowerCase();
      filtered = all.filter(
        (item) =>
          (item.title && item.title.toLowerCase().includes(q)) ||
          (item.description && item.description.toLowerCase().includes(q))
      );
    } else if (category && category !== "top") {
      filtered = all.filter(
        (item) => Array.isArray(item.category) && item.category.includes(category)
      );
    }

    return filtered.length > 0 ? filtered : all;
  }

  async function loadNews() {
    if (sectionTitle) {
      sectionTitle.textContent = state.query
        ? `Resultados para: "${state.query}"`
        : CATEGORY_NAMES[state.category] || "Últimas Noticias";
    }

    if (newsGrid) {
      newsGrid.innerHTML = `<p style="grid-column:1/-1;padding:2rem;text-align:center;">Cargando noticias de ${CATEGORY_NAMES[state.category] || "Portada"}...</p>`;
    }

    const params = new URLSearchParams({
      category: state.category,
      language: state.lang
    });
    if (state.query) params.set("q", state.query);

    try {
      const res = await fetch(`/api/news?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const results = Array.isArray(data.results) ? data.results : [];

      if (results.length > 0) {
        state.articles = results;
        showStatus("");
      } else {
        state.articles = getFallbackArticles(state.category, state.query);
        showStatus("Mostrando edición editorial curada por Jashiel Jiménez.", false);
      }
    } catch (err) {
      state.articles = getFallbackArticles(state.category, state.query);
      showStatus("Modo edición local activo (Jashiel Jiménez).", false);
    }

    renderArticles(state.articles);
  }

  function renderArticles(articles) {
    if (!heroSection || !newsGrid) return;

    if (!articles || articles.length === 0) {
      heroSection.innerHTML = "";
      newsGrid.innerHTML = `<p style="grid-column:1/-1;padding:2rem;">No se encontraron artículos en esta sección.</p>`;
      if (newsCounter) newsCounter.textContent = "0 artículos";
      return;
    }

    if (newsCounter) {
      newsCounter.textContent = `${articles.length} artículos disponibles`;
    }

    const [lead, ...rest] = articles;
    const leadImg = lead.image_url || "/assets/fallback-news.svg";

    heroSection.innerHTML = `
      <article class="hero-card" data-index="0" style="cursor:pointer;">
        <div class="hero-media">
          <img src="${leadImg}" alt="${escapeHtml(lead.title)}" onerror="this.src='/assets/fallback-news.svg'" />
        </div>
        <div class="hero-content">
          <span class="badge-gold">${escapeHtml((lead.category && lead.category[0]) || state.category)}</span>
          <h1 class="hero-title">${escapeHtml(lead.title)}</h1>
          <p class="hero-desc">${escapeHtml(lead.description || "")}</p>
          <div class="card-meta">
            <span>${escapeHtml(lead.source_id || "AURUM NEWS")}</span> • 
            <span>${formatDate(lead.pubDate)}</span>
          </div>
        </div>
      </article>
    `;

    const gridItems = rest.length > 0 ? rest : articles;
    newsGrid.innerHTML = gridItems
      .map((item, idx) => {
        const realIndex = rest.length > 0 ? idx + 1 : idx;
        const img = item.image_url || "/assets/fallback-news.svg";
        return `
          <article class="news-card" data-index="${realIndex}" style="cursor:pointer;">
            <div class="card-media">
              <img src="${img}" alt="${escapeHtml(item.title)}" onerror="this.src='/assets/fallback-news.svg'" />
            </div>
            <div class="card-body">
              <span class="badge-gold">${escapeHtml((item.category && item.category[0]) || state.category)}</span>
              <h3 class="card-title">${escapeHtml(item.title)}</h3>
              <p class="card-desc">${escapeHtml(item.description || "")}</p>
              <div class="card-meta">
                <span>${escapeHtml(item.source_id || "AURUM NEWS")}</span> • 
                <span>${formatDate(item.pubDate)}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    document.querySelectorAll("[data-index]").forEach((card) => {
      card.addEventListener("click", () => {
        const idx = Number(card.getAttribute("data-index"));
        if (state.articles[idx]) openModal(state.articles[idx]);
      });
    });
  }

  function openModal(article) {
    state.currentArticle = article;
    if (!modal) return;

    window.speechSynthesis.cancel();
    readerView.classList.remove("hidden");
    webviewContainer.classList.add("hidden");

    modalCategory.textContent = (article.category && article.category[0] ? article.category[0] : state.category).toUpperCase();
    modalTitle.textContent = article.title || "";
    modalMeta.textContent = `${article.source_id || "AURUM NEWS"} • ${formatDate(article.pubDate)} • Edición Jashiel Jiménez`;
    modalImage.src = article.image_url || "/assets/fallback-news.svg";
    modalImage.onerror = () => { modalImage.src = "/assets/fallback-news.svg"; };
    modalText.innerHTML = `<p>${escapeHtml(article.content || article.description || "Contenido editorial completo.")}</p>`;

    modal.classList.remove("hidden");
  }

  function closeModal() {
    window.speechSynthesis.cancel();
    if (modalIframe) modalIframe.src = "about:blank";
    if (modal) modal.classList.add("hidden");
  }

  // Botones de Categorías (Negocios, Tecnología, Mundo, etc.)
  document.querySelectorAll(".cat-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".cat-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.category = btn.getAttribute("data-category") || "top";
      state.query = "";
      if (searchInput) searchInput.value = "";
      loadNews();
    });
  });

  // Botones de Idioma
  document.querySelectorAll(".lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".lang-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.lang = btn.getAttribute("data-lang") || "es";
      loadNews();
    });
  });

  // Buscador
  if (searchForm) {
    searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      state.query = searchInput ? searchInput.value.trim() : "";
      loadNews();
    });
  }

  if (closeModalBtn) closeModalBtn.addEventListener("click", closeModal);
  if (modalBackdrop) modalBackdrop.addEventListener("click", closeModal);

  if (ttsBtn) {
    ttsBtn.addEventListener("click", () => {
      if (!state.currentArticle) return;
      window.speechSynthesis.cancel();
      const text = `${state.currentArticle.title}. ${state.currentArticle.content || state.currentArticle.description || ""}`;
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = state.lang === "en" ? "en-US" : state.lang === "fr" ? "fr-FR" : "es-ES";
      window.speechSynthesis.speak(utter);
    });
  }

  if (webviewBtn) {
    webviewBtn.addEventListener("click", () => {
      if (!state.currentArticle || !state.currentArticle.link) return;
      const showingWeb = !webviewContainer.classList.contains("hidden");
      if (showingWeb) {
        webviewContainer.classList.add("hidden");
        readerView.classList.remove("hidden");
      } else {
        modalIframe.src = state.currentArticle.link;
        readerView.classList.add("hidden");
        webviewContainer.classList.remove("hidden");
      }
    });
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatDate(dateStr) {
    if (!dateStr) return "Hoy";
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" });
  }

  loadNews();
});