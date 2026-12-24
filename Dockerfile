# Single container: the API serves the built web app on one port.
# The build runs once, on the processor of the machine that builds, and serves every platform.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /src
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/core/package.json packages/core/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @marscal/web build \
 && pnpm --filter @marscal/api build \
 && pnpm --filter @marscal/api deploy --prod --legacy /out
# Compiled packages would only work on the processor of the build.
RUN found=$(find /out -name "*.node"); test -z "$found" || { echo "Compiled: $found" >&2; exit 1; }

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    MARSCAL_WEB_DIST=/app/web \
    MARSCAL_MIGRATIONS_DIR=/app/migrations
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./package.json
COPY --from=build /src/apps/api/dist ./dist
COPY --from=build /src/apps/api/migrations ./migrations
COPY --from=build /src/apps/web/dist ./web
COPY LICENSE NOTICE apps/web/src/fonts/OFL-*.txt ./licenses/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "dist/main.js"]
