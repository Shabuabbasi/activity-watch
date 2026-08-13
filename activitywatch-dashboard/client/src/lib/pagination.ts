export const DEFAULT_PAGE_SIZE = 10;

export function paginationMeta(total: number, page: number, pageSize: number) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), lastPage);
  const firstRow = total ? (safePage - 1) * pageSize + 1 : 0;
  const lastRow = Math.min(safePage * pageSize, total);
  return { lastPage, safePage, firstRow, lastRow, total };
}

export function paginateSlice<T>(items: T[], page: number, pageSize: number): T[] {
  const { safePage } = paginationMeta(items.length, page, pageSize);
  const start = (safePage - 1) * pageSize;
  return items.slice(start, start + pageSize);
}
