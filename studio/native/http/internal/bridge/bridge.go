// Package bridge is the loopback protocol for the process that starts the
// program: POST /request with the upstream request as base64 JSON in
// X-Impersonate and its body as the body.
// The answer is 200 with the upstream status and headers in X-Impersonate-*
// and its body still content-encoded, or 502 with JSON {code, message}.
package bridge

import (
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"sync"

	"github.com/AIOStreams/impersonate/profile"
	"github.com/AIOStreams/impersonate/transport"
)

type upstreamRequest struct {
	Profile   string      `json:"profile"`
	Method    string      `json:"method"`
	URL       string      `json:"url"`
	Headers   [][2]string `json:"headers"`
	Proxy     string      `json:"proxy,omitempty"`
	Addresses []string    `json:"addresses,omitempty"`
}

type Handler struct {
	Client *transport.Client
	Token  string
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.URL.Path != "/request" {
		http.NotFound(w, r)
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+h.Token)) != 1 {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	req, err := decode(r)
	if err != nil {
		fail(w, &transport.Error{Code: "ERR_INVALID_ARG_VALUE", Err: err})
		return
	}
	resp, err := h.Client.Do(r.Context(), req)
	if err != nil {
		fail(w, err)
		return
	}
	defer resp.Body.Close()
	headers, _ := json.Marshal(latin1Pairs(resp.Header))
	out := w.Header()
	out.Set("X-Impersonate-Status", strconv.Itoa(resp.StatusCode))
	out.Set("X-Impersonate-Status-Text", resp.Status)
	out.Set("X-Impersonate-Protocol", resp.Protocol)
	out.Set("X-Impersonate-Headers", base64.StdEncoding.EncodeToString(headers))
	w.WriteHeader(http.StatusOK)
	stream(w, resp.Body)
}

func decode(r *http.Request) (*transport.Request, error) {
	raw, err := base64.StdEncoding.DecodeString(r.Header.Get("X-Impersonate"))
	if err != nil {
		return nil, err
	}
	var in upstreamRequest
	if err := json.Unmarshal(raw, &in); err != nil {
		return nil, err
	}
	p, ok := profile.Lookup(in.Profile)
	if !ok {
		return nil, errors.New("unknown profile " + in.Profile)
	}
	target, err := url.Parse(in.URL)
	if err != nil {
		return nil, err
	}
	header := make([][2]string, len(in.Headers))
	for i, h := range in.Headers {
		if header[i][0], err = fromLatin1(h[0]); err != nil {
			return nil, err
		}
		if header[i][1], err = fromLatin1(h[1]); err != nil {
			return nil, err
		}
	}
	req := &transport.Request{
		Profile:   p,
		Method:    in.Method,
		URL:       target,
		Header:    header,
		Addresses: in.Addresses,
	}
	if in.Proxy != "" {
		if req.Proxy, err = url.Parse(in.Proxy); err != nil {
			return nil, err
		}
	}
	if req.Body, err = io.ReadAll(r.Body); err != nil {
		return nil, err
	}
	return req, nil
}

var buffers = sync.Pool{New: func() any { b := make([]byte, 8<<10); return &b }}

// Unflushed, so a small body leaves in one write with its length. A failure
// mid-body aborts the response.
func stream(w http.ResponseWriter, body io.Reader) {
	pooled := buffers.Get().(*[]byte)
	defer buffers.Put(pooled)
	buf := *pooled
	for {
		n, err := body.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil {
				return
			}
		}
		if errors.Is(err, io.EOF) {
			return
		}
		if err != nil {
			panic(http.ErrAbortHandler)
		}
	}
}

// Header bytes cross JSON as latin1 code points, so bytes that aren't UTF-8
// survive.
func latin1Pairs(pairs [][2]string) [][2]string {
	out := make([][2]string, len(pairs))
	for i, p := range pairs {
		out[i] = [2]string{toLatin1(p[0]), toLatin1(p[1])}
	}
	return out
}

func toLatin1(s string) string {
	runes := make([]rune, len(s))
	for i := 0; i < len(s); i++ {
		runes[i] = rune(s[i])
	}
	return string(runes)
}

func fromLatin1(s string) (string, error) {
	b := make([]byte, 0, len(s))
	for _, r := range s {
		if r > 0xff {
			return "", errors.New("header value outside latin1")
		}
		b = append(b, byte(r))
	}
	return string(b), nil
}

func fail(w http.ResponseWriter, err error) {
	code := "ERR_IMPERSONATE"
	var e *transport.Error
	if errors.As(err, &e) {
		code = e.Code
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusBadGateway)
	_ = json.NewEncoder(w).Encode(map[string]string{"code": code, "message": err.Error()})
}
