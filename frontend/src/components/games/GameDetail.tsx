import { useEffect, useState } from 'react';
import type { Pregame, GameSummary } from '../../lib/api';
import { getJSON } from '../../lib/api';
import { VsLineChart, MovementChart } from './charts';
import { CompareTable } from './StatTables';
import { markets } from './markets';

const Section = ({ children }: { children: React.ReactNode }) => <section className="gd-section">{children}</section>;

/** "Milwaukee vs. spread" above each team's chart. */
const ChartHead = ({ title }: { title: string }) => <h3 className="gd-chart-head">{title}</h3>;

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

  if (error) return <div className="gd gd-msg">Couldn't load this game. Try refreshing.</div>;
  if (!data) return <div className="gd gd-msg">Loading game analysis…</div>;

  const g = data.game;
  const away = g.away.name, home = g.home.name;
  // phones hide the line in the open title, so the comparison header carries it: the spread by the team it's on
  // (the favourite; once final, the side that covered; a pick'em: home), the total by the other
  const mk = markets(game);
  const spSide = mk.side ?? 'home';
  const sp = mk.spread ? { text: `(${mk.spread})`, hit: mk.spreadHit } : null;
  const tot = mk.total ? { text: `(${mk.total})`, hit: mk.totalHit } : null;
  const lines = spSide === 'home' ? { away: tot, home: sp } : { away: sp, home: tot };

  return (
    <div className="gd">
      <div className="gd-main">
      <Section>
        <CompareTable stats={data.kenpom.stats} away={data.teams.away.records} home={data.teams.home.records}
          awayName={away} homeName={home} awayLine={lines.away} homeLine={lines.home} />
      </Section>

      <div className="gd-charts">
        {(['spread', 'total'] as const).map(m => (
          <Section key={m}>
            <div className="gd-two">
              {(['away', 'home'] as const).map(side => {
                const name = side === 'away' ? away : home;
                return (
                  <div key={side}>
                    <ChartHead title={`${name} vs. ${m === 'spread' ? 'spread' : 'O/U'}`} />
                    <VsLineChart entries={data.teams[side].recent} market={m} />
                  </div>
                );
              })}
            </div>
          </Section>
        ))}
      </div>
      </div>

      <Section>
        <MovementChart points={data.movement} homeName={home}
          endAt={Math.min(Date.now(), Date.parse(g.commence_time))} />
      </Section>
    </div>
  );
};

export default GameDetail;
