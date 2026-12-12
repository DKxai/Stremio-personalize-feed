package transport

import (
	"bufio"
	"context"
	stdtls "crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"

	"golang.org/x/net/proxy"
)

func (c *Client) dial(ctx context.Context, req *Request) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, c.opts.DialTimeout)
	defer cancel()
	target := hostPort(req.URL)
	if req.Proxy == nil {
		return c.dialDirect(ctx, target, req.Addresses)
	}
	switch req.Proxy.Scheme {
	case "http", "https":
		return c.dialConnect(ctx, req.Proxy, target)
	case "socks5", "socks5h":
		return c.dialSOCKS(ctx, req.Proxy, target)
	}
	return nil, &Error{Code: "ERR_INVALID_PROXY", Err: fmt.Errorf("unsupported proxy scheme %q", req.Proxy.Scheme)}
}

// Given addresses are the only ones used, so DNS can't move the connection
// after they were vetted.
func (c *Client) dialDirect(ctx context.Context, target string, addresses []string) (net.Conn, error) {
	var d net.Dialer
	if len(addresses) == 0 {
		return d.DialContext(ctx, "tcp", target)
	}
	_, port, err := net.SplitHostPort(target)
	if err != nil {
		return nil, err
	}
	var firstErr error
	for _, ip := range addresses {
		conn, err := d.DialContext(ctx, "tcp", net.JoinHostPort(ip, port))
		if err == nil {
			return conn, nil
		}
		if firstErr == nil {
			firstErr = err
		}
		if ctx.Err() != nil {
			break
		}
	}
	return nil, firstErr
}

func (c *Client) dialConnect(ctx context.Context, proxyURL *url.URL, target string) (net.Conn, error) {
	conn, err := c.dialDirect(ctx, hostPort(proxyURL), nil)
	if err != nil {
		return nil, err
	}
	if proxyURL.Scheme == "https" {
		tlsConn := stdtls.Client(conn, &stdtls.Config{ServerName: proxyURL.Hostname(), RootCAs: c.opts.RootCAs, InsecureSkipVerify: c.opts.InsecureSkipVerify})
		if err := tlsConn.HandshakeContext(ctx); err != nil {
			conn.Close()
			return nil, err
		}
		conn = tlsConn
	}
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	head := "CONNECT " + target + " HTTP/1.1\r\nHost: " + target + "\r\n"
	if proxyURL.User != nil {
		password, _ := proxyURL.User.Password()
		credentials := base64.StdEncoding.EncodeToString([]byte(proxyURL.User.Username() + ":" + password))
		head += "Proxy-Authorization: Basic " + credentials + "\r\n"
	}
	if _, err := conn.Write([]byte(head + "\r\n")); err != nil {
		conn.Close()
		return nil, err
	}
	br := bufio.NewReader(conn)
	// The tunnel follows the answer, so its body is never read, even when an
	// older Go proxy announces a chunked one.
	resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodConnect})
	if err != nil {
		conn.Close()
		return nil, err
	}
	if resp.StatusCode == http.StatusProxyAuthRequired {
		conn.Close()
		return nil, &Error{Code: "ERR_PROXY_AUTH", Err: errors.New("Proxy authentication required")}
	}
	if resp.StatusCode != http.StatusOK {
		conn.Close()
		return nil, &Error{Code: "ERR_PROXY", Err: fmt.Errorf("proxy refused the tunnel: %s", resp.Status)}
	}
	if br.Buffered() > 0 {
		conn.Close()
		return nil, &Error{Code: "ERR_PROXY", Err: errors.New("proxy sent data before the tunnel opened")}
	}
	return conn, nil
}

// The proxy resolves the name for socks5 and socks5h alike.
func (c *Client) dialSOCKS(ctx context.Context, proxyURL *url.URL, target string) (net.Conn, error) {
	var auth *proxy.Auth
	if proxyURL.User != nil {
		password, _ := proxyURL.User.Password()
		auth = &proxy.Auth{User: proxyURL.User.Username(), Password: password}
	}
	address := proxyURL.Host
	if proxyURL.Port() == "" {
		address = net.JoinHostPort(proxyURL.Hostname(), "1080")
	}
	dialer, err := proxy.SOCKS5("tcp", address, auth, &net.Dialer{})
	if err != nil {
		return nil, err
	}
	return dialer.(proxy.ContextDialer).DialContext(ctx, "tcp", target)
}
