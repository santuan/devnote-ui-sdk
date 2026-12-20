package main

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func vaultFixture(t *testing.T) (*App, string) {
	t.Helper()
	root := t.TempDir()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.MkdirAll(filepath.Join(root, "notes"), 0o755))
	must(os.MkdirAll(filepath.Join(root, ".obsidian"), 0o755))
	must(os.WriteFile(filepath.Join(root, "root.md"), []byte("# Root"), 0o644))
	must(os.WriteFile(filepath.Join(root, "notes", "child.md"), []byte("child"), 0o644))
	must(os.WriteFile(filepath.Join(root, ".obsidian", "app.json"), []byte("{}"), 0o644))
	must(os.WriteFile(filepath.Join(root, ".hidden.md"), []byte("hidden"), 0o644))
	app := &App{}
	app.setVaultRoot(root)
	return app, root
}

func TestIsSafeVaultPath(t *testing.T) {
	safe := []string{"a.md", "notes/a.md", "a b/c.png", "ñandú/video.mp4"}
	unsafe := []string{"", "/abs", "../up.md", "a/../b.md", "a//b.md", "a\\b.md", ".git/config", "a/.hidden/x", "a\x00b.md"}
	for _, path := range safe {
		if !isSafeVaultPath(path) {
			t.Errorf("expected %q to be safe", path)
		}
	}
	for _, path := range unsafe {
		if isSafeVaultPath(path) {
			t.Errorf("expected %q to be rejected", path)
		}
	}
}

func TestResolveVaultPathRequiresRootAndSafePath(t *testing.T) {
	empty := &App{}
	if _, err := empty.resolveVaultPath("a.md"); err == nil {
		t.Fatal("expected an error without an open vault")
	}
	app, root := vaultFixture(t)
	full, err := app.resolveVaultPath("notes/child.md")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if full != filepath.Join(root, "notes", "child.md") {
		t.Fatalf("unexpected resolved path: %s", full)
	}
	if _, err := app.resolveVaultPath("../outside.md"); err == nil {
		t.Fatal("expected traversal to be refused")
	}
}

func TestResolveVaultPathAllowsOnlyWorkspacesConfigHiddenPath(t *testing.T) {
	app, root := vaultFixture(t)
	full, err := app.resolveVaultPath(".devnote/workspaces.json")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if full != filepath.Join(root, ".devnote", "workspaces.json") {
		t.Fatalf("unexpected resolved path: %s", full)
	}
	if err := app.VaultWriteText(".devnote/workspaces.json", `{"version":1}`); err != nil {
		t.Fatalf("write config: %v", err)
	}
	text, err := app.VaultReadText(".devnote/workspaces.json")
	if err != nil || text != `{"version":1}` {
		t.Fatalf("read config: %q %v", text, err)
	}
	for _, hidden := range []string{
		".devnote/other.json",
		".devnote/workspaces.json/extra",
		".obsidian/app.json",
		"notes/.hidden/config.json",
	} {
		if _, err := app.resolveVaultPath(hidden); err == nil {
			t.Errorf("expected %q to be refused", hidden)
		}
		if err := app.VaultWriteText(hidden, "x"); err == nil {
			t.Errorf("expected writing %q to be refused", hidden)
		}
	}
	entries, err := app.VaultList()
	if err != nil {
		t.Fatalf("list vault: %v", err)
	}
	for _, entry := range entries {
		if strings.Contains(entry.Path, ".devnote") {
			t.Fatalf("config folder leaked into vault entries: %v", entry.Path)
		}
	}
}

func TestVaultListSkipsHiddenEntries(t *testing.T) {
	app, _ := vaultFixture(t)
	entries, err := app.VaultList()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	paths := make([]string, 0, len(entries))
	for _, entry := range entries {
		paths = append(paths, entry.Kind+":"+entry.Path)
	}
	if strings.Join(paths, ",") != "folder:notes,file:notes/child.md,file:root.md" {
		t.Fatalf("unexpected entries: %v", paths)
	}
	for _, entry := range entries {
		if entry.Kind == "file" && entry.Mtime == 0 {
			t.Errorf("expected mtime for %s", entry.Path)
		}
	}
}

