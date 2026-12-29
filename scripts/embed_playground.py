#!/usr/bin/env python3
"""Assemble the offline single-file HTML playground from a compiled bloodflows.wasm.

Reads a freestanding wasm32 binary, validates its WebAssembly header and section
structure, encodes it as base64, substitutes the __WASM_* placeholders in the
HTML template, verifies zero unresolved placeholders and zero external
http(s)://<script|link> dependencies, and writes the output HTML atomically.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import os
import re
import sys
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

WASM_MAGIC = b"\x00asm"
WASM_VERSION_1 = b"\x01\x00\x00\x00"
UNRESOLVED_PLACEHOLDER_RE = re.compile(r"__(?:WASM|CATALOG)_[A-Za-z0-9_]*__")
EXTERNAL_URL_PREFIXES = ("http://", "https://", "//")
EXTERNAL_TAG_ATTRS: dict[str, tuple[str, ...]] = {
    "script": ("src",),
    "link": ("href",),
    "img": ("src", "srcset"),
    "iframe": ("src",),
    "object": ("data",),
    "embed": ("src",),
    "audio": ("src",),
    "video": ("src", "poster"),
    "source": ("src", "srcset"),
    "form": ("action",),
}
CSS_IMPORT_RE = re.compile(
    r"@import\s+(?:url\(\s*)?['\"]?(?:https?:|//)", re.IGNORECASE
)
CSS_URL_RE = re.compile(r"url\(\s*['\"]?(?:https?:|//)", re.IGNORECASE)
JS_NETWORK_RE = re.compile(
    r"\b(?:fetch\s*\(|XMLHttpRequest\b|new\s+WebSocket\s*\(|WebSocket\s*\(|navigator\s*\.\s*sendBeacon\s*\()"
)


def format_bytes(num_bytes: int) -> str:
    """Format a byte count using concise human-readable units (e.g. '34.2 KB')."""
    if num_bytes < 1024:
        return f"{num_bytes} B"
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes / (1024 * 1024):.2f} MB"


def _read_uleb128(data: bytes, offset: int) -> tuple[int, int]:
    """Decode an unsigned 32-bit LEB128 integer starting at offset."""
    result = 0
    shift = 0
    length = len(data)
    while True:
        if offset >= length:
            raise ValueError("Truncated ULEB128 integer in WebAssembly binary")
        byte = data[offset]
        offset += 1
        if shift == 28 and byte > 0x0F:
            raise ValueError(
                f"Overlong or out-of-range 5th ULEB128 byte 0x{byte:02x} in WebAssembly binary"
            )
        result |= (byte & 0x7F) << shift
        if (byte & 0x80) == 0:
            return result, offset
        shift += 7
        if shift > 28:
            raise ValueError("ULEB128 integer overflow in WebAssembly binary")


def inspect_wasm(wasm_bytes: bytes) -> dict[str, Any]:
    """Validate WebAssembly v1 framing and return size, hash, and section counts."""
    if len(wasm_bytes) < 8:
        raise ValueError(
            f"WASM binary is too small ({len(wasm_bytes)} bytes; expected >= 8 bytes)"
        )
    if wasm_bytes[:4] != WASM_MAGIC:
        raise ValueError(
            f"Invalid WASM magic header: expected {WASM_MAGIC!r}, got {wasm_bytes[:4]!r}"
        )
    if wasm_bytes[4:8] != WASM_VERSION_1:
        raise ValueError(
            f"Unsupported WASM version: expected {WASM_VERSION_1!r}, got {wasm_bytes[4:8]!r}"
        )

    offset = 8
    total_len = len(wasm_bytes)
    import_count = 0
    export_count = 0
    section_count = 0
    seen_sections: set[int] = set()

    while offset < total_len:
        sec_offset = offset
        section_id = wasm_bytes[offset]
        offset += 1
        if section_id != 0:
            if section_id in seen_sections:
                raise ValueError(
                    f"Duplicate non-custom WASM section id={section_id} at offset {sec_offset}"
                )
            seen_sections.add(section_id)
        section_size, offset = _read_uleb128(wasm_bytes, offset)
        section_end = offset + section_size
        if section_end > total_len:
            raise ValueError(
                f"Truncated WASM section id={section_id}: declared {section_size} bytes "
                f"at offset {offset}, total length {total_len}"
            )
        if section_id == 2 and section_size > 0:
            import_count, count_end = _read_uleb128(wasm_bytes, offset)
            if count_end > section_end:
                raise ValueError("Truncated import count in WASM section id=2")
        elif section_id == 7 and section_size > 0:
            export_count, count_end = _read_uleb128(wasm_bytes, offset)
            if count_end > section_end:
                raise ValueError("Truncated export count in WASM section id=7")
        section_count += 1
        offset = section_end

    raw_bytes = len(wasm_bytes)
    gzip_bytes = len(gzip.compress(wasm_bytes, compresslevel=9, mtime=0))
    sha256 = hashlib.sha256(wasm_bytes).hexdigest()

    return {
        "raw_bytes": raw_bytes,
        "raw_human": format_bytes(raw_bytes),
        "gzip_bytes": gzip_bytes,
        "gzip_human": format_bytes(gzip_bytes),
        "sha256": sha256,
        "import_count": import_count,
        "export_count": export_count,
        "section_count": section_count,
    }


def _is_external_url(val: str) -> bool:
    return val.strip().lower().startswith(EXTERNAL_URL_PREFIXES)


class _ExternalResourceParser(HTMLParser):
    """Detect external http(s):// or protocol-relative active/embedded HTML resources."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.violations: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_lower = tag.lower()
        watched = EXTERNAL_TAG_ATTRS.get(tag_lower, ())
        for attr_name, attr_val in attrs:
            if attr_val is None:
                continue
            attr_lower = attr_name.lower()
            if attr_lower == "style" and (
                CSS_URL_RE.search(attr_val) or CSS_IMPORT_RE.search(attr_val)
            ):
                line, _ = self.getpos()
                self.violations.append(
                    f"line {line}: <{tag_lower} style={attr_val!r}>"
                )
                continue
            if attr_lower not in watched:
                continue
            if attr_lower == "srcset":
                for candidate in attr_val.split(","):
                    parts = candidate.strip().split()
                    if parts and _is_external_url(parts[0]):
                        line, _ = self.getpos()
                        self.violations.append(
                            f"line {line}: <{tag_lower} srcset={attr_val!r}>"
                        )
                        break
            elif _is_external_url(attr_val):
                line, _ = self.getpos()
                self.violations.append(
                    f"line {line}: <{tag_lower} {attr_lower}={attr_val!r}>"
                )


