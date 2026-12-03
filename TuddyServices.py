"""Tuddy application workflows for the Gradio prototype.

Keeps authentication and quiz logic out of the UI boundary. The quiz functions
are temporary adapters: migrate them into the existing AiTutorEngine and
StudyMaterial implementation when their interfaces are ready.
"""

import json
import os
import re
from contextlib import contextmanager

from dotenv import load_dotenv

load_dotenv()

# Sample extracted text until DocumentProcessor / FileStorageManager are wired in.
STUDY_NOTES = """
Cellular respiration is the process by which cells convert energy from glucose
into ATP. Glycolysis occurs in the cytoplasm and produces two pyruvate molecules.
The citric acid cycle takes place in the mitochondrial matrix and produces NADH
and FADH2. The electron transport chain is located in the inner mitochondrial
membrane. Oxygen is the final electron acceptor. ATP synthase uses the proton
gradient to produce ATP.
"""


@contextmanager
def authentication_context():
    """Create and close a database connection for each operation."""
    # Imported lazily: opening the UI itself should not require MySQL to be up.
    from DatabaseManager import DatabaseManager
    from Authentication import Authentication

    db = DatabaseManager()
    try:
        yield Authentication(db)
    finally:
        db.close_connection()


def register_student(name: str, email: str, password: str) -> str:
    """Boundary-friendly signup outcome; account data is stored by Authentication."""
    try:
        with authentication_context() as auth:
            created = auth.signup(name, email, password)
        return (
            "Account created! You can now log in."
            if created else
            "Couldn't create the account. Check the details or try another email."
        )
    except Exception as exc:
        print("Signup error:", type(exc).__name__, str(exc))
        return "Signup is unavailable right now. Check the database connection."


def authenticate_student(email: str, password: str):
    """Return a display message and signed access token (or None)."""
    try:
        with authentication_context() as auth:
            token = auth.login(email, password)
            if not auth.validateToken(token):
                return "Login failed. Please try again.", None
        return "Login successful. Welcome to Tuddy!", token
    except ValueError:
        return "Incorrect email or password.", None
    except Exception as exc:
        print("Login error:", type(exc).__name__, str(exc))
        return "Login is unavailable right now.", None
def sign_out_student(token: str) -> tuple[bool, str]:
    """Revoke the token in the DB; do not claim success if revocation fails."""
    if not token:
        return True, "You are signed out."
    try:
        with authentication_context() as auth:
            auth.logout(token)
        return True, "You have logged out."
    except Exception as exc:
        print("Logout error:", type(exc).__name__, str(exc))
        return False, "Logout could not be completed. Please try again."


def validate_student_access(token: str | None) -> bool:
    if not token:
        return False
    try:
        with authentication_context() as auth:
            return bool(auth.validateToken(token))
    except Exception as exc:
        print("Token validation error:", type(exc).__name__, str(exc))
        return False


def _model_response(*, instructions: str, input):
    from openai import OpenAI
    model = os.getenv("OPENAI_MODEL", "gpt-6-luna")
    response = OpenAI().responses.create(
        model=model, instructions=instructions, input=input
    )
    if not response.output_text:
        raise ValueError("AI model returned empty text")
    return response.output_text


def _create_quiz(topic: str) -> dict:
    """Temporary AI-tutor adapter: returns structured data, not formatted UI."""
    prompt = f"""Generate exactly five multiple-choice questions in JSON.
Student request: {topic}
Use ONLY these study notes:
{STUDY_NOTES}

Return a JSON object shaped exactly like:
{{"questions": [{{"question": "text", "options": {{"A": "text", "B": "text", "C": "text", "D": "text"}}, "correct": "A", "explanation": "text"}}]}}
Rules: exactly five questions; exactly four options A-D; correct is one of A-D;
include a clear explanation; do not include markdown fences. If the notes do
not support the requested topic, do not invent outside facts.
"""
    raw = _model_response(
        instructions="You are Tuddy, an educational quiz generator. Return valid JSON only.",
        input=prompt,
    ).strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    quiz = json.loads(raw)
    questions = quiz.get("questions")
    if not isinstance(questions, list) or len(questions) != 5:
        raise ValueError("Quiz must contain five questions")
    for question in questions:
        if not isinstance(question, dict) or not isinstance(question.get("question"), str):
            raise ValueError("Invalid quiz question")
        options = question.get("options")
        if not isinstance(options, dict) or set(options) != set("ABCD"):
            raise ValueError("Invalid quiz options")
        if not all(isinstance(v, str) and v.strip() for v in options.values()):
            raise ValueError("Empty quiz option")
        if question.get("correct") not in ("A", "B", "C", "D") or not isinstance(question.get("explanation"), str) or not question["explanation"].strip():
            raise ValueError("Invalid answer key or explanation")
        return quiz

