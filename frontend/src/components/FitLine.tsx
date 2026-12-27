import { useLayoutEffect, useRef } from 'react';

/** One line of text that never wraps: its font shrinks (down to `min` px) until it fits its container. */
const FitLine = ({ max, min, children, box: boxClass = 'sp-fit', line: lineClass = 'sp-fit-line' }: {
  max: number; min: number; children: React.ReactNode;
  box?: string; line?: string;   // class names of the container (sets the width) and the line
}) => {
  const box = useRef<HTMLSpanElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const b = box.current, l = line.current;
    if (!b || !l) return;
    const fit = () => {
      l.style.fontSize = `${max}px`;
      const avail = b.clientWidth, need = l.offsetWidth;
      if (!(need > avail && avail > 0)) return;
      let size = Math.max(min, Math.floor((max * avail / need) * 10) / 10);
      l.style.fontSize = `${size}px`;
      // text doesn't always scale exactly with font size (letter spacing, rounding): step down until it fits
      while (l.offsetWidth > avail && size > min) { size = Math.max(min, size - 0.5); l.style.fontSize = `${size}px`; }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    // the web font is wider than the fallback: refit once it has loaded
    document.fonts?.ready.then(fit);
    document.fonts?.addEventListener('loadingdone', fit);
    return () => { ro.disconnect(); document.fonts?.removeEventListener('loadingdone', fit); };
  }, [max, min, children]);
  return <span ref={box} className={boxClass}><span ref={line} className={lineClass}>{children}</span></span>;
};

export default FitLine;
