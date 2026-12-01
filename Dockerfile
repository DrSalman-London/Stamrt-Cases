# SmartCase production image: API, server side scoring and the built web app.
FROM node:22-bookworm-slim AS build
WORKDIR /srv
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @smartcase/web build

FROM node:22-bookworm-slim
WORKDIR /srv
ENV NODE_ENV=production PORT=3000
COPY --from=build /srv /srv
RUN useradd --system smartcase && chown -R smartcase /srv
USER smartcase
EXPOSE 3000
CMD ["node", "--import", "tsx", "apps/api/src/server.ts"]
