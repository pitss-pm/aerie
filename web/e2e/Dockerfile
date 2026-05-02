# The end-to-end test image: the app as Dockerfile builds it, but with the web
# UI built from web/src first. The committed web/dist can lag behind the
# sources, and the tests should see the pages as they are now.
FROM node:22-alpine AS ui
WORKDIR /ui
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/tsconfig.json web/vite.config.ts web/index.html ./
COPY web/src ./src
RUN npm run build

FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=ui /ui/dist ./web/dist
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /aerie ./cmd/aerie

FROM alpine:3.21
# ffmpeg is only used by cameras with source: ffmpeg.
RUN apk add --no-cache ffmpeg ca-certificates tzdata
COPY --from=build /aerie /usr/local/bin/aerie
USER 65534:65534
EXPOSE 5080/tcp 7946/udp
ENTRYPOINT ["/usr/local/bin/aerie"]
