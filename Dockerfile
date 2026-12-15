# One image for everything that runs project code, so nothing is installed on the host.
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_LINK_MODE=copy \
    PATH=/opt/venv/bin:$PATH \
    PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers \
    PYTHONDONTWRITEBYTECODE=1
WORKDIR /work
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --all-groups --no-install-project --no-cache
# Chromium and its system libraries, for the browser test in tests/test_e2e.py
# (the slim image lacks libatomic, which Playwright's bundled Node needs)
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 \
    && playwright install --with-deps --only-shell chromium && rm -rf /var/lib/apt/lists/*
