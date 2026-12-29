#!/usr/bin/env bash
# Build bloodflows.wasm (freestanding wasm32-unknown-unknown cdylib) and
# assemble the self-contained offline HTML playground.
#
# Supports both:
#   1. Native Linux/macOS toolchains (clang + wasm-ld directly on PATH).
#   2. Hosts whose clang wraps `zig cc` (creates local temporary shims in
#      build/shims/{clang,wasm-ld} without modifying any host system files).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

ENTRY="bloodflows.wasm.main"
OUT_WASM="build/bloodflows.wasm"
OUT_HTML="playground/index.html"
TEMPLATE_HTML="web/playground.template.html"
OPT_LEVEL="z"
NO_EMBED=0
USE_WASM_OPT=1
CHECK_ONLY=0

usage() {
  cat <<'EOF'
Usage: scripts/build-wasm.sh [OPTIONS]

Build the freestanding bloodflows wasm32 module and assemble the offline HTML playground.

Options:
  --out-wasm <path>     Output path for the .wasm binary (default: build/bloodflows.wasm)
  --out-html <path>     Output path for the offline HTML (default: playground/index.html)
  --template <path>     HTML template path (default: web/playground.template.html)
  --entry <module>      Blood entrypoint module (default: bloodflows.wasm.main)
  --opt <0|1|2|3|s|z>   Blood optimization level (default: z)
  --no-embed            Only build the .wasm module; skip HTML assembly
  --no-wasm-opt         Skip optional wasm-opt -Oz post-pass even if installed
  --check               Verify existing WASM (and HTML unless --no-embed) without rebuilding
  -h, --help            Show this help message

Environment:
  BLOOD_LOCAL           Defaults to 1 so local wasm32 linking uses local BLOOD_WASM_LD
  BLOOD_WASM_LD         Optional explicit path to wasm-ld
  ZIG_BIN               Optional explicit path to zig binary (fallback when clang wraps zig)
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out-wasm)
      [[ $# -ge 2 ]] || { echo "error: --out-wasm requires a path" >&2; exit 2; }
      OUT_WASM="$2"
      shift 2
      ;;
    --out-html)
      [[ $# -ge 2 ]] || { echo "error: --out-html requires a path" >&2; exit 2; }
      OUT_HTML="$2"
      shift 2
      ;;
    --template)
      [[ $# -ge 2 ]] || { echo "error: --template requires a path" >&2; exit 2; }
      TEMPLATE_HTML="$2"
      shift 2
      ;;
    --entry)
      [[ $# -ge 2 ]] || { echo "error: --entry requires a module name" >&2; exit 2; }
      ENTRY="$2"
      shift 2
      ;;
    --opt)
      [[ $# -ge 2 ]] || { echo "error: --opt requires a value" >&2; exit 2; }
      OPT_LEVEL="$2"
      shift 2
      ;;
    --no-embed)
      NO_EMBED=1
      shift
      ;;
    --no-wasm-opt)
      USE_WASM_OPT=0
      shift
      ;;
    --check)
      CHECK_ONLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option '$1'" >&2
      usage >&2
      exit 2
      ;;
  esac
done

cd "${REPO_ROOT}"

# Default BLOOD_LOCAL=1 for deterministic local wasm32 linking with local shims.
export BLOOD_LOCAL="${BLOOD_LOCAL:-1}"

BUILD_DIR="${REPO_ROOT}/build"
SHIM_DIR="${BUILD_DIR}/shims"
TMP_OPT_WASM=""

cleanup() {
  if [[ -n "${TMP_OPT_WASM}" && -f "${TMP_OPT_WASM}" ]]; then
    rm -f "${TMP_OPT_WASM}"
  fi
}
trap cleanup EXIT

is_script_file() {
  local path="$1"
  [[ -f "${path}" && -r "${path}" ]] || return 1
  local magic=""
  IFS= read -r -n 2 magic < "${path}" || true
  [[ "${magic}" == "#!" ]]
}

clang_wraps_zig() {
  local clang_bin="$1"
  is_script_file "${clang_bin}" || return 1
  grep -Eq 'zig(["'\'']?[[:space:]]+cc|lang/zig)' "${clang_bin}"
}

detect_zig_bin() {
  local clang_bin="${1:-}"

  if [[ -n "${ZIG_BIN:-}" && -x "${ZIG_BIN}" ]]; then
    printf '%s\n' "${ZIG_BIN}"
    return 0
  fi

  if command -v zig >/dev/null 2>&1; then
    command -v zig
    return 0
  fi

  if [[ -n "${clang_bin}" ]] && is_script_file "${clang_bin}"; then
    local extracted=""
    extracted="$(grep -oE '[^"'\''[:space:]]+/zig' "${clang_bin}" | head -n 1 || true)"
    if [[ -n "${extracted}" && -x "${extracted}" ]]; then
      printf '%s\n' "${extracted}"
      return 0
    fi
  fi

  local candidate=""
  for candidate in "${HOME}/.local/toolchains/zigenv/lib/"*/site-packages/ziglang/zig; do
    if [[ -x "${candidate}" ]]; then
      printf '%s\n' "${candidate}"
      return 0
    fi
  done

  return 1
}

