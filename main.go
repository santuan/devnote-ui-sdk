package main

import (
	"context"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	goruntime "runtime"
	"sort"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// The built SPA is embedded in the executable, so the desktop app needs no
// server and no network. scripts/wails-dist.mjs writes index.html beside
// _shell.html before `wails build` embeds this directory.
//
//go:embed all:dist/client
var assets embed.FS

// VaultEntry is one folder or file inside the open vault folder, relative to
// its root. Mtime is milliseconds since the Unix epoch.
type VaultEntry struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Mtime int64  `json:"mtime,omitempty"`
	Size  int64  `json:"size,omitempty"`
}

// App owns the native vault actions the web UI cannot do safely in WebView2:
// the folder dialog and filesystem reads/writes happen in Go, and files reach
// the page from the asset server with range support for video.
type App struct {
	ctx       context.Context
	mu        sync.RWMutex
	vaultRoot string
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) setVaultRoot(root string) {
	a.mu.Lock()
	a.vaultRoot = root
	a.mu.Unlock()
}

func (a *App) vaultRootPath() string {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.vaultRoot
}

// vaultWorkspacesConfigPath is the vault's saved-workspaces file. It is the
// only hidden path a backend binding may read or write; the vault scan still
// skips the whole config folder.
const vaultWorkspacesConfigPath = ".devnote/workspaces.json"

// Resource ceilings keep a hostile or corrupt file from exhausting memory
// before anything is parsed. Variables only so tests can lower them.
var (
	maxPickedFileBytes    int64 = 64 << 20
	maxVaultWriteBytes          = 32 << 20
	maxVaultReadTextBytes int64 = 16 << 20
)

// isVaultConfigPath reports whether rel is one of the app's own config files.
func isVaultConfigPath(rel string) bool {
	return rel == vaultWorkspacesConfigPath
}

// isAllowedVaultPath is isSafeVaultPath plus the exact config file paths.
func isAllowedVaultPath(rel string) bool {
	return isSafeVaultPath(rel) || isVaultConfigPath(rel)
}

// isSafeVaultPath accepts a relative POSIX path inside the vault and nothing
// else: no absolute path, no backslash, no traversal, no hidden segment and no
// control character.
func isSafeVaultPath(rel string) bool {
	if rel == "" || strings.HasPrefix(rel, "/") || strings.Contains(rel, "\\") {
		return false
	}
	for _, char := range rel {
		if char < 0x20 || char == 0x7f {
			return false
		}
	}
	for _, segment := range strings.Split(rel, "/") {
		if segment == "" || segment == "." || segment == ".." || strings.HasPrefix(segment, ".") {
			return false
		}
	}
	return true
}

// resolveVaultPath joins a safe relative path onto the open root and checks
// the result still sits under it.
func (a *App) resolveVaultPath(rel string) (string, error) {
	root := a.vaultRootPath()
	if root == "" {
		return "", errors.New("no vault folder is open")
	}
	if !isAllowedVaultPath(rel) {
		return "", fmt.Errorf("invalid vault path: %s", rel)
	}
	joined := filepath.Join(root, filepath.FromSlash(rel))
	check, err := filepath.Rel(root, joined)
	if err != nil || check == ".." || strings.HasPrefix(check, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("invalid vault path: %s", rel)
	}
	if err := rejectSymlinkEscape(root, joined); err != nil {
		return "", err
	}
	return joined, nil
}

// rejectSymlinkEscape refuses a resolved path when any existing component
// under the root is a symlink whose resolved target leaves the resolved root,
// or when the fully resolved leaf leaves it. A link that stays inside the
// vault is fine; a missing leaf is created by writes, so the walk stops at the
// first missing component. The walk is best effort against a concurrent swap
// (TOCTOU race); the lexical checks above remain the primary gate.
func rejectSymlinkEscape(root, joined string) error {
	resolvedRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return err
	}
	rel, err := filepath.Rel(root, joined)
	if err != nil {
		return err
	}
	if rel == "." {
		return nil
	}
	current := root
	for _, segment := range strings.Split(rel, string(filepath.Separator)) {
		current = filepath.Join(current, segment)
		info, err := os.Lstat(current)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink == 0 {
			continue
		}
		resolved, err := filepath.EvalSymlinks(current)
		if err != nil {
			return err
		}
		if !underResolvedRoot(resolvedRoot, resolved) {
			return fmt.Errorf("vault path escapes the vault through a link: %s", filepath.ToSlash(rel))
		}
	}
	if resolved, err := filepath.EvalSymlinks(joined); err == nil && !underResolvedRoot(resolvedRoot, resolved) {
		return fmt.Errorf("vault path escapes the vault through a link: %s", filepath.ToSlash(rel))
	}
	return nil
}

