FROM golang:1.27.4-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 go build -mod=readonly -trimpath -o /caddy .
FROM caddy:2.11.9-alpine
RUN apk upgrade --no-cache
COPY --from=builder /caddy /usr/bin/caddy
