# Build context is the repo root (needed for the workspace lockfile).
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/web
COPY apps/web apps/web
# Rewrites are baked in at build time, so the API address must be known here.
ARG API_URL=http://api:4000
ENV API_URL=$API_URL
RUN npm run build -w apps/web

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/web --omit=dev
COPY --from=build /app/apps/web/.next apps/web/.next
COPY apps/web/next.config.ts apps/web/
EXPOSE 3000
CMD ["npm", "run", "start", "-w", "apps/web"]