// underResolvedRoot reports whether target is the resolved root itself or
// sits below it.
func underResolvedRoot(root, target string) bool {
	if target == root {
		return true
	}
	return strings.HasPrefix(target, root+string(filepath.Separator))
}

// userConfigDir is a variable so tests can point the approved-root file at a
// temporary directory.
var userConfigDir = os.UserConfigDir

// vaultRootConfigPath is the app-owned file that remembers the vault root the
// user picked with the native dialog. The renderer cannot write there, so a
// root a renderer asks for is trusted only when it matches this file.
func vaultRootConfigPath() (string, error) {
	dir, err := userConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "devnote", "vault-root.json"), nil
}

type vaultRootConfig struct {
	Path string `json:"path"`
}

// rememberApprovedVaultRoot records the picked root as the one approved root.
func (a *App) rememberApprovedVaultRoot(abs string) error {
	path, err := vaultRootConfigPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := json.Marshal(vaultRootConfig{Path: abs})
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o644)
}

// approvedVaultRoot reads the remembered root. A missing or unreadable file
// means nothing is approved yet.
func (a *App) approvedVaultRoot() (string, error) {
	path, err := vaultRootConfigPath()
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	var config vaultRootConfig
	if err := json.Unmarshal(data, &config); err != nil {
		return "", err
	}
	if config.Path == "" {
		return "", errors.New("the remembered vault root is empty")
	}
	return config.Path, nil
}

// sameVaultRoot compares two cleaned absolute paths, case-insensitively on
// Windows where the filesystem is case-insensitive.
func sameVaultRoot(left, right string) bool {
	if goruntime.GOOS == "windows" {
		return strings.EqualFold(left, right)
	}
	return left == right
}

// PickVaultFolder opens the native folder dialog and remembers the choice.
// An empty path with a nil error means the user cancelled.
func (a *App) PickVaultFolder() (string, error) {
	path, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Choose vault folder",
	})
	if err != nil {
		return "", err
	}
	if path == "" {
		return "", nil
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", errors.New("vault path is not a folder")
	}
	if err := a.rememberApprovedVaultRoot(abs); err != nil {
		return "", err
	}
	a.setVaultRoot(abs)
	return abs, nil
}

// OpenVaultFolder reopens the folder stored by the previous launch. It only
// accepts the root this app approved through the native dialog: a renderer
// cannot point the vault at an arbitrary directory.
func (a *App) OpenVaultFolder(path string) error {
	if path == "" {
		return errors.New("empty vault folder")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	approved, err := a.approvedVaultRoot()
	if err != nil {
		return errors.New("no vault folder was approved on this device; choose it again with the folder dialog")
	}
	if !sameVaultRoot(approved, abs) {
		return errors.New("vault folder does not match the approved folder; choose it again with the folder dialog")
	}
	info, err := os.Stat(abs)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return errors.New("vault path is not a folder")
	}
	a.setVaultRoot(abs)
	return nil
}