def validate_offline_html(html: str) -> None:
    """Ensure the rendered HTML has zero unresolved placeholders, external resources, or network APIs."""
    unresolved = sorted(set(UNRESOLVED_PLACEHOLDER_RE.findall(html)))
    if unresolved:
        raise ValueError(
            f"Unresolved placeholder(s) remain in output HTML: {', '.join(unresolved)}"
        )

    parser = _ExternalResourceParser()
    parser.feed(html)
    parser.close()
    if parser.violations:
        joined = "; ".join(parser.violations)
        raise ValueError(
            f"External active/embedded resource(s) forbidden in offline HTML: {joined}"
        )

    css_import = CSS_IMPORT_RE.search(html)
    if css_import:
        raise ValueError(
            f"External CSS @import forbidden in offline HTML: {css_import.group(0)!r}"
        )

    css_url = CSS_URL_RE.search(html)
    if css_url:
        raise ValueError(
            f"External CSS url() forbidden in offline HTML: {css_url.group(0)!r}"
        )

    js_net = JS_NETWORK_RE.search(html)
    if js_net:
        raise ValueError(
            f"Network API call forbidden in offline HTML: {js_net.group(0)!r}"
        )


def atomic_write_text(out_path: Path, content: str) -> None:
    """Atomically write UTF-8 text via a same-directory temp file + fsync + replace."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(out_path.parent),
            prefix=f".{out_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            tmp_path = Path(handle.name)
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, out_path)
        tmp_path = None
    finally:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def assemble_playground(
    wasm_path: Path,
    template_path: Path,
    out_path: Path,
    require_zero_imports: bool = False,
) -> dict[str, Any]:
    """Read WASM + template, validate invariants, and atomically write the offline HTML."""
    if not wasm_path.is_file():
        raise FileNotFoundError(f"WASM binary not found: {wasm_path}")
    if not template_path.is_file():
        raise FileNotFoundError(f"HTML template not found: {template_path}")

    wasm_bytes = wasm_path.read_bytes()
    wasm_info = inspect_wasm(wasm_bytes)
    if require_zero_imports and wasm_info["import_count"] != 0:
        raise ValueError(
            f"Expected freestanding WASM with 0 imports, found {wasm_info['import_count']} import(s)"
        )

    template_html = template_path.read_text(encoding="utf-8")
    if "__WASM_B64__" not in template_html:
        raise ValueError(
            f"Template {template_path} is missing required '__WASM_B64__' placeholder"
        )

    wasm_b64 = base64.b64encode(wasm_bytes).decode("ascii")
    rendered = (
        template_html.replace("__WASM_B64__", wasm_b64)
        .replace("__WASM_SIZE__", wasm_info["raw_human"])
        .replace("__WASM_GZIP_SIZE__", wasm_info["gzip_human"])
        .replace("__WASM_RAW_BYTES__", str(wasm_info["raw_bytes"]))
        .replace("__WASM_GZIP_BYTES__", str(wasm_info["gzip_bytes"]))
        .replace("__WASM_SHA256__", wasm_info["sha256"])
    )

    validate_offline_html(rendered)
    atomic_write_text(out_path, rendered)

    html_bytes = rendered.encode("utf-8")
    html_size = len(html_bytes)
    html_sha256 = hashlib.sha256(html_bytes).hexdigest()

    return {
        "wasm_path": str(wasm_path),
        "out_path": str(out_path),
        "wasm": wasm_info,
        "html": {
            "bytes": html_size,
            "human": format_bytes(html_size),
            "sha256": html_sha256,
        },
    }


def verify_existing(
    wasm_path: Path,
    html_path: Path | None,
    require_zero_imports: bool = False,
) -> dict[str, Any]:
    """Verify an existing WASM binary (and optional assembled HTML) without rewriting files."""
    if not wasm_path.is_file():
        raise FileNotFoundError(f"WASM binary not found: {wasm_path}")

    wasm_bytes = wasm_path.read_bytes()
    wasm_info = inspect_wasm(wasm_bytes)
    if require_zero_imports and wasm_info["import_count"] != 0:
        raise ValueError(
            f"Expected freestanding WASM with 0 imports, found {wasm_info['import_count']} import(s)"
        )

    result: dict[str, Any] = {
        "wasm_path": str(wasm_path),
        "wasm": wasm_info,
    }

    if html_path is not None:
        if not html_path.is_file():
            raise FileNotFoundError(f"HTML playground not found: {html_path}")
        html_text = html_path.read_text(encoding="utf-8")
        validate_offline_html(html_text)
        html_bytes = html_text.encode("utf-8")
        result["out_path"] = str(html_path)
        result["html"] = {
            "bytes": len(html_bytes),
            "human": format_bytes(len(html_bytes)),
            "sha256": hashlib.sha256(html_bytes).hexdigest(),
        }

    return result


def _print_summary(summary: dict[str, Any], as_json: bool) -> None:
    if as_json:
        print(json.dumps(summary, indent=2, sort_keys=True))
        return

    wasm = summary["wasm"]
    print(f"WASM binary : {summary['wasm_path']}")
    print(
        f"  raw size  : {wasm['raw_bytes']} bytes ({wasm['raw_human']})"
    )
    print(
        f"  gzip size : {wasm['gzip_bytes']} bytes ({wasm['gzip_human']})"
    )
    print(
        f"  sections  : {wasm['section_count']} (imports={wasm['import_count']}, exports={wasm['export_count']})"
    )
    print(f"  sha256    : {wasm['sha256']}")
    if "html" in summary:
        html = summary["html"]
        print(f"HTML output : {summary['out_path']}")
        print(f"  html size : {html['bytes']} bytes ({html['human']})")
        print(f"  sha256    : {html['sha256']}")


def run_self_test() -> int:
    """Run built-in unit tests for WASM framing and offline HTML validation."""
    passed = 0

    def expect_value_error(label: str, fn: Any) -> None:
        nonlocal passed
        try:
            fn()
        except ValueError:
            passed += 1
            return
        raise AssertionError(f"Expected ValueError for {label}, but it succeeded")

    # 1. Valid minimal WASM module (magic + v1 + custom section + custom section)
    valid_wasm = WASM_MAGIC + WASM_VERSION_1 + b"\x00\x02ab\x00\x02cd"
    info = inspect_wasm(valid_wasm)
    assert info["section_count"] == 2 and info["import_count"] == 0
    passed += 1

    # 2. Valid 5-byte ULEB128 with 5th byte <= 0x0F (0xF0000000)
    val, off = _read_uleb128(b"\x80\x80\x80\x80\x0f", 0)
    assert val == 0xF0000000 and off == 5
    passed += 1

    # 3. Overlong 5th-byte ULEB128 (> 0x0F high bits and continuation bit)
    expect_value_error(
        "uleb128 5th byte 0x10", lambda: _read_uleb128(b"\x80\x80\x80\x80\x10", 0)
    )
    expect_value_error(
        "uleb128 6-byte overflow",
        lambda: _read_uleb128(b"\x80\x80\x80\x80\x80\x00", 0),
    )

    # 4. Duplicate non-custom WASM section id=2 (imports)
    dup_sec2 = WASM_MAGIC + WASM_VERSION_1 + b"\x02\x01\x00\x02\x01\x00"
    expect_value_error("duplicate WASM section 2", lambda: inspect_wasm(dup_sec2))

    # 5. Valid offline HTML passes
    validate_offline_html(
        "<!doctype html><html><head><style>body{color:#fff}</style></head>"
        "<body><img src='data:image/png;base64,AA=='><script>const x=1;</script></body></html>"
    )
    passed += 1

    # 6. Negative offline HTML checks
    neg_cases = [
        ("unresolved __CATALOG_*__", "<html><body>__CATALOG_BYTES__</body></html>"),
        ("unresolved __WASM_*__", "<html><body>__WASM_FOO__</body></html>"),
        ("CSS @import https", "<style>@import url(https://cdn.example/a.css);</style>"),
        ("CSS url() http", "<style>.x{background:url('http://cdn.example/a.png')}</style>"),
        ("inline style url()", '<div style="background:url(//cdn.example/bg.png)"></div>'),
        ("img src https", '<img src="https://cdn.example/x.png">'),
        ("img srcset https", '<img srcset="https://cdn.example/x.png 2x">'),
        ("iframe src https", '<iframe src="https://evil.example/frame"></iframe>'),
        ("object data https", '<object data="https://evil.example/obj"></object>'),
        ("embed src https", '<embed src="https://evil.example/emb">'),
        ("audio src https", '<audio src="https://evil.example/a.mp3"></audio>'),
        ("video src https", '<video src="https://evil.example/v.mp4"></video>'),
        ("source src https", '<source src="https://evil.example/s.mp4">'),
        ("form action https", '<form action="https://evil.example/post"></form>'),
        ("JS fetch()", '<script>fetch("https://evil.example/api")</script>'),
        ("JS XMLHttpRequest", "<script>new XMLHttpRequest()</script>"),
        ("JS WebSocket", '<script>new WebSocket("wss://evil.example")</script>'),
        ("JS sendBeacon", '<script>navigator.sendBeacon("https://evil.example")</script>'),
    ]
    for label, snippet in neg_cases:
        expect_value_error(label, lambda s=snippet: validate_offline_html(s))

    print(f"PASS embed_playground self-test: {passed} checks passed.")
    return passed


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Embed bloodflows.wasm into a self-contained offline HTML playground."
    )
    parser.add_argument(
        "--wasm",
        type=Path,
        default=Path("build/bloodflows.wasm"),
        help="Path to compiled wasm32 binary (default: build/bloodflows.wasm)",
    )
    parser.add_argument(
        "--template",
        type=Path,
        default=Path("web/playground.template.html"),
        help="Path to HTML template (default: web/playground.template.html)",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("playground/index.html"),
        help="Output path for single-file offline HTML (default: playground/index.html)",
    )
    parser.add_argument(
        "--inspect-wasm",
        action="store_true",
        help="Only inspect and validate --wasm without reading or writing HTML.",
    )
    parser.add_argument(
        "--check-only",
        action="store_true",
        help="Validate existing --wasm and --out HTML without modifying files.",
    )
    parser.add_argument(
        "--require-zero-imports",
        action="store_true",
        help="Fail if the WASM binary declares any host imports (section id 2).",
    )
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Run built-in unit tests for WASM framing and offline HTML validation.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Print machine-readable JSON summary to stdout.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        if args.self_test:
            run_self_test()
            return 0
        if args.inspect_wasm:
            summary = verify_existing(
                wasm_path=args.wasm,
                html_path=None,
                require_zero_imports=args.require_zero_imports,
            )
        elif args.check_only:
            summary = verify_existing(
                wasm_path=args.wasm,
                html_path=args.out,
                require_zero_imports=args.require_zero_imports,
            )
        else:
            summary = assemble_playground(
                wasm_path=args.wasm,
                template_path=args.template,
                out_path=args.out,
                require_zero_imports=args.require_zero_imports,
            )
    except (FileNotFoundError, ValueError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    _print_summary(summary, as_json=args.json)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
