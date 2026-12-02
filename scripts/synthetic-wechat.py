"""Synthetic standalone SQLite + authenticated SQLCipher 4. No application/user data.
Requires a SQLite library with SQLITE_FCNTL_RESERVE_BYTES and Python cryptography.
"""
import argparse
import ctypes as c
import ctypes.util
import hashlib
import hmac
import sqlite3
import sys
from pathlib import Path

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

KEY = bytes(range(32))
SALT = b"mailuo-fixture!!"
PAGE = 4096
RESERVE = 80

SCHEMA = """
CREATE TABLE Contact(UserName TEXT PRIMARY KEY, NickName TEXT);
INSERT INTO Contact VALUES ('synthetic_lab', '合成联系人');
CREATE TABLE Session(UserName TEXT PRIMARY KEY, Content TEXT, nTime INTEGER);
INSERT INTO Session VALUES ('synthetic_lab', '合成会话', 1700000000);
CREATE TABLE MSG(localId INTEGER PRIMARY KEY, MsgSvrID INTEGER, StrTalker TEXT,
  Sender TEXT, IsSender INTEGER, StrContent TEXT, CreateTime INTEGER, ImgPath TEXT);
WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<55)
INSERT INTO MSG SELECT x, 9007199254741000+x, 'synthetic_lab', '合成发送者', x%2,
  CASE WHEN x=55 THEN '蓝鲸线索 synthetic match' ELSE '合成消息 ' || x END,
  CASE WHEN x=55 THEN 1700000055000 ELSE 1700000000+x END,
  CASE WHEN x=55 THEN 'FileStorage/pixel.png' END FROM n;
"""

def create_reserved(path: Path):
    if sys.platform == "win32":
        bundled = Path(sys.base_prefix) / "DLLs" / "sqlite3.dll"
        name = str(bundled) if bundled.is_file() else None
    else:
        name = ctypes.util.find_library("sqlite3")
    if not name:
        raise RuntimeError("SQLite shared library not found for synthetic reserve bytes")
    lib = c.CDLL(name)
    lib.sqlite3_open.argtypes = [c.c_char_p, c.POINTER(c.c_void_p)]
    lib.sqlite3_exec.argtypes = [c.c_void_p, c.c_char_p, c.c_void_p, c.c_void_p, c.c_void_p]
    lib.sqlite3_file_control.argtypes = [c.c_void_p, c.c_char_p, c.c_int, c.c_void_p]
    lib.sqlite3_close.argtypes = [c.c_void_p]
    db = c.c_void_p()
    if lib.sqlite3_open(str(path).encode("utf-8"), c.byref(db)):
        raise RuntimeError("could not create synthetic SQLite")
    try:
        reserve = c.c_int(RESERVE)
        if lib.sqlite3_file_control(db, b"main", 38, c.byref(reserve)):
            raise RuntimeError("SQLite does not support reserve bytes")
        if lib.sqlite3_exec(db, ("PRAGMA page_size=4096;" + SCHEMA).encode(), None, None, None):
            raise RuntimeError("synthetic schema creation failed")
    finally:
        lib.sqlite3_close(db)

def encrypt(data: bytes):
    assert len(data) % PAGE == 0 and data[20] == RESERVE
    mac_key = hashlib.pbkdf2_hmac("sha512", KEY, bytes(byte ^ 0x3a for byte in SALT), 2, dklen=32)
    output = bytearray()
    for number, offset in enumerate(range(0, len(data), PAGE), 1):
        iv = hashlib.sha256(b"synthetic-IV" + number.to_bytes(4, "little")).digest()[:16]
        body = data[offset + (16 if number == 1 else 0):offset + PAGE - RESERVE]
        enc = Cipher(algorithms.AES(KEY), modes.CBC(iv)).encryptor()
        payload = enc.update(body) + enc.finalize() + iv
        output += (SALT if number == 1 else b"") + payload + hmac.digest(mac_key, payload + number.to_bytes(4, "little"), "sha512")
    return output

def main(root: Path):
    import base64
    account = root / "WeChat Files" / "synthetic_account"
    storage = account / "FileStorage"
    storage.mkdir(parents=True)
    storage.joinpath("pixel.png").write_bytes(base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII="
    ))
    with sqlite3.connect(account / "MicroMsg.db") as db:
        db.executescript(SCHEMA)
    staged = account / "synthetic-stage.sqlite"
    create_reserved(staged)
    account.joinpath("MSG0.db").write_bytes(encrypt(staged.read_bytes()))
    staged.unlink()
    modern = root / "xwechat_files" / "wxid_synthetic" / "db_storage"
    modern.mkdir(parents=True)
    digest = hashlib.md5(b"synthetic_lab").hexdigest()
    with sqlite3.connect(modern / "message_0.db") as db:
        db.executescript(f"""
        CREATE TABLE Msg_{digest}(local_id INTEGER PRIMARY KEY, server_id INTEGER,
          real_sender_id INTEGER, message_content TEXT, create_time INTEGER);
        INSERT INTO Msg_{digest} VALUES (42,9223372036854775806,2,'合成现代分表',1700000100);
        """)
    with sqlite3.connect(modern / "session.db") as db:
        db.executescript("""
        CREATE TABLE SessionTable(username TEXT PRIMARY KEY,last_msg_content TEXT,last_timestamp INTEGER);
        INSERT INTO SessionTable VALUES ('synthetic_lab','合成现代会话',1700000100);
        """)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    main(parser.parse_args().output)
