import os

# Tests never call the real model, whatever the shell or .env holds.
os.environ.pop("GEMINI_API_KEY", None)
