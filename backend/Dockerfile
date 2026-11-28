FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

WORKDIR /app

COPY backend/requirements.lock.txt /tmp/requirements.lock.txt

RUN python -m pip install --no-cache-dir pip==26.3 && \
    python -m pip install --no-cache-dir -r /tmp/requirements.lock.txt && \
    python -m pip check

COPY backend /app/backend

EXPOSE 8000

CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
