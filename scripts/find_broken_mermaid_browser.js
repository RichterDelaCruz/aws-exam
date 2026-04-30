#!/usr/bin/env node
/**
 * find_broken_mermaid_browser.js
 *
 * Uses a real headless Chrome + mermaid@10 (same as the exam app) to validate
 * every Mermaid diagram found in CSV explanation fields.
 *
 * Usage:
 *   node scripts/find_broken_mermaid_browser.js
 *   node scripts/find_broken_mermaid_browser.js --file SAA-C03_Minimal_Exam_02.csv
 *
 * Output: a list of broken diagrams with file, question number, diagram index, and error.
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const CSV_DIR = path.join(__dirname, '..', 'Standard_CSV_Exams');
const MERMAID_CDN    = 'https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js';

const MERMAID_RE = /```mermaid\n([\s\S]*?)```/g;

// ── Parse args ───────────────────────────────────────────────────────────────
const fileArg = (() => {
  const i = process.argv.indexOf('--file');
  return i !== -1 ? process.argv[i + 1] : null;
})();

// ── Collect CSV files ─────────────────────────────────────────────────────────
function getCsvFiles() {
  if (fileArg) return [path.join(CSV_DIR, fileArg)];
  return fs.readdirSync(CSV_DIR)
    .filter(f => f.startsWith('SAA-C03_Minimal_Exam_') && f.endsWith('.csv'))
    .sort()
    .map(f => path.join(CSV_DIR, f));
}

// ── Extract mermaid blocks ────────────────────────────────────────────────────
function extractBlocks(explanation) {
  const blocks = [];
  let m;
  MERMAID_RE.lastIndex = 0;
  while ((m = MERMAID_RE.exec(explanation)) !== null) {
    blocks.push(m[1].trim());
  }
  return blocks;
}

/**
 * Bypass csv-parse entirely: scan raw CSV text for question numbers and
 * mermaid blocks. Works even when internal quotes break CSV parsing.
 */
function extractBlocksRaw(content) {
  const results = [];
  // Match question numbers: lines like "123,SomeDomain,..."
  const qNumRe = /^(\d+),/gm;
  const blockRe = /```mermaid\n([\s\S]*?)```/g;

  // Collect all question-number positions
  const qMatches = [];
  let qm;
  while ((qm = qNumRe.exec(content)) !== null) {
    qMatches.push({ num: qm[1], pos: qm.index });
  }

  // For each mermaid block, find the question number whose position is closest before it
  let bm;
  while ((bm = blockRe.exec(content)) !== null) {
    let qNum = '?';
    for (const q of qMatches) {
      if (q.pos < bm.index) qNum = q.num;
      else break;
    }
    // Unescape CSV double-quote escaping ("" → ") so mermaid sees the real content
    const block = bm[1].trim().replace(/""/g, '"');
    results.push({ question: qNum, block });
  }
  return results;
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  let puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch (e) {
    console.error('puppeteer not found. Run: npm install puppeteer');
    process.exit(1);
  }

  console.log('Launching headless Chrome...');
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const page = await browser.newPage();

  // Load mermaid from CDN into a blank page
  await page.setContent(`<!DOCTYPE html><html><body></body></html>`);
  await page.addScriptTag({ url: MERMAID_CDN });
  await page.evaluate(() => {
    window.mermaid.initialize({ startOnLoad: false, suppressErrors: false, theme: 'default' });
  });

  const csvFiles = getCsvFiles();
  const allBroken = [];

  for (const csvPath of csvFiles) {
    if (!fs.existsSync(csvPath)) {
      console.warn(`Not found: ${csvPath}`);
      continue;
    }
    const fname = path.basename(csvPath);
    process.stdout.write(`Checking ${fname}... `);

    const content = fs.readFileSync(csvPath, 'utf8');
    const diagrams = extractBlocksRaw(content);

    const broken = [];
    for (let i = 0; i < diagrams.length; i++) {
      const { question: qNum, block } = diagrams[i];
      const result = await page.evaluate(async (diagram) => {
        try {
          const { svg } = await window.mermaid.render('test-diagram-' + Date.now(), diagram);
          return { ok: true, error: null };
        } catch (err) {
          return { ok: false, error: String(err) };
        }
      }, block);

      if (!result.ok) {
        broken.push({
          file: fname,
          question: qNum,
          diagramIndex: i + 1,
          error: result.error,
          content: block,
        });
      }
    }

    if (broken.length === 0) {
      console.log('✅ all valid');
    } else {
      console.log(`❌ ${broken.length} broken`);
    }
    allBroken.push(...broken);
  }

  await browser.close();

  if (allBroken.length === 0) {
    console.log('\n✅ No broken Mermaid diagrams found.');
    return;
  }

  console.log(`\n${'─'.repeat(60)}`);
  console.log(`BROKEN DIAGRAMS: ${allBroken.length} total\n`);
  for (const b of allBroken) {
    console.log(`File:     ${b.file}`);
    console.log(`Question: ${b.question}  (diagram #${b.diagramIndex})`);
    console.log(`Error:    ${b.error}`);
    console.log(`Content:\n\`\`\`mermaid\n${b.content}\n\`\`\``);
    console.log();
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
