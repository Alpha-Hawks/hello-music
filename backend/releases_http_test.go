package main

import (
	"bufio"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/KabirSinghBhatia/BitChord/backend/releases"
)

const testAdminToken = "test-admin-token-0123456789abcdef"

func newReleaseServer(t *testing.T, token string) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	adminFailLimiter = newIPRateLimiter(5*time.Minute, 10, 10000)
	setupReleases(mux, releases.FileBackend{Path: filepath.Join(t.TempDir(), "releases.json")}, token)
	srv := httptest.NewServer(corsMiddleware(mux))
	t.Cleanup(srv.Close)
	return srv
}

func adminPost(t *testing.T, srv *httptest.Server, path, token, body string) *http.Response {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, srv.URL+path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return resp
}

func TestAdminRequiresToken(t *testing.T) {
	srv := newReleaseServer(t, testAdminToken)
	body := `{"platform":"web","version":"1.0.0","title":"Hi","publish":true}`
	if resp := adminPost(t, srv, "/api/admin/releases", "wrong-token-wrong-token-wrong", body); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong token: %d, want 401", resp.StatusCode)
	}
	for i := 0; i < 10; i++ {
		adminPost(t, srv, "/api/admin/releases", "nope", body)
	}
	if resp := adminPost(t, srv, "/api/admin/releases", "nope", body); resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("after 11 wrong tokens: %d, want 429", resp.StatusCode)
	}
	// Nothing was published by any of that.
	resp, _ := http.Get(srv.URL + "/api/releases/latest?platform=web")
	var st releases.Status
	_ = json.NewDecoder(resp.Body).Decode(&st)
	resp.Body.Close()
	if st.Latest != nil {
		t.Fatal("an unauthorised request published a release")
	}
}

func TestAdminDisabledWithoutToken(t *testing.T) {
	srv := newReleaseServer(t, "short")
	if resp := adminPost(t, srv, "/api/admin/releases", "short", `{}`); resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("admin with a too-short token: %d, want 503", resp.StatusCode)
	}
}

// The whole path: an app is listening, the admin publishes, the app hears it.
func TestPublishReachesListeningApps(t *testing.T) {
	srv := newReleaseServer(t, testAdminToken)

	resp, err := http.Get(srv.URL + "/api/releases/events?platform=android")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if ct := resp.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("content type %q", ct)
	}
	events := make(chan releases.Status, 4)
	go func() {
		sc := bufio.NewScanner(resp.Body)
		for sc.Scan() {
			if data, ok := strings.CutPrefix(sc.Text(), "data: "); ok {
				var st releases.Status
				if json.Unmarshal([]byte(data), &st) == nil {
					events <- st
				}
			}
		}
	}()
	next := func() releases.Status {
		select {
		case st := <-events:
			return st
		case <-time.After(3 * time.Second):
			t.Fatal("no event within 3s")
			return releases.Status{}
		}
	}
	if first := next(); first.Latest != nil {
		t.Fatalf("first event should be the empty current status, got %+v", first.Latest)
	}

	body := `{"platform":"android","version":"1.0.1","title":"Premium Music Experience",
		"features":["High-resolution album artwork","Improved lyrics synchronization"],
		"downloadUrl":"https://example.com/HelloMusic-1.0.1.apk","versionCode":45,"mandatory":true,"publish":true}`
	if r := adminPost(t, srv, "/api/admin/releases", testAdminToken, body); r.StatusCode != http.StatusCreated {
		t.Fatalf("publish: %d", r.StatusCode)
	}
	st := next()
	if st.Latest == nil || st.Latest.Version != "1.0.1" || st.RequiredVersion != "1.0.1" || len(st.Latest.Features) != 2 {
		t.Fatalf("pushed status = %+v", st)
	}

	// A newly opened app gets the same answer from the plain endpoint.
	latest, err := http.Get(srv.URL + "/api/releases/latest?platform=android")
	if err != nil {
		t.Fatal(err)
	}
	defer latest.Body.Close()
	if cc := latest.Header.Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("latest is cacheable: %q", cc)
	}
	var polled releases.Status
	_ = json.NewDecoder(latest.Body).Decode(&polled)
	if polled.Latest == nil || polled.Latest.ID != "android-1.0.1" {
		t.Fatalf("polled = %+v", polled)
	}

	// Unpublishing tells listeners too.
	if r := adminPost(t, srv, "/api/admin/releases/android-1.0.1/unpublish", testAdminToken, ""); r.StatusCode != http.StatusOK {
		t.Fatalf("unpublish: %d", r.StatusCode)
	}
	if st := next(); st.Latest != nil || st.RequiredVersion != "" {
		t.Fatalf("after unpublish = %+v", st)
	}
}

func TestReleaseValidationErrorsReachAdmin(t *testing.T) {
	srv := newReleaseServer(t, testAdminToken)
	resp := adminPost(t, srv, "/api/admin/releases", testAdminToken, `{"platform":"android","version":"1.0","title":"x"}`)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad version: %d", resp.StatusCode)
	}
	var e map[string]string
	_ = json.NewDecoder(resp.Body).Decode(&e)
	if !strings.Contains(e["message"], "1.2.3") {
		t.Fatalf("message %q does not explain the version format", e["message"])
	}
	if r := adminPost(t, srv, "/api/admin/releases", testAdminToken, `{"platform":"web","version":"1.0.0","title":"x","evil":1}`); r.StatusCode != http.StatusBadRequest {
		t.Fatalf("unknown field accepted: %d", r.StatusCode)
	}
}

func TestAdminPageIsLockedDown(t *testing.T) {
	srv := newReleaseServer(t, testAdminToken)
	resp, err := http.Get(srv.URL + "/admin")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("Content-Security-Policy"), "frame-ancestors 'none'") {
		t.Fatalf("admin page: %d, CSP %q", resp.StatusCode, resp.Header.Get("Content-Security-Policy"))
	}
	if r, _ := http.Get(srv.URL + "/admin/../main.go"); r.StatusCode == http.StatusOK {
		t.Fatal("admin served a file outside its folder")
	}
}

func TestLatestRejectsUnknownPlatform(t *testing.T) {
	srv := newReleaseServer(t, testAdminToken)
	resp, _ := http.Get(srv.URL + "/api/releases/latest?platform=ios")
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("ios: %d", resp.StatusCode)
	}
}
