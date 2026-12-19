import { useEffect, useMemo, useRef, useState } from 'react';
import { getJSON, sendJSON } from '../../lib/api';
import { formatDayShort } from '../../lib/time';
import HelpTip from '../games/HelpTip';
import type { BaseKey, BetTypes, Meta, ModelSummary, Preview, RiskKey, Settings } from '../../lib/models';
import { pct, pts, record, signedPct, tone, units } from '../../lib/models';

const SLIDER_HELP: Record<string, string> = {
  offense: 'Adjusted offensive efficiency and effective FG%.',
  defense: 'Adjusted defensive efficiency.',
  pace: 'Tempo. Has no side in a spread; above 5 pushes totals up when both teams play fast.',
  threes: '3-point shooting and 3-point defense (how often each team takes threes stays in the model, untilted).',
  freethrows: 'Getting to the line, making free throws, keeping opponents off the line.',
  perimeter: "Opponents' effective FG%, steals and other forced turnovers.",
  interior: 'Shot blocking.',
  rebounding: 'Offensive and defensive rebounding.',
  playmaking: 'Assist rate and taking care of the ball.',
  intangibles: 'Height, experience, roster continuity (bench minutes stay in the model, untilted).',
};

const Curve = ({ data }: { data: Preview['curve'] }) => {
  if (data.length < 2) return null;
  const w = 320, h = 90, ys = data.map(d => d.units);
  const lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), span = hi - lo || 1;
  const x = (i: number) => (i / (data.length - 1)) * w;
  const y = (v: number) => h - ((v - lo) / span) * h;
  return (
    <svg className="mp-curve" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img"
      aria-label={`Units over time, ending at ${units(ys[ys.length - 1])}`}>
      <line x1={0} x2={w} y1={y(0)} y2={y(0)} className="mp-curve-zero" />
      <polyline points={data.map((d, i) => `${x(i)},${y(d.units)}`).join(' ')} className="mp-curve-line" />
    </svg>
  );
};

