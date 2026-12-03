
import uuid

from Authentication import Authentication
from DatabaseManager import DatabaseManager


# Connect to MySQL
db = DatabaseManager()

# Inject DatabaseManager into Authentication
auth = Authentication(db)

# Unique email to avoid duplicate-account errors
test_email = (
    f"test_{uuid.uuid4().hex[:12]}@example.com"
)

test_password = "DemoPassword123!"

try:
    # TEST 1: Signup
    print("\nTEST 1: SIGNUP")

    result = auth.signup(
        "Test Student",
        test_email,
        test_password
    )

    print("Account created:", result)

    # TEST 2: Login
    print("\nTEST 2: LOGIN")

    token = auth.login(
        test_email,
        test_password
    )

    print("Login successful:", bool(token))

    # TEST 3: Token validation
    print("\nTEST 3: TOKEN VALIDATION")

    print(
        "Token valid:",
        auth.validateToken(token)
    )

    # TEST 4: Email verification
    print("\nTEST 4: EMAIL VERIFICATION")

    email_token = auth.createEmailVerificationToken(
        test_email
    )

    print(
        "Email verified:",
        auth.verifyEmail(email_token)
    )

    # TEST 5: Logout
    print("\nTEST 5: LOGOUT")

    auth.logout(token)

    print(
        "Token valid after logout:",
        auth.validateToken(token)
    )

    # TEST 6: Invalid password
    print("\nTEST 6: INCORRECT PASSWORD")

    try:
        auth.login(
            test_email,
            "WrongPassword123!"
        )
    except ValueError:
        print("Incorrect password rejected.")

finally:
    # Close the MySQL connection
    db.close_connection()
w