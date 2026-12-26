FROM node:22-bookworm-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NODE_ENV=production

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    python3-venv \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 1. Install Python dependencies into an isolated venv
COPY backend/requirements.txt /app/backend/requirements.txt
RUN python3 -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
  && /opt/venv/bin/pip install --no-cache-dir -r /app/backend/requirements.txt

# 2. Install & build Next.js HUD frontend (with same-origin /api + /health proxy)
COPY frontend/package*.json /app/frontend/
WORKDIR /app/frontend
RUN npm ci

COPY frontend /app/frontend
RUN npm run build

# 3. Copy FastAPI backend & launcher script
WORKDIR /app
COPY backend /app/backend
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN sed -i 's/\r$//' /app/docker-entrypoint.sh && chmod +x /app/docker-entrypoint.sh \
  && mkdir -p /app/backend/data

EXPOSE 3000
CMD ["/app/docker-entrypoint.sh"]
