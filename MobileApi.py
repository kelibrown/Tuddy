"""Local mobile adapter for Tuddy's existing authenticated study workflows.

Run with one Uvicorn worker. Conversations are temporary and scoped to a
login token. Uvicorn binds to loopback by default; only bind to the LAN for
testing on a trusted network. Keep the database, auth and OpenAI keys here.
"""

from collections import OrderedDict
from contextlib import contextmanager
from copy import deepcopy
from dataclasses import dataclass, field
from hashlib import sha256
import json
import logging
import os
from pathlib import Path
from sys import getsizeof
from threading import Lock
from time import monotonic
from uuid import uuid4

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

import TuddyServices as services
from MobileAttachment import MAX_REQUEST_BYTES, Upload, prepare_attachment
from MobilePairing import PhoneLink, local_address, print_addresses, tutor_response
from PairedStudents import valid_signup_email

load_dotenv(Path(__file__).resolve().with_name(".env"))

app = FastAPI(title="Tuddy Mobile API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:8081", "http://127.0.0.1:8081"],
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)
_logger = logging.getLogger(__name__)
_bearer = HTTPBearer(auto_error=False)
# Only the explicit --pair entry point enables PC login, never the normal ASGI app.
_phone: PhoneLink | None = None

_MAX_CONVERSATIONS = 128
_MAX_PER_LOGIN = 12
_MAX_PENDING_TURNS = 3
_MAX_MESSAGES = 16
_MAX_REPLY_CHARS = 20_000
_MAX_QUIZ_CHARS = 36_000
_MAX_CACHED_FILES = 64 * 1024 * 1024
_IDLE_TIMEOUT = 30 * 60
_LOGIN_UNAVAILABLE = "Login is unavailable right now."
_LOGIN_AGAIN = "Please log in again to use Tuddy."
_TUTOR_FAILURE = "Something went wrong while processing the request. Check the PyCharm console."


