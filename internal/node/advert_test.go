package node

import (
	"reflect"
	"testing"
	"unsafe"

	"aerie/internal/sysload"
)

// setSystemBattery stores a reading in the sampler as a finished system read
// would, so the fallback in advert can be tested without real hardware. The
// sampler is read under its own lock in production; this test is single
// threaded.
func setSystemBattery(t *testing.T, n *Node, b sysload.Battery) {
	t.Helper()
	f := reflect.ValueOf(n.sys).Elem().FieldByName("battery")
	reflect.NewAt(f.Type(), unsafe.Pointer(f.UnsafeAddr())).Elem().Set(reflect.ValueOf(&b))
}

func TestAdvertBattery(t *testing.T) {
	n := testNode(t)
	if a := n.advert(); a.Battery != nil || a.Draining {
		t.Fatalf("without a battery: %+v", a.Battery)
	}

	// Nothing was reported by the device, so the system reading is used.
	setSystemBattery(t, n, sysload.Battery{Level: 40, Charging: true})
	if a := n.advert(); a.Battery == nil || a.Battery.Level != 40 || !a.Battery.Charging || a.Draining {
		t.Fatalf("system battery not advertised: %+v", a.Battery)
	}

	// What the device reported wins over the system reading.
	n.SetBattery(10, false)
	if a := n.advert(); a.Battery == nil || a.Battery.Level != 10 || a.Battery.Charging || !a.Draining {
		t.Fatalf("reported battery not used, or not draining: %+v", a.Battery)
	}

	// Charging is never draining, however low.
	n.SetBattery(10, true)
	if a := n.advert(); a.Draining || a.Battery == nil || !a.Battery.Charging {
		t.Fatalf("charging while low still drains: %+v", a.Battery)
	}

	// The threshold is exclusive: exactly the configured level is not low.
	n.SetBattery(n.cfg.Mesh.BatteryLowPercent, false)
	if a := n.advert(); a.Draining {
		t.Fatalf("battery at the threshold drains: %+v", a.Battery)
	}
	n.SetBattery(n.cfg.Mesh.BatteryLowPercent-1, false)
	if a := n.advert(); !a.Draining {
		t.Fatalf("battery below the threshold does not drain: %+v", a.Battery)
	}
}

func TestSetTemperatureOverridesLoad(t *testing.T) {
	n := testNode(t)
	if got := n.load().Temp; got != sysload.Unknown {
		t.Fatalf("no temperature yet: %v", got)
	}
	n.SetTemperature(41.5)
	if got := n.load().Temp; got != 41.5 {
		t.Fatalf("reported temperature not used: %v", got)
	}
	// Zero and negative mean nothing was reported, so the system value stays.
	n.SetTemperature(0)
	if got := n.load().Temp; got != sysload.Unknown {
		t.Fatalf("zero temperature was applied: %v", got)
	}
	n.SetTemperature(-3)
	if got := n.load().Temp; got != sysload.Unknown {
		t.Fatalf("negative temperature was applied: %v", got)
	}
}
