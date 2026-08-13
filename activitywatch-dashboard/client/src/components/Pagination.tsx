import { paginationMeta } from "../lib/pagination";

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  if (total <= pageSize) return null;

  const { lastPage, safePage, firstRow, lastRow } = paginationMeta(total, page, pageSize);

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--color-muted)]">
      <span>
        Showing {firstRow}–{lastRow} of {total}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn-ghost !px-3 !py-1 text-xs"
          disabled={safePage <= 1}
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
        >
          Previous
        </button>
        <span>
          Page {safePage} of {lastPage}
        </span>
        <button
          type="button"
          className="btn-ghost !px-3 !py-1 text-xs"
          disabled={safePage >= lastPage}
          onClick={() => onPageChange(safePage + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
