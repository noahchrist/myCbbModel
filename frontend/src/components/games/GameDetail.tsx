import { useEffect, useState } from 'react';
import type { Pregame, GameSummary } from '../../lib/api';
import { getJSON, fmtSpread, fmtPrice } from '../../lib/api';
import { centralDay, formatDateTime } from '../../lib/time';
import { TotalsChart, AtsChart, MovementChart, KenpomTrendChart, C } from './charts';
import { KenpomTable, RecordsTable } from './StatTables';
import HelpTip from './HelpTip';

const Section = ({ title, note, children }: { title: string; note?: React.ReactNode; children: React.ReactNode }) => (
  <section className="gd-section">
    <h3>{title}{note && <HelpTip label={title}>{note}</HelpTip>}</h3>
    {children}
  </section>
);

const TeamHead = ({ name, side }: { name: string; side: 'away' | 'home' }) => (
  <h4 className="gd-team-head"><span className="swatch" style={{ background: C[side] }} />{name}
    <span className="muted"> {side === 'away' ? '(away)' : '(home)'}</span></h4>
);

const GameDetail = ({ game }: { game: GameSummary }) => {
  const [data, setData] = useState<Pregame | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setData(null);
    setError(null);
    getJSON<Pregame>(`/pregame/${game.game_id}`, ctl.signal)
      .then(setData)
      .catch(e => { if (e.name !== 'AbortError') setError(String(e.message || e)); });
    return () => ctl.abort();
  }, [game.game_id]);

  if (error) return <div className="gd gd-msg">Could not load this game ({error}).</div>;
  if (!data) return <div className="gd gd-msg">Loading game analysis…</div>;

  const g = data.game;
  const away = g.away.name, home = g.home.name;
  const day = centralDay(g.commence_time);
  const upcomingFor = (side: 'away' | 'home') => ({
    date: day,
    opponent: side === 'away' ? home : away,
    home: side === 'home',
  });
  const teamSpread = (side: 'away' | 'home') =>
    g.spread === null ? null : side === 'home' ? g.spread : -g.spread;

  return (
    <div className="gd">
      <Section title="Team comparison" note={<>
        <p>KenPom as of the morning of the game{data.kenpom.snapshot ? ` (${data.kenpom.snapshot})` : ''}. # = rank of {data.kenpom.n_teams};
          green = better than the league median, red = worse; ↓ = lower is better. Tempo is not shaded.</p>
        <p>Records count games with a betting line only (games against non-D1 teams are not included).
          Lines are the consensus closing line (the number most of our books closed on).</p>
      </>}>
        <div className="gd-two">
          <KenpomTable stats={data.kenpom.stats} awayName={away} homeName={home} />
          <RecordsTable away={data.teams.away.records} home={data.teams.home.records} awayName={away} homeName={home} />
        </div>
      </Section>

      <Section title="KenPom trends"
        note="Last 10 games. League percentile after each game (100 = best in D1; for defense, fewer points allowed ranks higher). Each team's own games, oldest to newest.">
        <div className="gd-two">
          <div>
            <h4 className="gd-team-head">Adjusted offensive efficiency</h4>
            <KenpomTrendChart stat="adjO" away={data.teams.away.recent} home={data.teams.home.recent} awayName={away} homeName={home} />
          </div>
          <div>
            <h4 className="gd-team-head">Adjusted defensive efficiency</h4>
            <KenpomTrendChart stat="adjD" away={data.teams.away.recent} home={data.teams.home.recent} awayName={away} homeName={home} />
          </div>
        </div>
      </Section>

      <Section title="Performance vs spread"
        note="Last 10 games. Dashed: the margin the spread expected (a 12-point favourite = +12). Solid: the actual margin. Above the dashed line = covered.">
        <div className="gd-two">
          {(['away', 'home'] as const).map(s => (
            <div key={s}>
              <TeamHead name={s === 'away' ? away : home} side={s} />
              <AtsChart entries={data.teams[s].recent} color={C[s]} upcoming={upcomingFor(s)} upcomingSpread={teamSpread(s)} />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Performance vs over/under"
        note="Last 10 games. Each column is one game: the filled part is the team's points, the rest is the opponent's. Dots joined by the line are the closing over/under; the open dot is this game's total.">
        <div className="gd-two">
          {(['away', 'home'] as const).map(s => (
            <div key={s}>
              <TeamHead name={s === 'away' ? away : home} side={s} />
              <TotalsChart entries={data.teams[s].recent} color={C[s]} upcoming={upcomingFor(s)} upcomingTotal={g.total} />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Line movement"
        note={`FanDuel, DraftKings and the mean of all ${data.books.length} books we track, from the first line we saw to tip. Times are Central.`}>
        <MovementChart points={data.movement} homeName={home} />
        {data.books.length > 0 && (
          <div className="table-wrap">
            <table className="books-table">
              <thead>
                <tr>
                  <th>Book</th>
                  <th>{home} spread<br /><span className="muted">open → {g.status === 'final' ? 'close' : 'now'}</span></th>
                  <th>Total<br /><span className="muted">open → {g.status === 'final' ? 'close' : 'now'}</span></th>
                  <th className="hide-sm">Updated</th>
                </tr>
              </thead>
              <tbody>
                {data.books.map(b => (
                  <tr key={b.book}>
                    <th scope="row">{b.name}</th>
                    <td>{fmtSpread(b.open_spread)} → <b>{fmtSpread(b.spread)}</b>
                      {b.home_spread_price != null && <span className="muted"> ({fmtPrice(b.home_spread_price)})</span>}</td>
                    <td>{b.open_total ?? '–'} → <b>{b.total ?? '–'}</b></td>
                    <td className="muted hide-sm">{formatDateTime(b.updated)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>




    </div>
  );
};

export default GameDetail;
