// Package releases is Hello Music's update channel: the releases an admin
// publishes, the newest one per platform, and the events that tell open apps
// a release just went live.
//
// Releases are announcements, not binaries. An Android release points at an
// APK hosted elsewhere (GitHub Releases, any https file host); a web release
// says the newly deployed site is live. The apps compare the published
// version with their own and decide whether to show the popup.
package releases

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Platforms the update channel serves. Each has its own version line.
var Platforms = []string{"android", "web"}

// Limits keep one release small enough to send to every open app at once.
const (
	MaxTitle       = 120
	MaxDescription = 2000
	MaxFeatures    = 20
	MaxFeature     = 200
	MaxURL         = 2048
)

type Release struct {
	// ID is "<platform>-<version>": one release per version per platform.
	ID          string   `json:"id"`
	Platform    string   `json:"platform"`
	Version     string   `json:"version"`
	Title       string   `json:"title"`
	Description string   `json:"description,omitempty"`
	Features    []string `json:"features"`
	// Mandatory: apps older than this version must update before carrying on.
	// For a genuinely incompatible or security-critical release only.
	Mandatory bool `json:"mandatory"`
	// Android only: where the APK is, its SHA-256 (hex) and size, so the app
	// can refuse a corrupted or swapped download.
	DownloadURL string `json:"downloadUrl,omitempty"`
	SHA256      string `json:"sha256,omitempty"`
	Size        int64  `json:"size,omitempty"`
	// VersionCode (Android) must rise with every release: Android refuses to
	// install an update whose versionCode is lower than the installed one.
	VersionCode int `json:"versionCode,omitempty"`

	Published   bool       `json:"published"`
	PublishedAt *time.Time `json:"publishedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
	UpdatedAt   time.Time  `json:"updatedAt"`
}

// Input is what the admin sends to create or edit a release.
type Input struct {
	Platform    string   `json:"platform"`
	Version     string   `json:"version"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Features    []string `json:"features"`
	Mandatory   bool     `json:"mandatory"`
	DownloadURL string   `json:"downloadUrl"`
	SHA256      string   `json:"sha256"`
	Size        int64    `json:"size"`
	VersionCode int      `json:"versionCode"`
}

var (
	ErrNotFound = errors.New("release not found")
	ErrExists   = errors.New("a release with this platform and version already exists")
)

// ValidationError is a problem with what the admin typed; its text is shown to them.
type ValidationError struct{ Msg string }

func (e *ValidationError) Error() string { return e.Msg }

func invalid(format string, args ...any) error { return &ValidationError{fmt.Sprintf(format, args...)} }

var versionPattern = regexp.MustCompile(`^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$`)
var sha256Pattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// ParseVersion reads "MAJOR.MINOR.PATCH" (a leading "v" is allowed).
func ParseVersion(v string) ([3]int, bool) {
	var out [3]int
	m := versionPattern.FindStringSubmatch(strings.TrimPrefix(strings.TrimSpace(v), "v"))
	if m == nil {
		return out, false
	}
	for i := 0; i < 3; i++ {
		out[i], _ = strconv.Atoi(m[i+1])
	}
	return out, true
}

// CompareVersions returns -1, 0 or 1. Unparseable versions sort lowest.
func CompareVersions(a, b string) int {
	pa, okA := ParseVersion(a)
	pb, okB := ParseVersion(b)
	switch {
	case !okA && !okB:
		return 0
	case !okA:
		return -1
	case !okB:
		return 1
	}
	for i := 0; i < 3; i++ {
		if pa[i] != pb[i] {
			if pa[i] < pb[i] {
				return -1
			}
			return 1
		}
	}
	return 0
}

func validPlatform(p string) bool {
	for _, known := range Platforms {
		if p == known {
			return true
		}
	}
	return false
}

