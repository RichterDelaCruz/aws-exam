#!/usr/bin/env python3
"""
Merge option_e data from Updated_Standard_CSV_Exams into the original Standard_CSV_Exams.
For each exam CSV, reads the updated version to get option_e values by question_number,
then rewrites the original CSV with the option_e column added (inserted after option_d).
"""

import csv
import os
import shutil

BASE_DIR = "/Volumes/Samsung SSD 990 PRO 1TB/Codebases/aws-exam/Standard_CSV_Exams"
UPDATED_DIR = os.path.join(BASE_DIR, "Updated_Standard_CSV_Exams")

# Columns in original: question_number,domain,question_text,option_a,option_b,option_c,option_d,correct_answer,explanation,resources
# We want to insert option_e after option_d

ORIGINAL_FIELDS = [
    "question_number", "domain", "question_text",
    "option_a", "option_b", "option_c", "option_d",
    "correct_answer", "explanation", "resources"
]

NEW_FIELDS = [
    "question_number", "domain", "question_text",
    "option_a", "option_b", "option_c", "option_d", "option_e",
    "correct_answer", "explanation", "resources"
]


def load_option_e_map(updated_path):
    """Load a dict mapping question_number -> option_e from the updated CSV."""
    opt_e_map = {}
    with open(updated_path, "r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            qnum = row.get("question_number", "").strip()
            opt_e = row.get("option_e", "").strip()
            if qnum and opt_e:
                opt_e_map[qnum] = opt_e
    return opt_e_map


def merge_option_e(orig_path, updated_path):
    """Rewrite the original CSV with option_e column added."""
    opt_e_map = load_option_e_map(updated_path)

    # Read all rows from original
    rows = []
    with open(orig_path, "r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            rows.append(row)

    # Write back with new column order
    temp_path = orig_path + ".tmp"
    with open(temp_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=NEW_FIELDS, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            qnum = row.get("question_number", "").strip()
            # Add option_e from map, default to empty
            row["option_e"] = opt_e_map.get(qnum, "")
            # Reorder columns to match NEW_FIELDS
            new_row = {field: row.get(field, "") for field in NEW_FIELDS}
            writer.writerow(new_row)

    # Replace original with temp
    shutil.move(temp_path, orig_path)
    return len(opt_e_map)


def main():
    for i in range(1, 17):
        fname = f"SAA-C03_Minimal_Exam_{i:02d}.csv"
        orig_path = os.path.join(BASE_DIR, fname)
        updated_path = os.path.join(UPDATED_DIR, fname)

        if not os.path.exists(orig_path):
            print(f"SKIP: Original {fname} not found")
            continue
        if not os.path.exists(updated_path):
            print(f"SKIP: Updated {fname} not found")
            continue

        count = merge_option_e(orig_path, updated_path)
        print(f"OK: {fname} - merged {count} option_e values")


if __name__ == "__main__":
    main()
