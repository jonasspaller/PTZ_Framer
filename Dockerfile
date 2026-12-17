# Debian statt Alpine: Die NDI Runtime ist gegen glibc gelinkt.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY . .
RUN npm ci --ignore-scripts
RUN npm run build

# Lädt die NDI Runtime passend zur Zielarchitektur. Getestet werden soll x64; der arm64-Pfad ist ungeprüft.
# Mit dem Bauen des Images wird die NDI-SDK-Lizenz angenommen.
FROM node:22-bookworm-slim AS ndi
WORKDIR /app
COPY scripts/fetch-ndi.js ./scripts/fetch-ndi.js
RUN node scripts/fetch-ndi.js

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PTZ_HOST=0.0.0.0 \
    PTZ_PORT=3000 \
    PTZ_SETTINGS_FILE=/data/settings.json
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/electron/package.json ./apps/electron/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/adapters/package.json ./packages/adapters/package.json
COPY packages/core/package.json ./packages/core/package.json
RUN npm ci --omit=dev --ignore-scripts
COPY --from=ndi /app/vendor ./vendor
COPY apps/server ./apps/server
COPY packages ./packages
COPY --from=build /app/apps/web/dist ./apps/web/dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000 9999
CMD ["node", "apps/server/index.js"]
