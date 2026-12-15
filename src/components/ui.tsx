import type { ReactNode } from 'react';

export function Panel({ title, right, children, className = '', testId }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section className={`panel p-4 ${className}`} data-testid={testId}>
      {(title || right) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="panel-title">{title}</h2>}
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-zinc-400">
      <span className="flex items-center justify-between gap-2">
        <span>{label}</span>
        {hint && <span className="font-mono text-[11px] text-zinc-300">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function Select<T extends string | number>({ value, onChange, options, className = '', testId, ariaLabel }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; className?: string; testId?: string; ariaLabel?: string;
}) {
  return (
    <select
      aria-label={ariaLabel}
      data-testid={testId}
      className={`w-full rounded-lg border border-white/10 bg-ink-800 px-2.5 py-1.5 text-sm text-zinc-100 outline-none focus:border-emerald-400/60 ${className}`}
      value={String(value)}
      onChange={(e) => {
        const raw = e.target.value;
        const opt = options.find((o) => String(o.value) === raw);
        if (opt) onChange(opt.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
      ))}
    </select>
  );
}

export function Slider({ value, min, max, step = 1, onChange, ariaLabel, testId }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; ariaLabel?: string; testId?: string }) {
  return (
    <input type="range" aria-label={ariaLabel} data-testid={testId} className="w-full" value={value} min={min} max={max} step={step} onChange={(e) => onChange(parseFloat(e.target.value))} />
  );
}

export function Toggle({ checked, onChange, label, testId }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; testId?: string }) {
  return (
    <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-zinc-300">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        data-testid={testId}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition ${checked ? 'bg-emerald-500' : 'bg-ink-600'}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </button>
      {label}
    </label>
  );
}

export function Segmented<T extends string | number>({ value, onChange, options, size = 'md', testId }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; title?: string }[]; size?: 'sm' | 'md'; testId?: string;
}) {
  return (
    <div className="inline-flex flex-wrap rounded-lg border border-white/10 bg-ink-900 p-0.5" data-testid={testId}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          title={o.title}
          data-value={String(o.value)}
          onClick={() => onChange(o.value)}
          className={`rounded-md ${size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-3 py-1 text-sm'} transition ${
            o.value === value ? 'bg-ink-600 text-white shadow' : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, sub, testId, mono = true }: { label: ReactNode; value: ReactNode; sub?: ReactNode; testId?: string; mono?: boolean }) {
  return (
    <div className="rounded-lg bg-ink-900/70 px-3 py-2 ring-1 ring-white/5">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`text-base text-zinc-100 ${mono ? 'font-mono' : ''}`} data-testid={testId}>{value}</div>
      {sub && <div className="text-[11px] text-zinc-500">{sub}</div>}
    </div>
  );
}

export function Badge({ children, tone = 'zinc' }: { children: ReactNode; tone?: 'zinc' | 'green' | 'amber' | 'red' | 'blue' | 'purple' }) {
  const tones: Record<string, string> = {
    zinc: 'bg-zinc-700/40 text-zinc-300 ring-zinc-500/30',
    green: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30',
    amber: 'bg-amber-500/15 text-amber-300 ring-amber-400/30',
    red: 'bg-rose-500/15 text-rose-300 ring-rose-400/30',
    blue: 'bg-sky-500/15 text-sky-300 ring-sky-400/30',
    purple: 'bg-violet-500/15 text-violet-300 ring-violet-400/30',
  };
  return <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ${tones[tone]}`}>{children}</span>;
}

export function Button({ children, onClick, variant = 'default', disabled, testId, title, className = '' }: {
  children: ReactNode; onClick?: () => void; variant?: 'default' | 'primary' | 'danger' | 'ghost'; disabled?: boolean; testId?: string; title?: string; className?: string;
}) {
  const v: Record<string, string> = {
    default: 'bg-ink-700 hover:bg-ink-600 text-zinc-100 ring-1 ring-white/10',
    primary: 'bg-emerald-500 hover:bg-emerald-400 text-ink-950 font-semibold shadow-[0_0_20px_-4px_rgba(43,240,138,0.6)]',
    danger: 'bg-rose-500/90 hover:bg-rose-500 text-white font-semibold',
    ghost: 'hover:bg-white/5 text-zinc-300',
  };
  return (
    <button type="button" title={title} data-testid={testId} disabled={disabled} onClick={onClick}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition disabled:cursor-not-allowed disabled:opacity-40 ${v[variant]} ${className}`}>
      {children}
    </button>
  );
}
