#!/usr/bin/env bash
# Build the fixed CLI with production plugin discovery and no optimization.
# The ordinary debug build treats the upstream linuxinfo manifest as bundled,
# even without its library, so it cannot exercise package install/uninstall.
set -eu
cd "$(dirname "$0")/.."
export CARGO_PROFILE_DEV_DEBUG_ASSERTIONS=false CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_DEV_INCREMENTAL=false
export OPENSSL_DIR="${OPENSSL_DIR:-$PWD/.tools/openssl-linux-x64}"
export OPENSSL_LIB="${OPENSSL_LIB:-$OPENSSL_DIR/lib}"
cargo build --locked --manifest-path third-party/LovelyCarve/src-tauri/Cargo.toml --bin lovelycarve-cli --target-dir "$PWD/.work/lc17-cli" "$@"
