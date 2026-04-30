#!/usr/bin/env python3
"""
Find broken Mermaid diagrams across all CSV explanation fields.

Usage:
  python3 scripts/find_broken_mermaid.py
  python3 scripts/find_broken_mermaid.py --file SAA-C03_Minimal_Exam_02.csv

Outputs a list of every invalid Mermaid block with:
  - File name
  - Question number
  - Diagram index within that question (1-based)
  - The error from mmdc
  - The raw diagram content
"""

import os
import csv
import re
import sys
import argparse
import tempfile
import subprocess
from pathlib import Path

CSV_DIR = Path(__file__).parent.parent / 'Standard_CSV_Exams'
MERMAID_BLOCK_RE = re.compile(r'```mermaid\n(.*?)```', re.DOTALL)


def validate_with_mmdc(block_content: str):
    """Returns (is_valid: bool, error: str | None)."""
    with tempfile.NamedTemporaryFile(mode='w', suffix='.mmd', delete=False, encoding='utf-8') as f:
        f.write(block_content.strip())
        tmp_in = f.name
    tmp_out = tmp_in.replace('.mmd', '.svg')
    try:
        result = subprocess.run(
            ['mmdc', '--input', tmp_in, '--output', tmp_out, '--quiet'],
            capture_output=True, text=True, timeout=20,
        )
        if result.returncode == 0:
            return True, None
        err = (result.stderr or result.stdout).strip()
        return False, err[:400] or 'mmdc exited non-zero'
    except FileNotFoundError:
        print('ERROR: mmdc not found. Install with: npm install -g @mermaid-js/mermaid-cli')
        sys.exit(1)
    except subprocess.TimeoutExpired:
        return False, 'mmdc timed out'
    finally:
        for p in [tmp_in, tmp_out]:
            try:
                os.unlink(p)
            except OSError:
                pass


def find_broken_in_file(csv_path: Path):
    broken = []
    with open(csv_path, encoding='utf-8') as f:
        content = f.read()
    try:
        rows = list(csv.DictReader(content.splitlines()))
    except Exception as e:
        print(f'  [PARSE ERROR] {csv_path.name}: {e}')
        return broken

    for row in rows:
        q_num = row.get('question_number', '?')
        explanation = row.get('explanation', '')
        blocks = MERMAID_BLOCK_RE.findall(explanation)
        for idx, block in enumerate(blocks, 1):
            valid, error = validate_with_mmdc(block)
            if not valid:
                broken.append({
                    'file': csv_path.name,
                    'question': q_num,
                    'diagram_index': idx,
                    'error': error,
                    'content': block.strip(),
                })
    return broken


def main():
    parser = argparse.ArgumentParser(description='Find broken Mermaid diagrams in CSV explanations.')
    parser.add_argument('--file', help='Single CSV filename to check (e.g. SAA-C03_Minimal_Exam_02.csv)')
    args = parser.parse_args()

    if args.file:
        files = [CSV_DIR / args.file]
    else:
        files = sorted(CSV_DIR.glob('SAA-C03_Minimal_Exam_*.csv'))

    all_broken = []
    for csv_path in files:
        if not csv_path.exists():
            print(f'File not found: {csv_path}')
            continue
        print(f'Checking {csv_path.name}...', flush=True)
        broken = find_broken_in_file(csv_path)
        all_broken.extend(broken)
        if broken:
            for b in broken:
                print(f'  ❌ Q{b["question"]} — diagram #{b["diagram_index"]}')
        else:
            print(f'  ✅ All diagrams valid')

    if not all_broken:
        print('\n✅ No broken Mermaid diagrams found.')
        return

    print(f'\n{"─"*60}')
    print(f'BROKEN DIAGRAMS: {len(all_broken)} total\n')
    for b in all_broken:
        print(f'File:     {b["file"]}')
        print(f'Question: {b["question"]}  (diagram #{b["diagram_index"]})')
        print(f'Error:    {b["error"]}')
        print(f'Content:\n```mermaid\n{b["content"]}\n```')
        print()


if __name__ == '__main__':
    main()
