# Build the SPA, then serve it with nginx, which also proxies /api to the api
# service so the browser sees a single origin.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/ai/package.json apps/ai/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @ci/web --include-workspace-root=false --no-audit --no-fund
COPY tsconfig.base.json ./
COPY apps/web apps/web
RUN npm run build -w @ci/web

FROM nginx:1.29-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
