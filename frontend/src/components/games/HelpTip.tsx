import { useEffect, useId, useRef, useState } from 'react';

/** Off since 2026-12-22: the "?" buttons took up too much space. true brings them all back. */
const SHOW_HELP_TIPS: boolean = false;

type Props = { label: string; children: React.ReactNode };

const HelpTip = (props: Props) => (SHOW_HELP_TIPS ? <Tip {...props} /> : null);

/**
 * A small "?" next to a heading. With a mouse, hovering (or keyboard focus) shows the text; on touch,
 * tapping toggles it. A tap or click elsewhere, or Escape, closes it.
 */
const Tip = ({ label, children }: Props) => {
  const [open, setOpen] = useState(false);   // pinned open by a click / tap
  const [hover, setHover] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const shown = open || hover;
  return (
    <span
      ref={ref}
      className="help"
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHover(true); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(false); }}
    >
      <button
        type="button"
        className="help-btn"
        aria-label={`About ${label}`}
        aria-expanded={shown}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setHover(false); } }}
      >
        ?
      </button>
      <span id={id} role="tooltip" className="help-pop" hidden={!shown}>{children}</span>
    </span>
  );
};

export default HelpTip;
