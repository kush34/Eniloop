'use client';

import { useState, type ReactNode } from 'react';
import { Table } from './ui';
import { Dropdown } from './dropdown';

const sizes = [10, 15, 25];

/** Splits `items` into pages. A new `resetKey` (a filter, say) goes back to page 1; a shrinking list falls back to its last page. */
export function usePagination<T>(items: T[], resetKey = '') {
  const [size, setSize] = useState(sizes[0]);
  const [page, setPage] = useState(1);
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) { setKey(resetKey); setPage(1); }
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(page, pages);
  return {
    items: items.slice((current - 1) * size, current * size),
    control: <Pagination total={items.length} page={current} pages={pages} size={size} onPage={setPage} onSize={next => { setSize(next); setPage(1); }}/>,
  };
}

function Pagination({ total, page, pages, size, onPage, onSize }: { total: number; page: number; pages: number; size: number; onPage: (page: number) => void; onSize: (size: number) => void }) {
  if (total <= sizes[0]) return null;
  return <nav className="ui-pagination" aria-label="Pagination">
    <label>Rows per page <Dropdown className="dropdown-compact" value={size} onChange={event => onSize(Number(event.target.value))}>{sizes.map(option => <option key={option} value={option}>{option}</option>)}</Dropdown></label>
    <span className="ui-pagination-range">{(page - 1) * size + 1}–{Math.min(page * size, total)} of {total}</span>
    <span className="ui-pagination-pages">
      <button type="button" className="ui-chip ui-chip-icon" aria-label="Previous page" disabled={page === 1} onClick={() => onPage(page - 1)}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>
      <span aria-live="polite">Page {page} of {pages}</span>
      <button type="button" className="ui-chip ui-chip-icon" aria-label="Next page" disabled={page === pages} onClick={() => onPage(page + 1)}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>
    </span>
  </nav>;
}

/** A table whose rows are rendered on the server and paged here. */
export function PagedTable({ label, head, rows }: { label: string; head: ReactNode; rows: ReactNode[] }) {
  const { items, control } = usePagination(rows);
  return <><Table label={label}>{head}<tbody>{items}</tbody></Table>{control}</>;
}
