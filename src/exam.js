/* exam.js — AWS SAA-C03 Exam Engine */
(function () {
  'use strict';

  // ── Constants ──────────────────────────────────────────────────────────────
  const PASS_THRESHOLD = 0.72; // 72% = ~47/65
  const RESUME_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

  /** Get option keys for a question — includes E if option_e exists */
  function getOptionKeys(q) {
    return q.optionE && q.optionE.trim() ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B', 'C', 'D'];
  }

  /** Whether the question expects multiple correct answers (e.g. "AE") */
  function isMultiCorrect(correct) {
    return correct && correct.length > 1;
  }

  // ── SVG Icons ──────────────────────────────────────────────────────────────
  const ICON_MOON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  const ICON_SUN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';

  // ── State ──────────────────────────────────────────────────────────────────
  let currentIndex = 0;
  let answers = {}; // { questionIndex: 'A'|'B'|'C'|'D'|'AE'|... } — sorted string of selected keys
  let pendingMultiSelections = null; // Set<string> for current multi-correct question (before confirm)
  let submitted = false;
  const examType = EXAM_META.type;
  const examNum = String(EXAM_META.number).padStart(2, '0');
  const storageKey = `exam-${examType}-${examNum}`;

  // ── DOM refs ───────────────────────────────────────────────────────────────
  const $examView = document.getElementById('examView');
  const $reviewView = document.getElementById('reviewView');
  const $questionDomain = document.getElementById('questionDomain');
  const $questionNum = document.getElementById('questionNum');
  const $questionText = document.getElementById('questionText');
  const $optionsList = document.getElementById('optionsList');
  const $feedbackPanel = document.getElementById('feedbackPanel');
  const $feedbackResult = document.getElementById('feedbackResult');
  const $feedbackExplanation = document.getElementById('feedbackExplanation');
  const $feedbackResources = document.getElementById('feedbackResources');
  const $feedbackAI = document.getElementById('feedbackAI');
  const $questionGrid = document.getElementById('questionGrid');
  const $prevBtn = document.getElementById('prevBtn');
  const $nextBtn = document.getElementById('nextBtn');
  const $submitBtn = document.getElementById('submitBtn');
  const $progressText = document.getElementById('progressText');
  const $scoreBanner = document.getElementById('scoreBanner');
  const $domainBreakdown = document.getElementById('domainBreakdown');
  const $reviewList = document.getElementById('reviewList');
  const $resumeModal = document.getElementById('resumeModal');
  const $resumeInfo = document.getElementById('resumeInfo');
  const $resumeYes = document.getElementById('resumeYes');
  const $resumeNo = document.getElementById('resumeNo');
  const $darkToggle = document.getElementById('darkToggle');

  // ── Dark mode ──────────────────────────────────────────────────────────────
  function applyDark(on) {
    document.body.classList.toggle('dark', on);
    $darkToggle.innerHTML = on ? ICON_SUN : ICON_MOON;
    $darkToggle.setAttribute('aria-label', on ? 'Switch to light mode' : 'Switch to dark mode');
    localStorage.setItem('darkMode', on ? '1' : '0');
    // Keep mermaid theme in sync for subsequently-rendered diagrams
    if (window.mermaid) {
      window.mermaid.initialize({ startOnLoad: false, suppressErrors: true, theme: on ? 'dark' : 'default' });
    }
  }
  applyDark(localStorage.getItem('darkMode') === '1');
  $darkToggle.addEventListener('click', () => applyDark(!document.body.classList.contains('dark')));

  // ── Configure marked.js link renderer ─────────────────────────────────────
  if (window.marked) {
    try {
      window.marked.use({
        renderer: {
          link({ href, title, text }) {
            const titleAttr = title ? ` title="${escapeHTML(title)}"` : '';
            return `<a href="${href}"${titleAttr} target="_blank" rel="noopener noreferrer">${text}</a>`;
          }
        }
      });
    } catch (_) {} // graceful fallback for older marked.js versions
  }

  // ── Persist / Restore ──────────────────────────────────────────────────────
  function saveProgress() {
    try {
      const data = { currentIndex, answers, submitted, savedAt: Date.now() };
      if (submitted) {
        let correct = 0;
        QUESTIONS.forEach((q, i) => { if (answers[i] === q.correct) correct++; });
        data.scorePercent = Math.round((correct / QUESTIONS.length) * 100);
      }
      localStorage.setItem(storageKey, JSON.stringify(data));
    } catch (_) {}
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data.savedAt) return null;
      if (Date.now() - data.savedAt > RESUME_TTL_MS) {
        localStorage.removeItem(storageKey);
        return null;
      }
      return data;
    } catch (_) { return null; }
  }

  // ── Toast ──────────────────────────────────────────────────────────────────
  function showToast(msg, duration = 3000) {
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => {
      el.classList.add('toast-hidden');
      setTimeout(() => el.remove(), 400);
    }, duration);
  }

  // ── Sidebar grid ───────────────────────────────────────────────────────────
  function buildSidebar() {
    $questionGrid.innerHTML = '';
    QUESTIONS.forEach((_, i) => {
      const dot = document.createElement('button');
      dot.className = 'q-dot';
      dot.textContent = i + 1;
      dot.setAttribute('aria-label', `Question ${i + 1}`);
      dot.addEventListener('click', () => { currentIndex = i; renderQuestion(); });
      $questionGrid.appendChild(dot);
    });
  }

  function updateSidebar() {
    const dots = $questionGrid.querySelectorAll('.q-dot');
    dots.forEach((dot, i) => {
      dot.className = 'q-dot';
      if (i === currentIndex) dot.classList.add('current');
      if (answers[i]) {
        const q = QUESTIONS[i];
        if (answers[i] === q.correct) dot.classList.add('correct');
        else dot.classList.add('incorrect');
      }
    });
    // Scroll active dot into view
    const activeDot = dots[currentIndex];
    if (activeDot) activeDot.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ── Progress ───────────────────────────────────────────────────────────────
  function updateProgress() {
    const count = Object.keys(answers).length;
    $progressText.textContent = `${count} / ${QUESTIONS.length}`;
  }

  // ── Render question ────────────────────────────────────────────────────────
  function renderQuestion() {
    const q = QUESTIONS[currentIndex];

    $questionDomain.textContent = q.domain;
    $questionNum.textContent = `Question ${currentIndex + 1} of ${QUESTIONS.length}`;
    if (window.DOMPurify) {
      $questionText.innerHTML = window.DOMPurify.sanitize(q.question, { ADD_ATTR: ['class'] });
      prettyPrintCodeBlocks($questionText);
    } else {
      $questionText.textContent = q.question;
    }

    // Build options
    $optionsList.innerHTML = '';
    const keys = getOptionKeys(q);
    const opts = keys
      .map(k => ({ key: k, text: q['option' + k] }))
      .filter(o => o.text && o.text.trim());

    const isMulti = isMultiCorrect(q.correct);
    const selected = answers[currentIndex] || null;

    // If this is a multi-correct question and not yet answered, init pending selections
    if (isMulti && !selected) {
      if (!pendingMultiSelections || currentIndex !== pendingMultiSelections._qIndex) {
        pendingMultiSelections = new Set();
        pendingMultiSelections._qIndex = currentIndex;
      }
    } else {
      pendingMultiSelections = null;
    }

    opts.forEach(({ key, text }) => {
      const btn = document.createElement('button');
      btn.className = 'option-btn';
      btn.dataset.key = key;

      if (selected) {
        btn.disabled = true;
        if (isMulti) {
          // For multi-correct: highlight all correct answers green, wrong selections red
          if (q.correct.includes(key)) btn.classList.add('correct');
          else if (selected.includes(key)) btn.classList.add('incorrect');
        } else {
          if (key === q.correct) btn.classList.add('correct');
          else if (key === selected) btn.classList.add('incorrect');
        }
      } else if (isMulti && pendingMultiSelections && pendingMultiSelections.has(key)) {
        btn.classList.add('selected');
      }

      btn.innerHTML = `<span class="option-label">${key}</span><span>${escapeHTML(text)}</span>`;

      if (!selected) {
        if (isMulti) {
          btn.addEventListener('click', () => toggleMultiSelection(key));
        } else {
          btn.addEventListener('click', () => handleAnswer(key));
        }
      }

      $optionsList.appendChild(btn);
    });

    // For multi-correct unanswered: add confirm button
    if (isMulti && !selected) {
      const confirmBtn = document.createElement('button');
      confirmBtn.className = 'btn btn-primary confirm-multi-btn';
      confirmBtn.textContent = 'Confirm Selection';
      confirmBtn.addEventListener('click', confirmMultiSelection);
      $optionsList.appendChild(confirmBtn);
    }

    // Feedback panel
    if (selected) {
      showFeedback(q, selected);
    } else {
      $feedbackPanel.classList.add('hidden');
      $feedbackAI.innerHTML = '';
    }

    // Nav buttons
    $prevBtn.disabled = currentIndex === 0;
    $nextBtn.disabled = currentIndex === QUESTIONS.length - 1;
    $nextBtn.textContent = currentIndex === QUESTIONS.length - 1 ? 'Last Question' : 'Next →';

    updateSidebar();
    updateProgress();

    // Scroll main to top
    document.getElementById('examMain').scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ── Multi-selection helpers ────────────────────────────────────────────────
  function toggleMultiSelection(key) {
    if (!pendingMultiSelections) return;
    if (pendingMultiSelections.has(key)) {
      pendingMultiSelections.delete(key);
    } else {
      pendingMultiSelections.add(key);
    }
    renderQuestion();
  }

  function confirmMultiSelection() {
    if (!pendingMultiSelections || pendingMultiSelections.size === 0) {
      showToast('Please select at least one option.');
      return;
    }
    const sorted = Array.from(pendingMultiSelections).sort().join('');
    handleAnswer(sorted);
  }

  // ── Answer handling ────────────────────────────────────────────────────────
  function handleAnswer(key) {
    if (answers[currentIndex]) return; // already answered
    answers[currentIndex] = key;
    saveProgress();
    renderQuestion();

    // Dispatch event for review-extensions.js
    document.dispatchEvent(new CustomEvent('questionAnswered', {
      detail: { questionIndex: currentIndex, question: QUESTIONS[currentIndex], selected: key }
    }));
  }

  // ── Feedback panel ─────────────────────────────────────────────────────────
  function showFeedback(q, selected) {
    $feedbackPanel.classList.remove('hidden', 'panel-correct', 'panel-incorrect');

    const isMulti = isMultiCorrect(q.correct);
    const isCorrect = isMulti
      ? (selected === q.correct)
      : (selected === q.correct);

    $feedbackPanel.classList.add(isCorrect ? 'panel-correct' : 'panel-incorrect');
    $feedbackResult.className = `feedback-result ${isCorrect ? 'correct-result' : 'incorrect-result'}`;

    // Format correct answer display
    const formatAnswer = (str) => {
      if (isMultiCorrect(str)) {
        return str.split('').map(k => {
          const text = q['option' + k] || '';
          return text ? `<strong>${k}</strong>: ${escapeHTML(text)}` : `<strong>${k}</strong>`;
        }).join('<br>');
      }
      return `<strong>${escapeHTML(str)}</strong>`;
    };

    $feedbackResult.innerHTML = isCorrect
      ? `<span class="result-indicator result-correct">Correct</span>`
      : `<span class="result-indicator result-incorrect">Incorrect</span>`;
    $feedbackResult.innerHTML += `<div class="feedback-answer-detail">The correct answer${isMulti ? 's are' : ' is'}:<br>${formatAnswer(q.correct)}</div>`;

    // Explanation (Minimal exams only) — rendered as markdown + Mermaid
    renderExplanation($feedbackExplanation, q.explanation || '', `Q${q.number} (${examType} ${examNum})`);

    // Resources
    $feedbackResources.innerHTML = '';
    if (q.resources && q.resources.length) {
      q.resources.forEach(({ label, url }) => {
        const a = document.createElement('a');
        a.className = 'resource-link';
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = `↗ ${label}`;
        $feedbackResources.appendChild(a);
      });
    }
  }

  // ── Navigation ─────────────────────────────────────────────────────────────
  $prevBtn.addEventListener('click', () => {
    if (currentIndex > 0) { currentIndex--; renderQuestion(); }
  });

  $nextBtn.addEventListener('click', () => {
    if (currentIndex < QUESTIONS.length - 1) { currentIndex++; renderQuestion(); }
  });

  document.addEventListener('keydown', e => {
    if (submitted) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft' && currentIndex > 0) { currentIndex--; renderQuestion(); }
    if (e.key === 'ArrowRight' && currentIndex < QUESTIONS.length - 1) { currentIndex++; renderQuestion(); }
  });

  // ── Submit ─────────────────────────────────────────────────────────────────
  $submitBtn.addEventListener('click', () => {
    const unanswered = QUESTIONS.length - Object.keys(answers).length;
    if (unanswered > 0) {
      const go = confirm(`You have ${unanswered} unanswered question${unanswered > 1 ? 's' : ''}. Submit anyway?`);
      if (!go) return;
    }
    submitted = true;
    saveProgress();
    renderReview();
  });

  // ── Review mode ────────────────────────────────────────────────────────────
  function renderReview() {
    $examView.classList.add('hidden');
    $reviewView.classList.remove('hidden');
    $submitBtn.textContent = 'Submitted';
    $submitBtn.disabled = true;

    // Score
    let correct = 0;
    QUESTIONS.forEach((q, i) => {
      if (answers[i] === q.correct) correct++;
    });
    const pct = correct / QUESTIONS.length;
    const pass = pct >= PASS_THRESHOLD;
    const pctDisplay = Math.round(pct * 100);

    $scoreBanner.innerHTML = `
      <div class="score-number ${pass ? 'pass' : 'fail'}">${pctDisplay}%</div>
      <div class="score-label ${pass ? 'pass' : 'fail'}">${pass ? 'PASS' : 'FAIL'}</div>
      <div class="score-details">${correct} correct out of ${QUESTIONS.length} &nbsp;&middot;&nbsp; Passing score: ${Math.round(PASS_THRESHOLD * 100)}%</div>
    `;

    // Domain breakdown
    const domains = {};
    QUESTIONS.forEach((q, i) => {
      const d = q.domain || 'General';
      if (!domains[d]) domains[d] = { correct: 0, total: 0 };
      domains[d].total++;
      if (answers[i] === q.correct) domains[d].correct++;
    });

    let tableRows = '';
    Object.entries(domains).forEach(([domain, { correct: c, total: t }]) => {
      const p = Math.round((c / t) * 100);
      const passing = p >= PASS_THRESHOLD * 100;
      tableRows += `<tr>
        <td>${escapeHTML(domain)}</td>
        <td>${c}/${t}</td>
        <td class="domain-pct ${passing ? 'pass' : 'fail'}">${p}%</td>
      </tr>`;
    });

    $domainBreakdown.innerHTML = `
      <h3>Domain Breakdown</h3>
      <table class="domain-table">
        <thead><tr><th>Domain</th><th>Score</th><th>Pct</th></tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
    `;

    // Question cards
    $reviewList.innerHTML = '';
    QUESTIONS.forEach((q, i) => {
      const userAnswer = answers[i];
      const isCorrect = userAnswer === q.correct;
      const isSkipped = !userAnswer;
      const status = isSkipped ? 'skipped' : isCorrect ? 'correct' : 'incorrect';
      const statusText = isSkipped ? 'Skipped' : isCorrect ? 'Correct' : 'Incorrect';

      const card = document.createElement('div');
      card.className = `review-card review-${status}`;
      card.dataset.questionIndex = i;

      const optLabel = (keys) => {
        const map = { A: q.optionA, B: q.optionB, C: q.optionC, D: q.optionD, E: q.optionE };
        if (keys.length > 1) {
          return keys.split('').map(k => map[k] ? `${k}: ${map[k]}` : k).join('  |  ');
        }
        return map[keys] ? `${keys}: ${map[keys]}` : keys;
      };

      card.innerHTML = `
        <div class="review-card-header">
          <span class="review-status-badge review-status-${status}">${statusText}</span>
          <span>Question ${i + 1}</span>
          <span class="review-domain">${escapeHTML(q.domain || '')}</span>
        </div>
        <p class="review-question">${window.DOMPurify ? window.DOMPurify.sanitize(q.question, { ADD_ATTR: ['class'] }) : escapeHTML(q.question)}</p>
        <div class="review-answers">
          <div class="review-answer-row">
            <span class="review-answer-label">Your answer:</span>
            <span class="your-answer ${isSkipped ? '' : isCorrect ? 'correct-answer' : 'wrong-answer'}">
              ${userAnswer ? escapeHTML(optLabel(userAnswer)) : 'Not answered'}
            </span>
          </div>
          ${!isCorrect ? `<div class="review-answer-row">
            <span class="review-answer-label">Correct answer:</span>
            <span class="correct-answer-text">${escapeHTML(optLabel(q.correct))}</span>
          </div>` : ''}
        </div>
        ${q.explanation ? '<div class="review-explanation prose"></div>' : ''}
        <div class="review-ai" data-question-index="${i}"></div>
      `;

      const reviewQuestion = card.querySelector('.review-question');
      if (reviewQuestion) prettyPrintCodeBlocks(reviewQuestion);

      if (q.explanation) {
        renderExplanation(card.querySelector('.review-explanation'), q.explanation, `Q${q.number} (${examType} ${examNum})`);
      }

      $reviewList.appendChild(card);
    });

    // Dispatch event for review-extensions.js (lazy-load AI features)
    document.dispatchEvent(new CustomEvent('reviewRendered', {
      detail: { questions: QUESTIONS, answers }
    }));

    // Scroll to top
    document.getElementById('examMain').scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ── Resume prompt ──────────────────────────────────────────────────────────
  function init() {
    buildSidebar();

    const saved = loadSaved();
    if (saved && (Object.keys(saved.answers || {}).length > 0 || saved.submitted)) {
      const answeredCount = Object.keys(saved.answers || {}).length;
      const age = Math.round((Date.now() - saved.savedAt) / 60000);
      $resumeInfo.textContent = `You answered ${answeredCount} of ${QUESTIONS.length} questions ${age} minute${age !== 1 ? 's' : ''} ago.`;
      $resumeModal.classList.remove('hidden');

      $resumeYes.addEventListener('click', () => {
        answers = saved.answers || {};
        currentIndex = saved.currentIndex || 0;
        submitted = saved.submitted || false;
        $resumeModal.classList.add('hidden');
        if (submitted) {
          renderReview();
        } else {
          renderQuestion();
        }
      });

      $resumeNo.addEventListener('click', () => {
        localStorage.removeItem(storageKey);
        $resumeModal.classList.add('hidden');
        renderQuestion();
      });
    } else {
      renderQuestion();
    }
  }

  // ── Pretty-print JSON inside <pre><code> blocks ────────────────────────────
  function prettyPrintCodeBlocks(container) {
    container.querySelectorAll('pre code').forEach(codeEl => {
      const raw = codeEl.textContent.trim();
      if (!raw.startsWith('{') && !raw.startsWith('[')) return;
      try {
        const parsed = JSON.parse(raw);
        codeEl.textContent = JSON.stringify(parsed, null, 2);
      } catch (_) {}
    });
  }

  // ── Explanation renderer (markdown + Mermaid) ───────────────────────────────
  function renderExplanation(container, rawText, label) {
    if (!rawText) { container.innerHTML = ''; return; }

    // Convert section 6 "Learning Resources" backtick queries into clickable Google search links
    const processedText = rawText.replace(
      /(###\s*6\.\s[\s\S]*?)(?=###\s*\d|$)/,
      (section) => section.replace(/^- `([^`\n]+)`$/mg,
        (_, q) => `- [${q}](https://www.google.com/search?q=${encodeURIComponent(q)})`
      )
    );

    // Parse markdown → HTML and sanitize (DOMPurify prevents XSS from LLM output)
    const dirty = (window.marked && window.DOMPurify)
      ? window.marked.parse(processedText)
      : `<p>${escapeHTML(processedText)}</p>`; // graceful fallback if CDNs fail
    const clean = window.DOMPurify
      ? window.DOMPurify.sanitize(dirty, { ADD_ATTR: ['target', 'rel'] })
      : dirty;
    container.innerHTML = clean;

    // Wrap tables for horizontal drag-scroll on mobile (no visible scrollbar)
    container.querySelectorAll('table').forEach(table => {
      if (table.parentElement.classList.contains('table-scroll-wrapper')) return;
      const wrapper = document.createElement('div');
      wrapper.className = 'table-scroll-wrapper';
      table.parentNode.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    });

    // Convert marked.js output (<pre><code class="language-mermaid">) into .mermaid divs
    container.querySelectorAll('pre code.language-mermaid').forEach(codeEl => {
      const div = document.createElement('div');
      div.className = 'mermaid';
      div.textContent = codeEl.textContent;
      codeEl.parentElement.replaceWith(div);
    });

    // Render Mermaid diagrams; on failure replace with a readable fallback pre block
    if (window.mermaid) {
      const nodes = Array.from(container.querySelectorAll('.mermaid'));
      if (nodes.length) {
        nodes.forEach((el, i) => {
          window.mermaid.run({ nodes: [el] }).catch(err => {
            if (!el.querySelector('svg')) {
              const diagramNum = i + 1;
              console.warn(
                `[Mermaid] Failed to render diagram #${diagramNum}` +
                (label ? ` — ${label}` : '') +
                '\nError:', err,
                '\nContent:', el.textContent.trim()
              );
              const pre = document.createElement('pre');
              pre.className = 'mermaid-fallback';
              pre.textContent = el.textContent;
              el.replaceWith(pre);
            }
          });
        });
      }
    }
  }

  // ── Utility ────────────────────────────────────────────────────────────────
  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Expose for review-extensions.js
  window.examEngine = {
    getQuestion: (i) => QUESTIONS[i],
    getAnswers: () => answers,
    getCurrentIndex: () => currentIndex,
    isSubmitted: () => submitted,
    showToast,
    escapeHTML,
  };

  init();
})();
