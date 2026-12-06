package releases

import (
	"errors"
	"path/filepath"
	"testing"
	"time"
)

type failingBackend struct{ fail bool }

func (f *failingBackend) Load() ([]Release, error) { return nil, nil }
func (f *failingBackend) Save([]Release) error {
	if f.fail {
		return errors.New("disk full")
	}
	return nil
}
func (f *failingBackend) Name() string { return "test" }

func android(version string, code int) Input {
	return Input{
		Platform: "android", Version: version, Title: "Release " + version,
		Features:    []string{"  Faster  ", "", "Prettier"},
		DownloadURL: "https://example.com/hm-" + version + ".apk", VersionCode: code,
	}
}

func newStore(t *testing.T, onChange func(string)) *Store {
	t.Helper()
	s, err := NewStore(FileBackend{Path: filepath.Join(t.TempDir(), "releases.json")}, onChange)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestCompareVersions(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"1.0.0", "1.0.0", 0},
		{"1.0.10", "1.0.9", 1},
		{"v2.0.0", "1.99.99", 1},
		{"1.2.3", "1.3.0", -1},
		{"garbage", "0.0.1", -1},
	}
	for _, c := range cases {
		if got := CompareVersions(c.a, c.b); got != c.want {
			t.Errorf("CompareVersions(%q, %q) = %d, want %d", c.a, c.b, got, c.want)
		}
	}
	for _, bad := range []string{"1.0", "1.0.0.0", "01.0.0", "1.0.0-beta", "", "1.x.0"} {
		if _, ok := ParseVersion(bad); ok {
			t.Errorf("ParseVersion(%q) accepted", bad)
		}
	}
}

func TestValidation(t *testing.T) {
	s := newStore(t, nil)
	bad := []Input{
		{Platform: "ios", Version: "1.0.0", Title: "x"},
		{Platform: "web", Version: "1.0", Title: "x"},
		{Platform: "web", Version: "1.0.0", Title: ""},
		{Platform: "android", Version: "1.0.0", Title: "x", DownloadURL: "http://insecure.example/a.apk", VersionCode: 1},
		{Platform: "android", Version: "1.0.0", Title: "x", DownloadURL: "https://e.com/a.apk", VersionCode: 1, SHA256: "nothex"},
	}
	for i, in := range bad {
		var v *ValidationError
		if _, err := s.Create(in, false); !errors.As(err, &v) {
			t.Errorf("case %d: want a validation error, got %v", i, err)
		}
	}
	// An Android draft may lack its APK; publishing it may not.
	draft, err := s.Create(Input{Platform: "android", Version: "1.0.0", Title: "Draft"}, false)
	if err != nil {
		t.Fatalf("draft without APK refused: %v", err)
	}
	if _, err := s.SetPublished(draft.ID, true); err == nil {
		t.Fatal("published an Android release with no APK")
	}
}

func TestLatestRequiredAndNotifications(t *testing.T) {
	var notified []string
	s := newStore(t, func(p string) { notified = append(notified, p) })

	if _, ok := s.Latest("android"); ok {
		t.Fatal("empty store has a latest release")
	}
	r1, err := s.Create(android("1.0.0", 44), true)
	if err != nil {
		t.Fatal(err)
	}
	if got := r1.Features; len(got) != 2 || got[0] != "Faster" {
		t.Fatalf("features not cleaned: %q", got)
	}
	in := android("1.1.0", 45)
	in.Mandatory = true
	if _, err := s.Create(in, true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(android("1.2.0", 46), true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(android("2.0.0", 47), false); err != nil { // a draft
		t.Fatal(err)
	}

	st := s.Status("android")
	if st.Latest == nil || st.Latest.Version != "1.2.0" {
		t.Fatalf("latest = %+v, want 1.2.0 (drafts are not live)", st.Latest)
	}
	if st.RequiredVersion != "1.1.0" {
		t.Fatalf("required = %q, want 1.1.0 from the earlier mandatory release", st.RequiredVersion)
	}
	if len(notified) != 3 {
		t.Fatalf("notified %d times, want 3 (the draft must not notify)", len(notified))
	}

	if _, err := s.SetPublished("android-1.2.0", false); err != nil {
		t.Fatal(err)
	}
	if st := s.Status("android"); st.Latest.Version != "1.1.0" {
		t.Fatalf("after unpublish latest = %s, want 1.1.0", st.Latest.Version)
	}
	if st := s.Status("web"); st.Latest != nil {
		t.Fatal("web sees an android release")
	}
}

func TestVersionCodeMustRiseWithVersion(t *testing.T) {
	s := newStore(t, nil)
	if _, err := s.Create(android("1.0.0", 44), true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(android("1.0.1", 44), true); err == nil {
		t.Fatal("accepted a newer version with the same version code")
	}
	if _, err := s.Create(android("1.0.0", 50), true); !errors.Is(err, ErrExists) {
		t.Fatalf("duplicate version: got %v, want ErrExists", err)
	}
}

func TestFileBackendRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "releases.json")
	s, err := NewStore(FileBackend{Path: path}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(android("1.0.0", 44), true); err != nil {
		t.Fatal(err)
	}
	again, err := NewStore(FileBackend{Path: path}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if r, ok := again.Latest("android"); !ok || r.Version != "1.0.0" || r.PublishedAt == nil {
		t.Fatalf("reloaded latest = %+v", r)
	}
}

func TestFailedSaveChangesNothing(t *testing.T) {
	backend := &failingBackend{}
	s, _ := NewStore(backend, nil)
	if _, err := s.Create(android("1.0.0", 44), true); err != nil {
		t.Fatal(err)
	}
	backend.fail = true
	if _, err := s.Create(android("1.1.0", 45), true); err == nil {
		t.Fatal("create succeeded although the save failed")
	}
	if _, err := s.SetPublished("android-1.0.0", false); err == nil {
		t.Fatal("unpublish succeeded although the save failed")
	}
	if r, ok := s.Latest("android"); !ok || r.Version != "1.0.0" {
		t.Fatalf("store changed after failed saves: %+v", r)
	}
}

func TestBrokerKeepsOnlyNewest(t *testing.T) {
	b := NewBroker(1)
	ch, leave, err := b.Subscribe("android")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := b.Subscribe("web"); !errors.Is(err, ErrTooManySubscribers) {
		t.Fatalf("over the limit: got %v", err)
	}
	b.Publish(Status{Platform: "android", RequiredVersion: "1.0.0"})
	b.Publish(Status{Platform: "android", RequiredVersion: "2.0.0"})
	b.Publish(Status{Platform: "web", RequiredVersion: "9.9.9"})
	select {
	case st := <-ch:
		if st.RequiredVersion != "2.0.0" {
			t.Fatalf("got %q, want the newest status", st.RequiredVersion)
		}
	case <-time.After(time.Second):
		t.Fatal("no status delivered")
	}
	leave()
	leave() // twice is harmless
	if _, leave2, err := b.Subscribe("web"); err != nil {
		t.Fatalf("slot not freed: %v", err)
	} else {
		leave2()
	}
}