def _format_quiz(quiz: dict) -> str:
        lines = ["## Your Tuddy Practice Quiz", ""]
        for number, question in enumerate(quiz["questions"], start=1):
            lines.append(f"**{number}. {question['question']}**")
            lines.append("")
            for letter, option in question["options"].items():
                lines.append(f"{letter}. {option}")
                lines.append("")
        lines.extend(["---", "Reply using **1A, 2C, 3B, 4A, 5D** (all five answers). I'll grade them!"])
        return "\n".join(lines)

def _read_answers(message: str) -> dict:
        matches = re.findall(r"(?<!\w)([1-5])\s*[:.)-]?\s*([A-D])(?!\w)", message.upper())
        return {int(n): answer for n, answer in matches}

def _grade_quiz(quiz: dict, answers: dict) -> str:
        correct = 0
        lines = []
        for n, question in enumerate(quiz["questions"], 1):
            if answers[n] == question["correct"]:
                correct += 1
                lines.append(f"**Question {n}: Correct!**")
            else:
                lines.append(
                    f"**Question {n}: Not quite.** Your answer: {answers[n]}. "
                    f"Correct answer: {question['correct']}. "
                    f"Explanation: {question['explanation']}"
                )
        return f"## You scored {correct}/5 ({correct * 20}%)!\n\n" + "\n\n".join(lines)

def _history_text(content) -> str:
        if isinstance(content, str):
            return content
        if isinstance(content, list):
            return " ".join(
                obj.get("text", "") for obj in content
                if isinstance(obj, dict) and obj.get("type") == "text"
            )
        return ""


def tutor_reply(message: str, history: list, quiz_state: dict, token: str | None):
        """Returns (reply, updated quiz-state); never trusts just a hidden UI component."""
        if not validate_student_access(token):
            return "Please log in again to use Tuddy.", {}

        quiz_state = quiz_state or {}
        message = (message or "").strip()
        if not message:
            return "Please enter a message.", quiz_state

        try:
            answers = _read_answers(message)
            if quiz_state.get("questions") and answers:
                if len(answers) != 5 or set(answers) != set(range(1, 6)):
                    return "Please submit all five answers, e.g. 1A, 2C, 3B, 4A, 5D.", quiz_state
                return _grade_quiz(quiz_state, answers), {}

            if any(term in message.lower() for term in ("quiz", "test me", "practice questions")):
                quiz = _create_quiz(message)
                return _format_quiz(quiz), quiz

            messages = []
            for item in (history or [])[-10:]:
                role = item.get("role") if isinstance(item, dict) else None
                content = _history_text(item.get("content")) if isinstance(item, dict) else ""
                if role in ("user", "assistant") and content:
                    messages.append({"role": role, "content": content})

            messages.append({"role": "user", "content": message})
            reply = _model_response(
                instructions=(
                "You are Tuddy, a friendly educational tutor. Guide students through "
                "questions and explanations, encourage critical thinking, and do not "
                "make up source facts. Example study notes:\n" + STUDY_NOTES
                ),
                input=messages,
            )
            return reply, quiz_state
        except Exception as exc:
            print("Tuddy error:", type(exc).__name__, str(exc))
            return "Something went wrong while processing the request. Check the PyCharm console.", quiz_state