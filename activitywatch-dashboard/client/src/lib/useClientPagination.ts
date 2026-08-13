import { useEffect, useState } from "react";
import { DEFAULT_PAGE_SIZE, paginateSlice, paginationMeta } from "./pagination";

export function useClientPagination<T>(
  items: T[],
  pageSize: number = DEFAULT_PAGE_SIZE,
  resetKey?: string | number
) {
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [resetKey, items.length]);

  const meta = paginationMeta(items.length, page, pageSize);
  const pagedItems = paginateSlice(items, page, pageSize);

  return {
    page: meta.safePage,
    setPage,
    pagedItems,
    total: meta.total,
    pageSize,
  };
}
