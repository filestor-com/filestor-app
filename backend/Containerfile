FROM docker.io/oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS base

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000
# Keep the backend container on the default Filestor API port.
ENV FILESTOR_DATA_DIR=/var/lib/filestor/data

# Keep the browser-safe shared package inside this build context so direct,
# Compose, and hosted backend builds all resolve the same workspace.
COPY package.json bun.lock tsconfig.json ./
COPY shared/package.json ./shared/package.json
# No lifecycle scripts: no production dependency needs one, and the API-token
# protocol proof pins only its runtime closure (api-token-protocol-lock-pin.md).
RUN bun install --frozen-lockfile --production --ignore-scripts

COPY src ./src
COPY drizzle ./drizzle
COPY docker-entrypoint.sh ./docker-entrypoint.sh
COPY shared/src ./shared/src
RUN chmod +x ./docker-entrypoint.sh \
    && mkdir -p /var/lib/filestor/data \
    && chown bun:bun /var/lib/filestor/data

EXPOSE 4000
# Created and chowned above, so a new named volume starts out owned by bun.
VOLUME ["/var/lib/filestor/data"]

# Nothing at startup needs root (docker-entrypoint.sh only checks env and
# execs), so run as the base image's unprivileged bun user (uid 1000).
USER bun

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["bun", "run", "src/index.ts"]

# Opt in with --target office-preview when server-side Office conversion is required.
FROM base AS office-preview
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libreoffice-writer libreoffice-calc libreoffice-impress fonts-liberation tini \
    && rm -rf /var/lib/apt/lists/*
USER bun
# tini runs as PID 1 and reaps the LibreOffice processes a timed-out preview
# kills: their parent dies with them, and bun doesn't reap orphans (FIX-93).
# A new ENTRYPOINT clears the inherited CMD, so it is restated.
ENTRYPOINT ["/usr/bin/tini", "--", "./docker-entrypoint.sh"]
CMD ["bun", "run", "src/index.ts"]

# Keep the default image's existing optional-converter behavior.
FROM base AS runtime
