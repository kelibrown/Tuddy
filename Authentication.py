
import os
import re
import uuid

from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher, exceptions
from dotenv import load_dotenv
from mysql.connector import IntegrityError

from DatabaseManager import DatabaseManager


load_dotenv()


class Authentication:
    # CONTROL CLASS

    def __init__(self, database_manager: DatabaseManager):

        # Private properties from our UML diagram
        self._tokenExpirationTime = 60  # minutes
        self._tokenSigningKey = os.environ["AUTH_SECRET_KEY"]
        self._passwordHashAlgorithm = "Argon2id"

        # Password hashing library
        self._passwordHasher = PasswordHasher()

        # Collaborator: DatabaseManager
        self._db = database_manager

    # PRIVATE: Hash a password before storing it
    def _hashPassword(self, password: str) -> str:
        return self._passwordHasher.hash(password)

    # PRIVATE: Verify the student's password
    def _verifyPassword(
        self, password: str, storedHash: str
    ) -> bool:

        try:
            return self._passwordHasher.verify(
                storedHash, password
            )

        except (
            exceptions.VerificationError,
            exceptions.InvalidHashError
        ):
            return False

    # PRIVATE: Generate a signed authentication token
    def _generateAuthToken(self, userID: str) -> str:

        now = datetime.now(timezone.utc)

        payload = {
            "sub": str(userID),
            "type": "access",
            "jti": str(uuid.uuid4()),
            "iat": now,
            "exp": now + timedelta(
                minutes=self._tokenExpirationTime
            )
        }

        return jwt.encode(
            payload,
            self._tokenSigningKey,
            algorithm="HS256"
        )

    # PRIVATE: Decode and validate a token
    def _decodeToken(
        self, token: str, expected_type: str
    ):

        try:
            payload = jwt.decode(
                token,
                self._tokenSigningKey,
                algorithms=["HS256"],
                options={
                    "require": [
                        "sub", "exp", "iat",
                        "jti", "type"
                    ]
                }
            )

            # Make sure token has the correct purpose
            if payload.get("type") != expected_type:
                return None

            # Ask DatabaseManager whether it was revoked
            if self._db.is_token_revoked(
                payload["jti"]
            ):
                return None

            return payload

        except jwt.PyJWTError:
            return None

    # PUBLIC: Register a new student
    def signup(
        self, name: str, email: str, password: str
    ) -> bool:

        name = name.strip()
        email = email.strip().lower()

        # Validate input
        if not name:
            return False

        if not re.fullmatch(
            r"[^@\s]+@[^@\s]+\.[^@\s]+", email
        ):
            return False

        if len(password) < 8:
            return False

        # Check whether account already exists
        existing_user = self._db.get_user_by_email(
            email
        )

        if existing_user is not None:
            return False

        # Generate unique user identifier
        user_id = str(uuid.uuid4())

        # Never store raw passwords
        hashed_password = self._hashPassword(
            password
        )

        # Prepare account data
        user_data = {
            "user_uuid": user_id,
            "name": name,
            "email": email,
            "password_hash": hashed_password,
            "email_verified": False
        }

        try:
            # DatabaseManager saves account to MySQL
            record_id = self._db.create_record(
                "users", user_data
            )

            return record_id > 0

        except IntegrityError:
            # A duplicate email or UUID may violate
            # the database's unique constraints
            return False

    # PUBLIC: Log in an existing student
    def login(
        self, email: str, password: str
    ) -> str:

        email = email.strip().lower()

        # Retrieve account from MySQL
        user = self._db.get_user_by_email(email)

        if user is None:
            raise ValueError(
                "Invalid email or password."
            )

        # Compare password to stored hash
        if not self._verifyPassword(
            password, user["password_hash"]
        ):
            raise ValueError(
                "Invalid email or password."
            )

        # Generate token using student's UUID
        return self._generateAuthToken(
            user["user_uuid"]
        )

    # PUBLIC: Check whether a login token is valid
    def validateToken(self, token: str) -> bool:

        payload = self._decodeToken(
            token, "access"
        )

        if payload is None:
            return False

        # Confirm that the student still exists
        user = self._db.get_user_by_uuid(
            payload["sub"]
        )

        return user is not None

    # PUBLIC: Log out and revoke the token

    def logout(self, token: str) -> None:

        payload = self._decodeToken(
            token, "access"
        )

        if payload is None:
            return

        # Find the user associated with the token
        user = self._db.get_user_by_uuid(
            payload["sub"]
        )

        if user is None:
            return

        # Save revoked token in MySQL

        self._db.create_record(
            "revoked_tokens",
            {
                "token_id": payload["jti"],
                "user_id": user["id"],
                "expires_at": datetime.fromtimestamp(
                    payload["exp"],
                    tz=timezone.utc
                ).replace(tzinfo=None)
            }
        )

    # SUPPORTING METHOD: Create verification token
    def createEmailVerificationToken(
        self, email: str
    ) -> str:

        email = email.strip().lower()

        user = self._db.get_user_by_email(
            email
        )

        if user is None:
            raise ValueError("Account not found.")

        now = datetime.now(timezone.utc)

        payload = {
            "sub": user["user_uuid"],
            "type": "email_verification",
            "jti": str(uuid.uuid4()),
            "iat": now,
            "exp": now + timedelta(minutes=30)
        }

        return jwt.encode(
            payload,
            self._tokenSigningKey,
            algorithm="HS256"
        )

    # PUBLIC: Verify a student's email
    def verifyEmail(self, token: str) -> bool:

        payload = self._decodeToken(
            token, "email_verification"
        )

        if payload is None:
            return False

        # Find the student using the token's UUID
        user = self._db.get_user_by_uuid(
            payload["sub"]
        )

        if user is None:
            return False

        # DatabaseManager updates the existing record
        updated = self._db.update_record(
            "users",
            user["id"],
            {"email_verified": True}
        )

        if not updated and not user["email_verified"]:
            return False

        # Prevent verification token reuse

        # Store the verification token as revoked
        self._db.create_record(
            "revoked_tokens",
            {
                "token_id": payload["jti"],
                "user_id": user["id"],
                "expires_at": datetime.fromtimestamp(
                    payload["exp"],
                    tz=timezone.utc
                ).replace(tzinfo=None)
            }
        )

        return True