func TestVaultBindingsRoundTrip(t *testing.T) {
	app, root := vaultFixture(t)
	if err := app.VaultMkdir("new/deep"); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := app.VaultWriteText("new/deep/note.md", "hola"); err != nil {
		t.Fatalf("write: %v", err)
	}
	text, err := app.VaultReadText("new/deep/note.md")
	if err != nil || text != "hola" {
		t.Fatalf("read: %q %v", text, err)
	}
	if err := app.VaultRename("new/deep/note.md", "new/deep/moved.md"); err != nil {
		t.Fatalf("rename: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "new", "deep", "note.md")); !os.IsNotExist(err) {
		t.Fatalf("old file still exists: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "new", "deep", "moved.md")); err != nil {
		t.Fatalf("new file missing: %v", err)
	}
	if err := app.VaultRename("new", "new/inside"); err == nil {
		t.Fatal("expected moving a folder into itself to fail")
	}
	if err := app.VaultDelete("new"); err == nil {
		t.Fatal("expected deleting a non-empty folder to fail")
	}
	if err := app.VaultDelete("new/deep/moved.md"); err != nil {
		t.Fatalf("delete file: %v", err)
	}
	if err := app.VaultDelete("new/deep"); err != nil {
		t.Fatalf("delete empty folder: %v", err)
	}
	if _, err := app.VaultReadText("../escape.md"); err == nil {
		t.Fatal("expected unsafe read to fail")
	}
}

func TestVaultWriteBytesWritesDecodedBytesAndValidatesPath(t *testing.T) {
	app, root := vaultFixture(t)
	payload := []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}
	if err := app.VaultWriteBytes("assets/imported.png", base64.StdEncoding.EncodeToString(payload)); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	got, err := os.ReadFile(filepath.Join(root, "assets", "imported.png"))
	if err != nil {
		t.Fatalf("read written bytes: %v", err)
	}
	if string(got) != string(payload) {
		t.Fatalf("unexpected bytes: %v", got)
	}
	if err := app.VaultWriteBytes("assets/bad.png", "not base64!"); err == nil {
		t.Fatal("expected invalid base64 to fail")
	}
	if _, err := os.Stat(filepath.Join(root, "assets", "bad.png")); err == nil {
		t.Fatal("invalid base64 must not create a file")
	}
	for _, unsafe := range []string{"../outside.png", "/abs.png", ".devnote/other.png", "assets/.hidden.png"} {
		if err := app.VaultWriteBytes(unsafe, base64.StdEncoding.EncodeToString(payload)); err == nil {
			t.Errorf("expected %q to be refused", unsafe)
		}
	}
}

func TestHexAnnotationImageBindingReadsOnlyBundlesUnderHexAnnotations(t *testing.T) {
	cache := t.TempDir()
	t.Setenv("XDG_CACHE_HOME", cache)
	t.Setenv("LOCALAPPDATA", cache)
	t.Setenv("LocalAppData", cache)
	root := filepath.Join(cache, "hex", "annotations")
	bundle := filepath.Join(root, "1797735625225-b027c096fbd1b32b20540f8229d7ba72.hexannotation")
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.MkdirAll(bundle, 0o755))
	sheet := []byte("RIFF....WEBP")
	must(os.WriteFile(filepath.Join(bundle, "contact-sheet.webp"), sheet, 0o644))
	must(os.MkdirAll(filepath.Join(root, "notes"), 0o755))
	must(os.WriteFile(filepath.Join(root, "notes", "contact-sheet.webp"), []byte("secret"), 0o644))
	must(os.MkdirAll(filepath.Join(root, "nested", "bundle.hexannotation"), 0o755))
	must(os.WriteFile(filepath.Join(root, "nested", "bundle.hexannotation", "contact-sheet.webp"), []byte("nested"), 0o644))

	app := &App{}
	picked := app.ReadHexAnnotationImage(bundle)
	if picked.Error != "" || picked.Name != "contact-sheet.webp" || string(picked.Data) != string(sheet) {
		t.Fatalf("unexpected contact sheet: %+v", picked)
	}
	for _, bad := range []string{
		"",
		filepath.Join(root, "..", "elsewhere.hexannotation"),
		filepath.Join(root, "notes", "other.hexannotation"),
		filepath.Join(root, "nested", "bundle.hexannotation"),
		filepath.Join(root, "not-a-bundle"),
	} {
		result := app.ReadHexAnnotationImage(bad)
		if result.Error == "" || len(result.Data) != 0 {
			t.Errorf("expected %q to be refused: %+v", bad, result)
		}
	}
	missing := app.ReadHexAnnotationImage(filepath.Join(root, "1797735625225-00000000000000000000000000000000.hexannotation"))
	if missing.Error == "" || len(missing.Data) != 0 {
		t.Fatalf("expected a missing bundle to be refused: %+v", missing)
	}
}

