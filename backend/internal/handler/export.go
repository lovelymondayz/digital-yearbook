package handler

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strconv"

	"github.com/go-pdf/fpdf"
	"github.com/lovelymondayz/digital-yearbook/backend/internal/model"
	"github.com/lovelymondayz/digital-yearbook/backend/pkg/response"
)

// ExportPDF builds a downloadable PDF of every page in a yearbook album.
func (h *FlipbookHandler) ExportPDF(w http.ResponseWriter, r *http.Request) {
	yearStr := r.PathValue("year")
	year, err := strconv.Atoi(yearStr)
	if err != nil || year < 2000 || year > 2100 {
		response.Error(w, model.NewValidationError("invalid year"))
		return
	}
	albumName := r.URL.Query().Get("album")
	if albumName == "" {
		albumName = fmt.Sprintf("Thamrin Graduate %d", year)
	}
	album, err := h.immichService.GetAlbumByName(r.Context(), albumName)
	if err != nil {
		response.Error(w, model.NewNotFoundError("album not found"))
		return
	}
	assets, err := h.immichService.GetAlbumAssets(r.Context(), album.ID)
	if err != nil || len(assets) == 0 {
		response.Error(w, model.NewNotFoundError("no pages in album"))
		return
	}
	sort.Slice(assets, func(i, j int) bool {
		return assets[i].OriginalFileName < assets[j].OriginalFileName
	})

	pdf := fpdf.New("P", "mm", "A4", "")
	pdf.SetAutoPageBreak(false, 0)
	pdf.SetMargins(0, 0, 0)

	client := h.immichService.HTTPClient()
	for _, asset := range assets {
		url := h.immichService.GetAssetURLForSize(asset.ID, "preview")
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, url, nil)
		if err != nil {
			continue
		}
		req.Header.Set("x-api-key", h.immichService.APIKey())
		resp, err := client.Do(req)
		if err != nil {
			continue
		}
		if resp.StatusCode != http.StatusOK {
			resp.Body.Close()
			continue
		}
		tmp, err := os.CreateTemp("", "yearbook-page-*.jpg")
		if err != nil {
			resp.Body.Close()
			continue
		}
		_, err = io.Copy(tmp, resp.Body)
		resp.Body.Close()
		tmp.Close()
		if err != nil {
			os.Remove(tmp.Name())
			continue
		}
		pdf.AddPage()
		pdf.ImageOptions(tmp.Name(), 0, 0, 210, 297, false, fpdf.ImageOptions{ImageType: "JPG"}, 0, "")
		os.Remove(tmp.Name())
	}

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		response.Error(w, model.NewInternalError())
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"yearbook-%d.pdf\"", year))
	w.Header().Set("Content-Length", strconv.Itoa(buf.Len()))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}
