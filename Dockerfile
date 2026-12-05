# One image for the whole app: Express serves the API and the built Vue client on port 3000.
# Node runs the server's TypeScript directly (type stripping), so only the client needs a build step.

# ---- Build the Vue client ----
FROM node:24-alpine AS build
WORKDIR /app
# Skip mongodb-memory-server's binary download (only the tests need it)
ENV MONGOMS_DISABLE_POSTINSTALL=1
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci
COPY client client
RUN npm run build -w client

# ---- Install the server's production dependencies ----
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --omit=dev -w server --include-workspace-root=false && npm cache clean --force

# ---- Runtime ----
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    UPLOAD_DIR=uploads
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY server/package.json server/
COPY server/src server/src
COPY --from=build /app/client/dist client/dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p server/uploads /data \
    && chown -R node:node server/uploads /data
USER node
WORKDIR /app/server
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "src/index.ts"]
