# Build context is the repo root (needed for the workspace lockfile).
FROM node:24-alpine
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
RUN npm ci --workspace apps/api --omit=dev

COPY apps/api/src apps/api/src

WORKDIR /app/apps/api
ENV NODE_ENV=production
EXPOSE 4000
# Node 24 runs TypeScript directly by stripping types; no build step needed.
CMD ["node", "src/index.ts"]
