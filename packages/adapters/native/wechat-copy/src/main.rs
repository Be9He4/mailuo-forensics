//! SQLCipher compatibility 3/4, following the pinned sqlite-core profiles.
//! Only authenticated pages reach stdout; the caller publishes after success.
use aes::Aes256;
use cipher::{block_padding::NoPadding, BlockDecryptMut, KeyIvInit};
use hmac::{Hmac, Mac};
use sha1::Sha1;
use sha2::Sha512;
use std::io::{self, BufReader, BufWriter, Read, Write};
use zeroize::Zeroizing;

#[derive(Clone, Copy)]
enum Failure {
    Input = 2,
    Key,
    Corrupt,
    Io,
    TooLarge,
}
impl From<io::Error> for Failure {
    fn from(_: io::Error) -> Self {
        Self::Io
    }
}
fn run() -> Result<(), Failure> {
    let mut args = std::env::args_os().skip(1);
    let path = args.next().ok_or(Failure::Input)?;
    let (size, reserve, tag, rounds) = match args.next().as_deref().and_then(|s| s.to_str()) {
        Some("3") => (1024usize, 48, 20, 64_000),
        Some("4") => (4096usize, 80, 64, 256_000),
        _ => return Err(Failure::Input),
    };
    if args.next().is_some() {
        return Err(Failure::Input);
    }
    let file = std::fs::File::open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(Failure::Io);
    }
    if meta.len() == 0 || meta.len() % size as u64 != 0 {
        return Err(Failure::Corrupt);
    }
    let count = u32::try_from(meta.len() / size as u64).map_err(|_| Failure::TooLarge)?;
    let mut reader = BufReader::new(file);
    let mut writer = BufWriter::new(io::stdout().lock());
    let mut page = vec![0; size];
    reader.read_exact(&mut page)?;
    let derive = |pw: &[u8], salt: &[u8], n, out: &mut [u8]| {
        if tag == 20 {
            pbkdf2::pbkdf2_hmac::<Sha1>(pw, salt, n, out);
        } else {
            pbkdf2::pbkdf2_hmac::<Sha512>(pw, salt, n, out);
        }
    };
    let mut input = Zeroizing::new(Vec::with_capacity(4098));
    io::stdin().take(4098).read_to_end(&mut input)?;
    let mut enc = Zeroizing::new([0; 32]);
    match input.split_first() {
        Some((b'p', pw)) if !pw.is_empty() && pw.len() <= 4096 => {
            derive(pw, &page[..16], rounds, &mut enc[..])
        }
        Some((b'r', hex)) if hex.len() == 64 && hex.iter().all(u8::is_ascii_hexdigit) => {
            for (byte, pair) in enc.iter_mut().zip(hex.chunks_exact(2)) {
                *byte =
                    u8::from_str_radix(std::str::from_utf8(pair).map_err(|_| Failure::Input)?, 16)
                        .map_err(|_| Failure::Input)?;
            }
        }
        _ => return Err(Failure::Input),
    }
    drop(input);
    let mut salt = [0; 16];
    for (dst, src) in salt.iter_mut().zip(&page) {
        *dst = src ^ 0x3a;
    }
    let mut auth = Zeroizing::new([0; 32]);
    derive(&enc[..], &salt, 2, &mut auth[..]);
    for number in 1..=count {
        if number != 1 {
            reader.read_exact(&mut page)?;
        }
        let start = if number == 1 { 16 } else { 0 };
        let end = size - reserve;
        let (body, tail) = page.split_at_mut(end);
        macro_rules! verify {
            ($digest:ty) => {{
                let mut mac =
                    Hmac::<$digest>::new_from_slice(&auth[..]).map_err(|_| Failure::Input)?;
                mac.update(&body[start..]);
                mac.update(&tail[..16]);
                mac.update(&number.to_le_bytes());
                mac.verify_slice(&tail[16..16 + tag]).is_ok()
            }};
        }
        if !(if tag == 20 {
            verify!(Sha1)
        } else {
            verify!(Sha512)
        }) {
            return Err(if number == 1 {
                Failure::Key
            } else {
                Failure::Corrupt
            });
        }
        cbc::Decryptor::<Aes256>::new_from_slices(&enc[..], &tail[..16])
            .map_err(|_| Failure::Corrupt)?
            .decrypt_padded_mut::<NoPadding>(&mut body[start..])
            .map_err(|_| Failure::Corrupt)?;
        if number == 1 {
            if body[16..18] != (size as u16).to_be_bytes()
                || !matches!(body[18], 1 | 2)
                || !matches!(body[19], 1 | 2)
                || body[20] < reserve as u8
                || body[21..24] != [64, 32, 32]
            {
                return Err(Failure::Corrupt);
            }
            body[..16].copy_from_slice(b"SQLite format 3\0");
        }
        writer.write_all(&page)?;
    }
    if reader.read(&mut [0])? != 0 {
        return Err(Failure::Corrupt);
    }
    writer.flush()?;
    Ok(())
}
fn main() {
    if let Err(error) = run() {
        let category = match error {
            Failure::Input => "invalid_input",
            Failure::Key => "key_or_profile",
            Failure::Corrupt => "corrupt_page",
            Failure::Io => "io",
            Failure::TooLarge => "too_large",
        };
        eprintln!("{{\"category\":\"{}\"}}", category);
        std::process::exit(error as i32);
    }
}
