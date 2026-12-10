'use client';

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  if (total <= pageSize) return total > 0 ? <p className="muted small pager-note">{total} in total</p> : null;
  const first = (page - 1) * pageSize + 1; const last = Math.min(total, page * pageSize);
  return (
    <nav className="pager" aria-label="Pages">
      <button className="button small" type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span className="muted small">{first}–{last} of {total}</span>
      <button className="button small" type="button" disabled={last >= total} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}
