# Slime Arena Bot — headless по умолчанию
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Финальный образ
FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY scripts ./scripts

ENV BOT_MODE=headless
ENV NODE_ENV=production
ENV SLIMEARENA_DATA_DIR=/app/slimearena-data
ENV STATS_DB_PATH=/app/slimearena-data/db/stats.db

RUN mkdir -p /app/slimearena-data/db /app/slimearena-data/artifacts

CMD ["node", "scripts/run-swarm.cjs", "20", "--infinite"]
