package releases

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// Backend is where the release list lives between restarts.
type Backend interface {
	Load() ([]Release, error)
	Save([]Release) error
	Name() string
}

// FileBackend keeps releases in a JSON file. On Render's free plan the disk
// is wiped on every deploy and restart, so use it only with a persistent
// disk, or locally; GistBackend is the free option that survives.
type FileBackend struct{ Path string }

func (f FileBackend) Name() string { return "file " + f.Path }

func (f FileBackend) Load() ([]Release, error) {
	data, err := os.ReadFile(f.Path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return decode(data)
}

// Save writes a temporary file and renames it over the old one, so a crash
// mid-write leaves the previous list rather than half of a new one.
func (f FileBackend) Save(all []Release) error {
	data, err := json.MarshalIndent(all, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(f.Path), 0o755); err != nil {
		return err
	}
	tmp := f.Path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, f.Path)
}

// GistBackend keeps releases in one file of a (secret) GitHub gist, through
// the GitHub API with a token that has only the "gist" scope. Free, and it
// survives Render restarts and redeploys.
type GistBackend struct {
	GistID string
	Token  string
	File   string // defaults to "releases.json"
	Client *http.Client
	APIURL string // defaults to https://api.github.com; overridden in tests
}

func (g GistBackend) Name() string { return "gist " + g.GistID }

func (g GistBackend) file() string {
	if g.File == "" {
		return "releases.json"
	}
	return g.File
}

func (g GistBackend) do(method string, body []byte) (*http.Response, error) {
	api := g.APIURL
	if api == "" {
		api = "https://api.github.com"
	}
	client := g.Client
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, api+"/gists/"+g.GistID, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+g.Token)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("User-Agent", "hello-music-releases")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	// Read the whole body here so the context can be cancelled on return.
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	resp.Body.Close()
	if err != nil {
		return nil, err
	}
	resp.Body = io.NopCloser(bytes.NewReader(data))
	return resp, nil
}

func (g GistBackend) Load() ([]Release, error) {
	resp, err := g.do(http.MethodGet, nil)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("gist: HTTP %d", resp.StatusCode)
	}
	var gist struct {
		Files map[string]struct {
			Content   string `json:"content"`
			Truncated bool   `json:"truncated"`
		} `json:"files"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&gist); err != nil {
		return nil, err
	}
	f, ok := gist.Files[g.file()]
	if !ok || f.Content == "" {
		return nil, nil
	}
	if f.Truncated {
		return nil, errors.New("gist: releases file too large to read inline")
	}
	return decode([]byte(f.Content))
}

func (g GistBackend) Save(all []Release) error {
	content, err := json.MarshalIndent(all, "", "  ")
	if err != nil {
		return err
	}
	body, err := json.Marshal(map[string]any{
		"files": map[string]any{g.file(): map[string]string{"content": string(content)}},
	})
	if err != nil {
		return err
	}
	resp, err := g.do(http.MethodPatch, body)
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("gist: HTTP %d saving releases", resp.StatusCode)
	}
	return nil
}

func decode(data []byte) ([]Release, error) {
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, nil
	}
	var all []Release
	if err := json.Unmarshal(data, &all); err != nil {
		return nil, fmt.Errorf("releases file is not valid JSON: %w", err)
	}
	return all, nil
}
