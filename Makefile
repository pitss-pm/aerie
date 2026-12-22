VERSION ?= $(shell git describe --tags --match 'aerie-v*' --always --dirty 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

.PHONY: web build test test-short lint android android-aar docker devlab

web:             ## build Aerie's TypeScript UI into web/dist
	cd web && { [ -d node_modules ] || npm ci; } && npm run build

build: web
	go build -trimpath -ldflags '$(LDFLAGS)' -o bin/aerie ./cmd/aerie
	go build -trimpath -o bin/aerie-devlab ./cmd/aerie-devlab

test:            ## all tests, including end-to-end (needs ffmpeg)
	go test -race ./...

test-short:      ## unit tests only
	go test -short ./...

lint:
	gofmt -l . | (! grep .)
	go vet ./...

android:         ## CLI for Termux / adb shell (no cgo)
	GOOS=android GOARCH=arm64 CGO_ENABLED=0 go build -trimpath -ldflags '$(LDFLAGS)' -o bin/aerie-android-arm64 ./cmd/aerie

android-aar:     ## library for the Android app (needs the Android SDK + NDK)
	go run golang.org/x/mobile/cmd/gomobile init
	go run golang.org/x/mobile/cmd/gomobile bind -target=android -androidapi 21 -o android/app/libs/aerie.aar ./mobile

docker:
	docker build -t aerie:$(VERSION) .

devlab: build    ## synthetic cameras + in-memory S3 for trying Aerie locally
	./bin/aerie-devlab

secrets:         ## scan the history for leaked secrets (needs gitleaks)
	gitleaks git --redact --verbose
