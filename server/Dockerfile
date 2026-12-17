# Stage 1: Build Frontend (React + Vite + Tailwind)
FROM node:22-bookworm-slim AS web-builder
WORKDIR /build/web
COPY web/package.json web/package-lock.json* ./
RUN npm install
COPY web/ ./
RUN npm run build

# Stage 2: Build Backend (TypeScript + Fastify)
FROM node:22-bookworm-slim AS server-builder
WORKDIR /build/server
# En contenedor los PDFs se generan vía Gotenberg; omitimos descargar Chromium en puppeteer
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY server/package.json server/package-lock.json* ./
RUN npm install
COPY server/ ./
RUN npm run build && npm prune --omit=dev

# Stage 3: Runtime ligero compatible con Kiri (IPv4 0.0.0.0 / 127.0.0.1)
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY --from=server-builder /build/server/package.json ./server/package.json
COPY --from=server-builder /build/server/node_modules ./server/node_modules
COPY --from=server-builder /build/server/dist ./server/dist
COPY --from=web-builder /build/web/dist ./web/dist
COPY samples ./samples
COPY VERSION ./VERSION

RUN mkdir -p /app/data/uploads /app/data/proformas

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/dist/index.js"]
