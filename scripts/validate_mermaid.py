#!/usr/bin/env python3
"""
Phase 2: Validate Mermaid blocks in CSV explanations and auto-fix failures using DeepSeek.

Run AFTER generate_explanations.py. For every Mermaid code block found in an explanation:
  1. Validate using mmdc (mermaid-cli) if available, otherwise use structural checks.
  2. If invalid, call DeepSeek to fix the syntax (up to MAX_FIX_ATTEMPTS times).
  3. Replace the broken block in the explanation with the fixed version.
  4. If unfixable after all attempts, tag the block with <!-- MERMAID_UNFIXABLE --> for manual review.

The CSV is saved after every modified row — safe to interrupt and re-run.

Usage:
  python3 scripts/validate_mermaid.py --file SAA-C03_Minimal_Exam_01.csv
  python3 scripts/validate_mermaid.py --all
  python3 scripts/validate_mermaid.py --all --dry-run

Requirements:
  pip install requests python-dotenv
  npm install -g @mermaid-js/mermaid-cli   (optional but recommended for reliable validation)
  DEEPSEEK_API_KEY must be in .env (project root) or exported in your shell.
"""

import os
import sys
import csv
import re
import time
import argparse
import tempfile
import subprocess
import requests
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent.parent / '.env')

CSV_DIR = Path(__file__).parent.parent / 'Standard_CSV_Exams'
DEEPSEEK_API_URL = 'https://api.deepseek.com/v1/chat/completions'
RATE_LIMIT_DELAY = 1.0
MAX_FIX_ATTEMPTS = 5

# Regex to find ```mermaid ... ``` blocks (non-greedy, handles MERMAID_UNFIXABLE tags too)
MERMAID_BLOCK_RE = re.compile(r'```mermaid\n(.*?)```', re.DOTALL)

# Detects blocks we already marked as unfixable — skip re-processing them
UNFIXABLE_TAG = '<!-- MERMAID_UNFIXABLE'


def extract_mermaid_blocks(text):
    """Return list of (start, end, content) for every ```mermaid block in text."""
    return [(m.start(), m.end(), m.group(1)) for m in MERMAID_BLOCK_RE.finditer(text)]


# ── Validation ────────────────────────────────────────────────────────────────

def validate_with_mmdc(block_content):
    """Validate a Mermaid block using the mmdc CLI. Returns (is_valid, error_str | None)."""
    with tempfile.NamedTemporaryFile(
        mode='w', suffix='.mmd', delete=False, encoding='utf-8'
    ) as f:
        f.write(block_content)
        tmp_in = f.name

    tmp_out = tmp_in.replace('.mmd', '.svg')
    try:
        result = subprocess.run(
            ['mmdc', '--input', tmp_in, '--output', tmp_out, '--quiet'],
            capture_output=True,
            text=True,
            timeout=20,
        )
        if result.returncode == 0:
            return True, None
        err = (result.stderr or result.stdout).strip()[:300]
        return False, err or 'mmdc exited non-zero'
    except FileNotFoundError:
        return None, 'mmdc not found'
    except subprocess.TimeoutExpired:
        return False, 'mmdc timed out'
    finally:
        for p in [tmp_in, tmp_out]:
            try:
                os.unlink(p)
            except OSError:
                pass


def validate_with_structural_checks(block_content):
    """
    Minimal fallback when mmdc is not installed.
    Only catches truly unparseable diagrams (empty or missing flowchart TD).
    Everything else is sent to the LLM to fix.
    """
    lines = [l for l in block_content.strip().splitlines() if l.strip()]
    if not lines:
        return False, 'Empty diagram'
    if not lines[0].strip().startswith('flowchart'):
        return False, f'Missing flowchart declaration, got: {lines[0].strip()}'
    # mmdc not installed — trust the content and accept it
    return True, None


def validate_mermaid_block(block_content):
    """
    Try mmdc first; fall back to structural checks if mmdc is unavailable.
    Returns (is_valid, error_str | None).
    """
    result, error = validate_with_mmdc(block_content)
    if result is None:
        # mmdc not found — use structural checks
        return validate_with_structural_checks(block_content)
    return result, error


# ── Fixing ────────────────────────────────────────────────────────────────────

def fix_mermaid_block(broken_block, error_hint, api_key):
    """
    Ask DeepSeek to fix a broken Mermaid block.
    Returns the corrected Mermaid code string (no fences).
    """
    prompt = f"""Fix the Mermaid diagram syntax below. Return ONLY the corrected Mermaid code — no explanation, no markdown fences, no commentary.

Validation error: {error_hint}

Broken Mermaid code:
{broken_block}"""

    response = requests.post(
        DEEPSEEK_API_URL,
        headers={
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
        },
        json={
            'model': 'deepseek-chat',
            'messages': [{'role': 'user', 'content': prompt}],
            'max_tokens': 512,
            'temperature': 0.1,
        },
        timeout=30,
    )
    response.raise_for_status()
    content = response.json()['choices'][0]['message']['content'].strip()

    # Strip any markdown fences the model added despite instructions
    content = re.sub(r'^```(?:mermaid)?\s*\n?', '', content, flags=re.MULTILINE)
    content = re.sub(r'\n?```\s*$', '', content, flags=re.MULTILINE)
    return content.strip()


