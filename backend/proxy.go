package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	proxyPrefix        = "/__proxy/"
	bridgePath         = "/__bridge"
	maxProxyReqBytes   = 4 << 20
	maxBridgeReqBytes  = 1 << 20
	maxBridgeRespBytes = 10 << 20
)

var (
	ytAllowedPatterns = []*regexp.Regexp{
		regexp.MustCompile(`^https://www\.youtube\.com/api/jnn/`),
		regexp.MustCompile(`^https://(s|music|www)\.youtube\.com/`),
	}
	textualContentType = regexp.MustCompile(`(?i)json|text|javascript|xml|html`)

	// Overridable in unit tests that use httptest.Server on loopback.
	allowLoopbackBridgeForTest = false
	proxyHTTPClient            = &http.Client{
		Timeout: 90 * time.Second,
		Transport: &http.Transport{
			Proxy:                 http.ProxyFromEnvironment,
			DialContext:           safeDialContext,
			ForceAttemptHTTP2:     true,
			MaxIdleConns:          64,
			IdleConnTimeout:       90 * time.Second,
			TLSHandshakeTimeout:   10 * time.Second,
			ExpectContinueTimeout: 1 * time.Second,
		},
	}
)

var dropRequestHeaders = map[string]bool{
	"host":                     true,
	"origin":                   true,
	"referer":                  true,
	"cookie":                   true,
	"connection":               true,
	"content-length":           true,
	"accept-encoding":          true,
	"x-origin":                 true,
	"sec-fetch-site":           true,
	"sec-fetch-mode":           true,
	"sec-fetch-dest":           true,
	"sec-fetch-storage-access": true,
	"expect":                   true,
	"keep-alive":               true,
	"transfer-encoding":        true,
	"te":                       true,
	"trailer":                  true,
	"upgrade":                  true,
	"proxy-connection":         true,
}

var dropResponseHeaders = map[string]bool{
	"content-encoding":                 true,
	"content-length":                   true,
	"transfer-encoding":                true,
	"connection":                       true,
	"set-cookie":                       true,
	"alt-svc":                          true,
	"strict-transport-security":        true,
	"access-control-allow-origin":      true,
	"access-control-allow-credentials": true,
	"access-control-expose-headers":    true,
}

func setupProxy(mux *http.ServeMux) {
	mux.HandleFunc(proxyPrefix, handleProxy)
	mux.HandleFunc(bridgePath, handleBridge)
}

func isForbiddenIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified()
}

func safeDialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	if allowLoopbackBridgeForTest {
		return (&net.Dialer{Timeout: 10 * time.Second}).DialContext(ctx, network, addr)
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	var allowed []net.IP
	for _, entry := range ips {
		if !isForbiddenIP(entry.IP) {
			allowed = append(allowed, entry.IP)
		}
	}
	if len(allowed) == 0 {
		return nil, fmt.Errorf("refused connection to non-public address for %s", host)
	}
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var lastErr error
	for _, ip := range allowed {
		conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if dialErr == nil {
			return conn, nil
		}
		lastErr = dialErr
	}
	return nil, lastErr
}

func allowedProxyHost(hostname string) bool {
	h := strings.ToLower(strings.TrimSpace(hostname))
	return h == "music.youtube.com" ||
		h == "www.youtube.com" ||
		h == "youtube.com" ||
		h == "s.youtube.com" ||
		strings.HasSuffix(h, ".googlevideo.com") ||
		strings.HasSuffix(h, ".ytimg.com") ||
		strings.HasSuffix(h, ".ggpht.com") ||
		strings.HasSuffix(h, ".googleusercontent.com")
}

func identityHeadersFor(u *url.URL) map[string]string {
	h := strings.ToLower(u.Hostname())
	if strings.HasSuffix(h, ".googlevideo.com") {
		if u.Query().Get("c") == "VISIONOS" {
			return nil
		}
		return map[string]string{
			"Origin":  "https://www.youtube.com",
			"Referer": "https://www.youtube.com/",
		}
	}
	if h == "music.youtube.com" || h == "s.youtube.com" {
		return map[string]string{
			"Origin":   "https://music.youtube.com",
			"Referer":  "https://music.youtube.com/",
			"X-Origin": "https://music.youtube.com",
		}
	}
	if h == "www.youtube.com" && (strings.HasPrefix(u.Path, "/youtubei/") || strings.HasPrefix(u.Path, "/api/jnn/")) {
		return map[string]string{
			"Origin":   "https://www.youtube.com",
			"Referer":  "https://www.youtube.com/",
			"X-Origin": "https://www.youtube.com",
		}
	}
	return nil
}

func extractProxyTarget(r *http.Request) (*url.URL, error) {
	escaped := r.URL.EscapedPath()
	if !strings.HasPrefix(escaped, proxyPrefix) {
		return nil, errors.New("missing proxy prefix")
	}
	rawEncoded := strings.TrimPrefix(escaped, proxyPrefix)
	decoded, err := url.PathUnescape(rawEncoded)
	if err != nil || decoded == "" {
		return nil, errors.New("invalid proxy target")
	}
	if r.URL.RawQuery != "" && !strings.Contains(decoded, "?") {
		decoded += "?" + r.URL.RawQuery
	}
	target, err := url.Parse(decoded)
	if err != nil || target.Host == "" {
		return nil, errors.New("invalid proxy URL")
	}
	return target, nil
}