write_zig_clang_shim() {
  local zig_bin="$1"
  local shim_path="${SHIM_DIR}/clang"
  mkdir -p "${SHIM_DIR}"
  cat > "${shim_path}" <<EOF
#!/usr/bin/env bash
# Auto-generated local clang shim for bloodflows wasm32 builds (do not commit).
set -euo pipefail
out=()
expect_target=0
for a in "\$@"; do
  if [[ "\${expect_target}" == "1" ]]; then
    expect_target=0
    case "\$a" in
      wasm32-unknown-unknown) out+=("wasm32-freestanding") ;;
      x86_64-unknown-linux-gnu) out+=("x86_64-linux-gnu.2.28") ;;
      *) out+=("\$a") ;;
    esac
    continue
  fi
  case "\$a" in
    --) ;;
    -fuse-ld=*) ;;
    -Wl,-z,pack-relative-relocs|-Wl,--push-state|-Wl,--pop-state|-Wl,--as-needed) ;;
    -march=x86-64-v3) out+=("-mcpu=x86_64_v3") ;;
    -march=x86-64-v2) out+=("-mcpu=x86_64_v2") ;;
    -march=x86-64) out+=("-mcpu=x86_64") ;;
    -target)
      out+=("-target")
      expect_target=1
      ;;
    --target=wasm32-unknown-unknown)
      out+=("-target" "wasm32-freestanding")
      ;;
    --target=x86_64-unknown-linux-gnu)
      out+=("-target" "x86_64-linux-gnu.2.28")
      ;;
    *)
      out+=("\$a")
      ;;
  esac
done
exec "${zig_bin}" cc "\${out[@]}"
EOF
  chmod +x "${shim_path}"
}

write_zig_wasm_ld_shim() {
  local zig_bin="$1"
  local shim_path="${SHIM_DIR}/wasm-ld"
  mkdir -p "${SHIM_DIR}"
  cat > "${shim_path}" <<EOF
#!/usr/bin/env bash
# Auto-generated local wasm-ld shim for bloodflows wasm32 builds (do not commit).
set -euo pipefail
exec "${zig_bin}" wasm-ld "\$@"
EOF
  chmod +x "${shim_path}"
}

setup_wasm_toolchain() {
  local clang_bin=""
  local wasm_ld_bin=""
  local zig_bin=""
  local used_shims=0

  clang_bin="$(command -v clang || true)"
  wasm_ld_bin="${BLOOD_WASM_LD:-$(command -v wasm-ld || true)}"

  if [[ -n "${clang_bin}" ]] && clang_wraps_zig "${clang_bin}"; then
    zig_bin="$(detect_zig_bin "${clang_bin}" || true)"
    if [[ -z "${zig_bin}" ]]; then
      echo "error: clang (${clang_bin}) wraps zig cc, but no zig binary was found." >&2
      echo "hint: install zig or set ZIG_BIN=/path/to/zig" >&2
      exit 1
    fi
    write_zig_clang_shim "${zig_bin}"
    used_shims=1
    echo "[wasm] detected zig-wrapped clang; created local clang shim (${SHIM_DIR}/clang -> ${zig_bin} cc)"
  elif [[ -z "${clang_bin}" ]]; then
    zig_bin="$(detect_zig_bin "" || true)"
    if [[ -z "${zig_bin}" ]]; then
      echo "error: neither clang nor zig was found on PATH." >&2
      echo "hint: install clang + lld (wasm-ld) or zig" >&2
      exit 1
    fi
    write_zig_clang_shim "${zig_bin}"
    used_shims=1
    echo "[wasm] clang not on PATH; created local clang shim (${SHIM_DIR}/clang -> ${zig_bin} cc)"
  fi

  if [[ -z "${wasm_ld_bin}" ]]; then
    if [[ -z "${zig_bin}" ]]; then
      zig_bin="$(detect_zig_bin "${clang_bin}" || true)"
    fi
    if [[ -z "${zig_bin}" ]]; then
      echo "error: wasm-ld not found on PATH and zig fallback is unavailable." >&2
      echo "hint: install lld (wasm-ld) or zig, or set BLOOD_WASM_LD=/path/to/wasm-ld" >&2
      exit 1
    fi
    write_zig_wasm_ld_shim "${zig_bin}"
    wasm_ld_bin="${SHIM_DIR}/wasm-ld"
    used_shims=1
    echo "[wasm] wasm-ld not on PATH; created local wasm-ld shim (${wasm_ld_bin} -> ${zig_bin} wasm-ld)"
  fi

  if [[ "${used_shims}" == "1" ]]; then
    export PATH="${SHIM_DIR}:${PATH}"
  fi
  export BLOOD_WASM_LD="${wasm_ld_bin}"
}

