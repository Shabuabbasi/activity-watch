import { useState } from "react";
import { api, download } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useAuth } from "../lib/auth";
import type { AdminUserRow, Period } from "../lib/types";
import { PageHeader, SectionCard, Spinner, ErrorBanner, EmptyState } from "../components/ui";
import { RangePicker } from "../components/RangePicker";

type Scope = "employee" | "company";

interface ReportPreview {
  scope: string;
  summary?: Record<string, string | number>;
  rows: Array<Record<string, string | number>>;
}

export function Reports() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [period, setPeriod] = useState<Period>("week");
  const [scope, setScope] = useState<Scope>("employee");
  const [userId, setUserId] = useState<string>("");

  const employees = useApi<AdminUserRow[]>(
    () => (isAdmin ? api.get<AdminUserRow[]>("/api/admin/users") : Promise.resolve([])),
    [isAdmin]
  );

  const effectiveUserId = isAdmin ? userId : user?.id;
  const query = {
    scope,
    period,
    format: "json",
    userId: scope === "employee" ? effectiveUserId : undefined,
  };

  const { data, loading, error } = useApi<ReportPreview>(
    () => api.get<ReportPreview>("/api/reports", query),
    [scope, period, effectiveUserId]
  );

  function exportAs(format: "csv" | "xlsx" | "pdf") {
    download("/api/reports", { ...query, format });
  }

  const headers = data?.rows?.length ? Object.keys(data.rows[0]).filter((k) => !k.toLowerCase().endsWith("seconds")) : [];

  return (
    <div>
      <PageHeader title="Reports" subtitle="Generate and export activity reports">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        {isAdmin && (
          <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-1">
            {(["employee", "company"] as Scope[]).map((s) => (
              <button
                key={s}
                onClick={() => setScope(s)}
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
          <button className="btn-ghost" onClick={() => exportAs("csv")}>CSV</button>
          <button className="btn-ghost" onClick={() => exportAs("xlsx")}>Excel</button>
          <button className="btn-primary" onClick={() => exportAs("pdf")}>PDF</button>
        </div>
      </div>

      <ErrorBanner message={error} />

      {isAdmin && scope === "employee" && !effectiveUserId ? (
        <SectionCard title="Report preview">
          <EmptyState>Select an employee to preview their report.</EmptyState>
        </SectionCard>
      ) : loading && !data ? (
        <Spinner />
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
          {!data?.rows?.length ? (
            <EmptyState>No data for the selected range.</EmptyState>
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
                  {data.rows.map((row, i) => (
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
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