// normalise trims what the admin typed and checks it. Android releases that
// are about to be published must say where the APK is.
func normalise(in Input, publishing bool) (Input, error) {
	in.Platform = strings.ToLower(strings.TrimSpace(in.Platform))
	in.Version = strings.TrimPrefix(strings.TrimSpace(in.Version), "v")
	in.Title = strings.TrimSpace(in.Title)
	in.Description = strings.TrimSpace(in.Description)
	in.DownloadURL = strings.TrimSpace(in.DownloadURL)
	in.SHA256 = strings.ToLower(strings.TrimSpace(in.SHA256))

	if !validPlatform(in.Platform) {
		return in, invalid("platform must be one of %s", strings.Join(Platforms, ", "))
	}
	if _, ok := ParseVersion(in.Version); !ok {
		return in, invalid("version must look like 1.2.3")
	}
	if in.Title == "" || len([]rune(in.Title)) > MaxTitle {
		return in, invalid("title is required, at most %d characters", MaxTitle)
	}
	if len([]rune(in.Description)) > MaxDescription {
		return in, invalid("description is at most %d characters", MaxDescription)
	}
	features := make([]string, 0, len(in.Features))
	for _, f := range in.Features {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		if len([]rune(f)) > MaxFeature {
			return in, invalid("each feature is at most %d characters", MaxFeature)
		}
		features = append(features, f)
	}
	if len(features) > MaxFeatures {
		return in, invalid("at most %d features", MaxFeatures)
	}
	in.Features = features

	if in.DownloadURL != "" {
		u, err := url.Parse(in.DownloadURL)
		if err != nil || u.Scheme != "https" || u.Host == "" || len(in.DownloadURL) > MaxURL {
			return in, invalid("download URL must be an https:// link")
		}
	}
	if in.SHA256 != "" && !sha256Pattern.MatchString(in.SHA256) {
		return in, invalid("SHA-256 must be 64 hex characters")
	}
	if in.Size < 0 || in.VersionCode < 0 {
		return in, invalid("size and version code cannot be negative")
	}
	if in.Platform != "android" {
		in.DownloadURL, in.SHA256, in.Size, in.VersionCode = "", "", 0, 0
	} else if publishing {
		if in.DownloadURL == "" {
			return in, invalid("an Android release needs the APK's download URL before it can be published")
		}
		if in.VersionCode <= 0 {
			return in, invalid("an Android release needs its version code before it can be published")
		}
	}
	return in, nil
}

// Store holds every release in memory and writes through to its Backend.
type Store struct {
	mu       sync.RWMutex
	releases map[string]*Release
	backend  Backend
	now      func() time.Time
	// onChange is told the platform whose newest release may have changed.
	onChange func(platform string)
}

// NewStore loads what the backend has. A backend that cannot be read is an
// error: starting empty would let the next save overwrite the real list.
func NewStore(backend Backend, onChange func(string)) (*Store, error) {
	s := &Store{releases: map[string]*Release{}, backend: backend, now: time.Now, onChange: onChange}
	loaded, err := backend.Load()
	if err != nil {
		return nil, fmt.Errorf("loading releases: %w", err)
	}
	for _, r := range loaded {
		r := r
		s.releases[r.ID] = &r
	}
	return s, nil
}

func releaseID(platform, version string) string { return platform + "-" + version }

func clone(r *Release) Release {
	c := *r
	c.Features = append([]string(nil), r.Features...)
	return c
}

// saveLocked persists the whole list; the caller holds the write lock. On
// failure the in-memory change is rolled back by the caller.
func (s *Store) saveLocked() error {
	all := make([]Release, 0, len(s.releases))
	for _, r := range s.releases {
		all = append(all, clone(r))
	}
	sort.Slice(all, func(i, j int) bool { return all[i].ID < all[j].ID })
	return s.backend.Save(all)
}

func (s *Store) changed(platform string) {
	if s.onChange != nil {
		s.onChange(platform)
	}
}

// List returns every release, newest version first within each platform.
func (s *Store) List() []Release {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Release, 0, len(s.releases))
	for _, r := range s.releases {
		out = append(out, clone(r))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Platform != out[j].Platform {
			return out[i].Platform < out[j].Platform
		}
		return CompareVersions(out[i].Version, out[j].Version) > 0
	})
	return out
}

func (s *Store) Get(id string) (Release, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	r, ok := s.releases[id]
	if !ok {
		return Release{}, ErrNotFound
	}
	return clone(r), nil
}

// Latest is the highest published version for a platform.
func (s *Store) Latest(platform string) (Release, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var best *Release
	for _, r := range s.releases {
		if r.Platform != platform || !r.Published {
			continue
		}
		if best == nil || CompareVersions(r.Version, best.Version) > 0 {
			best = r
		}
	}
	if best == nil {
		return Release{}, false
	}
	return clone(best), true
}

// RequiredVersion is the highest published mandatory version for a platform,
// or "" when none is. An app older than it must update: a later optional
// release does not excuse skipping an earlier mandatory one.
func (s *Store) RequiredVersion(platform string) string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	required := ""
	for _, r := range s.releases {
		if r.Platform == platform && r.Published && r.Mandatory &&
			(required == "" || CompareVersions(r.Version, required) > 0) {
			required = r.Version
		}
	}
	return required
}

// Status is what an app is told: the newest release and the version it must
// be at least. Clients compare both with their own version.
type Status struct {
	Platform        string   `json:"platform"`
	Latest          *Release `json:"latest"`
	RequiredVersion string   `json:"requiredVersion,omitempty"`
}

func (s *Store) Status(platform string) Status {
	st := Status{Platform: platform, RequiredVersion: s.RequiredVersion(platform)}
	if r, ok := s.Latest(platform); ok {
		st.Latest = &r
	}
	return st
}