func handleProxy(w http.ResponseWriter, r *http.Request) {
	target, err := extractProxyTarget(r)
	if err != nil {
		http.Error(w, "Bad proxy URL", http.StatusBadRequest)
		return
	}
	if target.Scheme != "https" || !allowedProxyHost(target.Hostname()) {
		http.Error(w, fmt.Sprintf("The proxy doesn't serve %s", target.Hostname()), http.StatusForbidden)
		return
	}

	var bodyReader io.Reader
	if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Body != nil {
		rawBody, readErr := io.ReadAll(io.LimitReader(r.Body, maxProxyReqBytes+1))
		if readErr != nil {
			http.Error(w, "Failed to read request body", http.StatusBadRequest)
			return
		}
		if int64(len(rawBody)) > maxProxyReqBytes {
			http.Error(w, "Request body too large", http.StatusRequestEntityTooLarge)
			return
		}
		if len(rawBody) > 0 {
			bodyReader = bytes.NewReader(rawBody)
		}
	}

	upReq, err := http.NewRequestWithContext(r.Context(), r.Method, target.String(), bodyReader)
	if err != nil {
		http.Error(w, "Invalid upstream request", http.StatusBadRequest)
		return
	}
	for k, vals := range r.Header {
		if dropRequestHeaders[strings.ToLower(k)] {
			continue
		}
		for _, v := range vals {
			upReq.Header.Add(k, v)
		}
	}
	for k, v := range identityHeadersFor(target) {
		upReq.Header.Set(k, v)
	}

	resp, err := proxyHTTPClient.Do(upReq)
	if err != nil {
		if r.Context().Err() == nil {
			http.Error(w, fmt.Sprintf("Proxy request failed: %v", err), http.StatusBadGateway)
		}
		return
	}
	defer resp.Body.Close()

	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(2 * time.Minute))

	for k, vals := range resp.Header {
		if dropResponseHeaders[strings.ToLower(k)] {
			continue
		}
		for _, v := range vals {
			w.Header().Add(k, v)
		}
	}
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Expose-Headers", "*")
	w.WriteHeader(resp.StatusCode)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, resp.Body)
	}
}

type bridgeRequest struct {
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

type bridgeHTTPParams struct {
	URL          string            `json:"url"`
	Method       string            `json:"method,omitempty"`
	Headers      map[string]string `json:"headers,omitempty"`
	Body         *string           `json:"body,omitempty"`
	BodyEncoding string            `json:"bodyEncoding,omitempty"`
	Auth         bool              `json:"auth,omitempty"`
}

type bridgeHTTPResult struct {
	Status       int               `json:"status"`
	Headers      map[string]string `json:"headers"`
	URL          string            `json:"url"`
	BodyEncoding string            `json:"bodyEncoding"`
	Body         string            `json:"body"`
}

type bridgeFailure struct {
	code    string
	message string
}

func (e *bridgeFailure) Error() string { return e.message }

func validateBridgeURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return nil, &bridgeFailure{code: "invalid", message: "invalid URL"}
	}
	if u.Scheme != "https" && u.Scheme != "http" {
		return nil, &bridgeFailure{code: "forbidden", message: fmt.Sprintf("unsupported scheme %s", u.Scheme)}
	}
	host := strings.ToLower(u.Hostname())
	if !allowLoopbackBridgeForTest {
		if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
			return nil, &bridgeFailure{code: "forbidden", message: fmt.Sprintf("forbidden host %s", host)}
		}
		if ip := net.ParseIP(host); ip != nil && isForbiddenIP(ip) {
			return nil, &bridgeFailure{code: "forbidden", message: fmt.Sprintf("forbidden address %s", host)}
		}
	}
	return u, nil
}

