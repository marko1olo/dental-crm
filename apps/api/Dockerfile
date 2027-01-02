# Build stage
FROM node:22-alpine AS builder

RUN apk add --no-cache libc6-compat

WORKDIR /app

# Install turbo globally to filter workspaces
RUN npm install -g turbo

# Copy all files
COPY . .

# Prune to just the API workspace and its dependencies
RUN turbo prune @dental/api --docker

# Production dependencies stage
FROM node:22-alpine AS installer
RUN apk add --no-cache libc6-compat
WORKDIR /app

# Copy pruned lockfiles and package.json
COPY --from=builder /app/out/json/ .
COPY --from=builder /app/out/package-lock.json ./package-lock.json

# Install dependencies using clean install
RUN npm ci

# Copy the source code
COPY --from=builder /app/out/full/ .

# Build the project
RUN npx turbo run build --filter=@dental/api

# Runner stage
FROM node:22-alpine AS runner
RUN apk add --no-cache libc6-compat ca-certificates
WORKDIR /app

# Copy the built output and dependencies owned by unprivileged node user (uid/gid 1000)
COPY --from=installer --chown=node:node /app .

USER node

# Expose API port
EXPOSE 4100

# Start the Fastify server
WORKDIR /app/apps/api
CMD ["node", "dist/server.js"]
