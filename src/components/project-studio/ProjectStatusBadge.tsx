import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  PauseCircle,
  PlayCircle,
} from 'lucide-react';
import type { DerivedProjectStatus } from '../../types/projectStudio';

export function ProjectStatusLabel({ status }: { status: DerivedProjectStatus }) {
  if (status === 'Blocked') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 whitespace-nowrap">
        <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
        <span>Blocked</span>
      </span>
    );
  }
  if (status === 'Needs attention') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>Needs attention</span>
      </span>
    );
  }
  if (status === 'On track') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <PlayCircle className="w-3.5 h-3.5 shrink-0" />
        <span>On track</span>
      </span>
    );
  }
  if (status === 'Not started') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Not started</span>
      </span>
    );
  }
  if (status === 'Paused') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap">
        <PauseCircle className="w-3.5 h-3.5 shrink-0" />
        <span>Paused</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 whitespace-nowrap">
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      <span>Completed</span>
    </span>
  );
}
