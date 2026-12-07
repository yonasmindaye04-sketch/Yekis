FROM postgres:16

# pgaudit and pgvector are packaged for the official Debian-based postgres
# images via the PGDG apt repo, which is already configured in this base image.
# pgvector backs the assistant's hybrid retrieval; the indexer creates the
# extension-dependent table only where an index is built, so a plain postgres:16
# still boots and stays on lexical retrieval.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        postgresql-16-pgaudit \
        postgresql-16-pgvector \
    && rm -rf /var/lib/apt/lists/*

COPY init.sql /docker-entrypoint-initdb.d/10-init.sql
COPY init-test-db.sql /docker-entrypoint-initdb.d/20-init-test-db.sql
