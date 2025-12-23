FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /aerie ./cmd/aerie

FROM alpine:3.21
# ffmpeg is only used by cameras with source: ffmpeg.
RUN apk add --no-cache ffmpeg ca-certificates tzdata
COPY --from=build /aerie /usr/local/bin/aerie
USER 65534:65534
EXPOSE 5080/tcp 7946/udp
ENTRYPOINT ["/usr/local/bin/aerie"]
