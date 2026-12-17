import React from 'react';
import { Dropdown } from '../ui/Dropdown';
import { normToParam, paramToNorm } from '../../lib/plugins/params';
import type { ParamSpec, ParamValue } from '../../lib/plugins/types';
import type { AutomationTarget } from '../../store/dawStore';
import { beginGesture, commitGesture, cancelGesture } from '../../store/dawStore';
import { useAutomationMenu } from './AutomationMenu';

interface ParamControlProps {
  spec: ParamSpec;
  value: ParamValue;
  onChange: (value: ParamValue) => void;
  disabled?: boolean;
  automationTarget?: AutomationTarget;
  key?: React.Key;
}

function formatValue(spec: ParamSpec, value: ParamValue): string {
  if (spec.type === 'bool') return value ? 'On' : 'Off';
  if (spec.type === 'enum') {
    return spec.options?.find(option => option.value === value)?.label ?? String(value);
  }
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  const rounded = spec.type === 'int' ? Math.round(numeric) : Math.round(numeric * 100) / 100;
  return `${rounded}${spec.unit ? ` ${spec.unit}` : ''}`;
}

// Renders one plugin parameter from its declarative spec. SynthEditor and
// EffectEditor reuse this so every plugin gets a consistent editor for free.
export function ParamControl({ spec, value, onChange, disabled = false, automationTarget }: ParamControlProps) {
  const { openMenu, menuElement } = useAutomationMenu();
  if (spec.type === 'enum') {
    return (
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{spec.label}</span>
        <Dropdown
          options={(spec.options ?? []).map(option => ({ value: option.value, label: option.label }))}
          value={value as string | number}
          onChange={next => onChange(next as ParamValue)}
          disabled={disabled}
          align="right"
          triggerClassName="min-w-[96px] justify-between bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-7 px-2 text-xs text-neutral-800 dark:text-neutral-200 hover:border-emerald-500 transition-colors cursor-pointer"
        />
      </div>
    );
  }

  if (spec.type === 'bool') {
    const on = Boolean(value);
    return (
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{spec.label}</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={spec.label}
          disabled={disabled}
          onClick={() => onChange(!on)}
          className={`relative w-10 h-5 rounded-full transition-colors ${on ? 'bg-emerald-500' : 'bg-neutral-300 dark:bg-neutral-700'} ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
        </button>
      </div>
    );
  }

  const numeric = typeof value === 'number' ? value : Number(value);
  const norm = paramToNorm(spec, Number.isFinite(numeric) ? numeric : (spec.min ?? 0));

  return (
    <div
      className="flex flex-col gap-1"
      data-automation-control={automationTarget ? spec.key : undefined}
      onContextMenu={automationTarget && !disabled
        ? event => openMenu(event, automationTarget, Number.isFinite(numeric) ? numeric : undefined)
        : undefined}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{spec.label}</span>
        <span className="text-xs font-mono text-neutral-700 dark:text-neutral-200 tabular-nums">{formatValue(spec, value)}</span>
      </div>
      <input
        type="range"
        aria-label={spec.label}
        aria-valuetext={formatValue(spec, value)}
        min={0}
        max={1}
        step={0.001}
        value={norm}
        disabled={disabled}
        onChange={event => onChange(normToParam(spec, Number(event.target.value)))}
        onContextMenu={automationTarget && !disabled
          ? event => openMenu(event, automationTarget, Number.isFinite(numeric) ? numeric : undefined)
          : undefined}
        onPointerDown={() => beginGesture(`Adjust ${spec.label}`)}
        onPointerUp={() => commitGesture()}
        onPointerCancel={() => cancelGesture()}
        onBlur={() => commitGesture()}
        className="w-full h-1.5 rounded-full appearance-none cursor-pointer bg-neutral-200 dark:bg-neutral-700 accent-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed"
      />
      {menuElement}
    </div>
  );
}