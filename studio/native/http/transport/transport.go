// Package transport sends requests as a profile's client does, over pooled
// connections.
package transport

import (
	"context"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"net/url"
	"strings"
	"sync"
	"time"

	tls "github.com/refraction-networking/utls"

	"github.com/AIOStreams/impersonate/profile"
)

type Request struct {
	Profile *profile.Profile
	Method  string
	URL     *url.URL
	// Written in this order and case over HTTP/1, where a Host entry marks the
	// Host line's place; over HTTP/2 it becomes :authority.
	Header [][2]string
	Body   []byte
	// http, https, socks5 or socks5h.
	Proxy *url.URL
	// When set, the only IPs a new connection may use.
	Addresses []string
}

type Response struct {
	StatusCode int
	Status     string
	// h2, http/1.1 or http/1.0.
	Protocol string
	Header   [][2]string
	Body     io.ReadCloser
}

// The path and query as the caller wrote them.
func (r *Request) target() string {
	if r.URL.Opaque != "" {
		return r.URL.Opaque
	}
	target := r.URL.EscapedPath()
	if target == "" {
		target = "/"
	}
	if r.URL.RawQuery != "" || r.URL.ForceQuery {
		target += "?" + r.URL.RawQuery
	}
	return target
}

func (r *Request) header(name string) (string, bool) {
	for _, h := range r.Header {
		if strings.EqualFold(h[0], name) {
			return h[1], true
		}
	}
	return "", false
}

type Options struct {
	// Nil means the system pool.
	RootCAs            *x509.CertPool
	InsecureSkipVerify bool
	DialTimeout        time.Duration
}

type Client struct {
	opts     Options
	mu       sync.Mutex
	pools    map[poolKey]*pool
	sessions map[string]tls.ClientSessionCache
	stop     chan struct{}
}

type poolKey struct {
	profile string
	scheme  string
	host    string
	proxy   string
}

func New(opts Options) *Client {
	if opts.DialTimeout == 0 {
		opts.DialTimeout = 30 * time.Second
	}
	c := &Client{
		opts:     opts,
		pools:    map[poolKey]*pool{},
		sessions: map[string]tls.ClientSessionCache{},
		stop:     make(chan struct{}),
	}
	go c.reap()
	return c
}

func (c *Client) Close() {
	close(c.stop)
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, p := range c.pools {
		p.closeAll()
	}
}

// A request on a reused connection the server already closed is retried once.
func (c *Client) Do(ctx context.Context, req *Request) (*Response, error) {
	if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
		return nil, &Error{Code: "ERR_INVALID_URL", Err: errors.New("unsupported scheme " + req.URL.Scheme)}
	}
	p := c.pool(req)
	for attempt := 0; ; attempt++ {
		conn, reused, err := p.get(ctx, req)
		if err != nil {
			return nil, classify(err)
		}
		resp, err := conn.roundTrip(ctx, req)
		if err == nil {
			return resp, nil
		}
		if attempt == 0 && reused && ctx.Err() == nil && isStale(err) {
			continue
		}
		return nil, classify(err)
	}
}

func (c *Client) pool(req *Request) *pool {
	key := poolKey{
		profile: req.Profile.Name,
		scheme:  req.URL.Scheme,
		host:    hostPort(req.URL),
	}
	if req.Proxy != nil {
		key.proxy = req.Proxy.String()
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	p, ok := c.pools[key]
	if !ok {
		p = &pool{client: c, key: key, profile: req.Profile}
		c.pools[key] = p
	}
	return p
}

// Per profile, so clients never resume each other's tickets.
func (c *Client) sessionCache(p *profile.Profile) tls.ClientSessionCache {
	if !p.ResumeSessions {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	cache, ok := c.sessions[p.Name]
	if !ok {
		cache = tls.NewLRUClientSessionCache(256)
		c.sessions[p.Name] = cache
	}
	return cache
}

func (c *Client) reap() {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-c.stop:
			return
		case now := <-ticker.C:
			c.mu.Lock()
			pools := make([]*pool, 0, len(c.pools))
			for _, p := range c.pools {
				pools = append(pools, p)
			}
			c.mu.Unlock()
			for _, p := range pools {
				p.closeIdle(now)
			}
		}
	}
}

func hostPort(u *url.URL) string {
	port := u.Port()
	if port == "" {
		port = "80"
		if u.Scheme == "https" {
			port = "443"
		}
	}
	return net.JoinHostPort(u.Hostname(), port)
}

type conn interface {
	roundTrip(ctx context.Context, req *Request) (*Response, error)
}