func TestHexAnnotationImageBindingRefusesSymlinkEscape(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink creation needs privileges on Windows")
	}
	cache := t.TempDir()
	t.Setenv("XDG_CACHE_HOME", cache)
	root := filepath.Join(cache, "hex", "annotations")
	bundle := filepath.Join(root, "1797735625225-b027c096fbd1b32b20540f8229d7ba72.hexannotation")
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.MkdirAll(bundle, 0o755))
	secret := filepath.Join(t.TempDir(), "secret.webp")
	must(os.WriteFile(secret, []byte("secret"), 0o644))
	must(os.Symlink(secret, filepath.Join(bundle, "contact-sheet.webp")))
	result := (&App{}).ReadHexAnnotationImage(bundle)
	if result.Error == "" || len(result.Data) != 0 {
		t.Fatalf("expected a symlinked contact sheet to be refused: %+v", result)
	}
}

func TestReadPickedFileReturnsBytesOrAnError(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "photo.png")
	if err := os.WriteFile(path, []byte{1, 2, 3}, 0o644); err != nil {
		t.Fatal(err)
	}
	picked := readPickedFile(path)
	if picked.Name != "photo.png" || picked.Error != "" || len(picked.Data) != 3 || picked.Data[0] != 1 {
		t.Fatalf("unexpected picked file: %+v", picked)
	}
	missing := readPickedFile(filepath.Join(root, "gone.png"))
	if missing.Name != "gone.png" || missing.Error == "" || len(missing.Data) != 0 {
		t.Fatalf("unexpected missing file result: %+v", missing)
	}
}

func TestShowVaultItemRevealsResolvedPathInSystemExplorer(t *testing.T) {
	app, root := vaultFixture(t)
	full := filepath.Join(root, "notes", "child.md")
	var gotName string
	var gotArgs []string
	previous := startProcess
	startProcess = func(name string, args ...string) error {
		gotName = name
		gotArgs = args
		return nil
	}
	t.Cleanup(func() { startProcess = previous })

	if err := app.ShowVaultItem("notes/child.md"); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	wantName, wantArgs := revealSpec(runtime.GOOS, full)
	if gotName != wantName || strings.Join(gotArgs, "\x00") != strings.Join(wantArgs, "\x00") {
		t.Fatalf("unexpected reveal command: %q %v (want %q %v)", gotName, gotArgs, wantName, wantArgs)
	}

	for _, unsafe := range []string{"", "../outside.md", "/abs/path", ".hidden.md"} {
		if err := app.ShowVaultItem(unsafe); err == nil {
			t.Fatalf("expected %q to be refused", unsafe)
		}
	}
	if gotName != wantName || strings.Join(gotArgs, "\x00") != strings.Join(wantArgs, "\x00") {
		t.Fatalf("unsafe path reached the explorer command: %q %v", gotName, gotArgs)
	}
}

