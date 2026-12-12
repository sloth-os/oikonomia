FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build

FROM build AS dependencies
# The server uses the prebuilt CPU backend only.
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
    && rm -rf node_modules/@node-llama-cpp/*-cuda* node_modules/@node-llama-cpp/*-vulkan

FROM base AS runtime
LABEL org.opencontainers.image.source="https://github.com/sloth-os/oikonomia"
ENV NODE_ENV=production HOST=0.0.0.0 OIKONOMIA_DATA=/data
RUN mkdir /data && chown node:node /data
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json shared.ts ./
COPY --chown=node:node server/ ./server/
COPY --chown=node:node scripts/model.ts ./scripts/model.ts
USER node
EXPOSE 3000
CMD ["node", "--use-system-ca", "--use-env-proxy", "server/main.ts"]
