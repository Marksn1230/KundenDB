FROM node:26.15.1-alpine3.24
# Bump this argument to refresh the Alpine security layer on cached builds.
ARG SECURITY_REVISION=2026-12-21
RUN apk upgrade --no-cache && apk add --no-cache postgresql17-client bash \
    && npm install --global npm@12.2.3 --ignore-scripts && npm cache clean --force
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci
COPY --chown=node:node . .
RUN chmod a+r package.json package-lock.json scripts/security-controller.mjs lib/mfa-policy.mjs \
    && npm run build && mkdir -p /app/data /app/backups && chown -R node:node /app/.next /app/data /app/backups
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
USER node
RUN node -e "for(const p of ['lib/db.ts','scripts/migrate.ts','scripts/worker.ts','scripts/sync-login-policy.mjs','deploy/start-web.sh'])require('fs').accessSync(p,require('fs').constants.R_OK)"
EXPOSE 3000
CMD ["node","node_modules/next/dist/bin/next","start","--hostname","0.0.0.0"]