func TestRevealSpecSelectsThePlatformExplorer(t *testing.T) {
	full := filepath.Join("C:\\", "Vaults", "Notes", "root.md")
	if name, args := revealSpec("windows", full); name != "explorer.exe" || len(args) != 2 || args[0] != "/select," || args[1] != full {
		t.Fatalf("unexpected windows reveal: %q %v", name, args)
	}
	if name, args := revealSpec("darwin", full); name != "open" || len(args) != 2 || args[0] != "-R" || args[1] != full {
		t.Fatalf("unexpected darwin reveal: %q %v", name, args)
	}
	if name, args := revealSpec("linux", full); name != "xdg-open" || len(args) != 1 || args[0] != filepath.Dir(full) {
		t.Fatalf("unexpected linux reveal: %q %v", name, args)
	}
}

func TestVaultMiddlewareServesRangeAndContentType(t *testing.T) {
	app, root := vaultFixture(t)
	if err := os.WriteFile(filepath.Join(root, "clip.mp4"), []byte("0123456789"), 0o644); err != nil {
		t.Fatal(err)
	}
	handler := app.vaultMiddleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))

	request := httptest.NewRequest(http.MethodGet, "/vault-file?path=clip.mp4", nil)
	request.Header.Set("Range", "bytes=2-5")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusPartialContent {
		t.Fatalf("expected 206, got %d", response.Code)
	}
	if response.Body.String() != "2345" {
		t.Fatalf("unexpected range body: %q", response.Body.String())
	}
	if got := response.Header().Get("Content-Type"); got != "video/mp4" {
		t.Fatalf("unexpected content type: %q", got)
	}
	if got := response.Header().Get("Content-Range"); got != "bytes 2-5/10" {
		t.Fatalf("unexpected content range: %q", got)
	}
	if got := response.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("missing nosniff on range response: %q", got)
	}
	if got := response.Header().Get("Content-Security-Policy"); got != "default-src 'none'" {
		t.Fatalf("unexpected CSP on range response: %q", got)
	}

	bad := httptest.NewRecorder()
	handler.ServeHTTP(bad, httptest.NewRequest(http.MethodGet, "/vault-file?path=../secret", nil))
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for unsafe path, got %d", bad.Code)
	}

	missing := httptest.NewRecorder()
	handler.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/vault-file?path=missing.png", nil))
	if missing.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing file, got %d", missing.Code)
	}

	pass := httptest.NewRecorder()
	handler.ServeHTTP(pass, httptest.NewRequest(http.MethodGet, "/index.html", nil))
	if pass.Code != http.StatusTeapot {
		t.Fatalf("expected other paths to reach next handler, got %d", pass.Code)
	}
}

