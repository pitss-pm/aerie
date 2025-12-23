package mesh

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"errors"
)

// Keys derived from the shared mesh secret.
type Keys struct {
	mac []byte
	enc []byte
}

// DeriveKeys derives independent keys for authentication and encryption.
func DeriveKeys(secret string) Keys {
	return Keys{mac: derive(secret, "aerie mesh auth v1"), enc: derive(secret, "aerie mesh pool v1")}
}

func derive(secret, label string) []byte {
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte(label))
	return m.Sum(nil)
}

// Sign returns the MAC of body.
func (k Keys) Sign(body []byte) []byte {
	m := hmac.New(sha256.New, k.mac)
	m.Write(body)
	return m.Sum(nil)
}

// Verify checks a MAC in constant time.
func (k Keys) Verify(body, mac []byte) bool { return hmac.Equal(k.Sign(body), mac) }

// Seal encrypts the pool for transfer to a peer (AES-256-GCM).
func (k Keys) Seal(plain []byte) ([]byte, error) {
	block, err := aes.NewCipher(k.enc)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plain, []byte("pool")), nil
}

// Open decrypts what Seal produced.
func (k Keys) Open(sealed []byte) ([]byte, error) {
	block, err := aes.NewCipher(k.enc)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(sealed) < gcm.NonceSize() {
		return nil, errors.New("sealed pool too short")
	}
	return gcm.Open(nil, sealed[:gcm.NonceSize()], sealed[gcm.NonceSize():], []byte("pool"))
}
