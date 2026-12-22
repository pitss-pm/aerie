package sysload

import (
	"testing"
	"testing/fstest"
)

// sysMap builds a fake /sys from file contents, so the sensor readers can be
// tested without a machine that has the hardware.
func sysMap(files map[string]string) fstest.MapFS {
	m := fstest.MapFS{}
	for name, data := range files {
		m[name] = &fstest.MapFile{Data: []byte(data)}
	}
	return m
}

func TestSysBattery(t *testing.T) {
	tests := []struct {
		name  string
		files map[string]string
		want  Battery
		ok    bool
	}{
		{
			name: "nothing present",
		},
		{
			name: "one battery running down",
			files: map[string]string{
				"class/power_supply/BAT0/type":     "Battery\n",
				"class/power_supply/BAT0/capacity": "57\n",
				"class/power_supply/BAT0/status":   "Discharging\n",
			},
			want: Battery{Level: 57, Charging: false}, ok: true,
		},
		{
			name: "several batteries are averaged",
			files: map[string]string{
				"class/power_supply/BAT0/type":     "Battery",
				"class/power_supply/BAT0/capacity": "80",
				"class/power_supply/BAT0/status":   "Charging",
				"class/power_supply/BAT1/type":     "Battery",
				"class/power_supply/BAT1/capacity": "41",
				"class/power_supply/BAT1/status":   "Discharging",
			},
			// (80+41)/2 = 60, rounded down, and one battery running down is
			// enough to say the machine is not charging.
			want: Battery{Level: 60, Charging: false}, ok: true,
		},
		{
			name: "levels are clamped to 0 and 100",
			files: map[string]string{
				"class/power_supply/BAT0/type":     "Battery",
				"class/power_supply/BAT0/capacity": "120",
				"class/power_supply/BAT0/status":   "Full",
				"class/power_supply/BAT1/type":     "Battery",
				"class/power_supply/BAT1/capacity": "-5",
				"class/power_supply/BAT1/status":   "Charging",
			},
			want: Battery{Level: 50, Charging: true}, ok: true,
		},
		{
			name: "not charging still means plugged in",
			files: map[string]string{
				"class/power_supply/BAT0/type":     "Battery",
				"class/power_supply/BAT0/capacity": "99",
				"class/power_supply/BAT0/status":   "Not charging",
			},
			want: Battery{Level: 99, Charging: true}, ok: true,
		},
		{
			name: "device batteries are left out",
			files: map[string]string{
				"class/power_supply/hid-mouse/type":     "Battery",
				"class/power_supply/hid-mouse/scope":    "Device",
				"class/power_supply/hid-mouse/capacity": "5",
				"class/power_supply/hid-mouse/status":   "Discharging",
				"class/power_supply/BAT0/type":          "Battery",
				"class/power_supply/BAT0/capacity":      "70",
				"class/power_supply/BAT0/status":        "Charging",
			},
			want: Battery{Level: 70, Charging: true}, ok: true,
		},
		{
			name: "only device batteries means no machine battery",
			files: map[string]string{
				"class/power_supply/hid-keyboard/type":     "Battery",
				"class/power_supply/hid-keyboard/scope":    "Device",
				"class/power_supply/hid-keyboard/capacity": "80",
			},
		},
		{
			name: "mains and other supplies are not batteries",
			files: map[string]string{
				"class/power_supply/AC/type":       "Mains",
				"class/power_supply/AC/online":     "1",
				"class/power_supply/UPS0/type":     "UPS",
				"class/power_supply/UPS0/capacity": "100",
			},
		},
		{
			name: "an unreadable capacity skips that battery",
			files: map[string]string{
				"class/power_supply/BAT0/type":     "Battery",
				"class/power_supply/BAT0/capacity": "unknown",
				"class/power_supply/BAT1/type":     "Battery",
				"class/power_supply/BAT1/capacity": "33",
			},
			want: Battery{Level: 33, Charging: true}, ok: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, ok := sysBattery(sysMap(tt.files))
			if ok != tt.ok || got != tt.want {
				t.Fatalf("sysBattery = %+v, %v; want %+v, %v", got, ok, tt.want, tt.ok)
			}
		})
	}
}

