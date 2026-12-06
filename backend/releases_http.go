package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/KabirSinghBhatia/BitChord/backend/releases"
)

// Hello Music's update channel. Public: the newest release per platform, as a
// plain GET and as a Server-Sent Events stream that pushes the moment a
// release is published. Admin: create, edit, publish, unpublish and delete
// releases, behind RELEASE_ADMIN_TOKEN, and the page at /admin that does it.
//
// Environment:
//   RELEASE_ADMIN_TOKEN       the admin password (at least 24 characters);
//                             without it every admin endpoint answers 503
//   RELEASES_GIST_ID          with RELEASES_GITHUB_TOKEN: keep releases in a
//   RELEASES_GITHUB_TOKEN     secret gist (survives Render restarts; token
//                             needs only the "gist" scope)
//   RELEASES_FILE             otherwise a JSON file (default data/releases.json)
//   RELEASES_MAX_SUBSCRIBERS  live streams held open at once (default 2000)

//go:embed admin
var adminFiles embed.FS

const (
	minAdminTokenLen = 24
	// A stream is closed after this long and the app reconnects: it bounds how
	// long a half-dead connection can hold a slot, and the reconnect gets the
	// current status again anyway.
	releaseStreamLifetime = 30 * time.Minute
	releaseStreamPing     = 25 * time.Second
	maxReleaseBody        = 64 << 10
)

var (
	releaseStore   *releases.Store
	releaseBroker  *releases.Broker
	releaseLoadErr error
	adminTokenHash [32]byte
	adminEnabled   bool
	// Wrong passwords only: 10 per 5 minutes per address.
	adminFailLimiter = newIPRateLimiter(5*time.Minute, 10, 10000)
)

func envInt(key string, fallback int) int {
	var n int
	if v := os.Getenv(key); v != "" {
		if _, err := fmt.Sscanf(v, "%d", &n); err == nil && n > 0 {
			return n
		}
	}
	return fallback
}

func releaseBackendFromEnv() releases.Backend {
	if id, token := os.Getenv("RELEASES_GIST_ID"), os.Getenv("RELEASES_GITHUB_TOKEN"); id != "" && token != "" {
		return releases.GistBackend{GistID: id, Token: token}
	}
	path := os.Getenv("RELEASES_FILE")
	if path == "" {
		path = "data/releases.json"
	}
	return releases.FileBackend{Path: path}
}

// setupReleases loads the release list and registers the routes. A list that
// cannot be loaded leaves Listen Together running and the update endpoints
// answering 503, rather than starting empty and overwriting the real list.
func setupReleases(mux *http.ServeMux, backend releases.Backend, adminToken string) {
	releaseBroker = releases.NewBroker(envInt("RELEASES_MAX_SUBSCRIBERS", 2000))
	store, err := releases.NewStore(backend, func(platform string) {
		releaseBroker.Publish(releaseStore.Status(platform))
	})
	releaseStore, releaseLoadErr = store, err
	if err != nil {
		log.Printf("releases: %v (update channel unavailable)", err)
	} else {
		log.Printf("releases: %d loaded from %s", len(store.List()), backend.Name())
	}

	adminEnabled = len(adminToken) >= minAdminTokenLen
	adminTokenHash = sha256.Sum256([]byte(adminToken))
	if !adminEnabled {
		log.Printf("releases: RELEASE_ADMIN_TOKEN unset or shorter than %d characters; admin disabled", minAdminTokenLen)
	}

	mux.HandleFunc("GET /api/releases/latest", handleReleaseLatest)
	mux.HandleFunc("GET /api/releases/events", handleReleaseEvents)

	mux.HandleFunc("GET /api/admin/releases", requireAdmin(handleAdminList))
	mux.HandleFunc("POST /api/admin/releases", requireAdmin(handleAdminCreate))
	mux.HandleFunc("POST /api/admin/releases/{id}", requireAdmin(handleAdminUpdate))
	mux.HandleFunc("POST /api/admin/releases/{id}/publish", requireAdmin(handleAdminPublish(true)))
	mux.HandleFunc("POST /api/admin/releases/{id}/unpublish", requireAdmin(handleAdminPublish(false)))
	mux.HandleFunc("POST /api/admin/releases/{id}/delete", requireAdmin(handleAdminDelete))

	mux.HandleFunc("GET /admin", handleAdminPage)
	mux.HandleFunc("GET /admin/{file}", handleAdminPage)
}

