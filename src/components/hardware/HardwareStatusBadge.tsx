import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Radio,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import type { HardwareConnectionStatus } from '../../types/pos';

interface HardwareStatusBadgeProps {
  status: HardwareConnectionStatus;
  className?: string;
}

const STATUS_CONFIG: Record<
  HardwareConnectionStatus,
  { classes: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  Connected: {
    classes:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300',
    Icon: CheckCircle2,
  },
  Ready: {
    classes:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300',
    Icon: Radio,
  },
  'Not configured': {
    classes:
      'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
    Icon: WifiOff,
  },
  Unavailable: {
    classes:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300',
    Icon: AlertCircle,
  },
  'Permission required': {
    classes:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300',
    Icon: ShieldAlert,
  },
  Printing: {
    classes:
      'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300',
    Icon: Loader2,
  },
  'Printing failed': {
    classes:
      'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300',
    Icon: AlertCircle,
  },
};

export const HardwareStatusBadge: React.FC<HardwareStatusBadgeProps> = ({
  status,
  className = '',
}) => {
  const cfg = STATUS_CONFIG[status] ?? STATUS_CONFIG['Not configured'];
  const Icon = cfg.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${cfg.classes} ${className}`}
    >
      <Icon
        className={`h-3.5 w-3.5 ${status === 'Printing' ? 'animate-spin' : ''}`}
        aria-hidden="true"
      />
      <span>{status}</span>
    </span>
  );
};