// VaultList walks the open root, skipping dot-prefixed entries, and reports
// folders and regular files relative to it in sorted order.
func (a *App) VaultList() ([]VaultEntry, error) {
	root := a.vaultRootPath()
	if root == "" {
		return nil, errors.New("no vault folder is open")
	}
	entries := make([]VaultEntry, 0)
	err := filepath.WalkDir(root, func(path string, dir fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if path == root {
			return nil
		}
		name := dir.Name()
		if strings.HasPrefix(name, ".") {
			if dir.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if !isSafeVaultPath(rel) {
			if dir.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if dir.IsDir() {
			entries = append(entries, VaultEntry{Path: rel, Name: name, Kind: "folder"})
			return nil
		}
		if !dir.Type().IsRegular() {
			return nil
		}
		info, err := dir.Info()
		if err != nil {
			return nil
		}
		entries = append(entries, VaultEntry{
			Path:  rel,
			Name:  name,
			Kind:  "file",
			Mtime: info.ModTime().UnixMilli(),
			Size:  info.Size(),
		})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(entries, func(left, right int) bool {
		return entries[left].Path < entries[right].Path
	})
	return entries, nil
}

func (a *App) VaultReadText(path string) (string, error) {
	full, err := a.resolveVaultPath(path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(full)
	if err != nil {
		return "", err
	}
	if info.Size() > maxVaultReadTextBytes {
		return "", fmt.Errorf("vault file is too large to read (%d bytes allowed)", maxVaultReadTextBytes)
	}
	data, err := os.ReadFile(full)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func (a *App) VaultWriteText(path, content string) error {
	full, err := a.resolveVaultPath(path)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return err
	}
	return os.WriteFile(full, []byte(content), 0o644)
}

// VaultWriteBytes writes raw file bytes (an imported image) into the open
// vault. The page passes standard base64 text, which keeps the bridge argument
// a plain string.
func (a *App) VaultWriteBytes(path, encoded string) error {
	full, err := a.resolveVaultPath(path)
	if err != nil {
		return err
	}
	if len(encoded) > base64.StdEncoding.EncodedLen(maxVaultWriteBytes) {
		return fmt.Errorf("vault file is too large to write (%d bytes allowed)", maxVaultWriteBytes)
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return fmt.Errorf("invalid binary data: %w", err)
	}
	if len(data) > maxVaultWriteBytes {
		return fmt.Errorf("vault file is too large to write (%d bytes allowed)", maxVaultWriteBytes)
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return err
	}
	return os.WriteFile(full, data, 0o644)
}

func (a *App) VaultRename(from, to string) error {
	source, err := a.resolveVaultPath(from)
	if err != nil {
		return err
	}
	destination, err := a.resolveVaultPath(to)
	if err != nil {
		return err
	}
	if from == to {
		return nil
	}
	if strings.HasPrefix(to, from+"/") {
		return errors.New("cannot move a vault entry into itself")
	}
	if err := os.MkdirAll(filepath.Dir(destination), 0o755); err != nil {
		return err
	}
	return os.Rename(source, destination)
}

func (a *App) VaultDelete(path string) error {
	full, err := a.resolveVaultPath(path)
	if err != nil {
		return err
	}
	return os.Remove(full)
}

// VaultMkdir creates a directory inside the open vault.
func (a *App) VaultMkdir(path string) error {
	full, err := a.resolveVaultPath(path)
	if err != nil {
		return err
	}
	return os.MkdirAll(full, 0o755)
}

// ShowVaultItem reveals a file or folder inside the open vault in the
// operating system's file explorer.
func (a *App) ShowVaultItem(path string) error {
	full, err := a.resolveVaultPath(path)
	if err != nil {
		return err
	}
	return revealPath(full)
}

// vaultContentType is the allowlist of media types the asset server may serve
// from the vault. Anything else is refused: a served HTML, Markdown or script
// file would become a document on the app origin with access to every binding.
// The served media responses also carry nosniff and a no-content CSP, so even
// a vector-capable type like SVG stays inert when navigated to directly.
const vaultFileCSP = "default-src 'none'"

func vaultContentType(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	case ".avif":
		return "image/avif"
	case ".svg":
		return "image/svg+xml"
	case ".bmp":
		return "image/bmp"
	case ".ico":
		return "image/x-icon"
	case ".pdf":
		return "application/pdf"
	case ".mp4", ".m4v":
		return "video/mp4"
	case ".webm":
		return "video/webm"
	case ".mov":
		return "video/quicktime"
	case ".ogv":
		return "video/ogg"
	}
	return ""
}

// vaultMiddleware serves /vault-file?path=… from the open vault so images,
// PDFs and video play on the app origin; http.ServeContent gives Range support
// for seeking. Every other request continues down the asset server chain.
func (a *App) vaultMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/vault-file" {
			full, err := a.resolveVaultPath(r.URL.Query().Get("path"))
			if err != nil {
				http.Error(w, "invalid vault path", http.StatusBadRequest)
				return
			}
			file, err := os.Open(full)
			if err != nil {
				http.Error(w, "vault file not found", http.StatusNotFound)
				return
			}
			defer file.Close()
			info, err := file.Stat()
			if err != nil || info.IsDir() {
				http.Error(w, "vault file not found", http.StatusNotFound)
				return
			}
			kind := vaultContentType(info.Name())
			if kind == "" {
				http.Error(w, "unsupported vault file", http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", kind)
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Content-Security-Policy", vaultFileCSP)
			http.ServeContent(w, r, info.Name(), info.ModTime(), file)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ImportFile carries a picked bundle to the frontend. Data is JSON-encoded as
// base64 by encoding/json, which the page decodes into bytes.
type ImportFile struct {
	Name  string `json:"name"`
	Data  []byte `json:"data,omitempty"`
	Error string `json:"error,omitempty"`
}

// readPickedFile reads a file chosen by one of the native dialogs into the
// payload the frontend decodes.
func readPickedFile(path string) *ImportFile {
	name := filepath.Base(path)
	info, err := os.Stat(path)
	if err != nil {
		return &ImportFile{Name: name, Error: err.Error()}
	}
	if info.Size() > maxPickedFileBytes {
		return &ImportFile{Name: name, Error: fmt.Sprintf("file is too large (limit %d MB)", maxPickedFileBytes>>20)}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return &ImportFile{Name: name, Error: err.Error()}
	}
	return &ImportFile{Name: name, Data: data}
}

// PickImportFile opens the native Windows dialog and reads the chosen file in
// Go. The HTML <input type="file"> path crashes WebView2 on Windows after a
// selection, so the desktop window never uses it.
func (a *App) PickImportFile() *ImportFile {
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Import notes",
		Filters: []runtime.FileFilter{
			{DisplayName: "Devnote or Markdown (*.zip, *.md)", Pattern: "*.zip;*.md"},
		},
	})
	if err != nil {
		return &ImportFile{Error: err.Error()}
	}
	if path == "" {
		return nil
	}
	return readPickedFile(path)
}

// hexContactSheetName is the image hex writes for a capture bundle. The
// annotation summary points the reader at contact-sheet.webp next to
// annotation.json and frames/.
const hexContactSheetName = "contact-sheet.webp"

// hexAnnotationsRoot is the folder hex writes capture bundles under. Wails
// runs on Windows where os.UserCacheDir resolves to LocalAppData; tests can
// point the cache directory elsewhere.
func hexAnnotationsRoot() (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(cache, "hex", "annotations"), nil
}

// hexContactSheetPath validates that bundle is one direct <id>.hexannotation
// folder under the hex annotations root and resolves its contact sheet. It
// refuses traversal, other folders and symlink escapes, so a pasted summary
// can read only the contact sheet of a real hex capture.
func hexContactSheetPath(bundle string) (string, error) {
	trimmed := strings.TrimSpace(bundle)
	if trimmed == "" || !filepath.IsAbs(trimmed) {
		return "", errors.New("invalid hex annotation path")
	}
	root, err := hexAnnotationsRoot()
	if err != nil {
		return "", err
	}
	resolvedRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", errors.New("hex annotations folder was not found")
	}
	cleaned := filepath.Clean(trimmed)
	resolvedBundle, err := filepath.EvalSymlinks(cleaned)
	if err != nil {
		return "", errors.New("hex annotation bundle was not found")
	}
	rel, err := filepath.Rel(resolvedRoot, resolvedBundle)
	if err != nil || rel == "." || rel == ".." || strings.ContainsAny(rel, string(filepath.Separator)) {
		return "", errors.New("hex annotation path is outside the annotations folder")
	}
	if !strings.HasSuffix(strings.ToLower(rel), ".hexannotation") {
		return "", errors.New("path is not a hex annotation bundle")
	}
	info, err := os.Stat(resolvedBundle)
	if err != nil || !info.IsDir() {
		return "", errors.New("hex annotation bundle is not a folder")
	}
	contact := filepath.Join(resolvedBundle, hexContactSheetName)
	resolvedContact, err := filepath.EvalSymlinks(contact)
	if err != nil {
		return "", errors.New("contact sheet was not found")
	}
	relContact, err := filepath.Rel(resolvedBundle, resolvedContact)
	if err != nil || relContact != hexContactSheetName {
		return "", errors.New("contact sheet is not inside the hex annotation bundle")
	}
	contactInfo, err := os.Stat(resolvedContact)
	if err != nil || contactInfo.IsDir() {
		return "", errors.New("contact sheet was not found")
	}
	return resolvedContact, nil
}

// ReadHexAnnotationImage returns the contact-sheet.webp of one hex capture
// bundle so a desktop vault paste can copy it into assets/. Browser builds
// have no binding and paste the summary as plain text.
func (a *App) ReadHexAnnotationImage(bundle string) *ImportFile {
	path, err := hexContactSheetPath(bundle)
	if err != nil {
		return &ImportFile{Name: hexContactSheetName, Error: err.Error()}
	}
	return readPickedFile(path)
}

// PickImageFile opens the native image dialog so the editor can copy an image
// from anywhere on disk into the active vault. WebView2 never opens the HTML
// file input, so the dialog and the read happen in Go like PickImportFile.
func (a *App) PickImageFile() *ImportFile {
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Insert image",
		Filters: []runtime.FileFilter{
			{
				DisplayName: "Images (*.png, *.jpg, *.jpeg, *.gif, *.webp, *.avif, *.svg, *.bmp, *.ico)",
				Pattern:     "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.avif;*.svg;*.bmp;*.ico",
			},
		},
	})
	if err != nil {
		return &ImportFile{Error: err.Error()}
	}
	if path == "" {
		return nil
	}
	return readPickedFile(path)
}

func main() {
	app := &App{}
	err := wails.Run(&options.App{
		Title:            "Devnote",
		Width:            1280,
		Height:           800,
		MinWidth:         480,
		MinHeight:        400,
		BackgroundColour: &options.RGBA{R: 255, G: 255, B: 255, A: 1},
		AssetServer: &assetserver.Options{
			Assets:     assets,
			Middleware: app.vaultMiddleware,
		},
		OnStartup: app.startup,
		Bind:      []interface{}{app},
	})
	if err != nil {
		println("Error:", err.Error())
	}
}