func releasePlatform(w http.ResponseWriter, r *http.Request) (string, bool) {
	platform := strings.ToLower(r.URL.Query().Get("platform"))
	for _, p := range releases.Platforms {
		if p == platform {
			return platform, true
		}
	}
	jsonError(w, http.StatusBadRequest, "BAD_PLATFORM", "platform must be one of "+strings.Join(releases.Platforms, ", "))
	return "", false
}

func releasesReady(w http.ResponseWriter) bool {
	if releaseLoadErr != nil || releaseStore == nil {
		jsonError(w, http.StatusServiceUnavailable, "RELEASES_UNAVAILABLE", "update channel unavailable")
		return false
	}
	return true
}

// GET /api/releases/latest?platform=android
func handleReleaseLatest(w http.ResponseWriter, r *http.Request) {
	platform, ok := releasePlatform(w, r)
	if !ok || !releasesReady(w) {
		return
	}
	// Never cached: a stale answer is exactly the missed update this exists to prevent.
	w.Header().Set("Cache-Control", "no-store")
	jsonResponse(w, http.StatusOK, releaseStore.Status(platform))
}

// GET /api/releases/events?platform=android — Server-Sent Events. The current
// status first, so a reconnecting app catches up on whatever it missed while
// offline, then one "status" event per change.
func handleReleaseEvents(w http.ResponseWriter, r *http.Request) {
	platform, ok := releasePlatform(w, r)
	if !ok || !releasesReady(w) {
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		jsonError(w, http.StatusInternalServerError, "NO_STREAMING", "streaming unsupported")
		return
	}
	updates, leave, err := releaseBroker.Subscribe(platform)
	if err != nil {
		w.Header().Set("Retry-After", "60")
		jsonError(w, http.StatusServiceUnavailable, "TOO_MANY_STREAMS", "too many live connections; poll instead")
		return
	}
	defer leave()

	// The server's 20 s WriteTimeout is for ordinary requests; lift it for this
	// one response, which is meant to stay open.
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{})

	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no") // proxies must not buffer the stream
	w.WriteHeader(http.StatusOK)

	send := func(st releases.Status) bool {
		data, err := json.Marshal(st)
		if err != nil {
			return false
		}
		if _, err := fmt.Fprintf(w, "event: status\ndata: %s\n\n", data); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}
	// Reconnect after 15 s if the stream drops.
	fmt.Fprint(w, "retry: 15000\n\n")
	if !send(releaseStore.Status(platform)) {
		return
	}

	ping := time.NewTicker(releaseStreamPing)
	defer ping.Stop()
	lifetime := time.NewTimer(releaseStreamLifetime)
	defer lifetime.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-lifetime.C:
			return
		case st := <-updates:
			if !send(st) {
				return
			}
		case <-ping.C:
			// A comment line: keeps proxies from closing an idle stream.
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

// requireAdmin checks "Authorization: Bearer <RELEASE_ADMIN_TOKEN>". The token
// is compared as a SHA-256 digest in constant time, and wrong guesses are
// rate limited per address.
func requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !adminEnabled {
			jsonError(w, http.StatusServiceUnavailable, "ADMIN_DISABLED", "set RELEASE_ADMIN_TOKEN on the server to enable release publishing")
			return
		}
		ip := clientIP(r)
		token, found := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		given := sha256.Sum256([]byte(token))
		if !found || subtle.ConstantTimeCompare(given[:], adminTokenHash[:]) != 1 {
			if !adminFailLimiter.Allow(ip) {
				w.Header().Set("Retry-After", "300")
				jsonError(w, http.StatusTooManyRequests, "TOO_MANY_ATTEMPTS", "too many wrong passwords; try again in a few minutes")
				return
			}
			jsonError(w, http.StatusUnauthorized, "UNAUTHORIZED", "wrong admin password")
			return
		}
		if !releasesReady(w) {
			return
		}
		next(w, r)
	}
}

