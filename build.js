#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// ─── Paths ─────────────────────────────────────────────────────────────────
const ROOT = __dirname;
const CSV_DIR = path.join(ROOT, 'Standard_CSV_Exams');
const SRC_DIR = path.join(ROOT, 'src');
const PUBLIC_DIR = path.join(ROOT, 'public');

// ─── Helpers ───────────────────────────────────────────────────────────────

/** Strip watermark text injected into option texts */
function stripWatermark(text) {
  if (!text) return '';
  return text
    .replace(/\s*\d+\s+Global IT Certification Hub[:\s]*/gi, ' ')
    .replace(/Visit Global IT Certification Hub:.*?(\.|\s|$)/gi, '')
    .replace(/https:\/\/t\.me\/\S*/gi, '')
    .replace(/Page \d+ I\s*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Parse resources string "📖 AWS Docs: URL | 🎓 Tutorial: URL" into array of { label, url } */
function parseResources(raw) {
  if (!raw || !raw.trim()) return [];
  return raw
    .split('|')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const urlMatch = part.match(/https?:\/\/[^\s]+/);
      const url = urlMatch ? urlMatch[0] : null;
      const label = part.replace(/https?:\/\/[^\s]+/, '').replace(/^[^\w]+/, '').replace(/:$/, '').trim();
      return url ? { label: label || 'Link', url } : null;
    })
    .filter(Boolean);
}

/** Parse one CSV file → array of question objects using Python's csv module (handles embedded quotes/newlines) */
function parseCSV(filePath) {
  // Use Python to handle the CSV parsing reliably, output JSON on stdout
  const pythonScript = `
import csv, json, sys
with open('${filePath.replace(/'/g, "'\\''")}', 'r', encoding='utf-8', newline='') as f:
    reader = csv.DictReader(f)
    rows = [row for row in reader]
print(json.dumps(rows))
`;
  const stdout = execSync('python3', {
    input: pythonScript,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const records = JSON.parse(stdout);

  return records.map((r, idx) => ({
    number: parseInt(r['question_number'], 10) || idx + 1,
    domain: (r['domain'] || '').trim(),
    question: stripWatermark(r['question_text'] || ''),
    optionA: stripWatermark(r['option_a'] || ''),
    optionB: stripWatermark(r['option_b'] || ''),
    optionC: stripWatermark(r['option_c'] || ''),
    optionD: stripWatermark(r['option_d'] || ''),
    optionE: stripWatermark(r['option_e'] || ''),
    correct: (r['correct_answer'] || '').trim().toUpperCase(),
    explanation: (r['explanation'] || '').trim(),
    resources: parseResources(r['resources'] || ''),
  }));
}

/** Zero-pad number to two digits */
function pad(n) {
  return String(n).padStart(2, '0');
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ─── Build ──────────────────────────────────────────────────────────────────

function build() {
  console.log('📦 Building AWS SAA-C03 Exam Platform...\n');

  ensureDir(PUBLIC_DIR);
  ensureDir(path.join(PUBLIC_DIR, 'minimal'));

  // Read templates
  const examTemplate = fs.readFileSync(path.join(SRC_DIR, 'exam-template.html'), 'utf8');
  const indexTemplate = fs.readFileSync(path.join(SRC_DIR, 'index-template.html'), 'utf8');

  // Copy static assets
  for (const asset of ['styles.css', 'exam.js', 'review-extensions.js']) {
    const src = path.join(SRC_DIR, asset);
    const dst = path.join(PUBLIC_DIR, asset);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dst);
      console.log(`  ✓ Copied ${asset}`);
    }
  }

  // Collect exam metadata for index page
  const examIndex = { minimal: [] };

  const types = [
    { key: 'minimal', prefix: 'SAA-C03_Minimal_Exam_' },
  ];

  for (const { key, prefix } of types) {
    for (let n = 1; n <= 16; n++) {
      const csvName = `${prefix}${pad(n)}.csv`;
      const csvPath = path.join(CSV_DIR, csvName);

      if (!fs.existsSync(csvPath)) {
        console.warn(`  ⚠ Missing: ${csvName}`);
        continue;
      }

      let questions;
      try {
        questions = parseCSV(csvPath);
      } catch (err) {
        console.error(`  ✗ Failed to parse ${csvName}: ${err.message}`);
        continue;
      }

      const meta = {
        type: key,
        number: n,
        title: `${key === 'minimal' ? 'Minimal' : 'Associate'} Exam ${pad(n)}`,
        totalQuestions: questions.length,
        href: `./${key}/exam-${pad(n)}.html`,
      };

      examIndex[key].push(meta);

      // Inject into template
      const questionsJSON = JSON.stringify(questions);
      const metaJSON = JSON.stringify(meta);

      let html = examTemplate
        .replace('%%QUESTIONS%%', questionsJSON)
        .replace('%%EXAM_META%%', metaJSON)
        .replace(/%%EXAM_TITLE%%/g, meta.title)
        .replace(/%%EXAM_TYPE%%/g, key)
        .replace(/%%EXAM_NUMBER%%/g, pad(n));

      const outPath = path.join(PUBLIC_DIR, key, `exam-${pad(n)}.html`);
      fs.writeFileSync(outPath, html, 'utf8');
      console.log(`  ✓ Generated ${key}/exam-${pad(n)}.html (${questions.length} questions)`);
    }
  }

  // Build index page
  const indexHTML = indexTemplate.replace(
    '%%EXAM_INDEX%%',
    JSON.stringify(examIndex)
  );
  fs.writeFileSync(path.join(PUBLIC_DIR, 'index.html'), indexHTML, 'utf8');
  console.log('\n  ✓ Generated index.html');

  // Summary
  const total = examIndex.minimal.length;
  console.log(`\n✅ Build complete! ${total} exam pages generated in public/\n`);
}

build();
