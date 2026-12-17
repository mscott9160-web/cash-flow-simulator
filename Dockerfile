FROM python:3.12-slim
# Pick up security fixes released after the base image was built.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend backend
COPY alembic alembic
COPY alembic.ini .
ENV PYTHONUNBUFFERED=1 DATABASE_PATH=/data/cashflow.db
# A volume from before this user existed still belongs to root. Fix it once with:
# docker compose run --rm --user root backend chown -R app /data
RUN useradd --system --uid 10001 app && mkdir -p /data && chown app /data
USER app
EXPOSE 8000
# The API writes its own request log, without addresses, ids, or anything a visitor typed. It has no WebSockets.
# "exec" passes the stop signal to the server, so it finishes current requests first.
# A stop signal during the migrations lets them finish, and then the server does not start.
CMD ["sh", "-c", "trap 'exit 0' TERM; alembic upgrade head && exec uvicorn backend.api:app --host 0.0.0.0 --port 8000 --no-access-log --ws none"]