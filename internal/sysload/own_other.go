//go:build !unix

package sysload

func ownTime() float64 { return Unknown }
