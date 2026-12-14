"""Exercise the release helper as a subprocess, with credentials only on stdin."""
import hashlib
import hmac
import importlib.util
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / ".work/wechat-copy/release" / ("mailuo-wechat-copy.exe" if os.name == "nt" else "mailuo-wechat-copy")
ORACLE = ROOT / "third-party/LovelyCarve/src-tauri/vendor/sqlite-core/tests/data/sqlcipher"
spec = importlib.util.spec_from_file_location("fixture", ROOT / "scripts/synthetic-wechat.py")
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)

def run(path, key, preset="4", output=subprocess.PIPE, bounded=False):
    options = {}
    if bounded and sys.platform == "linux":
        import resource
        def limit():
            resource.setrlimit(resource.RLIMIT_AS, (64 << 20, 64 << 20))
        options["preexec_fn"] = limit
    return subprocess.run([HELPER, path, preset], input=key, stdout=output, stderr=subprocess.PIPE,
                          timeout=90, **options)

class WechatCopy(unittest.TestCase):
    def test_oracles_and_errors(self):
        key = b"pcorrect horse battery staple"  # public oracle passphrase
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "private-source-name"
            for preset in ("3", "4"):
                payload = (ORACLE / f"enc_v{preset}.db").read_bytes()
                path.write_bytes(payload)
                result = run(path, key, preset)
                self.assertEqual((result.returncode, result.stderr), (0, b""))
                with sqlite3.connect(":memory:") as db:
                    db.deserialize(result.stdout)
                    self.assertEqual(db.execute("select name from t order by id").fetchall(),
                                     [("alpha",), ("bravo",), ("unicode-snow",)])
                for data, credential, code, category in (
                    (payload, b"r" + b"z" * 64, 2, "invalid_input"),
                    (payload, b"p" + b"x" * 4097, 2, "invalid_input"),
                    (payload, b"pincorrect synthetic credential", 3, "key_or_profile"),
                    (payload[:-1], key, 4, "corrupt_page"),
                    (b"", key, 4, "corrupt_page"),
                    (payload[:-96] + bytes([payload[-96] ^ 1]) + payload[-95:], key, 4, "corrupt_page"),
                ):
                    path.write_bytes(data)
                    failed = run(path, credential, preset)
                    self.assertEqual((failed.returncode, failed.stderr),
                                     (code, ('{"category":"' + category + '"}\n').encode()))
            path.unlink()
            result = run(path, key)
            self.assertEqual((result.returncode, result.stderr), (5, b'{"category":"io"}\n'))

    def test_large_copy(self):
        # A real overflow BLOB crosses the former cap. Verify the last value in the recovered DB.
        with tempfile.TemporaryDirectory() as folder:
            plain, encrypted, recovered = [Path(folder)/name for name in ("source", "copy", "result")]
            fixture.create_reserved(plain)
            size = 256 << 20
            with sqlite3.connect(plain) as db:
                db.execute("create table large(payload blob)")
                db.execute("insert into large values(zeroblob(?))", (size,))
                with db.blobopen("large", "payload", 1) as blob:
                    blob.seek(size-4)
                    blob.write(b"tail")
            key = os.urandom(32)
            auth = hashlib.pbkdf2_hmac("sha512", key, bytes(v ^ 0x3a for v in fixture.SALT), 2, 32)
            with plain.open("rb") as src, encrypted.open("wb") as dst:
                number = 0
                while page := src.read(fixture.PAGE):
                    number += 1
                    index = number.to_bytes(4, "little")
                    iv = index.ljust(16, b"\0")
                    start = 16 if number == 1 else 0
                    enc = fixture.Cipher(fixture.algorithms.AES(key), fixture.modes.CBC(iv)).encryptor()
                    payload = enc.update(page[start:-fixture.RESERVE]) + enc.finalize() + iv
                    dst.write(fixture.SALT[:start] + payload + hmac.digest(auth, payload+index, "sha512"))
            self.assertGreater(encrypted.stat().st_size, size)
            with recovered.open("wb") as out:
                result = run(encrypted, b"r" + key.hex().encode(), output=out, bounded=True)
            self.assertEqual((result.returncode, result.stderr), (0, b""))
            self.assertEqual(recovered.stat().st_size, plain.stat().st_size)
            with sqlite3.connect(recovered) as db, db.blobopen("large", "payload", 1, readonly=True) as blob:
                blob.seek(size-4)
                self.assertEqual(blob.read(), b"tail")

if __name__ == "__main__":
    unittest.main()
