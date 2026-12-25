import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

const isLayer = (state: unknown) => !!(state as { layer?: boolean } | null)?.layer;

/**
 * The landing is one page, so the browser's Back only closes what is open on it (`open`, `close`: a game, the
 * model builder); with nothing open it leaves the site. While something is open the page keeps one extra history
 * entry on top ("layer"): Back takes it off, and closing any other way takes it off here. Nothing else adds
 * entries; `search` (the day, filter and open game, for links and refreshes) is written over the current one.
 */
export const useBackToClose = (open: boolean, close: () => void, search: string) => {
  const navigate = useNavigate();
  const { state, search: shown, key } = useLocation();
  const layered = isLayer(state);
  const was = useRef(layered);
  const moving = useRef<'on' | 'off' | null>(null); // our own step, not finished yet

  // Going back must not move the page (each entry remembers a scroll position).
  useEffect(() => {
    const prev = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => { window.history.scrollRestoration = prev; };
  }, []);

  useEffect(() => {
    const had = was.current;
    was.current = layered;
    if (moving.current) {
      if (layered !== (moving.current === 'on')) return;
      moving.current = null;
    } else if (had && !layered && open) {
      close();   // the user went back
      return;
    }
    if (open && !layered) {
      moving.current = 'on';
      navigate({ search }, { state: { layer: true } });
    } else if (!open && layered) {
      moving.current = 'off';
      navigate(-1);
    } else if (shown !== search) {
      navigate({ search }, { replace: true, state: layered ? { layer: true } : null });
    }
  }, [open, layered, search, shown, key]); // eslint-disable-line react-hooks/exhaustive-deps
};