// Create adds a release; publish makes it live straight away.
func (s *Store) Create(in Input, publish bool) (Release, error) {
	in, err := normalise(in, publish)
	if err != nil {
		return Release{}, err
	}
	s.mu.Lock()
	id := releaseID(in.Platform, in.Version)
	if _, exists := s.releases[id]; exists {
		s.mu.Unlock()
		return Release{}, ErrExists
	}
	if err := s.checkVersionCodeLocked(in, id); err != nil {
		s.mu.Unlock()
		return Release{}, err
	}
	now := s.now().UTC()
	r := &Release{ID: id, CreatedAt: now, UpdatedAt: now}
	apply(r, in)
	if publish {
		r.Published, r.PublishedAt = true, &now
	}
	s.releases[id] = r
	if err := s.saveLocked(); err != nil {
		delete(s.releases, id)
		s.mu.Unlock()
		return Release{}, err
	}
	out := clone(r)
	s.mu.Unlock()
	if publish {
		s.changed(out.Platform)
	}
	return out, nil
}

// Update edits a release in place. Platform and version name it, so they
// cannot change: make a new release instead.
func (s *Store) Update(id string, in Input) (Release, error) {
	s.mu.Lock()
	r, ok := s.releases[id]
	if !ok {
		s.mu.Unlock()
		return Release{}, ErrNotFound
	}
	in.Platform, in.Version = r.Platform, r.Version
	in, err := normalise(in, r.Published)
	if err != nil {
		s.mu.Unlock()
		return Release{}, err
	}
	if err := s.checkVersionCodeLocked(in, id); err != nil {
		s.mu.Unlock()
		return Release{}, err
	}
	before := clone(r)
	apply(r, in)
	r.UpdatedAt = s.now().UTC()
	if err := s.saveLocked(); err != nil {
		*r = before
		s.mu.Unlock()
		return Release{}, err
	}
	out := clone(r)
	s.mu.Unlock()
	if out.Published {
		s.changed(out.Platform)
	}
	return out, nil
}

// SetPublished makes a release live or takes it down.
func (s *Store) SetPublished(id string, published bool) (Release, error) {
	s.mu.Lock()
	r, ok := s.releases[id]
	if !ok {
		s.mu.Unlock()
		return Release{}, ErrNotFound
	}
	if published {
		if _, err := normalise(inputOf(r), true); err != nil {
			s.mu.Unlock()
			return Release{}, err
		}
	}
	before := clone(r)
	r.Published = published
	now := s.now().UTC()
	r.UpdatedAt = now
	if published {
		r.PublishedAt = &now
	}
	if err := s.saveLocked(); err != nil {
		*r = before
		s.mu.Unlock()
		return Release{}, err
	}
	out := clone(r)
	s.mu.Unlock()
	s.changed(out.Platform)
	return out, nil
}

func (s *Store) Delete(id string) error {
	s.mu.Lock()
	r, ok := s.releases[id]
	if !ok {
		s.mu.Unlock()
		return ErrNotFound
	}
	delete(s.releases, id)
	if err := s.saveLocked(); err != nil {
		s.releases[id] = r
		s.mu.Unlock()
		return err
	}
	s.mu.Unlock()
	if r.Published {
		s.changed(r.Platform)
	}
	return nil
}

// checkVersionCodeLocked: on Android a higher version must carry a higher
// versionCode, or phones would be offered an update they cannot install.
func (s *Store) checkVersionCodeLocked(in Input, id string) error {
	if in.Platform != "android" || in.VersionCode == 0 {
		return nil
	}
	for otherID, o := range s.releases {
		if otherID == id || o.Platform != "android" || o.VersionCode == 0 {
			continue
		}
		cmp := CompareVersions(in.Version, o.Version)
		if (cmp > 0 && in.VersionCode <= o.VersionCode) || (cmp < 0 && in.VersionCode >= o.VersionCode) {
			return invalid("version code %d does not fit: %s has %d, and a higher version needs a higher code", in.VersionCode, o.Version, o.VersionCode)
		}
	}
	return nil
}

func apply(r *Release, in Input) {
	r.Platform, r.Version = in.Platform, in.Version
	r.Title, r.Description = in.Title, in.Description
	r.Features = append([]string(nil), in.Features...)
	r.Mandatory = in.Mandatory
	r.DownloadURL, r.SHA256, r.Size, r.VersionCode = in.DownloadURL, in.SHA256, in.Size, in.VersionCode
}

func inputOf(r *Release) Input {
	return Input{
		Platform: r.Platform, Version: r.Version, Title: r.Title, Description: r.Description,
		Features: r.Features, Mandatory: r.Mandatory, DownloadURL: r.DownloadURL,
		SHA256: r.SHA256, Size: r.Size, VersionCode: r.VersionCode,
	}
}
