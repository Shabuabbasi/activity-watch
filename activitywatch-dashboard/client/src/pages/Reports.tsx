import { useState } from "react";
import { api, download, ApiError } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useAuth } from "../lib/auth";
import { useClientPagination } from "../lib/useClientPagination";
import { DEFAULT_PAGE_SIZE } from "../lib/pagination";
import type { AdminUserRow, Period } from "../lib/types";
import { PageHeader, SectionCard, ErrorBanner, EmptyState, TableSkeleton, StatCardsSkeleton, Skeleton } from "../components/ui";
import { Pagination } from "../components/Pagination";
import { RangePicker } from "../components/RangePicker";
import { Icon } from "../components/icons";
import { DomainLink } from "../components/DomainLink";

type Scope = "employee" | "company";

interface ReportPreview {
  scope: string;
  summary?: Record<string, string | number>;
  rows: Array<Record<string, string | number>>;
  topWebsites?: Array<{ domain: string; time: string }>;
}

export function Reports() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [period, setPeriod] = useState<Period>("day");
  const [scope, setScope] = useState<Scope>("employee");
  const [userId, setUserId] = useState<string>("");

  const employees = useApi<AdminUserRow[]>(
    (signal) => (isAdmin ? api.get<AdminUserRow[]>("/api/admin/users", undefined, signal) : Promise.resolve([])),
    [isAdmin]
  );

  const effectiveUserId = isAdmin ? userId : user?.id;
  const query = {
    scope,
    period,
    format: "json",
    userId: scope === "employee" ? effectiveUserId : undefined,
  };

  const { data, loading, error, reload } = useApi<ReportPreview>(
    (signal) => api.get<ReportPreview>("/api/reports", query, signal),
    [scope, period, effectiveUserId]
  );

  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState<"csv" | "xlsx" | "pdf" | null>(null);

  async function exportAs(format: "csv" | "xlsx" | "pdf") {
    // A second click while a download is already in flight would otherwise
    // fire a duplicate request (and browsers ignore the resulting rejection).
    if (exporting) return;
    setExporting(format);
    setExportError("");
    try {
      await download("/api/reports", { ...query, format });
    } catch (err) {
      setExportError(err instanceof ApiError ? err.message : "Could not export report");
    } finally {
      setExporting(null);
    }
  }

  const headers = data?.rows?.length ? Object.keys(data.rows[0]).filter((k) => !k.toLowerCase().endsWith("seconds")) : [];
  const reportResetKey = `${scope}|${period}|${effectiveUserId || ""}`;
  const rowsPagination = useClientPagination(data?.rows || [], DEFAULT_PAGE_SIZE, reportResetKey);
  const websitesPagination = useClientPagination(data?.topWebsites || [], DEFAULT_PAGE_SIZE, reportResetKey);

  return (
    <div>
      <PageHeader title="Reports" subtitle="Generate and export activity reports">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        {isAdmin && (
          <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-1" role="group">
            {(["employee", "company"] as Scope[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                aria-pressed={scope === s}
                className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize transition ${
                  scope === s ? "bg-[var(--color-brand)] text-white" : "text-[var(--color-muted)]"
                }`}
              >
                {s === "company" ? "Company-wide" : "Per employee"}
              </button>
            ))}
          </div>
        )}

        {isAdmin && scope === "employee" && (
          <select className="input max-w-xs" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Select employee…</option>
            {(employees.data || []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} ({e.email})
              </option>
            ))}
          </select>
        )}

        <div className="ml-auto flex gap-2">
          <button className="btn-ghost disabled:opacity-60" onClick={() => exportAs("csv")} disabled={!!exporting}>
            <Icon name="report" className="h-4 w-4" />
            {exporting === "csv" ? "Exporting…" : "CSV"}
          </button>
          <button className="btn-ghost disabled:opacity-60" onClick={() => exportAs("xlsx")} disabled={!!exporting}>
            <Icon name="report" className="h-4 w-4" />
            {exporting === "xlsx" ? "Exporting…" : "Excel"}
          </button>
          <button className="btn-primary disabled:opacity-60" onClick={() => exportAs("pdf")} disabled={!!exporting}>
            <Icon name="report" className="h-4 w-4" />
            {exporting === "pdf" ? "Exporting…" : "PDF"}
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onRetry={reload} />
      <ErrorBanner message={exportError} />

      {isAdmin && scope === "employee" && !effectiveUserId ? (
        <SectionCard title="Report preview">
          <EmptyState>Select an employee to preview their report.</EmptyState>
        </SectionCard>
      ) : loading ? (
        <SectionCard title="Report preview">
          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-3">
                <Skeleton className="mb-2 h-3 w-20" />
                <Skeleton className="h-6 w-16" />
              </div>
            ))}
          </div>
          <TableSkeleton rows={6} cols={4} />
        </SectionCard>
      ) : (
        <SectionCard title="Report preview">
          {data?.summary && (
            <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Object.entries(data.summary).map(([key, value]) => (
                <div key={key} className="rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-3">
                  <p className="text-xs capitalize text-[var(--color-muted)]">{key.replace(/([A-Z])/g, " $1")}</p>
                  <p className="mt-1 text-lg font-semibold">{String(value)}</p>
                </div>
              ))}
            </div>
          )}
          {!data?.rows?.length && !data?.topWebsites?.length ? (
            <EmptyState>No data for the selected range.</EmptyState>
          ) : (
            <div className="flex flex-col gap-6">
              <div>
                {scope === "employee" && (
                  <h3 className="mb-2 text-sm font-semibold text-[var(--color-ink)]">Applications</h3>
                )}
                {!data?.rows?.length ? (
                  <EmptyState>No application activity for the selected range.</EmptyState>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-[var(--color-muted)]">
                          {headers.map((h) => (
                            <th key={h} className="pb-2 pr-4 font-medium capitalize">
                              {h.replace(/([A-Z])/g, " $1")}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-border)]">
                        {rowsPagination.pagedItems.map((row, i) => (
                          <tr key={i}>
                            {headers.map((h) => (
                              <td key={h} className="py-2 pr-4">
                                {String(row[h] ?? "")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <Pagination
                      page={rowsPagination.page}
                      pageSize={rowsPagination.pageSize}
                      total={rowsPagination.total}
                      onPageChange={rowsPagination.setPage}
                    />
                  </div>
                )}
              </div>

              {scope === "employee" && (
                <div>
                  <h3 className="mb-2 text-sm font-semibold text-[var(--color-ink)]">Websites</h3>
                  {!data?.topWebsites?.length ? (
                    <EmptyState>No website activity for the selected range.</EmptyState>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-[var(--color-muted)]">
                            <th className="pb-2 pr-4 font-medium">Website</th>
                            <th className="pb-2 pr-4 font-medium">Time</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--color-border)]">
                          {websitesPagination.pagedItems.map((w, i) => (
                            <tr key={i}>
                              <td className="py-2 pr-4">
                                <DomainLink domain={w.domain} />
                              </td>
                              <td className="py-2 pr-4">{w.time}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <Pagination
                        page={websitesPagination.page}
                        pageSize={websitesPagination.pageSize}
                        total={websitesPagination.total}
                        onPageChange={websitesPagination.setPage}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
