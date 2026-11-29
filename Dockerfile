# Stage 1: Build AI Studio Vite + React + Three.js + MapLibre frontend
FROM node:22-alpine AS frontend-builder

WORKDIR /app/frontend-aistudio
COPY frontend-aistudio/package.json ./
RUN npm install --legacy-peer-deps
COPY frontend-aistudio/ ./
RUN npm run build

# Stage 2: FastAPI + Vertex AI backend serving AI Studio UI at / and API at /api/*
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080

WORKDIR /app

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY .agent/skills /app/.agent/skills
COPY backend/main.py backend/agent_tools.py backend/flood_service.py backend/gtfs_service.py /app/backend/
COPY --from=frontend-builder /app/frontend-aistudio/dist /app/frontend-aistudio/dist

WORKDIR /app/backend

EXPOSE 8080

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8080} --timeout-keep-alive 75"]
