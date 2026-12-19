package main

import (
	"os/exec"
	"path/filepath"
	"runtime"
)

// revealSpec returns the command that shows a full file or folder path in the
// system file explorer. Windows selects the item in its parent folder, macOS
// reveals it in Finder, and other desktops open the containing folder.
func revealSpec(goos, full string) (string, []string) {
	switch goos {
	case "windows":
		return "explorer.exe", []string{"/select,", full}
	case "darwin":
		return "open", []string{"-R", full}
	default:
		return "xdg-open", []string{filepath.Dir(full)}
	}
}

var startProcess = func(name string, args ...string) error {
	return exec.Command(name, args...).Start()
}

func revealPath(full string) error {
	name, args := revealSpec(runtime.GOOS, full)
	return startProcess(name, args...)
}
