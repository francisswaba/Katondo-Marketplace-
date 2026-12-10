'use client';

import { useEffect, type ReactNode } from 'react';

/** A side panel on wide screens and a sheet on phones. Closes with Escape or the backdrop. */
export function Panel({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <aside className="panel" role="dialog" aria-label={title}>
        <div className="panel-head">
          <div><h2>{title}</h2>{subtitle && <p className="muted small">{subtitle}</p>}</div>
          <button className="button small" type="button" onClick={onClose}>Close</button>
        </div>
        <div className="panel-body">{children}</div>
      </aside>
    </>
  );
}
