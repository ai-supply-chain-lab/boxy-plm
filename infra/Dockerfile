# syntax=docker/dockerfile:1.7
# Boxy PLM for Google Cloud Run.
# Stage 1 builds the web app. Stage 2 runs the team server that serves it.

# ---------- Stage 1: build the single-page app ----------
FROM node:24-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.js ./
COPY src ./src
RUN npm run build

# ---------- Stage 2: the server ----------
FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY team.mjs hosted.mjs stewardship.mjs recovery.mjs market.mjs partsdata.mjs erp.mjs integrations.mjs agent.mjs ./
COPY src ./src
COPY --from=builder /app/dist ./dist
COPY saas ./saas
# never run as root
USER node
EXPOSE 8080
CMD ["node", "team.mjs"]
