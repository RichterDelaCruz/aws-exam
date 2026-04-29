#!/usr/bin/env zsh
# run_all.sh — Generate explanations for all CSVs, validate Mermaid, then rebuild.
# Run from the project root: zsh scripts/run_all.sh
# Logs are written to scripts/run_all.log (appended each run).

set -uo pipefail

SCRIPT_DIR="${0:A:h}"
PROJECT_ROOT="${SCRIPT_DIR}/.."
LOG_FILE="${SCRIPT_DIR}/run_all.log"
PYTHON=python3

# ── Logging ────────────────────────────────────────────────────────────────────
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "$LOG_FILE"; }

# ── Environment check ──────────────────────────────────────────────────────────
if [[ -f "${PROJECT_ROOT}/.env" ]]; then
  export $(grep -v '^#' "${PROJECT_ROOT}/.env" | xargs)
fi

if [[ -z "${DEEPSEEK_API_KEY:-}" ]]; then
  log "ERROR: DEEPSEEK_API_KEY not set. Add it to .env or export it in your shell."
  exit 1
fi

# ── Phase 1: Generate explanations (Minimal CSVs only) ────────────────────────
log "======================================================"
log "PHASE 1 — Generating explanations for Minimal CSV files"
log "======================================================"

for i in {01..16}; do
  $PYTHON "${SCRIPT_DIR}/generate_explanations.py" --file "SAA-C03_Minimal_Exam_${i}.csv" 2>&1 | tee -a "$LOG_FILE"
done
PHASE1_EXIT=${pipestatus[1]:-0}

if [[ $PHASE1_EXIT -ne 0 ]]; then
  log "PHASE 1 exited with code $PHASE1_EXIT. Attempting Phase 2 anyway."
fi

# ── Phase 2: Validate & fix Mermaid (Minimal CSVs only) ──────────────────────
log ""
log "======================================================"
log "PHASE 2 — Validating and fixing Mermaid diagrams (Minimal CSVs)"
log "======================================================"

for i in {01..16}; do
  $PYTHON "${SCRIPT_DIR}/validate_mermaid.py" --file "SAA-C03_Minimal_Exam_${i}.csv" 2>&1 | tee -a "$LOG_FILE"
done
PHASE2_EXIT=${pipestatus[1]:-0}

if [[ $PHASE2_EXIT -ne 0 ]]; then
  log "PHASE 2 exited with code $PHASE2_EXIT."
fi

# ── Phase 3: Rebuild HTML ──────────────────────────────────────────────────────
log ""
log "======================================================"
log "PHASE 3 — Rebuilding HTML"
log "======================================================"

cd "$PROJECT_ROOT"
node build.js 2>&1 | tee -a "$LOG_FILE"
BUILD_EXIT=${pipestatus[1]:-0}

# ── Summary ────────────────────────────────────────────────────────────────────
log ""
log "======================================================"
log "SUMMARY"
log "======================================================"
log "Phase 1 (generate Minimal): exit $PHASE1_EXIT"
log "Phase 2 (mermaid Minimal):  exit $PHASE2_EXIT"
log "Phase 3 (build):            exit $BUILD_EXIT"
log "Log file:                   $LOG_FILE"

if [[ $PHASE1_EXIT -eq 0 && $PHASE2_EXIT -eq 0 && $BUILD_EXIT -eq 0 ]]; then
  log "All phases completed successfully."
  exit 0
else
  log "One or more phases had errors — check the log above."
  exit 1
fi