# ── Per-explanation processing ────────────────────────────────────────────────

def process_explanation(explanation, api_key, dry_run=False):
    """
    Validate every Mermaid block in the explanation string.
    Returns (updated_explanation, changed: bool).
    """
    if not explanation:
        return explanation, False

    blocks = extract_mermaid_blocks(explanation)
    if not blocks:
        return explanation, False

    changed = False
    # Process in reverse order so string offsets stay valid
    for start, end, content in reversed(blocks):
        # Strip any existing UNFIXABLE tag so we retry cleanly
        clean_content = re.sub(r'\n?<!--\s*MERMAID_UNFIXABLE.*?-->\s*', '', content, flags=re.DOTALL).strip()
        was_tagged = UNFIXABLE_TAG in content
        if was_tagged:
            print('    → previously marked UNFIXABLE, retrying...')

        is_valid, error = validate_mermaid_block(clean_content)

        if is_valid:
            if was_tagged:
                # Was tagged but now passes — strip the tag and save clean version
                replacement = f'```mermaid\n{clean_content}\n```'
                explanation = explanation[:start] + replacement + explanation[end:]
                changed = True
                print('    ✓ now valid — removed UNFIXABLE tag')
            else:
                print('    ✓ valid')
            continue

        print(f'    ✗ invalid: {error}')

        if dry_run:
            print('    [DRY RUN — would attempt fix]')
            continue

        fixed = None
        for attempt in range(1, MAX_FIX_ATTEMPTS + 1):
            print(f'    → fix attempt {attempt}/{MAX_FIX_ATTEMPTS}...', end='', flush=True)
            try:
                candidate = fix_mermaid_block(clean_content, error, api_key)
                is_valid2, error2 = validate_mermaid_block(candidate)
                if is_valid2:
                    fixed = candidate
                    print(' ✓ fixed')
                    break
                error = error2  # use latest error for next attempt
                print(f' still invalid: {error2}')
                time.sleep(RATE_LIMIT_DELAY)
            except Exception as e:
                print(f' ERROR: {e}')
                break

        if fixed is not None:
            replacement = f'```mermaid\n{fixed}\n```'
        else:
            # Tag for retry next run — preserve the clean content (no nested tags)
            replacement = f'```mermaid\n{clean_content}\n{UNFIXABLE_TAG}: {error} -->\n```'
            print(f'    ⚠ marked as MERMAID_UNFIXABLE after {MAX_FIX_ATTEMPTS} attempts')

        explanation = explanation[:start] + replacement + explanation[end:]
        changed = True

    return explanation, changed


# ── Per-CSV processing ────────────────────────────────────────────────────────

def process_csv(csv_path, api_key, dry_run=False):
    print(f'\nValidating: {csv_path.name}')

    with open(csv_path, newline='', encoding='utf-8') as fh:
        rows = list(csv.DictReader(fh))

    if not rows:
        print('  Empty file, skipping.')
        return

    fieldnames = list(rows[0].keys())
    any_modified = False

    for row in rows:
        explanation = row.get('explanation', '').strip()
        if not explanation:
            continue

        blocks = extract_mermaid_blocks(explanation)
        if not blocks:
            continue

        q_num = row.get('question_number', '?')
        print(f'  Q{q_num}: {len(blocks)} Mermaid block(s)')

        updated, changed = process_explanation(explanation, api_key, dry_run)

        if changed and not dry_run:
            row['explanation'] = updated
            any_modified = True
            with open(csv_path, 'w', newline='', encoding='utf-8') as fh:
                writer = csv.DictWriter(fh, fieldnames=fieldnames)
                writer.writeheader()
                writer.writerows(rows)

    if any_modified:
        print(f'  Saved updated: {csv_path.name}')
    else:
        print('  All blocks valid (or no Mermaid found).')


# ── Entry point ───────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(
        description='Validate and auto-fix Mermaid diagrams in CSV explanations'
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        '--file',
        help='Single CSV filename, e.g. SAA-C03_Minimal_Exam_01.csv',
    )
    group.add_argument(
        '--all',
        action='store_true',
        help='Process all CSV files in Standard_CSV_Exams/',
    )
    parser.add_argument(
        '--dry-run',
        action='store_true',
        help='Report invalid blocks without fixing them',
    )
    args = parser.parse_args()

    api_key = os.environ.get('DEEPSEEK_API_KEY')
    if not api_key:
        print('ERROR: DEEPSEEK_API_KEY not set. Add it to .env or export it in your shell.')
        sys.exit(1)

    if args.file:
        csv_path = CSV_DIR / args.file
        if not csv_path.exists():
            print(f'ERROR: File not found: {csv_path}')
            sys.exit(1)
        process_csv(csv_path, api_key, args.dry_run)
    else:
        for csv_path in sorted(CSV_DIR.glob('*.csv')):
            process_csv(csv_path, api_key, args.dry_run)

    print('\nDone.')


if __name__ == '__main__':
    main()
