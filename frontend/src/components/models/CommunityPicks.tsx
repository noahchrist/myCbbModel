import { useEffect, useState } from 'react';
import { fmtPrice, getJSON } from '../../lib/api';
import HelpTip from '../games/HelpTip';
import type { CommunityDay } from '../../lib/models';
import { signedPct, tone } from '../../lib/models';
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
 * No model names (picks are private to their owners). The day is the Models panel's; `onFirstDate` reports
 * the first day with picks, for its date picker.
 */
const CommunityPicks = ({ day, onFirstDate }: { day: string; onFirstDate: (d: string | null) => void }) => {
  const [data, setData] = useState<CommunityDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setData(null);
    setError(null);
    setOpenKey(null);
    getJSON<CommunityDay>(`/community-picks/${day}`, ctl.signal)
      .then((d) => { setData(d); onFirstDate(d.first_date); })
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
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
      {error && <p className="lp-empty">Couldn't load picks ({error}).</p>}
      {!error && !data && <p className="lp-empty">Loading picks…</p>}
      {data && data.picks.length === 0 && (
        <div className="lp-empty">
          <p>{day === data.today ? 'No picks today.' : 'No picks on this day.'}</p>
        </div>
      )}
      {data && data.picks.length > 0 && (
        <ul className="pk-list">
          {data.picks.map((p) => (
            <PickRow key={p.key} p={p} ev={p.consensus_ev} open={openKey === p.key}
              onToggle={() => setOpenKey(openKey === p.key ? null : p.key)}>
              <dl className="mp-nums pk-phone">
                <div><dt>Odds</dt><dd>{fmtPrice(p.price)}</dd></div>
                <div><dt>EV</dt><dd className={tone(p.consensus_ev)}>{signedPct(p.consensus_ev)}</dd></div>
              </dl>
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
