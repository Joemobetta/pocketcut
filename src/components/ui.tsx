import type { ReactNode } from 'react';
import { RotateCcw, X } from 'lucide-react';

export function IconBtn({ label, onClick, children, active, disabled, danger, className = '', title }: {
  label: string; onClick?: () => void; children: ReactNode; active?: boolean; disabled?: boolean; danger?: boolean; className?: string; title?: string;
}) {
  return (
    <button
      type="button" className={`icon-btn ${active ? 'active' : ''} ${danger ? 'danger' : ''} ${className}`}
      aria-label={label} title={title ?? label} onClick={onClick} disabled={disabled}
    >
      {children}
    </button>
  );
}

export function Slider({ label, value, min, max, step, unit = '', onChange, onStart, onEnd, disabled, reset, hint, format, keyframe }: {
  label: string; value: number; min: number; max: number; step: number; unit?: string;
  onChange: (v: number) => void; onStart?: () => void; onEnd?: () => void; disabled?: boolean; reset?: number;
  hint?: string; format?: (v: number) => string;
  keyframe?: { active: boolean; onToggle: () => void; animated: boolean };
}) {
  const shown = format ? format(value) : `${Math.round(value * 100) / 100}${unit}`;
  return (
    <div className={`slider-row ${disabled ? 'disabled' : ''}`}>
      <div className="slider-head">
        {keyframe ? (
          <button type="button" className={`kf-toggle ${keyframe.animated ? 'on' : ''}`} onClick={keyframe.onToggle} aria-label={`${keyframe.animated ? 'Remove' : 'Add'} keyframes for ${label}`} title={keyframe.animated ? 'Animation on. Tap to remove.' : 'Animate this value'}>
            <span className="kf-diamond" />
          </button>
        ) : null}
        <span className="slider-label">{label}{keyframe?.animated ? <em className="anim-tag">animated</em> : null}</span>
        <span className="slider-value">{shown}</span>
        {reset !== undefined && Math.abs(value - reset) > 1e-6 ? (
          <button type="button" className="reset-mini" onClick={() => { onStart?.(); onChange(reset); onEnd?.(); }} aria-label={`Reset ${label}`}>
            <RotateCcw size={14} />
          </button>
        ) : null}
      </div>
      <input
        className="range" type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        aria-label={label}
        onPointerDown={() => onStart?.()}
        onChange={(e) => { onStart?.(); onChange(Number(e.target.value)); }}
        onPointerUp={() => onEnd?.()}
        onPointerCancel={() => onEnd?.()}
        onBlur={() => onEnd?.()}
      />
      {hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  );
}

export function Segmented<T extends string | number>({ label, value, options, onChange, disabled }: {
  label?: string; value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <div className="segmented-wrap">
      {label ? <div className="field-label">{label}</div> : null}
      <div className="segmented" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.value)} type="button" className={`seg-btn ${o.value === value ? 'active' : ''}`} disabled={disabled || o.disabled} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <div className="toggle-row">
      <div className="toggle-text">
        <div className="toggle-label">{label}</div>
        {hint ? <div className="field-hint">{hint}</div> : null}
      </div>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
        <span className="switch-knob" />
      </button>
    </div>
  );
}

export function ColorField({ label, value, onChange, onStart }: { label: string; value: string; onChange: (v: string) => void; onStart?: () => void }) {
  return (
    <label className="color-field">
      <span className="field-label">{label}</span>
      <span className="color-input-wrap">
        <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'} onPointerDown={() => onStart?.()} onChange={(e) => onChange(e.target.value)} aria-label={label} />
        <span className="color-hex">{value.toUpperCase()}</span>
      </span>
    </label>
  );
}

export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="sheet" role="dialog" aria-label={title}>
      <div className="sheet-grip" aria-hidden="true" />
      <div className="sheet-head">
        <h2>{title}</h2>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Close panel"><X size={22} /></button>
      </div>
      <div className="sheet-body">{children}</div>
      {footer ? <div className="sheet-footer">{footer}</div> : null}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" role="presentation" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="Close"><X size={22} /></button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function EmptyHint({ children }: { children: ReactNode }) {
  return <div className="empty-hint">{children}</div>;
}
