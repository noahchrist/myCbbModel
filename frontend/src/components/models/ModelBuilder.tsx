import { useEffect, useState } from 'react';
import { getJSON, sendJSON } from '../../lib/api';
import { formatDayShort } from '../../lib/time';
import HelpTip from '../games/HelpTip';
import BuildIntro from './BuildIntro';
import type { BaseKey, Meta, ModelSummary, Preview, RiskKey, Settings } from '../../lib/models';
import { marketTrust, pct, pts, record, signedPct, tone, units } from '../../lib/models';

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

/** Build a model: name, training dataset, sliders, market trust, betting style, with a live backtest on this season.
 *  Opens with the BuildIntro pop-up; the longer explanations live in the HelpTips (hidden for now). */
const ModelBuilder = ({ onCreated, onCancel }: { onCreated: (m: ModelSummary) => void; onCancel: () => void }) => {
  const [intro, setIntro] = useState(true);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [base, setBase] = useState<BaseKey>('hybrid');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rollNames = () => getJSON<{ names: string[] }>('/models/names').then(r => {
    setNames(r.names);
    setName(r.names[0] || '');
  }).catch(() => {});

  useEffect(() => {
    getJSON<Meta>('/models/meta').then(m => { setMeta(m); setSettings(m.defaults); }).catch(e => setError(String(e.message || e)));
    rollNames();
  }, []);

  // live backtest, debounced; an answer that arrives after the settings changed again is dropped
  useEffect(() => {
    if (!settings) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      sendJSON<Preview>('POST', '/models/preview', { base, settings })
        .then((p) => { if (!stale) { setPreview(p); setPreviewFailed(false); } })
        .catch(() => { if (!stale) { setPreview(null); setPreviewFailed(true); } });
    }, 300);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [base, settings]);

  const introPopup = intro && <BuildIntro onStart={() => setIntro(false)} onCancel={onCancel} />;

  if (error && !meta) return <p className="lp-empty">Couldn't load the builder. Try refreshing.</p>;
  if (!meta || !settings) return <><p className="lp-empty">Loading…</p>{introPopup}</>;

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
    <>
    <div className="mp-builder">
      <h2 className="mp-title">Build Your Model</h2>
      <div className="mp-build-main">
        <section className="mp-step">
          <h4 className="mp-h">Name
            <button className="mp-shuffle" onClick={rollNames} aria-label="Shuffle names" title="Shuffle names">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
              </svg>
            </button>
          </h4>
          <div className="mp-names">
            {names.map(n => (
              <button key={n} className={`sp-pill ${name === n ? 'on' : ''}`} onClick={() => setName(n)} aria-pressed={name === n}>{n}</button>
            ))}
          </div>
        </section>

        <section className="mp-step">
          <h4 className="mp-h">Training Dataset
            <HelpTip label="Training dataset">
              <p>What the model learns from. Last season's games use the KenPom numbers as they stood the morning of each game.
                The 2011–18 seasons are a much bigger sample but mostly use end-of-season numbers, so Hybrid gives them a small share.
                Old School gives them half, but learns only the efficiency ratings from them, as they stood each game day.</p>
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
          <h4 className="mp-h">Performance Sliders
            <HelpTip label="Sliders">
              <p>5 is neutral: the model as trained. Above 5 leans every prediction toward the team that is better in that category;
                below 5 leans away from it. At 10, a one-standard-deviation edge in a category is worth about a point (more for offense and defense).</p>
              {meta.categories.map(c => <p key={c.key}><b>{c.label}:</b> {SLIDER_HELP[c.key]}</p>)}
              <p><b>Market Trust:</b> how close the model's chances stay to the line's. 5 is calibrated on past seasons; higher trusts the market more, lower backs the model more.</p>
            </HelpTip>
          </h4>
          <ul className="mp-sliders">
            {meta.categories.map(c => (
              <li key={c.key}>
                <label htmlFor={`sl-${c.key}`}>{c.label}</label>
                <input id={`sl-${c.key}`} type="range" min={0} max={10} step={1} value={settings.sliders[c.key]}
                  onChange={(e) => setSlider(c.key, Number(e.target.value))} />
                <output>{settings.sliders[c.key]}</output>
              </li>
            ))}
            <li className="mp-trust">
              <label htmlFor="sl-trust">Market trust</label>
              <input id="sl-trust" type="range" min={0} max={10} step={1} value={marketTrust(settings.trust)}
                onChange={(e) => set({ trust: marketTrust(Number(e.target.value)) })} />
              <output>{marketTrust(settings.trust)}</output>
            </li>
          </ul>
        </section>

        <section className="mp-step">
          <h4 className="mp-h">Betting Style
            <HelpTip label="Betting style">
              {meta.risk.map(r => (
                <p key={r.key}><b>{r.label}:</b> up to {r.max_picks} picks a day, EV of at least {pct(r.min_ev, 0)}, stakes at {r.kelly === 0.125 ? '⅛' : r.kelly === 0.25 ? '¼' : '½'} Kelly.</p>
              ))}
              <p>Stakes are capped at {meta.max_stake} units of a {meta.bankroll}-unit bankroll.</p>
            </HelpTip>
          </h4>
          <div className="mp-choices">
            {meta.risk.map(r => (
              <button key={r.key} className={`mp-choice ${settings.risk === r.key ? 'on' : ''}`} aria-pressed={settings.risk === r.key}
                onClick={() => set({ risk: r.key as RiskKey })}>
                <b>{r.label}</b>
                <span>{r.blurb}</span>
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
            <p>Settings are fixed once built, so a model's record stays honest. It starts 0-0 and makes its first picks the next morning.</p>
          </HelpTip>
        </h4>
        <p className="mp-dim mp-preview-sub">Your model settings, backtested on this season's games.</p>
        {!preview ? <p className="mp-dim">{previewFailed ? "Couldn't load the backtest. Change a setting to try again." : 'Working…'}</p> : (
          <>
            <dl className="mp-tiles mp-tiles-sm">
              <div><dt>Record</dt><dd>{record(preview)}</dd></div>
              <div><dt>Units</dt><dd className={tone(preview.units)}>{units(preview.units)}</dd></div>
              <div><dt>ROI</dt><dd className={tone(preview.roi)}>{pct(preview.roi)}</dd></div>
              <div><dt>CLV</dt><dd className={tone(preview.clv_pts)}>{preview.clv_pts === null ? '–' : `${pts(preview.clv_pts, 2)}`}</dd></div>
              <div><dt>Daily Picks</dt><dd>{preview.picks_per_day.toFixed(1)}</dd></div>
              <div><dt>Avg EV</dt><dd>{signedPct(preview.avg_ev)}</dd></div>
            </dl>
            <Curve data={preview.curve} />
          </>
        )}
        {error && <p className="mp-error">{error}</p>}
        <div className="mp-build-row">
          <button className="mp-switch" onClick={save} disabled={busy || name.trim().length < 2}>{busy ? 'Building…' : `Build ${name || 'model'}`}</button>
        </div>
      </aside>
    </div>
    {introPopup}
    </>
  );
};

export default ModelBuilder;
