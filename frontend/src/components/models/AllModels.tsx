import { useEffect, useState } from 'react';
import { getJSON } from '../../lib/api';
import type { AllModels as AllModelsData } from '../../lib/models';
import StatTiles from './StatTiles';
import Lifter, { colorVars } from './Lifter';
import { NetWinsChart, UnitsChart } from './BankrollChart';
import { pct, pts, tone } from '../../lib/models';
import { useAuth } from '../../lib/auth';
import FitLine from '../FitLine';
import { ALL_MODELS_2026, COMMUNITY_2026 } from '../../lib/lastSeason';

const MEDALS = ['gold', 'silver', 'bronze'];

/** A full-width summary card: title, the six stat tiles in a row, units won by day. */
const SummaryCard = ({ title, stats, series }: {
  title: string; stats: AllModelsData['all']; series: AllModelsData['all_series'];
}) => (
  <li className="am-card am-total">
    <div className="am-head">
      <span className="am-name">{title}</span>
      <span className="am-owner">weightroom.io</span>
    </div>
    <div className="am-total-body">
      <StatTiles s={stats} />
      <UnitsChart series={series} height={170} xCount={5} />
    </div>
  </li>
);

/** Community Picks: record, win %, CLV, beat close (2 x 2) beside wins minus losses by day. */
const CommunityCard = ({ stats: s, series }: { stats: AllModelsData['community']; series: AllModelsData['community_series'] }) => (
  <li className="am-card am-total">
    <div className="am-head">
      <span className="am-name">Community Picks</span>
      <span className="am-owner">weightroom.io</span>
    </div>
    <div className="am-total-body">
      <dl className="mp-tiles am-tiles am-tiles-2">
        <div><dt>Record</dt><dd>{s.wins}-{s.losses}{s.pushes ? `-${s.pushes}` : ''}</dd></div>
        <div><dt>Win %</dt><dd>{pct(s.wins + s.losses ? s.wins / (s.wins + s.losses) : null)}</dd></div>
        <div><dt>CLV</dt><dd className={tone(s.clv_pts)}>{s.clv_pts === null ? '–' : pts(s.clv_pts, 2)}</dd></div>
        <div><dt>Beat close</dt><dd>{pct(s.beat_close, 0)}</dd></div>
      </dl>
      <NetWinsChart series={series} height={170} xCount={5} />
    </div>
  </li>
);

/** Last season's totals, final: fixed numbers (that season's models are gone), kept at the bottom for the record
 *  and styled as archive pages: the name over the tiles, beside
 *  units won by day. Totals stop at March 10, before the conference tournaments (the owner's cutoff). */
const PAST = [
  { title: '2025-2026 All Models', record: '4448-3479', pct: '56.1%', roi: '8.7%', bet: '15379.50', won: '+1339.22', series: ALL_MODELS_2026 },
  { title: '2025-2026 Community Picks', record: '199-148', pct: '57.3%', roi: '9.0%', bet: '347.00', won: '+31.12', series: COMMUNITY_2026 },
];

const LastSeason = () => PAST.map((c) => (
  <section key={c.title} className="am-card am-past" aria-label={`${c.title}, final record`}>
    <div className="am-total-body">
      <div className="am-past-stats">
        <div className="am-head">
          <span className="am-name">{c.title}</span>
          <span className="am-owner">weightroom.io</span>
        </div>
        <dl className="mp-tiles am-tiles am-tiles-2">
          <div><dt>Record</dt><dd>{c.record} <span className="am-sub">{c.pct}</span></dd></div>
          <div><dt>ROI</dt><dd>{c.roi}</dd></div>
          <div><dt>Units bet</dt><dd>{c.bet}</dd></div>
          <div><dt>Units won</dt><dd>{c.won}</dd></div>
        </dl>
      </div>
      <UnitsChart series={c.series} height={170} xCount={5} ink="var(--past)" />
    </div>
  </section>
));

const HistoricalHeading = () => <h3 className="cp-section-h am-hist-h">Historical Stats</h3>;

/**
 * Every active model's season so far, as cards (best ROI first, the top three in gold / silver / bronze),
 * then Historical Stats: this season's two full-width summaries, All Models (every pick of every model) and
 * Community Picks (record and wins minus losses), and last season's two archive cards. Public: names, owners and records only. A signed-in user's own cards open their model page.
 */
const AllModels = ({ onOpen }: { onOpen: (id: number) => void }) => {
  const [data, setData] = useState<AllModelsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();

  // refetch when the user logs in or out: `mine` (which cards open) depends on the session
  useEffect(() => {
    const ctl = new AbortController();
    getJSON<AllModelsData>('/models/all', ctl.signal)
      .then(setData)
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, [user?.id]);

  if (error) return <div className="am"><p className="lp-empty">Couldn't load the models. Try refreshing.</p><HistoricalHeading /><LastSeason /></div>;
  if (!data) return <p className="lp-empty">Loading models…</p>;

  return (
    <div className="am">
      <ul className="am-grid">
        {data.models.map((m, i) => {
          const medal = m.stats.roi !== null && i < MEDALS.length ? MEDALS[i] : null;
          const body = (
            <>
              <Lifter colors={m.colors} size={50} offset={m.id * 337} className="am-lifter" />
              <div className="am-head">
                <FitLine max={22} min={13} box="am-name-box" line="am-name">{m.name}</FitLine>
                <span className="am-owner">{m.mine ? <span className="am-yours" title="Your model">{m.owner}</span> : m.owner}</span>
              </div>
              <StatTiles s={m.stats} />
            </>
          );
          return (
            <li key={m.id} className={`am-card mc-themed ${m.mine ? 'am-mine' : ''} ${medal ? `am-medal am-${medal}` : ''}`}
              style={colorVars(m.colors)} title={medal ? `#${i + 1} by ROI` : undefined}>
              {/* a div, not a <button>: Safari shrinks flex content inside buttons to fit, leaving the tiles narrow */}
              {m.mine ? (
                <div className="am-open" role="button" tabIndex={0} aria-label={`Open ${m.name}`} onClick={() => onOpen(m.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(m.id); } }}>
                  {body}
                </div>
              ) : body}
            </li>
          );
        })}
      </ul>
      {data.models.length === 0 && <p className="lp-empty">No models yet.</p>}
      <HistoricalHeading />
      <ul className="am-grid am-totals">
        <SummaryCard title="All Models" stats={data.all} series={data.all_series} />
        <CommunityCard stats={data.community} series={data.community_series} />
      </ul>
      <LastSeason />
    </div>
  );
};

export default AllModels;
