import { useEffect, useState } from 'react';
import { getJSON } from '../../lib/api';
import HelpTip from '../games/HelpTip';
import type { CommunityDay } from '../../lib/models';
import { noPicks, signedPct, tone } from '../../lib/models';
import PickRow from './PickRow';

const SupportRow = ({ label, n, of, tier }: { label: string; n: number; of: number; tier: number }) => (
  <li className={`cp-tier t${tier}`}>
    <span className="cp-tier-label">{label}</span>
    <span className="cp-bar" aria-hidden><span style={{ width: `${of ? Math.round((n / of) * 100) : 0}%` }} /></span>
    <span className="cp-tier-n"><b>{n}</b> of {of}</span>
  </li>
);

/**
 * Community Picks: one day's community picks (sides with +EV at the all-model average chance), best first.
 * No model names (picks are private to their owners). The day is the Models panel's; `onLoaded` reports
 * what came back (null: it failed), for its date picker and My Models.
 */
const CommunityPicks = ({ day, onLoaded }: { day: string; onLoaded: (d: CommunityDay | null) => void }) => {
  const [data, setData] = useState<CommunityDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setData(null);
    setError(null);
    setOpenKey(null);
    getJSON<CommunityDay>(`/community-picks/${day}`, ctl.signal)
      .then((d) => { setData(d); onLoaded(d); })
      .catch((e) => { if (e.name !== 'AbortError') { setError(String(e.message || e)); onLoaded(null); } });
    return () => ctl.abort();
  }, [day]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section>
      <h3 className="cp-section-h">Community Picks
        <HelpTip label="Community picks">
          <p>Models make their picks in the morning at the consensus line (the number most books are on).</p>
          <p>Only <b>community picks</b> are listed: sides with positive EV at the average chance over every model that
            priced the game (the ones that passed included), however many models took it. Open a pick to see how many models bet it, how many see +EV at the price,
            and how many lean that way at all.</p>
        </HelpTip>
      </h3>
      {error && <p className="lp-empty">Couldn't load picks. Try refreshing.</p>}
      {!error && !data && <p className="lp-empty">Loading picks…</p>}
      {data && data.picks.length === 0 && (
        <div className="lp-empty">
          <p>{noPicks(data.state, day, data.today, data.n_models > 0)}</p>
        </div>
      )}
      {data && data.picks.length > 0 && (
        <ul className="pk-list">
          {data.picks.map((p) => (
            <PickRow key={p.key} p={p} ev={p.consensus_ev} open={openKey === p.key}
              onToggle={() => setOpenKey(openKey === p.key ? null : p.key)}>
              <p className="cp-ev">EV: <b className={tone(p.consensus_ev)}>{signedPct(p.consensus_ev)}</b></p>
              <p className="cp-support">Support among Community Models:</p>
              <ul className="cp-tiers">
                <SupportRow label="Lean" n={p.n_lean} of={p.n_priced} tier={3} />
                <SupportRow label="+EV" n={p.n_ev} of={p.n_priced} tier={2} />
                <SupportRow label="Bet" n={p.n_models} of={p.n_priced} tier={1} />
              </ul>
            </PickRow>
          ))}
        </ul>
      )}
    </section>
  );
};

export default CommunityPicks;
