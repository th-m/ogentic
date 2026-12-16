FROM oven/bun:1.4.3-debian@sha256:923bedb355f7746666659f71e724998159a5c8c54bd1cb1030e1975a0698415b AS bun
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS npm
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/ogentic/web/package.json apps/ogentic/web/package.json

FROM npm AS dependencies
RUN npm ci --omit=dev --no-audit --no-fund

FROM npm AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN npm ci --include=dev --no-audit --no-fund
COPY . .
ARG OGENTIC_PLATFORM_RELEASE_COMMIT
RUN test "$(bun --version)" = "$(cat .bun-version)" \
    && npm run build \
    && bun --no-env-file --no-install tools/stamp-web-container.mjs

FROM bun AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173
ARG OGENTIC_PLATFORM_RELEASE_COMMIT
LABEL org.opencontainers.image.revision=$OGENTIC_PLATFORM_RELEASE_COMMIT
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/apps/ogentic/web/package.json ./apps/ogentic/web/package.json
COPY --from=build /app/apps/ogentic/web/server.mjs ./apps/ogentic/web/server.mjs
COPY --from=build /app/apps/ogentic/web/dist ./apps/ogentic/web/dist
WORKDIR /app/apps/ogentic/web
USER bun
EXPOSE 4173
ENTRYPOINT ["bun", "--no-env-file", "--no-install", "server.mjs", "dist/client"]
