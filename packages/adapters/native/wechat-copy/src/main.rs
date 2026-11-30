//! Only reads the staging copy; emits authenticated plaintext via stdout.
//! The credential is never in argv or diagnostics.
use sqlite_core::sqlcipher::{decrypt_with, CipherParams, SqlCipherKey};
use std::io::{Read, Write};
fn run() -> Result<(), u8> {
    let mut args = std::env::args_os().skip(1);
    let path = args.next().ok_or(2u8)?;
    let preset = match args.next().as_deref().and_then(|s| s.to_str()) {
        Some("3") => 3,
        Some("4") => 4,
        _ => return Err(2),
    };
    let mut input = Vec::new();
    std::io::stdin()
        .take(4097)
        .read_to_end(&mut input)
        .map_err(|_| 2u8)?;
    let key = match input.split_first() {
        Some((b'p', pass)) if !pass.is_empty() && pass.len() <= 4096 => {
            SqlCipherKey::Passphrase(pass.to_vec())
        }
        Some((b'r', hex)) if hex.len() == 64 => {
            let mut key = [0; 32];
            for (i, pair) in hex.chunks_exact(2).enumerate() {
                key[i] = u8::from_str_radix(std::str::from_utf8(pair).map_err(|_| 2u8)?, 16)
                    .map_err(|_| 2u8)?;
            }
            SqlCipherKey::RawKey(key)
        }
        _ => return Err(2),
    };
    input.fill(0);
    const MAX_COPY: u64 = 256 * 1024 * 1024;
    let file = std::fs::File::open(path).map_err(|_| 2u8)?;
    let metadata = file.metadata().map_err(|_| 2u8)?;
    if !metadata.is_file() || metadata.len() > MAX_COPY {
        return Err(2);
    }
    let mut data = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_COPY + 1)
        .read_to_end(&mut data)
        .map_err(|_| 2u8)?;
    if data.len() as u64 != metadata.len() {
        return Err(2);
    }
    let result = decrypt_with(
        &data,
        &key,
        &CipherParams::compatibility(preset).ok_or(2u8)?,
    )
    .map_err(|_| 3u8)?;
    std::io::stdout()
        .write_all(&result.plaintext)
        .map_err(|_| 2u8)
}
fn main() {
    if let Err(code) = run() {
        std::process::exit(i32::from(code));
    }
}
