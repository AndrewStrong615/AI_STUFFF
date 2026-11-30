#!/usr/bin/env bash
# R18 names this path; the check lives in bin/.
exec "$(dirname "$0")/../bin/check-zero-cost.sh" "$@"
