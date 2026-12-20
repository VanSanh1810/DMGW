FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && rm -f /tmp/requirements.txt

RUN groupadd -g 10001 dmgw \
    && useradd -u 10001 -g 10001 -M -s /sbin/nologin dmgw \
    && mkdir -p /app /inputs /outputs /tmp \
    && chmod 1777 /tmp \
    && chown 10001:10001 /app /inputs /outputs

WORKDIR /app
COPY runner.py /app/runner.py
RUN chmod 555 /app/runner.py

USER 10001:10001

ENTRYPOINT ["python", "-u", "/app/runner.py"]
