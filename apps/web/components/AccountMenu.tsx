'use client';

import { useEffect, useId, useRef, useState } from 'react';

/** Header menu. It opens from its own button, closes on Escape or an outside click, and returns focus to the button. */
export default function AccountMenu({ support }: { support: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="menu" ref={root}>
      <button ref={button} type="button" className="menu-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((value) => !value)}>
        Account
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      <div id={id} className="menu-panel" data-open={open} hidden={!open}>
        <a href="/account">Account settings</a>
        <a href="/orders">Your orders</a>
        <a href="/sell/listings">Your listings</a>
        {support && <a href="/help">Help and complaints</a>}
      </div>
    </div>
  );
}
