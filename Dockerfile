FROM node:22-alpine AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY design/ /app/design/
COPY scripts/ /app/scripts/
COPY web/ .
RUN node ../scripts/sync-tokens.mjs --check --web && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vite build --configLoader native

FROM node:22-alpine
ENV HOST=0.0.0.0 PORT=3000 NODE_ENV=production
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/src/ ./src/
COPY backend/public/ ./public/
COPY --from=web /app/web/dist /app/web/dist
EXPOSE 3000
USER node
CMD ["node", "src/server.js"]
