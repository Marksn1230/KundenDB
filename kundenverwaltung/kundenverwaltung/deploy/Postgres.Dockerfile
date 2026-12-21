FROM golang:1.27.5-alpine AS gosu
# Same source as upstream gosu 1.20, rebuilt with the patched Go toolchain.
WORKDIR /src
COPY deploy/gosu/go.mod deploy/gosu/go.sum ./
RUN go mod download && mkdir /out && CGO_ENABLED=0 go build -mod=readonly -trimpath -ldflags="-X main.version=1.20" -o /out/gosu github.com/tianon/gosu
FROM postgres:17.12-alpine
# Bump this argument to refresh the Alpine security layer on cached builds.
ARG SECURITY_REVISION=2026-12-21
RUN apk upgrade --no-cache
COPY --from=gosu /out/gosu /usr/local/bin/gosu
