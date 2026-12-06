package releases

import (
	"errors"
	"sync"
)

// ErrTooManySubscribers: the stream is full; the app falls back to polling.
var ErrTooManySubscribers = errors.New("too many live update subscribers")

// Broker fans a platform's status out to every open app listening on it.
//
// Each subscriber has a one-slot channel holding only the newest status: an
// app that is slow to read skips straight to the latest release instead of
// queueing every intermediate edit, and a stuck one can never block a publish.
type Broker struct {
	mu   sync.Mutex
	subs map[string]map[chan Status]struct{}
	n    int
	max  int
}

func NewBroker(max int) *Broker {
	return &Broker{subs: map[string]map[chan Status]struct{}{}, max: max}
}

// Subscribe returns the channel and a function that must be called to leave.
func (b *Broker) Subscribe(platform string) (<-chan Status, func(), error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.max > 0 && b.n >= b.max {
		return nil, nil, ErrTooManySubscribers
	}
	ch := make(chan Status, 1)
	if b.subs[platform] == nil {
		b.subs[platform] = map[chan Status]struct{}{}
	}
	b.subs[platform][ch] = struct{}{}
	b.n++
	var once sync.Once
	return ch, func() {
		once.Do(func() {
			b.mu.Lock()
			defer b.mu.Unlock()
			if _, ok := b.subs[platform][ch]; ok {
				delete(b.subs[platform], ch)
				b.n--
			}
		})
	}, nil
}

// Publish hands every subscriber of st.Platform the new status, replacing any
// status it has not read yet.
func (b *Broker) Publish(st Status) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for ch := range b.subs[st.Platform] {
		select {
		case <-ch: // drop the unread older status
		default:
		}
		select {
		case ch <- st:
		default:
		}
	}
}

// Count is how many apps are listening, for the admin page.
func (b *Broker) Count() map[string]int {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := map[string]int{}
	for p, subs := range b.subs {
		out[p] = len(subs)
	}
	return out
}