class _RequestBody(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class LoginBody(_RequestBody):
    email: str = Field(min_length=1, max_length=254)
    password: SecretStr = Field(min_length=1, max_length=1024)

    @field_validator("email")
    @classmethod
    def _email_present(cls, value: str) -> str:
        value = value.strip()
        if not value or "@" not in value or any(c.isspace() for c in value):
            raise ValueError("Use an email address.")
        return value


class PairBody(_RequestBody):
    code: str = Field(pattern=r"^[0-9]{8}$", repr=False)


class PairResult(BaseModel):
    ticket: str = Field(repr=False)


class StudentLoginBody(LoginBody):
    ticket: SecretStr = Field(min_length=1, max_length=128)


class StudentSignupBody(StudentLoginBody):
    password: SecretStr = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def _valid_signup_email(cls, value: str) -> str:
        if not valid_signup_email(value):
            raise ValueError("Use an email address.")
        return value

    @field_validator("password")
    @classmethod
    def _nonblank_password(cls, value: SecretStr) -> SecretStr:
        if value.get_secret_value().isspace():
            raise ValueError("Enter a password.")
        return value


class ChatBody(_RequestBody):
    message: str = Field(min_length=1, max_length=8000)
    attachment: Upload | None = Field(default=None, repr=False)
    conversation_id: str | None = Field(
        default=None,
        pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    )

    @field_validator("message")
    @classmethod
    def _message_present(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter a message.")
        return value


class LoginResult(BaseModel):
    token: str


class ChatResult(BaseModel):
    reply: str
    conversation_id: str


@dataclass
class _Conversation:
    owner: bytes
    history: list[dict[str, str]] = field(default_factory=list)
    quiz_state: dict = field(default_factory=dict)
    attachment: dict | None = field(default=None, repr=False)
    last_used: float = field(default_factory=monotonic)
    pending: int = 0
    turn_lock: Lock = field(default_factory=Lock)


_conversations: OrderedDict[str, _Conversation] = OrderedDict()
_cache_lock = Lock()


@app.exception_handler(RequestValidationError)
async def _invalid_input(_request: Request, _error: RequestValidationError):
    # FastAPI's normal validation errors can echo the submitted password.
    return JSONResponse(status_code=422, content={"detail": "Check the submitted fields."})


class _LimitUpload:
    """Bound the incoming JSON before parsing, including chunked phone requests."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] != "POST":
            return await self.app(scope, receive, send)
        remaining = MAX_REQUEST_BYTES

        async def limited_receive():
            nonlocal remaining
            event = await receive()
            remaining -= len(event.get("body", b""))
            if remaining < 0:
                raise HTTPException(413, {"code": "attachment_too_large"})
            return event

        await self.app(scope, limited_receive, send)


app.add_middleware(_LimitUpload)


@app.middleware("http")
async def _no_cache(request: Request, call_next):
    if _phone is not None and (not request.client or not local_address(request.client.host)):
        return JSONResponse(status_code=403, content={"detail": "Use a private network."})
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


def _unauthorized(detail: str = _LOGIN_AGAIN) -> HTTPException:
    return HTTPException(401, detail, headers={"WWW-Authenticate": "Bearer"})


def _require_token(token: str) -> None:
    if _phone is not None:
        if not _phone.valid(token):
            raise _unauthorized()
        return
    try:
        valid = services.validate_student_access(token)
    except Exception as error:
        _logger.warning("Mobile auth validation failed (%s)", type(error).__name__)
        raise HTTPException(503, "Account validation is temporarily unavailable.") from None
    if not valid:
        raise _unauthorized()


def _authenticated_token(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> str:
    token = credentials.credentials if credentials is not None else ""
    if not token or len(token) > 4096 or any(c.isspace() for c in token):
        raise _unauthorized()
    _require_token(token)
    return token


def _owner_key(token: str) -> bytes:
    # Avoid storing bearer credentials in the conversation index.
    return sha256(token.encode("utf-8")).digest()


def _forget_login(token: str) -> None:
    owner = _owner_key(token)
    with _cache_lock:
        for key in [key for key, entry in _conversations.items() if entry.owner == owner]:
            del _conversations[key]


def _evict_idle(owner: bytes | None = None) -> bool:
    for key, entry in _conversations.items():
        if not entry.pending and (owner is None or entry.owner == owner):
            del _conversations[key]
            return True
    return False


def _trim_file_cache():
    # Keep one current file per chat. Expire the oldest idle file chats first;
    # never silently continue a chat without the material the user sees.
    size = 0
    for key in reversed(list(_conversations)):
        entry = _conversations[key]
        if entry.attachment is None:
            continue
        cost = sum(getsizeof(value) for value in entry.attachment.values())
        if size + cost > _MAX_CACHED_FILES and not entry.pending:
            del _conversations[key]
        else:
            size += cost


@contextmanager
def _reserve_conversation(token: str, conversation_id: str | None):
    owner = _owner_key(token)
    now = monotonic()
    with _cache_lock:
        expired = [
            key for key, entry in _conversations.items()
            if not entry.pending and now - entry.last_used >= _IDLE_TIMEOUT
        ]
        for key in expired:
            del _conversations[key]
        if conversation_id is None:
            owned = sum(entry.owner == owner for entry in _conversations.values())
            if owned >= _MAX_PER_LOGIN and not _evict_idle(owner):
                raise HTTPException(429, "Too many active conversations. Try again shortly.")
            if len(_conversations) >= _MAX_CONVERSATIONS and not _evict_idle():
                raise HTTPException(429, "Tuddy is busy. Try again shortly.")
            conversation_id = str(uuid4())
            conversation = _Conversation(owner=owner)
            _conversations[conversation_id] = conversation
        else:
            conversation = _conversations.get(conversation_id)
            if conversation is None or conversation.owner != owner:
                raise HTTPException(404, "Conversation not found. Start a new chat.")
        if conversation.pending >= _MAX_PENDING_TURNS:
            raise HTTPException(429, "Wait for Tuddy's current reply and try again.")
        conversation.pending += 1
        _conversations.move_to_end(conversation_id)
    try:
        yield conversation_id, conversation
    finally:
        with _cache_lock:
            conversation.pending -= 1
            conversation.last_used = monotonic()
            if _conversations.get(conversation_id) is conversation:
                if not conversation.history and not conversation.pending:
                    del _conversations[conversation_id]
                else:
                    _conversations.move_to_end(conversation_id)
                    if conversation.attachment:
                        _trim_file_cache()


@app.get("/api/mobile/health")
def health():
    return {"service": "tuddy-mobile", "pairing": _phone is not None}


@app.post("/api/mobile/pair", response_model=PairResult)
def pair(body: PairBody):
    if _phone is None:
        raise HTTPException(403, {"code": "pair_disabled"})
    ticket, previous = _phone.exchange(body.code)
    if previous:
        _forget_login(previous)
    return PairResult(ticket=ticket)


@app.post("/api/mobile/student-login", response_model=LoginResult)
def student_login(body: StudentLoginBody):
    if _phone is None:
        raise HTTPException(403, {"code": "pair_disabled"})
    token = _phone.student_login(
        body.ticket.get_secret_value(), body.email, body.password.get_secret_value()
    )
    return LoginResult(token=token)


@app.post("/api/mobile/student-signup", status_code=201)
def student_signup(body: StudentSignupBody):
    if _phone is None:
        raise HTTPException(403, {"code": "pair_disabled"})
    _phone.student_signup(
        body.ticket.get_secret_value(), body.email, body.password.get_secret_value()
    )
    return {"created": True}


@app.post("/api/mobile/login", response_model=LoginResult)
def login(body: LoginBody):
    if _phone is not None:
        raise HTTPException(403, "Use the PC pairing code.")
    required = ("AUTH_SECRET_KEY", "DB_HOST", "DB_NAME", "DB_USER")
    try:
        port = int(os.getenv("DB_PORT", "3306"))
    except ValueError:
        port = 0
    if not 1 <= port <= 65535 or any(not os.getenv(k, "").strip() for k in required):
        raise HTTPException(503, {"code": "account_config"})
    try:
        status, token = services.authenticate_student(body.email, body.password.get_secret_value())
    except Exception as error:
        _logger.warning("Mobile sign-in failed (%s)", type(error).__name__)
        raise HTTPException(503, _LOGIN_UNAVAILABLE) from None
    if not isinstance(token, str) or not token:
        if status == _LOGIN_UNAVAILABLE:
            raise HTTPException(503, _LOGIN_UNAVAILABLE)
        raise _unauthorized("Incorrect email or password.")
    return LoginResult(token=token)


@app.post("/api/mobile/chat", response_model=ChatResult)
def chat(body: ChatBody, token: str = Depends(_authenticated_token)):
    # Only the authenticated student's current chat supplies file context.
    if _phone is None and not os.getenv("OPENAI_API_KEY", "").strip():
        raise HTTPException(503, "The tutor is not configured on the server.")
    with _reserve_conversation(token, body.conversation_id) as (key, conversation):
        with conversation.turn_lock:
            with _cache_lock:
                if _conversations.get(key) is not conversation:
                    raise _unauthorized()
            try:
                _require_token(token)
                attachment = prepare_attachment(body.attachment) if body.attachment else conversation.attachment
                if _phone is not None:
                    reply = _phone.reply(body.message, conversation.history, attachment)
                    quiz_state = {}
                elif attachment is not None:
                    # The shared website quiz workflow is text-only. Use the
                    # team's configured model for mobile file conversations.
                    from openai import OpenAI
                    with OpenAI(timeout=65, max_retries=0) as client:
                        reply = tutor_response(
                            client, os.getenv("OPENAI_MODEL", "gpt-6-luna"),
                            body.message, conversation.history, attachment
                        )
                    quiz_state = {}
                else:
                    reply, quiz_state = services.tutor_reply(
                        body.message, deepcopy(conversation.history), deepcopy(conversation.quiz_state), token
                    )
            except HTTPException:
                raise
            except Exception as error:
                _logger.warning("Mobile tutor request failed (%s)", type(error).__name__)
                raise HTTPException(502, "The tutor could not reply right now. Try again.") from None
            if reply == _LOGIN_AGAIN:
                raise _unauthorized()
            # A logout or revocation can happen while the model is generating.
            _require_token(token)
            try:
                good_reply = isinstance(reply, str) and 0 < len(reply) <= _MAX_REPLY_CHARS and reply.strip()
                good_quiz = isinstance(quiz_state, dict) and len(json.dumps(quiz_state)) <= _MAX_QUIZ_CHARS
                if not good_reply or not good_quiz or reply == _TUTOR_FAILURE:
                    raise ValueError("Unusable tutor response")
            except (ValueError, TypeError, RecursionError):
                raise HTTPException(502, "The tutor could not reply right now. Try again.") from None
            with _cache_lock:
                if _conversations.get(key) is not conversation:
                    raise _unauthorized()
                conversation.quiz_state = quiz_state
                conversation.attachment = attachment
                conversation.history.extend((
                    {"role": "user", "content": body.message},
                    {"role": "assistant", "content": reply},
                ))
                del conversation.history[:-_MAX_MESSAGES]
            return ChatResult(reply=reply, conversation_id=key)


@app.post("/api/mobile/logout", status_code=204, response_class=Response)
def logout(token: str = Depends(_authenticated_token)):
    if _phone is not None:
        _phone.logout(token)
        _forget_login(token)
        return Response(status_code=204)
    try:
        success, _status = services.sign_out_student(token)
    except Exception as error:
        _logger.warning("Mobile sign-out failed (%s)", type(error).__name__)
        raise HTTPException(503, "Logout is temporarily unavailable. Try again.") from None
    if not success:
        raise HTTPException(503, "Logout is temporarily unavailable. Try again.")
    _forget_login(token)
    return Response(status_code=204)


def _key_window():
    """A masked, local-only key entry dialog for Windows PowerShell users."""
    import tkinter as tk
    from tkinter import ttk

    win = tk.Tk()
    win.withdraw()
    win.title("Tuddy | Live AI")
    win.resizable(False, False)
    win.attributes("-topmost", True)
    box = ttk.Frame(win, padding=20)
    box.grid()
    ttk.Label(box, text="OpenAI API key", font=("Segoe UI", 14, "bold")).grid(
        row=0, column=0, columnspan=2, sticky="w")
    ttk.Label(box, text="Copy your new key, then select Paste key.").grid(
        row=1, column=0, columnspan=2, sticky="w", pady=(4, 12))
    entry = ttk.Entry(box, width=42, show="*", exportselection=False)
    entry.grid(row=2, column=0, sticky="ew", padx=(0, 8))
    status = ttk.Label(box, text="The key stays on this PC and is not saved to a file.")
    status.grid(row=3, column=0, columnspan=2, sticky="w", pady=(8, 16))
    result = None

    def paste(event=None):
        try:
            value = win.clipboard_get().strip()
        except tk.TclError:
            value = ""
        entry.delete(0, "end")
        if value.startswith("sk-") and not any(c.isspace() for c in value):
            entry.insert(0, value)
            entry.xview_moveto(1)
            status.configure(text="Key pasted. Select Start server to continue.")
        else:
            status.configure(text="Copy just the OpenAI key, then try Paste key again.")
        entry.focus_set()
        return "break"

    def start(event=None):
        nonlocal result
        value = entry.get().strip()
        if not value.startswith("sk-") or len(value) < 20 or not value.isascii() or any(c.isspace() for c in value):
            status.configure(text="Enter a complete OpenAI API key, then try again.")
            return
        result = value
        win.destroy()

    ttk.Button(box, text="Paste key", command=paste).grid(row=2, column=1)
    ttk.Button(box, text="Start server", command=start).grid(row=4, column=0, columnspan=2, sticky="ew")
    entry.bind("<<Paste>>", paste)
    win.bind("<Return>", start)
    win.bind("<Escape>", lambda event: win.destroy())
    win.update_idletasks()
    x = max(0, (win.winfo_screenwidth() - win.winfo_reqwidth()) // 2)
    y = max(0, (win.winfo_screenheight() - win.winfo_reqheight()) // 2)
    win.geometry(f"+{x}+{y}")
    win.deiconify()
    entry.focus_set()
    win.mainloop()
    if result is None:
        raise SystemExit("Cancelled. The server was not started.")
    return result


def _read_pair_key():
    import sys
    from getpass import getpass

    if sys.platform == "win32":
        try:
            import tkinter
        except ImportError:
            pass
        else:
            try:
                return _key_window()
            except tkinter.TclError:
                pass
        print("The popup is unavailable. Use the PowerShell prompt below.")
    if not sys.stdin.isatty():
        raise SystemExit("Open PowerShell and run this command directly.")
    if sys.version_info >= (3, 14):
        return getpass("Paste the OpenAI key, then press Enter: ", echo_char="*").strip()
    return getpass("Paste the OpenAI key once (hidden), then press Enter: ").strip()


if __name__ == "__main__":
    import argparse

    import uvicorn
    from openai import OpenAI

    parser = argparse.ArgumentParser(description="Start the Tuddy mobile API.")
    parser.add_argument("--pair", action="store_true", help="Connect a phone on private Wi-Fi without MySQL")
    args = parser.parse_args()
    if args.pair:
        key = _read_pair_key()
        if not key.startswith("sk-") or not key.isascii() or any(c.isspace() for c in key):
            raise SystemExit("Paste only the API key at the prompt. Run the command again.")
        with OpenAI(api_key=key, base_url="https://api.openai.com/v1", timeout=65, max_retries=0) as client:
            del key
            print_addresses()
            _phone = PhoneLink(client)
            uvicorn.run(app, host="0.0.0.0", port=8000, proxy_headers=False)
    else:
        uvicorn.run(app, host="127.0.0.1", port=8000)
