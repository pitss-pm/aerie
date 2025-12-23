// Command aerie-devlab starts a local test bench: an RTSP server with
// synthetic cameras and an in-memory S3, so Aerie can be tried without
// cameras or a cloud account. Nothing is written to disk.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
	"time"

	"aerie/internal/devlab"
)

func main() {
	rtspAddr := flag.String("rtsp", "127.0.0.1:8554", "RTSP listen address")
	s3Addr := flag.String("s3", "127.0.0.1:9000", "S3 listen address")
	n := flag.Int("cameras", 4, "number of synthetic cameras")
	flag.Parse()

	if _, err := exec.LookPath("ffmpeg"); err != nil {
		fmt.Fprintln(os.Stderr, "aerie-devlab needs ffmpeg to generate test cameras")
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	rtsp, err := devlab.StartRTSP(*rtspAddr)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer rtsp.Close()
	s3, err := devlab.StartS3(*s3Addr, "aerie")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer s3.Close()

	fmt.Printf("# in-memory S3 at %s, bucket \"aerie\"\n# paste this pool into your Aerie config:\npool:\n  storage:\n    type: s3\n    s3: {endpoint: %q, bucket: aerie, access_key: dev, secret_key: dev, path_style: true}\n  cameras:\n", s3.URL, s3.URL)
	var cmds []*exec.Cmd
	for i := 0; i < *n; i++ {
		name := fmt.Sprintf("cam%d", i)
		cmd := devlab.TestCamera(ctx, rtsp.URL(name), "libx264")
		cmd.Stderr = os.Stderr
		if err := cmd.Start(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		cmds = append(cmds, cmd)
		fmt.Printf("    %s: {url: %s}\n", name, rtsp.URL(name))
	}
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			for _, c := range cmds {
				c.Wait()
			}
			return
		case <-t.C:
			var total int64
			objs := s3.Objects()
			for _, o := range objs {
				total += o.Size
			}
			fmt.Fprintf(os.Stderr, "devlab: %d objects (%.1f MiB) in S3\n", len(objs), float64(total)/(1<<20))
		}
	}
}
