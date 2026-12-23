# DENTE Cloud Relay (SaaS control-plane + Sealed AI Gateway) — ROT-024.
# Build context MUST be the repository root (workspace deps @dental/control-plane):
#   docker build -f apps/cloud-relay/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /repo
COPY . .
RUN npm ci --ignore-scripts --no-audit --no-fund \
	&& npm run build -w @dental/shared \
	&& npm run build -w @dental/control-plane \
	&& npm run build -w @dental/cloud-relay \
	&& npm prune --omit=dev --ignore-scripts

FROM node:22-alpine AS runner
WORKDIR /app
RUN apk add --no-cache ca-certificates wget \
	&& mkdir -p /var/lib/dente-gateway \
	&& chown -R node:node /var/lib/dente-gateway
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/apps/cloud-relay/package.json ./apps/cloud-relay/package.json
COPY --from=build /repo/apps/cloud-relay/dist ./apps/cloud-relay/dist
COPY --from=build /repo/apps/control-plane/package.json ./apps/control-plane/package.json
COPY --from=build /repo/apps/control-plane/dist ./apps/control-plane/dist
COPY --from=build /repo/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /repo/packages/shared/dist ./packages/shared/dist
# S5-P0: the control-plane DDL SSOT resolves relative to dist/db (../../drizzle)
# and is read lazily by the relay — ship it or the DDL read fails at first use.
COPY --from=build /repo/apps/control-plane/drizzle ./apps/control-plane/drizzle
USER node
ENV CLOUD_RELAY_HOST=0.0.0.0
ENV CLOUD_RELAY_PORT=4050
EXPOSE 4050
HEALTHCHECK --interval=10s --timeout=4s --retries=3 --start-period=10s \
	CMD wget -qO- "http://127.0.0.1:${CLOUD_RELAY_PORT:-4050}/health" >/dev/null 2>&1 || exit 1
CMD ["node", "apps/cloud-relay/dist/main.js"]
