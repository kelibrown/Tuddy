"""Tuddy boundary/UI class: displays views and delegates workflows to services.

No SQL, password hashing, token signing, grading, or OpenAI requests live here.
"""

import base64
from pathlib import Path
import gradio as gr

from TuddyServices import (
    register_student,
    authenticate_student,
    sign_out_student,
    tutor_reply,
)

# Retained from teammate's original styling.
CSS = """
.gradio-container { width: 100% !important; max-width: 960px !important;
    margin: 0 auto !important; padding: 24px 24px 12px !important; }
.tuddy-brand { margin-bottom: 8px; }
.tuddy-brand h1 { margin: 0 !important; font-size: 30px !important; }
.tuddy-logo { display: block; width: 180px; height: 180px;
    object-fit: contain; background: #fffaf4; border-radius: 18px; }
.tuddy-brand p { margin: 10px 0 0; }
#tuddy-chat { border-radius: 18px; overflow: hidden; }
#tuddy-question { border-radius: 16px; }
#tuddy-question textarea { font-size: 16px !important; }
.tuddy-welcome { text-align: center; padding: 20px 12px; }
.tuddy-welcome strong { display: block; font-size: 23px; margin-bottom: 8px; }
footer { display: none !important; }
@media (max-width: 600px) {
    .gradio-container { padding: 12px !important; }
    .tuddy-logo { width: 140px; height: 140px; }
}
"""


def _branding_html():
    # Both filenames supported
    root = Path(__file__).parent
    logo = next(
        (root / name for name in ("tuddy-logo-transparent.png", "tuddy-logo.png")
         if (root / name).is_file()), None
    )
    if logo:
        encoded = base64.b64encode(logo.read_bytes()).decode("ascii")
        heading = f'<img class="tuddy-logo" src="data:image/png;base64,{encoded}" alt="Tuddy logo">'
    else:
        heading = "<h1>Tuddy</h1>"
    return f'<div class="tuddy-brand">{heading}<p>Your AI study buddy.</p></div>'


def _signup_clicked(name, email, password):
    # Display only; Authentication controls account creation through services.
    return register_student(name, email, password), ""


def _login_clicked(email, password):
    status, token = authenticate_student(email, password)
    success = token is not None
    return (
        status,
        token if success else "",
        gr.update(visible=not success),
        gr.update(visible=success),
        "",             # Clear password field
        [] if success else gr.skip(),  # New user's chat history
        {} if success else gr.skip(),  # New user's quiz data
    )



def _logout_clicked(token):
    success, status = sign_out_student(token)
    if not success:
        return status, gr.skip(), gr.skip(), gr.skip(), gr.skip(), gr.skip(), gr.skip()
    return (
        status,
        "",
        gr.update(visible=True),
        gr.update(visible=False),
        [],
        {},
        "",
    )


def _send_clicked(message, history, quiz_state, token):
    # UI boundary delegates all authorization and tutoring decisions.
    answer, updated_quiz = tutor_reply(message, history, quiz_state, token)
    updated_history = list(history or []) + [
        {"role": "user", "content": message},
        {"role": "assistant", "content": answer},
    ]
    return "", updated_history, updated_quiz


def create_interface():
    with gr.Blocks(title="Tuddy - Your AI Study Buddy") as demo:
        gr.HTML(_branding_html())

        # Gradio session state (separate for each browser session).
        token_state = gr.State(value="")
        quiz_state = gr.State(value={})

        with gr.Group(visible=True) as auth_group:
            gr.Markdown("### Welcome to Tuddy")
            gr.Markdown("Sign up or log in to continue studying.")

            with gr.Tabs():
                with gr.Tab("Log In"):
                    login_email = gr.Textbox(label="Email", placeholder="student@example.com")
                    login_password = gr.Textbox(label="Password", type="password")
                    login_button = gr.Button("Log In", variant="primary")
                    login_status = gr.Markdown()

                with gr.Tab("Sign Up"):
                    signup_name = gr.Textbox(label="Name")
                    signup_email = gr.Textbox(label="Email")
                    signup_password = gr.Textbox(label="Password", type="password")
                    signup_button = gr.Button("Create Account", variant="primary")
                    signup_status = gr.Markdown()
                    gr.Markdown(
                        "Email delivery isn't connected yet: accounts are created, "
                        "but no verification email is sent in this prototype."
                    )

        with gr.Group(visible=False) as tutor_group:
            gr.Markdown("### What are we studying?")
            gr.Markdown("Ask a question, work through a problem, or try a quiz.")
            logout_button = gr.Button("Log Out", variant="secondary")
            chatbot = gr.Chatbot(

                label="Conversation", show_label=False, layout="bubble", height=500, elem_id="tuddy-chat",
                placeholder=(
                    '<div class="tuddy-welcome">'
                    '<strong>What are we studying?</strong>'
                    'Ask a question, work through a problem, or review a concept.'
                    '</div>'
                ),

                render_markdown=True,
                latex_delimiters=[
                    {"left": "$$", "right": "$$", "display": True},
                    {"left": "$", "right": "$", "display": False},
                    {"left": r"\[", "right": r"\]", "display": True},
                    {"left": r"\(", "right": r"\)", "display": False}
                ]
            )
            textbox = gr.Textbox(
                placeholder="Ask Tuddy a question or request a quiz...",
                show_label=False, lines=1, max_lines=6, elem_id="tuddy-question",
            )
            with gr.Row():
                send_button = gr.Button("Send", variant="primary")
                clear_button = gr.Button("Clear Chat")

        signup_button.click(
            fn=_signup_clicked,
            inputs=[signup_name, signup_email, signup_password],
            outputs=[signup_status, signup_password],
        )
        login_button.click(
            fn=_login_clicked,
            inputs=[login_email, login_password],
            outputs=[login_status, token_state, auth_group, tutor_group,
                     login_password, chatbot, quiz_state],
        )
        logout_button.click(
            fn=_logout_clicked,
            inputs=[token_state],
            outputs=[login_status, token_state, auth_group, tutor_group,
                     chatbot, quiz_state, textbox],
        )
        for event in (send_button.click, textbox.submit):
            event(
                fn=_send_clicked,
                inputs=[textbox, chatbot, quiz_state, token_state],
                outputs=[textbox, chatbot, quiz_state],
            )
        clear_button.click(
            fn=lambda: ([], {}, ""),
            inputs=None,
            outputs=[chatbot, quiz_state, textbox],
        )
    return demo


if __name__ == "__main__":
    create_interface().launch(
        server_name="127.0.0.1",
        server_port=7860,
        inbrowser=True,
        show_error=True,
        theme=gr.themes.Soft(primary_hue="teal", neutral_hue="slate"),
        css=CSS,
    )

