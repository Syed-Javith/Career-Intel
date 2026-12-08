# One image for the api, the ai service (both roles) and the migrate job; compose picks the command.
# Debian slim, not Alpine: onnxruntime (the local embedding model) needs glibc.
FROM node:24-slim

WORKDIR /app
ENV NODE_ENV=production

# Install dependencies first so this layer is cached until package files change.
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/ai/package.json apps/ai/
COPY apps/web/package.json apps/web/
RUN npm ci --include=dev --no-audit --no-fund && npm cache clean --force

COPY tsconfig.base.json tsconfig.json ./
COPY packages/core packages/core
COPY apps/api apps/api
COPY apps/ai apps/ai

# Run as the unprivileged user that ships with the node image.
RUN mkdir -p /models && chown node:node /models
USER node

EXPOSE 8080 8090 8081
CMD ["npm", "run", "start", "-w", "@ci/api"]
