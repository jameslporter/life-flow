# MindAll's sync and sign-in server. Built by compose.yaml at the repo root;
# see docs/sync-and-sign-in.md.
#
# Dependencies install with bun, but the server runs on Node because it stores its data
# with Node's built-in SQLite (node:sqlite). Both versions come from mise.toml
# (scripts/tool-versions.sh).
ARG BUN_VERSION=unset-run-scripts-tool-versions
ARG NODE_VERSION=unset-run-scripts-tool-versions

FROM oven/bun:${BUN_VERSION} AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM node:${NODE_VERSION}-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8048 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8048
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/index.ts"]