func TestSysTemp(t *testing.T) {
	tests := []struct {
		name  string
		files map[string]string
		want  float64
	}{
		{
			name: "nothing present",
			want: Unknown,
		},
		{
			name: "the hottest hardware monitor sensor",
			files: map[string]string{
				"class/hwmon/hwmon0/name":        "coretemp",
				"class/hwmon/hwmon0/temp1_input": "45000",
				"class/hwmon/hwmon0/temp2_input": "55000",
			},
			want: 55,
		},
		{
			name: "hwmon wins over a hotter thermal zone",
			files: map[string]string{
				"class/hwmon/hwmon0/name":          "coretemp",
				"class/hwmon/hwmon0/temp1_input":   "45000",
				"class/thermal/thermal_zone0/type": "acpitz",
				"class/thermal/thermal_zone0/temp": "90000",
			},
			want: 45,
		},
		{
			name: "thermal zones serve boards without hwmon",
			files: map[string]string{
				"class/thermal/thermal_zone0/type": "x86_pkg_temp",
				"class/thermal/thermal_zone0/temp": "61000",
				"class/thermal/thermal_zone1/type": "acpitz",
				"class/thermal/thermal_zone1/temp": "72000",
			},
			want: 72,
		},
		{
			name: "a tenth of a degree is kept",
			files: map[string]string{
				"class/hwmon/hwmon0/name":        "k10temp",
				"class/hwmon/hwmon0/temp1_input": "45678",
			},
			want: 45.7,
		},
		{
			name: "sensor names are matched without case",
			files: map[string]string{
				"class/hwmon/hwmon0/name":        "CoreTemp",
				"class/hwmon/hwmon0/temp1_input": "42000",
			},
			want: 42,
		},
		{
			name: "out of range and unreadable values are ignored",
			files: map[string]string{
				"class/hwmon/hwmon0/name":        "cpu",
				"class/hwmon/hwmon0/temp1_input": "0",
				"class/hwmon/hwmon0/temp2_input": "-1000",
				"class/hwmon/hwmon0/temp3_input": "150000",
				"class/hwmon/hwmon0/temp4_input": "200000",
				"class/hwmon/hwmon0/temp5_input": "not a number",
				"class/hwmon/hwmon0/temp6_input": "41500",
			},
			want: 41.5,
		},
		{
			name: "an invalid hwmon value falls back to thermal zones",
			files: map[string]string{
				"class/hwmon/hwmon0/name":          "coretemp",
				"class/hwmon/hwmon0/temp1_input":   "150000",
				"class/thermal/thermal_zone0/type": "cpu",
				"class/thermal/thermal_zone0/temp": "50000",
			},
			want: 50,
		},
		{
			name: "non-processor sensors are not the processor",
			files: map[string]string{
				"class/hwmon/hwmon0/name":          "nvme",
				"class/hwmon/hwmon0/temp1_input":   "80000",
				"class/thermal/thermal_zone0/type": "pch",
				"class/thermal/thermal_zone0/temp": "70000",
			},
			want: Unknown,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := sysTemp(sysMap(tt.files)); got != tt.want {
				t.Fatalf("sysTemp = %v; want %v", got, tt.want)
			}
		})
	}
}

func TestParsePmset(t *testing.T) {
	tests := []struct {
		name string
		out  string
		want Battery
		ok   bool
	}{
		{
			name: "on battery power",
			out:  "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234567)\t72%; discharging; 3:14 remaining present: true\n",
			want: Battery{Level: 72, Charging: false}, ok: true,
		},
		{
			name: "charging on AC power",
			out:  "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t95%; charging; 0:10 remaining present: true\n",
			want: Battery{Level: 95, Charging: true}, ok: true,
		},
		{
			name: "not charging is still plugged in",
			out:  "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t80%; not charging; 0:00 remaining present: true\n",
			want: Battery{Level: 80, Charging: true}, ok: true,
		},
		{
			name: "a full battery on AC power",
			out:  "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t100%; charged; 0:00 remaining present: true\n",
			want: Battery{Level: 100, Charging: true}, ok: true,
		},
		{
			name: "levels above 100 are clamped",
			out:  "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t105%; charging; present: true\n",
			want: Battery{Level: 100, Charging: true}, ok: true,
		},
		{
			name: "no internal battery",
			out:  "Now drawing from 'AC Power'\n",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, ok := parsePmset(tt.out)
			if ok != tt.ok || got != tt.want {
				t.Fatalf("parsePmset = %+v, %v; want %+v, %v", got, ok, tt.want, tt.ok)
			}
		})
	}
}
