# The public demo: the page and the API in one small image. See docs/deploy.md.
# It holds no data and no keys: the database is Neon, the keys are set on Render.

# the page, exported to plain files
FROM node:22-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# the API, with the runtime dependencies only (no dbt, no test tools, no browser)
FROM python:3.12-slim
RUN pip install --no-cache-dir "uv>=0.11,<0.12"
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_LINK_MODE=copy \
    PATH=/opt/venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/srv/app \
    WEB_DIR=/srv/web \
    SORTDESK_CLIENT_IP_HEADER=CF-Connecting-IP
WORKDIR /srv
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache
COPY app/ app/
COPY --from=web /web/out web/
RUN useradd --system --no-create-home sortdesk
USER sortdesk
EXPOSE 10000
# Render sets PORT. Render is behind Cloudflare, whose own header (above) has the visitor's address for the
# limits. uvicorn's --proxy-headers would take the first X-Forwarded-For entry, which the visitor can write.
CMD ["sh", "-c", "exec uvicorn sortdesk_app.api:app --host 0.0.0.0 --port ${PORT:-10000}"]
