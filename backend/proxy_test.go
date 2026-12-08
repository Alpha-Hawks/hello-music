package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestBridgePingAndPermissions(t *testing.T) {
	ts := setupTestServer()
	defer ts.Close()

	res, err := http.Post(ts.URL+"/__bridge", "application/json", strings.NewReader(`{"method":"ping","params":{}}`))
	if err != nil {
		t.Fatalf("POST /__bridge failed: %v", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", res.StatusCode)
	}
	var payload struct {
		OK     bool `json:"ok"`
		Result struct {
			Version      string   `json:"version"`
			Protocol     int      `json:"protocol"`
			Capabilities []string `json:"capabilities"`
		} `json:"result"`
	}
	if err := json.NewDecoder(res.Body).Decode(&payload); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !payload.OK || payload.Result.Protocol != 1 || len(payload.Result.Capabilities) < 2 {
		t.Fatalf("unexpected ping response: %+v", payload)
	}

	// Non-POST returns 405
	getRes, err := http.Get(ts.URL + "/__bridge")
	if err != nil {
		t.Fatalf("GET /__bridge failed: %v", err)
	}
	defer getRes.Body.Close()
	if getRes.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405 for GET /__bridge, got %d", getRes.StatusCode)
	}
}

func TestBridgeRejectsForbiddenAndAuth(t *testing.T) {
	ts := setupTestServer()
	defer ts.Close()

	// Auth requests must require the real browser extension
	authBody := `{"method":"yt.fetch","params":{"url":"https://music.youtube.com/youtubei/v1/browse","auth":true}}`
	res, err := http.Post(ts.URL+"/__bridge", "application/json", strings.NewReader(authBody))
	if err != nil {
		t.Fatalf("yt.fetch auth request failed: %v", err)
	}
	defer res.Body.Close()
	var errResp struct {
		OK    bool `json:"ok"`
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	_ = json.NewDecoder(res.Body).Decode(&errResp)
	if errResp.OK || errResp.Error.Code != "unauthenticated" {
		t.Fatalf("expected unauthenticated error, got %+v", errResp)
	}

	// SSRF to localhost via lyrics.fetch must be forbidden
	ssrfBody := `{"method":"lyrics.fetch","params":{"url":"http://127.0.0.1:8000/healthz"}}`
	res2, err := http.Post(ts.URL+"/__bridge", "application/json", strings.NewReader(ssrfBody))
	if err != nil {
		t.Fatalf("lyrics.fetch ssrf check failed: %v", err)
	}
	defer res2.Body.Close()
	errResp = struct {
		OK    bool `json:"ok"`
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}{}
	_ = json.NewDecoder(res2.Body).Decode(&errResp)
	if errResp.OK || errResp.Error.Code != "forbidden" {
		t.Fatalf("expected forbidden error for loopback SSRF, got %+v", errResp)
	}
}

func TestProxyAllowlistAndIdentityHeaders(t *testing.T) {
	ts := setupTestServer()
	defer ts.Close()

	// Non-YouTube hosts must be refused with 403
	badTarget := url.PathEscape("https://example.com/secret")
	res, err := http.Get(ts.URL + "/__proxy/" + badTarget)
	if err != nil {
		t.Fatalf("proxy request failed: %v", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for disallowed proxy host, got %d", res.StatusCode)
	}

	// Verify VISIONOS googlevideo URLs get no Origin/Referer while web googlevideo URLs do
	visionURL, _ := url.Parse("https://rr1---sn.googlevideo.com/videoplayback?c=VISIONOS&itag=251")
	if h := identityHeadersFor(visionURL); len(h) != 0 {
		t.Fatalf("expected no identity headers for VISIONOS, got %+v", h)
	}
	webGvs, _ := url.Parse("https://rr1---sn.googlevideo.com/videoplayback?c=WEB&itag=251")
	if h := identityHeadersFor(webGvs); h["Origin"] != "https://www.youtube.com" {
		t.Fatalf("expected YouTube origin for web googlevideo, got %+v", h)
	}

	// Verify loopback bridge fetch works in test mode against mock upstream
	prev := allowLoopbackBridgeForTest
	allowLoopbackBridgeForTest = true
	t.Cleanup(func() { allowLoopbackBridgeForTest = prev })

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"hello":"lyrics"}`))
	}))
	defer upstream.Close()

	body, _ := json.Marshal(map[string]any{
		"method": "lyrics.fetch",
		"params": map[string]any{"url": upstream.URL + "/test"},
	})
	res3, err := http.Post(ts.URL+"/__bridge", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("lyrics.fetch test request failed: %v", err)
	}
	defer res3.Body.Close()
	var okResp struct {
		OK     bool             `json:"ok"`
		Result bridgeHTTPResult `json:"result"`
	}
	_ = json.NewDecoder(res3.Body).Decode(&okResp)
	if !okResp.OK || okResp.Result.Status != 200 || okResp.Result.Body != `{"hello":"lyrics"}` {
		t.Fatalf("unexpected lyrics.fetch result: %+v", okResp)
	}
}
