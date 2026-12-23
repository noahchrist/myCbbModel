import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import '../../styles/models.css'; // .mp-popup (also used outside the Models panel, e.g. the auth notices)

/**
 * A small centred pop-up over the page (portalled to <body>: the landing cards are transformed, which would
 * trap a fixed overlay). `onClose` runs on a click outside the box or Escape; `dismissOnClick` also closes on
 * a click inside it (for plain notices).
 */
const Popup = ({ onClose, dismissOnClick, label, children }: {
  onClose: () => void; dismissOnClick?: boolean; label: string; children: React.ReactNode;
}) => {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  return createPortal(
    <div className="modal-overlay mp-popup-overlay" onClick={onClose}>
      <div className="mp-popup" role="dialog" aria-modal="true" aria-label={label}
        onClick={dismissOnClick ? onClose : (e) => e.stopPropagation()}>
        {children}
      </div>
    </div>,
    document.body,
  );
};

export default Popup;
