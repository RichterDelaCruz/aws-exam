/* review-extensions.js — DeepSeek + Google Search integration */
(function () {
  'use strict';

  const DEEPSEEK_CHAT_URL = 'https://chat.deepseek.com/';
  const SEARCH_FUNCTION_URL = '/.netlify/functions/deepseek-search';

  // ── DeepSeek Tutor Prompt Template ────────────────────────────────────────
  function buildTutorPrompt(questionText) {
    return `### Role:
You are an AWS Solutions Architect Tutor specializing in the SAA-C03 exam.

### Task:
Deconstruct the following exam question to help me understand the architectural principles behind it.

### Question:
${questionText}

### Requirements:
1. **Keyword Analysis**: List the specific phrases that act as 'technical triggers'.
2. **The "Why" of Technology**: Explain the core AWS services involved and why they are the standard choice.
3. **Distractor Breakdown**: For the incorrect options, explain why they are "traps".
4. **Visual Mapping**: Create two Mermaid diagrams using these strict rules:
   - Use \`flowchart TD\` only.
   - Node labels: Use only square brackets [Label]. No HTML, no <br>, no parentheses () inside labels. No special characters & < > " # { } |.
   - Arrows: Use only --> or -.->.  Arrow text in -->|text|. No parentheses or colons in arrow text.
   - Never use \`Note over\`. Use a separate node instead.
   - Never create an arrow from a node back to itself.
   - Use \`style\` only with these values: fill:#ff9999, fill:#90EE90, fill:#ADD8E6, fill:#FFD700. No other fills. No other style properties.
   - Maximum 8 nodes per diagram.
   - Diagram A: Failure State. Diagram B: Target Architecture.
5. **Architect's Rule of Thumb**: Provide a 1-sentence "If you see X, the answer is usually Y" tip.`;
  }

  // ── Inject DeepSeek button into feedback panel ────────────────────────────
  function injectDeepSeekButton(question) {
    const $feedbackAI = document.getElementById('feedbackAI');
    if (!$feedbackAI) return;

    // Clear previous
    $feedbackAI.innerHTML = '';

    const btn = document.createElement('button');
    btn.className = 'deepseek-btn';
    btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg> Analyze with DeepSeek';
    btn.title = 'Copy AI tutor prompt and open DeepSeek';

    btn.addEventListener('click', () => {
      const prompt = buildTutorPrompt(question.question);
      navigator.clipboard.writeText(prompt).then(() => {
        window.open(DEEPSEEK_CHAT_URL, '_blank', 'noopener,noreferrer');
        if (window.examEngine) window.examEngine.showToast('Prompt copied! Paste it (Ctrl+V / ⌘+V) when DeepSeek opens.');
      }).catch(() => {
        // Fallback: open DeepSeek anyway, show a note
        window.open(DEEPSEEK_CHAT_URL, '_blank', 'noopener,noreferrer');
        if (window.examEngine) window.examEngine.showToast('Could not access clipboard. Please copy the prompt manually.');
      });
    });

    $feedbackAI.appendChild(btn);

    // Also inject search queries for current question
    injectSearchLinks($feedbackAI, question);
  }

  // ── Fetch and render Google search links ──────────────────────────────────
  async function fetchSearchQueries(questionText) {
    const resp = await fetch(SEARCH_FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: questionText }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return Array.isArray(data.queries) ? data.queries : [];
  }

  function renderSearchLinks(container, queries) {
    container.innerHTML = '';
    if (!queries.length) return;

    const label = document.createElement('div');
    label.className = 'search-queries-label';
    label.textContent = 'Search on Google';
    container.appendChild(label);

    const linkRow = document.createElement('div');
    linkRow.className = 'search-links';

    queries.forEach(q => {
      const a = document.createElement('a');
      a.className = 'search-link';
      a.href = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.innerHTML = `↗ ${escapeHTML(q)}`;
      linkRow.appendChild(a);
    });

    container.appendChild(linkRow);
  }

  function injectSearchLinks(parentEl, question) {
    const searchSection = document.createElement('div');
    searchSection.className = 'search-queries-section';

    const loading = document.createElement('div');
    loading.className = 'search-queries-loading';
    loading.textContent = 'Loading Google search suggestions…';
    searchSection.appendChild(loading);
    parentEl.appendChild(searchSection);

    fetchSearchQueries(question.question)
      .then(queries => renderSearchLinks(searchSection, queries))
      .catch(() => {
        searchSection.innerHTML = '';
      });
  }

  // ── Review mode: lazy-load AI per card ───────────────────────────────────
  function setupReviewLazyLoad(questions) {
    const cards = document.querySelectorAll('.review-card');
    if (!cards.length) return;

    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const card = entry.target;
        const idx = parseInt(card.dataset.questionIndex, 10);
        const aiContainer = card.querySelector('.review-ai');
        if (!aiContainer || aiContainer.dataset.loaded) return;

        aiContainer.dataset.loaded = 'true';
        observer.unobserve(card);

        const question = questions[idx];

        // DeepSeek button
        const btn = document.createElement('button');
        btn.className = 'deepseek-btn';
        btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg> Analyze with DeepSeek';
        btn.addEventListener('click', () => {
          const prompt = buildTutorPrompt(question.question);
          navigator.clipboard.writeText(prompt).then(() => {
            window.open(DEEPSEEK_CHAT_URL, '_blank', 'noopener,noreferrer');
            if (window.examEngine) window.examEngine.showToast('Prompt copied! Paste it when DeepSeek opens.');
          }).catch(() => {
            window.open(DEEPSEEK_CHAT_URL, '_blank', 'noopener,noreferrer');
          });
        });
        aiContainer.appendChild(btn);

        // Search links (lazy)
        const searchSection = document.createElement('div');
        searchSection.className = 'search-queries-section';
        aiContainer.appendChild(searchSection);

        fetchSearchQueries(question.question)
          .then(queries => renderSearchLinks(searchSection, queries))
          .catch(() => {});
      });
    }, { rootMargin: '200px' });

    cards.forEach(card => observer.observe(card));
  }

  // ── Event listeners ───────────────────────────────────────────────────────
  // Live exam: answer given
  document.addEventListener('questionAnswered', (e) => {
    injectDeepSeekButton(e.detail.question);
  });

  // Review mode rendered
  document.addEventListener('reviewRendered', (e) => {
    setupReviewLazyLoad(e.detail.questions);
  });

  // ── Utility ───────────────────────────────────────────────────────────────
  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
})();
