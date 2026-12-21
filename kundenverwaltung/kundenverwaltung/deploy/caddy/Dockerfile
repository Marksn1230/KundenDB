FROM golang:1.27.5-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 go build -mod=readonly -trimpath -o /caddy .
FROM caddy:2.11.9-alpine
# Bump this argument to refresh the Alpine security layer on cached builds.
ARG SECURITY_REVISION=2026-12-21
RUN apk upgrade --no-cache
COPY --from=builder /caddy /usr/bin/caddy
