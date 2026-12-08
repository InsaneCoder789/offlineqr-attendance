FROM node:22-alpine AS dependencies
WORKDIR /workspace/faculty-portal
COPY faculty-portal/package.json faculty-portal/package-lock.json ./
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /workspace/faculty-portal
COPY --from=dependencies /workspace/faculty-portal/node_modules ./node_modules
COPY faculty-portal ./
# The portal validates the shared presence protocol vector at build time.
COPY shared /workspace/shared
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
# The server is started with node directly, so the bundled package managers are removed.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*
COPY --from=build /workspace/faculty-portal/package.json ./package.json
COPY --from=build /workspace/faculty-portal/package-lock.json ./package-lock.json
COPY --from=build /workspace/faculty-portal/node_modules ./node_modules
COPY --from=build /workspace/faculty-portal/.next ./.next
COPY --from=build /workspace/faculty-portal/next.config.ts ./next.config.ts
RUN chown -R node:node /app
USER node
EXPOSE 5173
# Listen on all interfaces so the reverse proxy can reach the container.
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "5173"]
