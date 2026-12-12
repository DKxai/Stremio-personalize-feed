// Command impersonate, run without a subcommand, takes requests from the
// process that started it: it reads a token from stdin's first line, listens on
// 127.0.0.1, prints "listening <host:port>" and exits when stdin closes.
// "fetch" sends requests from the command line.
package main

import (
	"bufio"
	"context"
	"crypto/x509"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/AIOStreams/impersonate/internal/bridge"
	"github.com/AIOStreams/impersonate/profile"
	"github.com/AIOStreams/impersonate/transport"
)

func main() {
	log.SetFlags(0)
	if len(os.Args) > 1 && os.Args[1] == "fetch" {
		fetch(os.Args[2:])
		return
	}
	serve()
}

// Trusts what Node would.
func options() transport.Options {
	opts := transport.Options{InsecureSkipVerify: os.Getenv("NODE_TLS_REJECT_UNAUTHORIZED") == "0"}
	if path := os.Getenv("NODE_EXTRA_CA_CERTS"); path != "" {
		pool, err := x509.SystemCertPool()
		if err != nil {
			pool = x509.NewCertPool()
		}
		if pem, err := os.ReadFile(path); err != nil || !pool.AppendCertsFromPEM(pem) {
			log.Printf("ignoring NODE_EXTRA_CA_CERTS %s: no certificates read", path)
		} else {
			opts.RootCAs = pool
		}
	}
	return opts
}

func serve() {
	stdin := bufio.NewReader(os.Stdin)
	token, err := stdin.ReadString('\n')
	token = strings.TrimSpace(token)
	if err != nil || token == "" {
		log.Fatal("expected a token on the first line of stdin")
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	client := transport.New(options())
	server := &http.Server{
		Handler:           &bridge.Handler{Client: client, Token: token},
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		ErrorLog:          log.New(io.Discard, "", 0),
	}
	go func() {
		// Our parent is gone once stdin closes.
		io.Copy(io.Discard, stdin)
		os.Exit(0)
	}()
	fmt.Printf("listening %s\n", ln.Addr())
	log.Fatal(server.Serve(ln))
}

type headerList [][2]string

func (h *headerList) String() string { return fmt.Sprint(*h) }

func (h *headerList) Set(v string) error {
	name, value, ok := strings.Cut(v, ":")
	if !ok {
		return fmt.Errorf("want Name: value, got %q", v)
	}
	*h = append(*h, [2]string{strings.TrimSpace(name), strings.TrimSpace(value)})
	return nil
}

func fetch(args []string) {
	fs := flag.NewFlagSet("fetch", flag.ExitOnError)
	name := fs.String("profile", "chrome", "one of "+strings.Join(profile.Names(), ", "))
	method := fs.String("method", "GET", "request method")
	proxy := fs.String("proxy", "", "proxy URL")
	connect := fs.String("connect", "", "IP to connect to instead of resolving the host")
	var headers headerList
	fs.Var(&headers, "H", "header, in order (repeatable); a Host header sets where Host goes")
	_ = fs.Parse(args)
	if fs.NArg() == 0 {
		log.Fatal("usage: impersonate fetch [-profile name] [-H 'Name: value']... URL...")
	}
	p, ok := profile.Lookup(*name)
	if !ok {
		log.Fatalf("unknown profile %q", *name)
	}
	client := transport.New(options())
	defer client.Close()
	for _, raw := range fs.Args() {
		target, err := url.Parse(raw)
		if err != nil {
			log.Fatal(err)
		}
		req := &transport.Request{Profile: p, Method: *method, URL: target, Header: headers}
		if *proxy != "" {
			if req.Proxy, err = url.Parse(*proxy); err != nil {
				log.Fatal(err)
			}
		}
		if *connect != "" {
			req.Addresses = []string{*connect}
		}
		if err := fetchOne(client, req); err != nil {
			log.Fatal(err)
		}
	}
}

func fetchOne(client *transport.Client, req *transport.Request) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	resp, err := client.Do(ctx, req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	fmt.Fprintf(os.Stderr, "%s %d %s\n", resp.Protocol, resp.StatusCode, resp.Status)
	for _, h := range resp.Header {
		fmt.Fprintf(os.Stderr, "%s: %s\n", h[0], h[1])
	}
	// 8 KB reads, as the bridge makes, which flow control follows.
	_, err = io.CopyBuffer(struct{ io.Writer }{os.Stdout}, resp.Body, make([]byte, 8<<10))
	return err
}
