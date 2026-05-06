#!/usr/bin/env python3
"""
Phase 1: Generate structured explanations for AWS SAA-C03 exam questions using DeepSeek.

Populates the 'explanation' column in CSV files with a full markdown response that
includes keyword analysis, distractor breakdown, Mermaid diagrams, and more.

Rows that already have an explanation are skipped UNLESS they have option_e populated,
in which case the explanation is regenerated to account for the new option.
The CSV is saved after every question so no data is lost if the script is interrupted.

Usage:
  python3 scripts/generate_explanations.py --file SAA-C03_Minimal_Exam_01.csv
  python3 scripts/generate_explanations.py --all
  python3 scripts/generate_explanations.py --all --dry-run

Requirements:
  pip install requests python-dotenv
  DEEPSEEK_API_KEY must be in .env (project root) or exported in your shell.
"""

import os
import sys
import csv
import glob
import time
import argparse
import requests
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent.parent / '.env')

CSV_DIR = Path(__file__).parent.parent / 'Standard_CSV_Exams'
DEEPSEEK_API_URL = 'https://api.deepseek.com/v1/chat/completions'
RATE_LIMIT_DELAY = 1.5   # seconds between requests — respect API rate limits
MAX_TOKENS = 3000         # enough for the full 7-section structured response


def build_prompt(question_text, option_a, option_b, option_c, option_d, option_e, correct_answer):
    options_block = f"""A) {option_a}
B) {option_b}
C) {option_c}
D) {option_d}"""
    if option_e and option_e.strip():
        options_block += f"""
E) {option_e}"""

    return f"""### Role:
You are an AWS Solutions Architect Tutor specializing in the SAA-C03 exam.

### Task:
Deconstruct the following exam question to help me understand the architectural principles behind it.

### Question:
{question_text}

Options:
{options_block}

Correct Answer: {correct_answer}

### Requirements:
1. **Keyword Analysis**: List the specific phrases that act as 'technical triggers'.
2. **The "Why" of Technology**: Explain the core AWS services involved and why they are the standard choice.
3. **Distractor Breakdown**: For the incorrect options, explain why they are "traps".
4. **Visual Mapping**: Create two Mermaid diagrams using these strict rules:
   - Use `flowchart TD` only.
   - Diagram A: Failure State.
   - Diagram B: Target Architecture.
5. **Architect's Rule of Thumb**: Provide a one-sentence tip in the format: "If you see X, the answer is usually Y."
6. **Learning Resources**: Based on the AWS exam question, provide simple Google search queries I can use to learn about the key technologies mentioned. Keep each query short (4-6 words) and focused on one concept at a time. Do not combine multiple topics into a single query.
7. **Hyperlinks**: For every AWS term you mention, add a hyperlink that performs a Google search for that term using this format: [Term](https://www.google.com/search?q=Term). Do not link to the AWS website."""


def call_deepseek(prompt, api_key):
    response = requests.post(
        DEEPSEEK_API_URL,
        headers={
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
        },
        json={
            'model': 'deepseek-chat',
            'messages': [{'role': 'user', 'content': prompt}],
            'max_tokens': MAX_TOKENS,
            'temperature': 0.3,
        },
        timeout=90,
    )
    response.raise_for_status()
    return response.json()['choices'][0]['message']['content']


def process_csv(csv_path, api_key, dry_run=False):
    print(f'\nProcessing: {csv_path.name}')

    with open(csv_path, newline='', encoding='utf-8') as fh:
        rows = list(csv.DictReader(fh))

    if not rows:
        print('  Empty file, skipping.')
        return

    fieldnames = list(rows[0].keys())
    modified = False

    for i, row in enumerate(rows):
        q_num = row.get('question_number', i + 1)

        if row.get('explanation', '').strip():
            opt_e = row.get('option_e', '').strip()
            if not opt_e:
                print(f'  Q{q_num}: skip (already populated)')
                continue
            else:
                print(f'  Q{q_num}: regenerating (has option_e)...', end='', flush=True)
        else:
            print(f'  Q{q_num} ({i + 1}/{len(rows)}): generating...', end='', flush=True)

        if dry_run:
            print(' [DRY RUN]')
            continue

        prompt = build_prompt(
            row['question_text'],
            row['option_a'],
            row['option_b'],
            row['option_c'],
            row['option_d'],
            row.get('option_e', ''),
            row['correct_answer'],
        )

        try:
            explanation = call_deepseek(prompt, api_key)
            row['explanation'] = explanation
            modified = True
            print(f' done ({len(explanation)} chars)')

            # Save after every question so progress is never lost on crash
            with open(csv_path, 'w', newline='', encoding='utf-8') as fh:
                writer = csv.DictWriter(fh, fieldnames=fieldnames)
                writer.writeheader()
                writer.writerows(rows)

            time.sleep(RATE_LIMIT_DELAY)

        except requests.exceptions.HTTPError as e:
            print(f' HTTP ERROR {e.response.status_code}: {e.response.text[:200]}')
            print('  Stopping. Re-run to continue from this question.')
            break
        except Exception as e:
            print(f' ERROR: {e}')
            print('  Stopping. Re-run to continue from this question.')
            break

    if modified:
        print(f'  Saved: {csv_path.name}')
    elif not dry_run:
        print('  No changes (no rows with option_e, or all already populated).')


def main():
    parser = argparse.ArgumentParser(
        description='Generate DeepSeek explanations for AWS exam CSV files'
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
        help='Print which rows would be processed without calling the API',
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
        csv_files = sorted(CSV_DIR.glob('*.csv'))
        print(f'Found {len(csv_files)} CSV files in {CSV_DIR}')
        for csv_path in csv_files:
            process_csv(csv_path, api_key, args.dry_run)

    print('\nDone.')


if __name__ == '__main__':
    main()
