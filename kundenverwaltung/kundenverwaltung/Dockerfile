FROM node:26.15.1-alpine3.24 AS router
RUN apk add --no-cache openjdk21-jdk curl
WORKDIR /opt/router
RUN curl --fail --retry 3 -o graphhopper.jar https://repo.maven.apache.org/maven2/com/graphhopper/graphhopper-web/11.1/graphhopper-web-11.1.jar \
    && echo '8462f758d9ea49edaded557cec5c687a0a24f004ec371cd4daaeb0534824ea33  graphhopper.jar' | sha256sum -c -
COPY deploy/maps/*.java ./
RUN javac --release 21 -encoding UTF-8 -cp graphhopper.jar *.java

FROM node:26.15.1-alpine3.24
# Bump this argument to refresh the Alpine security layer on cached builds.
ARG SECURITY_REVISION=2026-12-21
# Alpine ships libfontmanager in the full JRE, even for headless Java2D.
RUN apk upgrade --no-cache && apk add --no-cache postgresql17-client bash openjdk21-jre fontconfig font-dejavu \
    && npm install --global npm@12.2.3 --ignore-scripts && npm cache clean --force
WORKDIR /app
COPY --from=router /opt/router /opt/router
ENV KUNDENRAUM_MAPS_DIR=/app/maps KUNDENRAUM_ROUTER_HOME=/opt/router
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci
COPY --chown=node:node . .
RUN chmod a+r package.json package-lock.json scripts/security-controller.mjs lib/mfa-policy.mjs \
    && npm run build && mkdir -p /app/data /app/backups /app/maps && chown -R node:node /app/.next /app/data /app/backups /app/maps
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
USER node
RUN java -Djava.awt.headless=true -cp /opt/router:/opt/router/graphhopper.jar Router --check-renderer
RUN node -e "for(const p of ['lib/db.ts','scripts/migrate.ts','scripts/worker.ts','scripts/sync-login-policy.mjs','deploy/start-web.sh'])require('fs').accessSync(p,require('fs').constants.R_OK)"
EXPOSE 3000
CMD ["node","node_modules/next/dist/bin/next","start","--hostname","0.0.0.0"]
