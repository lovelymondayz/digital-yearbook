package handler

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lovelymondayz/digital-yearbook/backend/internal/model"
	"github.com/lovelymondayz/digital-yearbook/backend/pkg/response"
	"github.com/xuri/excelize/v2"
)

type ActivityHandler struct {
	db *pgxpool.Pool
}

func NewActivityHandler(db *pgxpool.Pool) *ActivityHandler {
	return &ActivityHandler{db: db}
}

type activityRow struct {
	CreatedAt time.Time `json:"created_at"`
	NIM       string    `json:"nim"`
	Email     string    `json:"email"`
	EventType string    `json:"event_type"`
	Status    string    `json:"status"`
	IP        string    `json:"ip_address"`
	UserAgent string    `json:"user_agent"`
}

func (h *ActivityHandler) list(ctx context.Context, limit, offset int) ([]activityRow, error) {
	rows, err := h.db.Query(ctx, `
		SELECT created_at, COALESCE(nim,''), COALESCE(email,''), event_type, status,
		       COALESCE(ip_address::text,''), COALESCE(user_agent,'')
		FROM login_events ORDER BY created_at DESC LIMIT $1 OFFSET $2
	`, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]activityRow, 0)
	for rows.Next() {
		var r activityRow
		if err := rows.Scan(&r.CreatedAt, &r.NIM, &r.Email, &r.EventType, &r.Status, &r.IP, &r.UserAgent); err != nil {
			return nil, err
		}
		result = append(result, r)
	}
	return result, rows.Err()
}

func (h *ActivityHandler) List(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}
	rows, err := h.list(r.Context(), limit, offset)
	if err != nil {
		response.Error(w, model.NewInternalError())
		return
	}
	var total int
	_ = h.db.QueryRow(r.Context(), `SELECT COUNT(*) FROM login_events`).Scan(&total)
	response.JSON(w, http.StatusOK, map[string]interface{}{
		"events": rows,
		"total":  total,
		"limit":  limit,
		"offset": offset,
	})
}

func (h *ActivityHandler) Export(w http.ResponseWriter, r *http.Request) {
	rows, err := h.list(r.Context(), 5000, 0)
	if err != nil {
		response.Error(w, model.NewInternalError())
		return
	}
	f := excelize.NewFile()
	defer f.Close()
	sheet := "Login Activity"
	f.SetSheetName("Sheet1", sheet)
	headers := []string{"Timestamp (UTC)", "NIM", "Email", "Event", "Status", "IP Address", "User Agent"}
	for i, v := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(sheet, cell, v)
	}
	for rowIdx, row := range rows {
		values := []interface{}{
			row.CreatedAt.UTC().Format("2006-01-02 15:04:05"),
			row.NIM, row.Email, row.EventType, row.Status, row.IP, row.UserAgent,
		}
		for i, v := range values {
			cell, _ := excelize.CoordinatesToCellName(i+1, rowIdx+2)
			_ = f.SetCellValue(sheet, cell, v)
		}
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", `attachment; filename="data_backup_mahasiswa.xlsx"`)
	if err := f.Write(w); err != nil {
		slog.Error("xlsx export failed", "error", err)
	}
}

// PruneLoginEvents deletes activity rows older than 90 days.
func PruneLoginEvents(ctx context.Context, db *pgxpool.Pool, logger *slog.Logger) {
	tag, err := db.Exec(ctx, `DELETE FROM login_events WHERE created_at < NOW() - INTERVAL '90 days'`)
	if err != nil {
		logger.Error("login event retention failed", "error", err)
		return
	}
	if n := tag.RowsAffected(); n > 0 {
		logger.Info("pruned old login events", "rows", n)
	}
}
