package frontend

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHandlerEmbeddedAssets(t *testing.T) {
	for _, tc := range []struct {
		path        string
		contentType string
		status      int
	}{
		{"/", "text/html", http.StatusOK},
		{"/app.js", "javascript", http.StatusOK},
		{"/app.css", "text/css", http.StatusOK},
		{"/depo-logo.webp", "image/webp", http.StatusOK},
		{"/rooms/not-an-api", "text/plain", http.StatusNotFound},
		{"/../embed.go", "text/plain", http.StatusNotFound},
	} {
		t.Run(tc.path, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, tc.path, nil)
			w := httptest.NewRecorder()
			Handler().ServeHTTP(w, r)
			if w.Code != tc.status {
				t.Fatalf("status = %d, want %d", w.Code, tc.status)
			}
			if !strings.Contains(w.Header().Get("Content-Type"), tc.contentType) {
				t.Fatalf("unexpected content type: %s", w.Header().Get("Content-Type"))
			}
			if w.Header().Get("Content-Security-Policy") == "" {
				t.Fatal("missing content security policy")
			}
		})
	}
}

func TestHandlerPreservesAPIRoutes(t *testing.T) {
	mux := http.NewServeMux()
	mux.Handle("/", Handler())
	mux.HandleFunc("/rooms/list", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"rooms":[]}`))
	})
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/rooms/list", nil))
	if w.Header().Get("Content-Type") != "application/json" || w.Body.String() != `{"rooms":[]}` {
		t.Fatal("frontend intercepted API route")
	}
}
