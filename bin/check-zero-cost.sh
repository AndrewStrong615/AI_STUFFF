#!/usr/bin/env bash
# JARVIS zero-cost check (SPEC Section 10.5, R18). Run at install and at every boot.
#
# FAIL (exit 1) if ANTHROPIC_API_KEY is set anywhere on the box: Claude Code would then
# bill pay-as-you-go API usage instead of your plan.
# WARN for other paid API keys, and for a box bigger than the free shape (2 cores, 12 GB).
# Prints the manual checklist. Never prints a key's value, only where it was found.
#
# Paths can be overridden (used by the tests):
#   ZERO_COST_FILES     colon-separated env/profile files to scan
#   ZERO_COST_UNITS     colon-separated systemd unit files (drop-ins and EnvironmentFile= are followed)
#   ZERO_COST_CPUINFO   default /proc/cpuinfo
#   ZERO_COST_MEMINFO   default /proc/meminfo
#   ZERO_COST_MAX_CORES (2)   ZERO_COST_MAX_MEM_GB (12)
set -u

HOME_DIR="${HOME:-/root}"
FILES="${ZERO_COST_FILES-/etc/jarvis.env:$HOME_DIR/.bashrc:$HOME_DIR/.profile:$HOME_DIR/.bash_profile:$HOME_DIR/.zshrc:/etc/environment}"
UNITS="${ZERO_COST_UNITS-/etc/systemd/system/jarvis.service:/lib/systemd/system/jarvis.service:/usr/lib/systemd/system/jarvis.service}"
CPUINFO="${ZERO_COST_CPUINFO-/proc/cpuinfo}"
MEMINFO="${ZERO_COST_MEMINFO-/proc/meminfo}"
MAX_CORES="${ZERO_COST_MAX_CORES-2}"
MAX_MEM_GB="${ZERO_COST_MAX_MEM_GB-12}"

FAIL_KEY="ANTHROPIC_API_KEY"
WARN_KEYS="ANTHROPIC_AUTH_TOKEN OPENAI_API_KEY GEMINI_API_KEY GOOGLE_API_KEY AWS_SECRET_ACCESS_KEY AZURE_OPENAI_API_KEY MISTRAL_API_KEY COHERE_API_KEY GROQ_API_KEY ELEVENLABS_API_KEY DEEPGRAM_API_KEY"

fails=0
warns=0

fail() { echo "FAIL  $*"; fails=$((fails + 1)); }
warn() { echo "WARN  $*"; warns=$((warns + 1)); }
ok() { echo "OK    $*"; }

# Is KEY assigned a non-empty value in this file? Handles `KEY=v`, `export KEY=v`,
# quoted values, and systemd `Environment=KEY=v` / `Environment="A=1" "KEY=v"`.
# Comment lines are ignored. Prints nothing; returns 0 when found.
file_sets_key() {
  local key="$1" file="$2" line value
  [ -r "$file" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    case "${line#"${line%%[![:space:]]*}"}" in '#'* | ';'*) continue ;; esac
    while read -r value; do
      [ -z "$value" ] && continue
      value="${value#*=}"
      value="${value#\"}"; value="${value%\"}"
      value="${value#\'}"; value="${value%\'}"
      [ -n "$value" ] && return 0
    done < <(printf '%s\n' "$line" | grep -oE "(^|[[:space:]\"'=])$key=(\"[^\"]*\"|'[^']*'|[^[:space:]\"']*)" | sed -E "s/^[[:space:]\"'=]//")
  done <"$file"
  return 1
}

# The files a systemd unit pulls its environment from: the unit, its drop-ins, and
# any EnvironmentFile= it names (a leading '-' means optional).
unit_env_sources() {
  local unit="$1" f ef
  [ -r "$unit" ] || return 0
  echo "$unit"
  for f in "$unit".d/*.conf; do [ -r "$f" ] && echo "$f"; done
  for f in "$unit" "$unit".d/*.conf; do
    [ -r "$f" ] || continue
    grep -E '^[[:space:]]*EnvironmentFile=' "$f" | sed -E 's/^[[:space:]]*EnvironmentFile=-?//' | tr ' ' '\n' | while read -r ef; do
      [ -n "$ef" ] && echo "$ef"
    done
  done
}

sources=()
IFS=':' read -r -a _files <<<"$FILES"
for f in "${_files[@]}"; do [ -n "$f" ] && sources+=("$f"); done
IFS=':' read -r -a _units <<<"$UNITS"
for u in "${_units[@]}"; do
  [ -n "$u" ] || continue
  while IFS= read -r s; do sources+=("$s"); done < <(unit_env_sources "$u")
done

echo "JARVIS zero-cost check"
echo

# 1. ANTHROPIC_API_KEY anywhere → FAIL.
found=0
if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
  fail "$FAIL_KEY is set in the current environment. Claude Code would bill the API instead of your plan."
  found=1
fi
for f in "${sources[@]}"; do
  if file_sets_key "$FAIL_KEY" "$f"; then
    fail "$FAIL_KEY is set in $f. Remove it: Claude Code would bill the API instead of your plan."
    found=1
  fi
done
[ "$found" -eq 0 ] && ok "$FAIL_KEY is not set anywhere checked"

# 2. Other paid keys → WARN.
any_warn_key=0
for key in $WARN_KEYS; do
  if [ -n "${!key:-}" ]; then
    warn "$key is set in the current environment. JARVIS doesn't need it, and it may bill you."
    any_warn_key=1
  fi
  for f in "${sources[@]}"; do
    if file_sets_key "$key" "$f"; then
      warn "$key is set in $f. JARVIS doesn't need it, and it may bill you."
      any_warn_key=1
    fi
  done
done
[ "$any_warn_key" -eq 0 ] && ok "No other paid API keys found"

# 3. Box size vs the free shape.
if [ -r "$CPUINFO" ]; then
  cores=$(grep -cE '^processor[[:space:]]*:' "$CPUINFO" || true)
  if [ "${cores:-0}" -gt "$MAX_CORES" ]; then
    warn "This box has $cores cores, over the free shape of $MAX_CORES. Check it's still on Always Free."
  else
    ok "Cores: ${cores:-0} (free shape allows $MAX_CORES)"
  fi
else
  warn "Couldn't read $CPUINFO to check the core count"
fi
if [ -r "$MEMINFO" ]; then
  mem_kb=$(awk '/^MemTotal:/ {print $2; exit}' "$MEMINFO")
  mem_kb="${mem_kb:-0}"
  limit_kb=$((MAX_MEM_GB * 1024 * 1024))
  mem_gb=$(awk -v k="$mem_kb" 'BEGIN { printf "%.1f", k / 1048576 }')
  if [ "$mem_kb" -gt "$limit_kb" ]; then
    warn "This box has $mem_gb GB of memory, over the free shape of $MAX_MEM_GB GB. Check it's still on Always Free."
  else
    ok "Memory: $mem_gb GB (free shape allows $MAX_MEM_GB GB)"
  fi
else
  warn "Couldn't read $MEMINFO to check memory"
fi

echo
echo "Check these by hand:"
echo "  [ ] Extra usage is off in Claude → Settings → Usage"
echo "  [ ] The Oracle Cloud account is still on Always Free (no upgrade to Pay As You Go)"
echo "  [ ] Tailscale is on the free Personal plan"
echo

if [ "$fails" -gt 0 ]; then
  echo "Result: FAIL ($fails failed, $warns warnings)"
  exit 1
fi
echo "Result: PASS ($warns warnings)"
exit 0
