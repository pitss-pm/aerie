// Package redact masks camera credentials before they reach logs or the API.
// It mirrors the credential cleanup.
package redact

import (
	"regexp"
	"strings"
)

// userinfo matches "scheme://user:pass@" up to the last "@" before the host,
// because camera passwords routinely contain "@", "/" or "#".
var userinfo = regexp.MustCompile(`([a-zA-Z][a-zA-Z0-9+.-]*://)([^\s]*)@([^\s@/]+)`)

var credentialParam = regexp.MustCompile(`(?i)([?&](?:user|username|usr|pass|password|pwd|token|auth|key|apikey|api_key|secret|signature|sig)=)[^&\s]*`)

// String masks URL userinfo and credential query parameters anywhere in s.
func String(s string) string {
	s = userinfo.ReplaceAllStringFunc(s, func(m string) string {
		sub := userinfo.FindStringSubmatch(m)
		info := sub[2]
		// The userinfo group is greedy within one whitespace-free token; keep
		// only the part after the scheme and before the final "@".
		if i := strings.Index(info, "://"); i >= 0 {
			return m
		}
		return sub[1] + "*:*@" + sub[3]
	})
	return credentialParam.ReplaceAllString(s, "${1}*")
}
