package memory

import "runtime/metrics"

type runtimeMem struct{ heapInUse uint64 }

func (r *runtimeMem) read() {
	s := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}}
	metrics.Read(s)
	if s[0].Value.Kind() == metrics.KindUint64 {
		r.heapInUse = s[0].Value.Uint64()
	}
}
