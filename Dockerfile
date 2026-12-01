FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run check
FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 DATABASE_PATH=/data/payeeproof.sqlite
COPY --from=build /app /app
VOLUME /data
EXPOSE 4173
CMD ["node","--import","tsx","apps/server/index.ts"]
