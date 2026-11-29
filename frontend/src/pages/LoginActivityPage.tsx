import { useCallback, useEffect, useState } from "react";
import { Activity, Download, RefreshCw } from "lucide-react";
import { activityAPI } from "../lib/api";

interface ActivityEvent {
  created_at: string;
  nim: string;
  email: string;
  event_type: string;
  status: string;
  ip_address: string;
  user_agent: string;
}

export default function LoginActivityPage() {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await activityAPI.list(200, 0);
      setEvents(res.data.events || []);
      setTotal(res.data.total || 0);
    } catch {
      setError("Unable to load login activity.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const exportXlsx = async () => {
    setExporting(true);
    try {
      const res = await activityAPI.exportXlsx();
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "data_backup_mahasiswa.xlsx";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setError("Unable to export the activity file.");
    } finally {
      setExporting(false);
    }
  };

  const visible = filter === "all" ? events : events.filter((e) => e.status === filter);

  return (
    <div className="max-w-6xl mx-auto px-4 md:px-8 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl font-bold text-text flex items-center gap-2">
            <Activity className="w-6 h-6 text-primary" /> Login Activity
          </h1>
          <p className="text-text-muted text-sm mt-1">
            OTP requests, successful sign-ins and failures. Records older than 90 days are removed automatically.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          <button
            onClick={exportXlsx}
            disabled={exporting}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm text-white disabled:opacity-50"
          >
            <Download className="w-4 h-4" /> {exporting ? "Exporting…" : "Export XLSX"}
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-6 rounded-lg border border-danger/20 bg-danger-subtle p-3 text-sm text-danger">{error}</div>
      )}

      <div className="mb-4 flex items-center gap-2 text-sm">
        <label htmlFor="status-filter" className="text-text-muted">Status:</label>
        <select
          id="status-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="rounded-lg border border-border bg-surface-alt px-3 py-2 text-text"
        >
          <option value="all">All ({total})</option>
          <option value="success">Success</option>
          <option value="failed">Failed</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="min-w-full text-sm">
          <thead className="bg-surface-alt text-text-muted">
            <tr>
              <th className="px-4 py-3 text-left">Time (UTC)</th>
              <th className="px-4 py-3 text-left">NIM</th>
              <th className="px-4 py-3 text-left">Email</th>
              <th className="px-4 py-3 text-left">Event</th>
              <th className="px-4 py-3 text-left">Status</th>
              <th className="px-4 py-3 text-left">IP</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-text-muted">No activity recorded yet.</td></tr>
            ) : visible.map((e, i) => (
              <tr key={`${e.created_at}-${i}`} className="border-t border-border/60">
                <td className="px-4 py-3 whitespace-nowrap">{new Date(e.created_at).toISOString().replace("T", " ").slice(0, 19)}</td>
                <td className="px-4 py-3">{e.nim || "—"}</td>
                <td className="px-4 py-3">{e.email || "—"}</td>
                <td className="px-4 py-3">{e.event_type}</td>
                <td className="px-4 py-3">
                  <span className={`rounded px-2 py-1 text-xs ${e.status === "success" ? "bg-green-500/10 text-green-500" : "bg-red-500/10 text-red-400"}`}>
                    {e.status}
                  </span>
                </td>
                <td className="px-4 py-3">{e.ip_address || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