/** Build a model: name, base, sliders, market trust, bet types, risk, with a live backtest on this season. */
const ModelBuilder = ({ onCreated, onCancel }: { onCreated: (m: ModelSummary) => void; onCancel: () => void }) => {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [base, setBase] = useState<BaseKey>('hybrid');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const rollNames = () => getJSON<{ names: string[] }>('/models/names').then(r => {
    setNames(r.names);
    setName(r.names[0] || '');
  }).catch(() => {});

  useEffect(() => {
    getJSON<Meta>('/models/meta').then(m => { setMeta(m); setSettings(m.defaults); }).catch(e => setError(String(e.message || e)));
    rollNames();
  }, []);

  // live backtest, debounced
  useEffect(() => {
    if (!settings) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      sendJSON<Preview>('POST', '/models/preview', { base, settings }).then(setPreview).catch(() => setPreview(null));
    }, 300);
    return () => window.clearTimeout(timer.current);
  }, [base, settings]);

  const risk = useMemo(() => meta?.risk.find(r => r.key === settings?.risk), [meta, settings]);
  if (error && !meta) return <p className="lp-empty">Couldn't load the builder ({error}).</p>;
  if (!meta || !settings) return <p className="lp-empty">Loading…</p>;

  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
  const setSlider = (k: string, v: number) => set({ sliders: { ...settings.sliders, [k]: v } });
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onCreated(await sendJSON<ModelSummary>('POST', '/models', { name, base, settings }));
    } catch (e) {
      setError(String((e as Error).message || e));
      setBusy(false);
    }
  };

  return (
    <div className="mp-builder">
      <div className="mp-build-main">
        <section className="mp-step">
          <h4 className="mp-h">Name</h4>
          <div className="mp-names">
            {names.map(n => (
              <button key={n} className={`sp-pill ${name === n ? 'on' : ''}`} onClick={() => setName(n)} aria-pressed={name === n}>{n}</button>
            ))}
            <button className="sp-pill" onClick={rollNames}>More names</button>
          </div>
        </section>

        <section className="mp-step">
          <h4 className="mp-h">Base model
            <HelpTip label="Base model">
              <p>What the model learns from. Last season's games use the KenPom numbers as they stood the morning of each game.
                The 2011–18 seasons are a much bigger sample but use end-of-season numbers, so they get a smaller share.</p>
            </HelpTip>
          </h4>
          <div className="mp-choices">
            {meta.bases.map(b => (
              <button key={b.key} className={`mp-choice ${base === b.key ? 'on' : ''}`} onClick={() => setBase(b.key)} aria-pressed={base === b.key}>
                <b>{b.label}</b><span>{b.blurb}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="mp-step">
          <h4 className="mp-h">What your model believes in
            <HelpTip label="Sliders">
              <p>5 is neutral: the model as trained. Above 5 leans every prediction toward the team that is better in that category;
                below 5 leans away from it. At 10, a one-standard-deviation edge in a category is worth about a point (more for offense and defense).</p>
            </HelpTip>
          </h4>
          <ul className="mp-sliders">
            {meta.categories.map(c => (
              <li key={c.key}>
                <label htmlFor={`sl-${c.key}`}>{c.label}<span className="mp-dim">{SLIDER_HELP[c.key]}</span></label>
                <input id={`sl-${c.key}`} type="range" min={0} max={10} step={1} value={settings.sliders[c.key]}
                  onChange={(e) => setSlider(c.key, Number(e.target.value))} />
                <output>{settings.sliders[c.key]}</output>
              </li>
            ))}
            <li className="mp-trust">
              <label htmlFor="sl-trust">Confidence vs the market
                <span className="mp-dim">How far the model's opinion moves its chance away from the line's. 5 = calibrated on past seasons; lower trusts the market more.</span></label>
              <input id="sl-trust" type="range" min={0} max={10} step={1} value={settings.trust}
                onChange={(e) => set({ trust: Number(e.target.value) })} />
              <output>{settings.trust}</output>
            </li>
          </ul>
        </section>

        <section className="mp-step">
          <h4 className="mp-h">Bets</h4>
          <div className="sp-seg mp-seg" role="group" aria-label="Bet types">
            {(['both', 'spreads', 'totals'] as BetTypes[]).map(b => (
              <button key={b} className={settings.bet_types === b ? 'on' : ''} aria-pressed={settings.bet_types === b}
                onClick={() => set({ bet_types: b })}>{b === 'both' ? 'Spreads + totals' : b === 'spreads' ? 'Spreads' : 'Totals'}</button>
            ))}
          </div>
          {settings.bet_types !== 'spreads' && <p className="mp-dim mp-note">So far the models show no edge on totals, so totals picks are rare.</p>}
          <div className="mp-choices">
            {meta.risk.map(r => (
              <button key={r.key} className={`mp-choice ${settings.risk === r.key ? 'on' : ''}`} aria-pressed={settings.risk === r.key}
                onClick={() => set({ risk: r.key as RiskKey })}>
                <b>{r.label}</b>
                <span>Up to {r.max_picks} picks a day, EV of at least {pct(r.min_ev, 0)}, stakes at {r.kelly === 0.125 ? '⅛' : r.kelly === 0.25 ? '¼' : '½'} Kelly</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <aside className="mp-preview" aria-live="polite">
        <h4 className="mp-h">This season so far
          <HelpTip label="Backtest">
            <p>How these settings would have done from {formatDayShort(meta.picks_from)}, picking each morning at the consensus line.
              An estimate: your saved model trains on its own random 80% of the games, which moves predictions a few tenths of a point.</p>
          </HelpTip>
        </h4>
        {!preview ? <p className="mp-dim">Working…</p> : (
          <>
            <dl className="mp-tiles mp-tiles-sm">
              <div><dt>Record</dt><dd>{record(preview)}</dd></div>
              <div><dt>Units</dt><dd className={tone(preview.units)}>{units(preview.units)}</dd></div>
              <div><dt>ROI</dt><dd className={tone(preview.roi)}>{pct(preview.roi)}</dd></div>
              <div><dt>CLV</dt><dd className={tone(preview.clv_pts)}>{preview.clv_pts === null ? '–' : `${pts(preview.clv_pts, 2)}`}</dd></div>
              <div><dt>Picks / day</dt><dd>{preview.picks_per_day.toFixed(1)}</dd></div>
              <div><dt>Avg EV</dt><dd>{signedPct(preview.avg_ev)}</dd></div>
            </dl>
            <Curve data={preview.curve} />
            <p className="mp-dim mp-note">{preview.picks} picks over {preview.days} days; beat the closing line {pct(preview.beat_close, 0)} of the time.</p>
          </>
        )}
        {risk && <p className="mp-dim mp-note">{risk.label}: stakes are capped at {meta.max_stake} units of a {meta.bankroll}-unit bankroll.</p>}
        {error && <p className="mp-error">{error}</p>}
        <div className="mp-build-row">
          <button className="mp-switch" onClick={save} disabled={busy || name.trim().length < 2}>{busy ? 'Building…' : `Build ${name || 'model'}`}</button>
          <button className="sp-pill" onClick={onCancel}>Cancel</button>
        </div>
        <p className="mp-dim mp-note">Settings are fixed once built, so its record stays honest. Building fills in the picks it would have made since {formatDayShort(meta.picks_from)}.</p>
      </aside>
    </div>
  );
};

export default ModelBuilder;
