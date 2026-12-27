/** Two-way switch with a sliding thumb (the same control as the slate's All | Top 25). */
const Switch = <T extends string>({ value, options, onChange, label, small }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string; small?: boolean;
}) => (
  <div className={`sp-switch ${small ? 'sp-switch-sm' : ''}`} role="radiogroup" aria-label={label}
    data-on={value === options[1][0] ? 'top' : 'all'}>
    <span className="sp-switch-thumb" aria-hidden="true" />
    {options.map(([v, text]) => (
      <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)}>{text}</button>
    ))}
  </div>
);

export default Switch;