func TestOpenVaultFolderAcceptsOnlyTheApprovedRoot(t *testing.T) {
	previous := userConfigDir
	config := t.TempDir()
	userConfigDir = func() (string, error) { return config, nil }
	t.Cleanup(func() { userConfigDir = previous })

	app := &App{}
	unapproved := t.TempDir()
	if err := app.OpenVaultFolder(unapproved); err == nil {
		t.Fatal("expected an unapproved folder to be refused")
	}
	approved := t.TempDir()
	if err := app.rememberApprovedVaultRoot(approved); err != nil {
		t.Fatalf("remember approved root: %v", err)
	}
	if err := app.OpenVaultFolder(approved); err != nil {
		t.Fatalf("expected the approved root to open: %v", err)
	}
	if app.vaultRootPath() != approved {
		t.Fatalf("unexpected open root: %q", app.vaultRootPath())
	}
	if err := app.OpenVaultFolder(filepath.Join(approved, "sub", "..")); err != nil {
		t.Fatalf("expected the cleaned approved root to open: %v", err)
	}
	other := t.TempDir()
	if err := app.OpenVaultFolder(other); err == nil {
		t.Fatal("expected a different folder to be refused")
	}
	if app.vaultRootPath() != approved {
		t.Fatalf("a refused folder must not move the root: %q", app.vaultRootPath())
	}

	rootPath, err := vaultRootConfigPath()
	if err != nil {
		t.Fatalf("config path: %v", err)
	}
	if err := os.WriteFile(rootPath, []byte("not json"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := app.OpenVaultFolder(approved); err == nil {
		t.Fatal("expected a corrupt approval file to refuse")
	}
}

func TestVaultSizeCeilingsRefuseOversizedPayloads(t *testing.T) {
	app, root := vaultFixture(t)

	previousWrite, previousRead, previousPick := maxVaultWriteBytes, maxVaultReadTextBytes, maxPickedFileBytes
	maxVaultWriteBytes, maxVaultReadTextBytes, maxPickedFileBytes = 16, 16, 16
	t.Cleanup(func() {
		maxVaultWriteBytes, maxVaultReadTextBytes, maxPickedFileBytes = previousWrite, previousRead, previousPick
	})

	big := make([]byte, 17)
	encoded := base64.StdEncoding.EncodeToString(big)
	if err := app.VaultWriteBytes("assets/big.png", encoded); err == nil {
		t.Fatal("expected oversized bytes write to fail")
	}
	if _, err := os.Stat(filepath.Join(root, "assets", "big.png")); err == nil {
		t.Fatal("an oversized write must not create a file")
	}
	atLimit := make([]byte, 16)
	if err := app.VaultWriteBytes("assets/ok.png", base64.StdEncoding.EncodeToString(atLimit)); err != nil {
		t.Fatalf("expected a payload at the limit to pass: %v", err)
	}

	if err := os.WriteFile(filepath.Join(root, "big.md"), []byte("0123456789abcdefg"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := app.VaultReadText("big.md"); err == nil {
		t.Fatal("expected an oversized text read to fail")
	}
	if err := os.WriteFile(filepath.Join(root, "ok.md"), []byte("0123456789abcdef"), 0o644); err != nil {
		t.Fatal(err)
	}
	if text, err := app.VaultReadText("ok.md"); err != nil || text != "0123456789abcdef" {
		t.Fatalf("expected a file at the limit to read: %q %v", text, err)
	}

	pickedPath := filepath.Join(t.TempDir(), "big.zip")
	if err := os.WriteFile(pickedPath, big, 0o644); err != nil {
		t.Fatal(err)
	}
	picked := readPickedFile(pickedPath)
	if picked.Error == "" || len(picked.Data) != 0 {
		t.Fatalf("expected an oversized picked file to be refused: %+v", picked)
	}
}

func TestVaultBindingsRefuseSymlinkEscape(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink creation needs privileges on Windows")
	}
	app, root := vaultFixture(t)
	outside := t.TempDir()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.WriteFile(filepath.Join(outside, "secret.md"), []byte("secret"), 0o644))
	must(os.MkdirAll(filepath.Join(outside, "dir"), 0o755))
	must(os.WriteFile(filepath.Join(outside, "dir", "secret.md"), []byte("secret"), 0o644))
	must(os.Symlink(filepath.Join(outside, "secret.md"), filepath.Join(root, "evil.md")))
	must(os.Symlink(outside, filepath.Join(root, "outside")))
	must(os.Symlink(filepath.Join(outside, "dir"), filepath.Join(root, "notes", "linked")))
	must(os.Symlink(filepath.Join("notes", "child.md"), filepath.Join(root, "alias.md")))

	for _, path := range []string{"evil.md", "outside/secret.md", "outside/dir/secret.md", "notes/linked/secret.md"} {
		if _, err := app.VaultReadText(path); err == nil {
			t.Errorf("expected reading %q through a link to fail", path)
		}
		if err := app.VaultWriteText(path, "x"); err == nil {
			t.Errorf("expected writing %q through a link to fail", path)
		}
		if err := app.VaultDelete(path); err == nil {
			t.Errorf("expected deleting %q through a link to fail", path)
		}
	}
	if err := app.VaultRename("evil.md", "renamed.md"); err == nil {
		t.Fatal("expected renaming a planted link to fail")
	}
	if err := app.VaultMkdir("outside/new"); err == nil {
		t.Fatal("expected creating inside a linked folder to fail")
	}
	if err := app.VaultWriteBytes("outside/photo.png", base64.StdEncoding.EncodeToString([]byte("x"))); err == nil {
		t.Fatal("expected writing bytes through a linked folder to fail")
	}

	text, err := app.VaultReadText("alias.md")
	if err != nil || text != "child" {
		t.Fatalf("expected an in-vault link to keep working: %q %v", text, err)
	}

	handler := app.vaultMiddleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/vault-file?path=outside/secret.md", nil))
	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for a linked escape, got %d", response.Code)
	}
}

func TestVaultMiddlewareRefusesNonMediaAndSetsBoundaryHeaders(t *testing.T) {
	app, root := vaultFixture(t)
	write := func(name, body string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	htmlBody := "<script>alert(1)</script>"
	refused := []string{
		"payload.html", "notes.json", "root.md", "notes.txt", "app.js",
		"page.xhtml", "doc.xml", "mod.mjs", "style.css", "README", "UP.HTML",
	}
	for _, name := range refused {
		write(name, htmlBody)
	}
	media := map[string]string{
		"sample.png":  "image/png",
		"sample.jpg":  "image/jpeg",
		"sample.jpeg": "image/jpeg",
		"sample.gif":  "image/gif",
		"sample.webp": "image/webp",
		"sample.avif": "image/avif",
		"diagram.svg": "image/svg+xml",
		"sample.bmp":  "image/bmp",
		"sample.ico":  "image/x-icon",
		"manual.pdf":  "application/pdf",
		"clip.mp4":    "video/mp4",
		"clip.m4v":    "video/mp4",
		"clip.webm":   "video/webm",
		"clip.mov":    "video/quicktime",
		"clip.ogv":    "video/ogg",
		"upper.PNG":   "image/png",
		"LOGO.SVG":    "image/svg+xml",
	}
	for name := range media {
		write(name, "media:"+name)
	}
	handler := app.vaultMiddleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))

	for _, name := range refused {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/vault-file?path="+name, nil))
		if response.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for %s, got %d", name, response.Code)
		}
		if !strings.Contains(response.Body.String(), "unsupported vault file") {
			t.Fatalf("expected refusal copy for %s, got %q", name, response.Body.String())
		}
		if strings.Contains(strings.ToLower(response.Header().Get("Content-Type")), "text/html") {
			t.Fatalf("refused response for %s must not advertise html", name)
		}
	}

	for name, wantType := range media {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/vault-file?path="+name, nil))
		if response.Code != http.StatusOK {
			t.Fatalf("expected 200 for %s, got %d", name, response.Code)
		}
		if response.Body.String() != "media:"+name {
			t.Fatalf("unexpected body for %s: %q", name, response.Body.String())
		}
		if got := response.Header().Get("Content-Type"); got != wantType {
			t.Fatalf("unexpected content type for %s: %q", name, got)
		}
		if got := response.Header().Get("X-Content-Type-Options"); got != "nosniff" {
			t.Fatalf("missing nosniff for %s: %q", name, got)
		}
		if got := response.Header().Get("Content-Security-Policy"); got != "default-src 'none'" {
			t.Fatalf("unexpected CSP for %s: %q", name, got)
		}
	}
}
