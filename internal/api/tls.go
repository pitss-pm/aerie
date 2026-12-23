package api

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"fmt"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// certificate is the one configured, else one kept in dir, else a new one,
// which is kept there when there is a dir.
func certificate(certFile, keyFile, dir string) (tls.Certificate, error) {
	if certFile != "" || keyFile != "" {
		return tls.LoadX509KeyPair(certFile, keyFile)
	}
	if dir != "" {
		certFile, keyFile = filepath.Join(dir, "tls.crt"), filepath.Join(dir, "tls.key")
		if c, err := tls.LoadX509KeyPair(certFile, keyFile); err == nil {
			return c, nil
		}
	}
	certPEM, keyPEM, err := selfSigned()
	if err != nil {
		return tls.Certificate{}, err
	}
	if dir != "" {
		if err := os.WriteFile(keyFile, keyPEM, 0o600); err != nil {
			return tls.Certificate{}, err
		}
		if err := os.WriteFile(certFile, certPEM, 0o644); err != nil {
			return tls.Certificate{}, err
		}
	}
	return tls.X509KeyPair(certPEM, keyPEM)
}

// selfSigned makes a certificate for this machine's names and addresses. A
// browser warns about it once.
func selfSigned() (certPEM, keyPEM []byte, err error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 127))
	if err != nil {
		return nil, nil, err
	}
	t := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: "Aerie"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().AddDate(2, 0, 0),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:     []string{"localhost"},
	}
	if host, err := os.Hostname(); err == nil {
		t.DNSNames = append(t.DNSNames, host)
	}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		if ip, ok := a.(*net.IPNet); ok && !ip.IP.IsLinkLocalUnicast() {
			t.IPAddresses = append(t.IPAddresses, ip.IP)
		}
	}
	der, err := x509.CreateCertificate(rand.Reader, t, t, &key.PublicKey, key)
	if err != nil {
		return nil, nil, err
	}
	b, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return nil, nil, err
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}),
		pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: b}), nil
}

// secureServer also serves what plain serves over HTTPS, when configured. Its
// failure to start is only logged: plain HTTP stays up.
func (s *Server) secureServer(plain *http.Server) (*http.Server, error) {
	cfg := s.n.Config()
	if cfg.API.TLSListen == "" {
		return nil, nil
	}
	dir := ""
	if cfg.Node.SettingsFile != "" {
		dir = filepath.Dir(cfg.Node.SettingsFile)
	}
	cert, err := certificate(cfg.API.TLSCert, cfg.API.TLSKey, dir)
	if err != nil {
		return nil, fmt.Errorf("api.tls_listen: %w", err)
	}
	srv := &http.Server{Addr: cfg.API.TLSListen, Handler: plain.Handler, ReadHeaderTimeout: plain.ReadHeaderTimeout,
		ConnState: plain.ConnState, TLSConfig: &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}}
	go func() {
		if err := srv.ListenAndServeTLS("", ""); err != nil && err != http.ErrServerClosed {
			slog.Error("cannot serve HTTPS", "address", srv.Addr, "err", err)
		}
	}()
	return srv, nil
}
