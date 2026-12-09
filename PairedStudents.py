"""Accounts saved on a single Tuddy pairing PC, separate from website accounts."""

from contextlib import closing, contextmanager
from hashlib import pbkdf2_hmac
import os
from pathlib import Path
import re
import secrets
import sqlite3

from fastapi import HTTPException


DEMO_EMAIL = "student@gmail.com"
_ROUNDS = 600_000
_atom = r"[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+"
_label = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
_email = re.compile(rf"{_atom}(?:\.{_atom})*@(?:{_label}\.)+{_label}")


def valid_signup_email(email: str) -> bool:
    return (len(email) <= 254 and len(email.partition("@")[0]) <= 64
            and _email.fullmatch(email) is not None)


class PairedStudents:
    def __init__(self):
        base = os.getenv("LOCALAPPDATA") or os.getenv("XDG_DATA_HOME") or Path.home() / ".local" / "share"
        self.path = Path(base) / "Tuddy" / "paired-students.sqlite3"

    @contextmanager
    def _database(self):
        try:
            self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with closing(sqlite3.connect(self.path)) as db, db:
                db.execute("CREATE TABLE IF NOT EXISTS students "
                           "(email TEXT PRIMARY KEY NOT NULL, salt BLOB NOT NULL, "
                           "rounds INTEGER NOT NULL, password_hash BLOB NOT NULL)")
                yield db
        except (OSError, sqlite3.Error) as exc:
            raise HTTPException(503, {"code": "student_store"}) from exc

    def create(self, email: str, password: str) -> None:
        if email == DEMO_EMAIL:
            raise HTTPException(409, {"code": "student_exists"})
        salt = secrets.token_bytes(16)
        digest = pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _ROUNDS)
        with self._database() as db:
            inserted = db.execute("INSERT INTO students(email, salt, rounds, password_hash) "
                                  "VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING",
                                  (email, salt, _ROUNDS, digest))
            if not inserted.rowcount:
                raise HTTPException(409, {"code": "student_exists"})

    def matches(self, email: str, password: str) -> bool:
        with self._database() as db:
            row = db.execute("SELECT salt, rounds, password_hash FROM students WHERE email = ?",
                             (email,)).fetchone()
        salt, rounds, expected = row or (bytes(16), _ROUNDS, bytes(32))
        digest = pbkdf2_hmac("sha256", password.encode("utf-8"), salt, rounds)
        return secrets.compare_digest(digest, expected) and row is not None
