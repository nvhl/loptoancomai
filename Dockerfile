# syntax=docker/dockerfile:1

FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npx prisma generate
RUN npm run build
RUN ./node_modules/.bin/esbuild prisma/seed.ts \
      --bundle --platform=node --target=node22 --format=esm \
      --external:@prisma/client \
      --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
      --outfile=dist-scripts/seed.mjs \
  && ./node_modules/.bin/esbuild scripts/seed-production-tenants.ts \
      --bundle --platform=node --target=node22 --format=esm \
      --external:@prisma/client \
      --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
      --outfile=dist-scripts/seed-production-tenants.mjs \
  && ./node_modules/.bin/esbuild scripts/seed-live-demo.ts \
      --bundle --platform=node --target=node22 --format=esm \
      --external:@prisma/client \
      --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
      --outfile=dist-scripts/seed-live-demo.mjs

FROM node:22-alpine AS prisma-cli
WORKDIR /opt/prisma-cli
RUN apk add --no-cache libc6-compat openssl
RUN npm install --no-audit --no-fund prisma@6.19.3 \
  && /opt/prisma-cli/node_modules/.bin/prisma --version

FROM node:22-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl wget

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV CHECKPOINT_DISABLE=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/dist-scripts ./scripts
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=prisma-cli --chown=nextjs:nodejs /opt/prisma-cli /opt/prisma-cli
COPY --chown=nextjs:nodejs docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --chown=nextjs:nodejs docker/cluster.mjs /app/cluster.mjs
RUN mkdir -p /app/node_modules/.bin \
  && ln -sf /opt/prisma-cli/node_modules/.bin/prisma /app/node_modules/.bin/prisma \
  && chown nextjs:nodejs /app/node_modules/.bin \
  && chown -h nextjs:nodejs /app/node_modules/.bin/prisma \
  && chmod +x /usr/local/bin/entrypoint.sh

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