type adminCreateBody struct {
	releases.Input
	Publish bool `json:"publish"`
}

func readReleaseBody(w http.ResponseWriter, r *http.Request, into any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxReleaseBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(into); err != nil {
		jsonError(w, http.StatusBadRequest, "BAD_BODY", "request body is not a valid release")
		return false
	}
	return true
}

func releaseError(w http.ResponseWriter, err error) {
	var invalid *releases.ValidationError
	switch {
	case errors.As(err, &invalid):
		jsonError(w, http.StatusBadRequest, "INVALID_RELEASE", invalid.Msg)
	case errors.Is(err, releases.ErrNotFound):
		jsonError(w, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, releases.ErrExists):
		jsonError(w, http.StatusConflict, "EXISTS", err.Error())
	default:
		log.Printf("releases: %v", err)
		jsonError(w, http.StatusBadGateway, "SAVE_FAILED", "the release list could not be saved; nothing was changed")
	}
}

func handleAdminList(w http.ResponseWriter, r *http.Request) {
	jsonResponse(w, http.StatusOK, map[string]any{
		"releases":  releaseStore.List(),
		"active":    map[string]releases.Status{"android": releaseStore.Status("android"), "web": releaseStore.Status("web")},
		"listening": releaseBroker.Count(),
	})
}

func handleAdminCreate(w http.ResponseWriter, r *http.Request) {
	var body adminCreateBody
	if !readReleaseBody(w, r, &body) {
		return
	}
	rel, err := releaseStore.Create(body.Input, body.Publish)
	if err != nil {
		releaseError(w, err)
		return
	}
	log.Printf("releases: created %s (published=%v) from %s", rel.ID, rel.Published, clientIP(r))
	jsonResponse(w, http.StatusCreated, rel)
}

func handleAdminUpdate(w http.ResponseWriter, r *http.Request) {
	var in releases.Input
	if !readReleaseBody(w, r, &in) {
		return
	}
	rel, err := releaseStore.Update(r.PathValue("id"), in)
	if err != nil {
		releaseError(w, err)
		return
	}
	log.Printf("releases: edited %s from %s", rel.ID, clientIP(r))
	jsonResponse(w, http.StatusOK, rel)
}

func handleAdminPublish(published bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rel, err := releaseStore.SetPublished(r.PathValue("id"), published)
		if err != nil {
			releaseError(w, err)
			return
		}
		log.Printf("releases: %s published=%v from %s", rel.ID, published, clientIP(r))
		jsonResponse(w, http.StatusOK, rel)
	}
}

func handleAdminDelete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := releaseStore.Delete(id); err != nil {
		releaseError(w, err)
		return
	}
	log.Printf("releases: deleted %s from %s", id, clientIP(r))
	w.WriteHeader(http.StatusNoContent)
}

// GET /admin and its two static files. The page holds no secret: the admin
// types the password, the page keeps it in sessionStorage for the tab, and
// every request carries it in the Authorization header.
func handleAdminPage(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	if name == "" {
		name = "index.html"
	}
	types := map[string]string{"index.html": "text/html; charset=utf-8", "admin.js": "text/javascript; charset=utf-8", "admin.css": "text/css; charset=utf-8"}
	ctype, known := types[name]
	if !known {
		http.NotFound(w, r)
		return
	}
	data, err := fs.ReadFile(adminFiles, "admin/"+name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	_, _ = w.Write(data)
}