if ! command -v python3 >/dev/null 2>&1; then
  echo "error: python3 is required for WASM validation and HTML embedding" >&2
  exit 1
fi

if [[ "${CHECK_ONLY}" == "1" ]]; then
  echo "[wasm] verifying existing artifacts..."
  if [[ "${NO_EMBED}" == "1" ]]; then
    python3 "${REPO_ROOT}/scripts/embed_playground.py" \
      --wasm "${OUT_WASM}" \
      --inspect-wasm \
      --require-zero-imports
  else
    python3 "${REPO_ROOT}/scripts/embed_playground.py" \
      --wasm "${OUT_WASM}" \
      --out "${OUT_HTML}" \
      --check-only \
      --require-zero-imports
  fi
  exit 0
fi

if ! command -v blood >/dev/null 2>&1; then
  echo "error: blood compiler not found on PATH" >&2
  exit 1
fi

setup_wasm_toolchain

mkdir -p "$(dirname "${OUT_WASM}")"

echo "[wasm] building ${ENTRY} -> ${OUT_WASM} (target=wasm32-unknown-unknown, emit=cdylib, opt=${OPT_LEVEL}, BLOOD_LOCAL=${BLOOD_LOCAL})"
blood build "${ENTRY}" \
  --target wasm32-unknown-unknown \
  --emit cdylib \
  --opt "${OPT_LEVEL}" \
  -o "${OUT_WASM}"

if [[ "${USE_WASM_OPT}" == "1" ]] && command -v wasm-opt >/dev/null 2>&1; then
  before_bytes="$(wc -c < "${OUT_WASM}" | tr -d '[:space:]')"
  TMP_OPT_WASM="${OUT_WASM}.opt.tmp"
  wasm-opt -Oz "${OUT_WASM}" -o "${TMP_OPT_WASM}"
  mv "${TMP_OPT_WASM}" "${OUT_WASM}"
  TMP_OPT_WASM=""
  after_bytes="$(wc -c < "${OUT_WASM}" | tr -d '[:space:]')"
  echo "[wasm] wasm-opt -Oz: ${before_bytes} bytes -> ${after_bytes} bytes"
fi

if [[ "${NO_EMBED}" == "0" ]]; then
  if [[ -f "${TEMPLATE_HTML}" ]]; then
    echo "[wasm] assembling offline playground: ${TEMPLATE_HTML} -> ${OUT_HTML}"
    python3 "${REPO_ROOT}/scripts/embed_playground.py" \
      --wasm "${OUT_WASM}" \
      --template "${TEMPLATE_HTML}" \
      --out "${OUT_HTML}" \
      --require-zero-imports
  else
    echo "[wasm] template '${TEMPLATE_HTML}' not found; skipping HTML embed."
    python3 "${REPO_ROOT}/scripts/embed_playground.py" \
      --wasm "${OUT_WASM}" \
      --inspect-wasm \
      --require-zero-imports
  fi
else
  python3 "${REPO_ROOT}/scripts/embed_playground.py" \
    --wasm "${OUT_WASM}" \
    --inspect-wasm \
    --require-zero-imports
fi
