package sysload

import (
	"io/fs"
	"math"
	"path"
	"regexp"
	"strconv"
	"strings"
)

// Battery is the charge of the machine's own battery.
type Battery struct {
	Level    int  // percent
	Charging bool // plugged in, so not running down
}

// sensors are read from sysfs, given as a file system rooted at /sys.
func readSysFile(sys fs.FS, name string) string {
	b, _ := fs.ReadFile(sys, name)
	return strings.TrimSpace(string(b))
}

// sysBattery averages the machine's batteries. Those of mice, keyboards and
// the like have the scope Device and are left out.
func sysBattery(sys fs.FS) (Battery, bool) {
	dirs, _ := fs.Glob(sys, "class/power_supply/*")
	sum, count, charging := 0, 0, true
	for _, d := range dirs {
		if readSysFile(sys, path.Join(d, "type")) != "Battery" || readSysFile(sys, path.Join(d, "scope")) == "Device" {
			continue
		}
		level, err := strconv.Atoi(readSysFile(sys, path.Join(d, "capacity")))
		if err != nil {
			continue
		}
		sum += min(max(level, 0), 100)
		count++
		if readSysFile(sys, path.Join(d, "status")) == "Discharging" {
			charging = false
		}
	}
	if count == 0 {
		return Battery{}, false
	}
	return Battery{Level: sum / count, Charging: charging}, true
}

// Names under which drivers report the processor's temperature.
var cpuSensors = []string{"coretemp", "k10temp", "zenpower", "cpu", "soc", "x86_pkg_temp", "acpitz"}

func cpuSensor(name string) bool {
	name = strings.ToLower(name)
	for _, p := range cpuSensors {
		if strings.HasPrefix(name, p) {
			return true
		}
	}
	return false
}

// sysTemp is the hottest processor sensor in degrees Celsius, or Unknown.
// Hardware monitors come first; thermal zones serve boards without them.
func sysTemp(sys fs.FS) float64 {
	hottest := float64(Unknown)
	take := func(name string) {
		v, err := strconv.ParseFloat(readSysFile(sys, name), 64)
		if c := v / 1000; err == nil && c > 0 && c < 150 {
			hottest = max(hottest, math.Round(c*10)/10)
		}
	}
	monitors, _ := fs.Glob(sys, "class/hwmon/*")
	for _, d := range monitors {
		if !cpuSensor(readSysFile(sys, path.Join(d, "name"))) {
			continue
		}
		inputs, _ := fs.Glob(sys, path.Join(d, "temp*_input"))
		for _, in := range inputs {
			take(in)
		}
	}
	if hottest != Unknown {
		return hottest
	}
	zones, _ := fs.Glob(sys, "class/thermal/thermal_zone*")
	for _, d := range zones {
		if cpuSensor(readSysFile(sys, path.Join(d, "type"))) {
			take(path.Join(d, "temp"))
		}
	}
	return hottest
}

var pmsetLevel = regexp.MustCompile(`InternalBattery[^\n]*?\t(\d+)%`)

// parsePmset reads the output of macOS's `pmset -g batt`.
func parsePmset(s string) (Battery, bool) {
	m := pmsetLevel.FindStringSubmatch(s)
	if m == nil {
		return Battery{}, false
	}
	level, _ := strconv.Atoi(m[1])
	return Battery{Level: min(level, 100), Charging: !strings.Contains(s, "'Battery Power'")}, true
}
