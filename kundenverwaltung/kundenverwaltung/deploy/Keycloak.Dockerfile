FROM quay.io/keycloak/keycloak:26.8.4 AS upstream
FROM node:26.15.1-bookworm-slim AS patched
ARG TARGETARCH
RUN test "$TARGETARCH" = amd64 || (echo 'The pinned patched Temurin runtime currently requires linux/amd64.' >&2; exit 1)
WORKDIR /security
COPY --from=upstream /opt/keycloak /keycloak
COPY scripts/patch-keycloak.mjs scripts/patch-keycloak.mjs
COPY deploy/keycloak-security.json deploy/keycloak-security.json
RUN node scripts/patch-keycloak.mjs /keycloak
ADD --checksum=sha256:72835f41a468ae949fc058f8ec6a73d303ca3e5ea165621e08aacb36bb537bba https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_x64_alpine-linux_hotspot_21.0.13.1_2.tar.gz /tmp/jre.tar.gz
RUN mkdir /jre && tar -xzf /tmp/jre.tar.gz -C /jre --strip-components=1 && rm /tmp/jre.tar.gz
FROM alpine:3.24
# Bump this argument to refresh the Alpine security layer on cached builds.
ARG SECURITY_REVISION=2026-12-21
RUN apk upgrade --no-cache && apk add --no-cache bash ca-certificates libstdc++ zlib tzdata
COPY --from=patched /jre /opt/java/openjdk
COPY --from=patched --chown=1000:0 /keycloak /opt/keycloak
ENV JAVA_HOME=/opt/java/openjdk
ENV PATH="/opt/java/openjdk/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" LANG=C.UTF-8 KC_RUN_IN_CONTAINER=true JAVA_OPTS_APPEND="-XX:-UseBASE64Intrinsics"
USER 1000:0
WORKDIR /opt/keycloak
EXPOSE 8080 8443 9000
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
