#!/usr/bin/env bash
# Execute the shared PE/preview and derived Mark projections without Windows APIs.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/third-party/LovelyWinInspect/src"
work="$(mktemp -d)"
trap 'rm -r "$work"' EXIT
mkdir -p "$work/src"
cat > "$work/Cargo.toml" <<'TOML'
[package]
name = "wi-interactive-synthetic-tests"
version = "0.1.0"
edition = "2024"
[dependencies]
chrono = { version = "=0.4.45", features = ["serde"] }
serde = { version = "1", features = ["derive"] }
serde_json = { version = "=1.0.154", features = ["arbitrary_precision"] }
sha2 = "=0.10.9"
TOML
cat > "$work/src/lib.rs" <<EOF_RUST
#![allow(dead_code, unexpected_cfgs)]
const PRESERVE_REPORT_OFFSETS: bool = true;
#[path = "$src/model.rs"]
mod model;
#[path = "$src/report_snapshot.rs"]
mod report_snapshot;
mod collect {
    pub mod util {
        pub fn unix_to_local(seconds: i64, nanos: u32) -> Option<crate::model::Time> {
            chrono::DateTime::from_timestamp(seconds, nanos).map(|t| t.with_timezone(&chrono::Local))
        }
    }
    #[path = "$src/collect/pe.rs"]
    pub mod pe;
}
mod live {
    #[path = "$src/worker/live/preview.rs"]
    mod preview;
}
mod offline {
    fn sha(bytes: &[u8]) -> String {
        use sha2::{Digest, Sha256};
        format!("{:x}", Sha256::digest(bytes))
    }
    #[path = "$src/worker/offline/marks.rs"]
    mod marks;
}
EOF_RUST
cargo test --manifest-path "$work/Cargo.toml" --offline preview::tests
cargo test --manifest-path "$work/Cargo.toml" --offline offline::marks::tests