func serverFetch(ctx context.Context, params bridgeHTTPParams, extraHeaders map[string]string) (*bridgeHTTPResult, error) {
	u, err := validateBridgeURL(params.URL)
	if err != nil {
		return nil, err
	}
	method := strings.ToUpper(strings.TrimSpace(params.Method))
	if method == "" {
		method = http.MethodGet
	}

	var bodyReader io.Reader
	if params.Body != nil {
		var rawBytes []byte
		if params.BodyEncoding == "base64" {
			rawBytes, err = base64.StdEncoding.DecodeString(*params.Body)
			if err != nil {
				return nil, &bridgeFailure{code: "invalid", message: "invalid base64 body"}
			}
		} else {
			rawBytes = []byte(*params.Body)
		}
		bodyReader = bytes.NewReader(rawBytes)
	}

	reqCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, method, u.String(), bodyReader)
	if err != nil {
		return nil, &bridgeFailure{code: "invalid", message: err.Error()}
	}
	for k, v := range params.Headers {
		if dropRequestHeaders[strings.ToLower(k)] {
			continue
		}
		req.Header.Set(strings.ToLower(k), v)
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}

	resp, err := proxyHTTPClient.Do(req)
	if err != nil {
		return nil, &bridgeFailure{code: "network", message: err.Error()}
	}
	defer resp.Body.Close()

	bodyBytes, err := io.ReadAll(io.LimitReader(resp.Body, maxBridgeRespBytes))
	if err != nil {
		return nil, &bridgeFailure{code: "network", message: err.Error()}
	}

	respHeaders := make(map[string]string)
	for k, vals := range resp.Header {
		lower := strings.ToLower(k)
		if dropResponseHeaders[lower] {
			continue
		}
		respHeaders[lower] = strings.Join(vals, ", ")
	}

	ct := resp.Header.Get("Content-Type")
	textual := ct == "" || textualContentType.MatchString(ct)
	encoding := "base64"
	encodedBody := ""
	if textual {
		encoding = "text"
		encodedBody = string(bodyBytes)
	} else {
		encodedBody = base64.StdEncoding.EncodeToString(bodyBytes)
	}

	finalURL := u.String()
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}

	return &bridgeHTTPResult{
		Status:       resp.StatusCode,
		Headers:      respHeaders,
		URL:          finalURL,
		BodyEncoding: encoding,
		Body:         encodedBody,
	}, nil
}

func isYTAllowed(rawURL string) bool {
	for _, p := range ytAllowedPatterns {
		if p.MatchString(rawURL) {
			return true
		}
	}
	return false
}

func callBridgeMethod(ctx context.Context, method string, rawParams json.RawMessage) (any, error) {
	switch method {
	case "ping":
		return map[string]any{
			"version":      "local",
			"protocol":     1,
			"browser":      "chromium",
			"capabilities": []string{"yt", "lyrics", "addon"},
		}, nil
	case "yt.fetch":
		var params bridgeHTTPParams
		if err := json.Unmarshal(rawParams, &params); err != nil {
			return nil, &bridgeFailure{code: "protocol", message: "invalid yt.fetch params"}
		}
		if params.Auth {
			return nil, &bridgeFailure{code: "unauthenticated", message: "Signing in needs the Hello Music extension."}
		}
		if !isYTAllowed(params.URL) {
			return nil, &bridgeFailure{code: "forbidden", message: fmt.Sprintf("yt.fetch doesn't serve %s", params.URL)}
		}
		u, err := url.Parse(params.URL)
		if err != nil {
			return nil, &bridgeFailure{code: "invalid", message: "invalid URL"}
		}
		return serverFetch(ctx, params, identityHeadersFor(u))
	case "lyrics.fetch":
		var params bridgeHTTPParams
		if err := json.Unmarshal(rawParams, &params); err != nil {
			return nil, &bridgeFailure{code: "protocol", message: "invalid lyrics.fetch params"}
		}
		u, err := url.Parse(params.URL)
		if err != nil {
			return nil, &bridgeFailure{code: "invalid", message: "invalid URL"}
		}
		var extra map[string]string
		if strings.EqualFold(u.Hostname(), "amp-api.music.apple.com") {
			extra = map[string]string{
				"Origin":  "https://music.apple.com",
				"Referer": "https://music.apple.com/",
			}
		}
		return serverFetch(ctx, params, extra)
	case "addon.fetch":
		var params bridgeHTTPParams
		if err := json.Unmarshal(rawParams, &params); err != nil {
			return nil, &bridgeFailure{code: "protocol", message: "invalid addon.fetch params"}
		}
		return serverFetch(ctx, params, nil)
	case "lyrics.permissions":
		var params struct {
			Origins []string `json:"origins"`
		}
		if len(rawParams) > 0 {
			_ = json.Unmarshal(rawParams, &params)
		}
		if params.Origins == nil {
			params.Origins = []string{}
		}
		return map[string]any{"granted": params.Origins}, nil
	case "lyrics.requestPermissions":
		return map[string]any{}, nil
	default:
		return nil, &bridgeFailure{code: "unsupported", message: fmt.Sprintf("%s needs the Hello Music extension", method)}
	}
}

func writeBridgeError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok": false,
		"error": map[string]string{
			"code":    code,
			"message": message,
		},
	})
}

func handleBridge(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodPost {
		writeBridgeError(w, http.StatusMethodNotAllowed, "protocol", "POST only")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBridgeReqBytes+1))
	if err != nil {
		writeBridgeError(w, http.StatusBadRequest, "protocol", "failed to read request")
		return
	}
	if int64(len(raw)) > maxBridgeReqBytes {
		writeBridgeError(w, http.StatusRequestEntityTooLarge, "protocol", "request too large")
		return
	}
	var req bridgeRequest
	if err := json.Unmarshal(raw, &req); err != nil || req.Method == "" {
		writeBridgeError(w, http.StatusBadRequest, "protocol", "invalid bridge request")
		return
	}

	result, err := callBridgeMethod(r.Context(), req.Method, req.Params)
	if err != nil {
		code := "internal"
		var bf *bridgeFailure
		if errors.As(err, &bf) {
			code = bf.code
		}
		writeBridgeError(w, http.StatusOK, code, err.Error())
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":     true,
		"result": result,
	})
}
