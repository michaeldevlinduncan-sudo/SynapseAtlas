import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BookmarkCheck,
  LogIn,
  MessageSquare,
  MessagesSquare,
  Radio,
  SlidersHorizontal,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import type { ActivityEvent, ActivityEventType, WorkbenchPreset } from '../types/synapse';

type ActivityFilter = 'all' | 'annotations' | 'workbench' | 'studies';

interface RecentActivityPanelProps {
  onOpenAnnotation: (datasetId: string, timeSec?: number) => void;
  onApplyWorkbenchPreset: (preset: WorkbenchPreset) => void;
  onOpenDataset: (datasetId: string) => void;
  onOpenCollaborateStudies: () => void;
}

function formatRelativeTime(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const date = new Date(timestampMs);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatClockTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function getEventMeta(eventType: ActivityEventType): {
  categoryLabel: string;
  verb: string;
  accentText: string;
} {
  switch (eventType) {
    case 'annotation_added':
      return {
        categoryLabel: 'Annotation',
        verb: 'pinned an annotation on',
        accentText: 'text-blue-700',
      };
    case 'annotation_deleted':
      return {
        categoryLabel: 'Annotation',
        verb: 'removed an annotation on',
        accentText: 'text-slate-600',
      };
    case 'annotation_reply_added':
      return {
        categoryLabel: 'Pin Thread',
        verb: 'replied on a timestamp pin in',
        accentText: 'text-blue-700',
      };
    case 'workbench_params_updated':
      return {
        categoryLabel: 'Workbench',
        verb: 'updated workbench parameters on',
        accentText: 'text-teal-700',
      };
    case 'study_saved':
      return {
        categoryLabel: 'Shared Study',
        verb: 'saved cross-domain study',
        accentText: 'text-emerald-700',
      };
    case 'study_comment_added':
      return {
        categoryLabel: 'Discussion',
        verb: 'commented on study',
        accentText: 'text-amber-700',
      };
  }
}

function EventIcon({ eventType }: { eventType: ActivityEventType }) {
  switch (eventType) {
    case 'annotation_added':
    case 'annotation_deleted':
    case 'annotation_reply_added':
      return <MessageSquare className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />;
    case 'workbench_params_updated':
      return <SlidersHorizontal className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />;
    case 'study_saved':
      return <BookmarkCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />;
    case 'study_comment_added':
      return <MessagesSquare className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />;
  }
}

export function RecentActivityPanel({
  onOpenAnnotation,
  onApplyWorkbenchPreset,
  onOpenDataset,
  onOpenCollaborateStudies,
}: RecentActivityPanelProps) {
  const { user, activityEvents, signInWithGoogle } = useFirebase();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [expanded, setExpanded] = useState(false);

  // Keep relative timestamps fresh without unnecessary churn
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const counts = useMemo(() => {
    let annotations = 0;
    let workbench = 0;
    let studies = 0;
    for (const ev of activityEvents) {
      if (
        ev.eventType === 'annotation_added' ||
        ev.eventType === 'annotation_deleted' ||
        ev.eventType === 'annotation_reply_added'
      ) {
        annotations += 1;
      } else if (ev.eventType === 'workbench_params_updated') {
        workbench += 1;
      } else {
        studies += 1;
      }
    }
    return { all: activityEvents.length, annotations, workbench, studies };
  }, [activityEvents]);

  const filteredEvents = useMemo(() => {
    return activityEvents.filter((ev) => {
      if (filter === 'all') return true;
      if (filter === 'annotations') {
        return (
          ev.eventType === 'annotation_added' ||
          ev.eventType === 'annotation_deleted' ||
          ev.eventType === 'annotation_reply_added'
        );
      }
      if (filter === 'workbench') {
        return ev.eventType === 'workbench_params_updated';
      }
      return ev.eventType === 'study_saved' || ev.eventType === 'study_comment_added';
    });
  }, [activityEvents, filter]);

  const visibleEvents = expanded ? filteredEvents.slice(0, 20) : filteredEvents.slice(0, 6);

  const handleEventJump = (ev: ActivityEvent) => {
    if (
      ev.eventType === 'annotation_added' ||
      ev.eventType === 'annotation_deleted' ||
      ev.eventType === 'annotation_reply_added'
    ) {
      onOpenAnnotation(ev.targetId, ev.timeSec);
      return;
    }
    if (ev.eventType === 'workbench_params_updated' || ev.eventType === 'study_saved') {
      if (ev.datasetIds && ev.datasetIds.length > 0) {
        onApplyWorkbenchPreset({
          datasetIds: ev.datasetIds,
          normalization: ev.normalization,
          smoothingWindow: ev.smoothingWindow,
          windowStart: ev.windowStart,
          windowEnd: ev.windowEnd,
          appliedAtMs: Date.now(),
        });
        return;
      }
    }
    if (ev.eventType === 'study_comment_added') {
      onOpenCollaborateStudies();
      return;
    }
    onOpenDataset(ev.targetId);
  };

  const getActionLabel = (ev: ActivityEvent): string => {
    if (ev.eventType === 'annotation_added') return 'View Annotation';
    if (ev.eventType === 'annotation_reply_added') return 'View Thread';
    if (ev.eventType === 'annotation_deleted') return 'Open Dataset';
    if (ev.eventType === 'workbench_params_updated') return 'Apply Parameters';
    if (ev.eventType === 'study_saved') return 'Open Workbench';
    return 'View Discussion';
  };

  return (
    <section
      aria-label="Recent collaborator activity"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      {/* Panel Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-4 h-4 text-blue-600 shrink-0" />
          <h2 className="text-xs font-semibold text-slate-900 tracking-tight whitespace-nowrap">
            Recent Activity
          </h2>
          <span className="text-xs text-slate-400">·</span>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 whitespace-nowrap">
            <Radio className="w-3 h-3 text-emerald-600 shrink-0" />
            Real-time Firestore sync
          </span>
        </div>

        {/* Segmented Category Filter */}
        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md self-start sm:self-auto">
          {(
            [
              { id: 'all', label: 'All', count: counts.all },
              { id: 'annotations', label: 'Annotations', count: counts.annotations },
              { id: 'workbench', label: 'Workbench', count: counts.workbench },
              { id: 'studies', label: 'Studies', count: counts.studies },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
                <span className="font-mono tabular-nums text-slate-400 ml-1">{tab.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Activity Feed Body */}
      {visibleEvents.length === 0 ? (
        <div className="px-5 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <p className="text-xs font-medium text-slate-800">
              {activityEvents.length === 0
                ? 'No collaborator activity recorded yet.'
                : `No ${filter} updates in the recent activity stream.`}
            </p>
            <p className="text-xs text-slate-500 leading-relaxed">
              Live events appear here automatically when team members pin dataset annotations, adjust shared workbench calibration parameters, or save cross-domain studies.
            </p>
          </div>
          {!user && (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign In to Broadcast
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {visibleEvents.map((ev) => {
            const meta = getEventMeta(ev.eventType);
            const isMonoTarget =
              ev.eventType === 'annotation_added' ||
              ev.eventType === 'annotation_deleted' ||
              ev.eventType === 'annotation_reply_added' ||
              ev.eventType === 'workbench_params_updated';
            return (
              <div
                key={ev.id}
                className="px-4 py-3 hover:bg-slate-50/80 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <EventIcon eventType={ev.eventType} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs text-slate-700 leading-snug">
                      <span className="font-semibold text-slate-900">{ev.actorName}</span>{' '}
                      <span>{meta.verb}</span>{' '}
                      <span
                        className={
                          isMonoTarget
                            ? 'font-mono font-semibold text-slate-900'
                            : 'font-semibold text-slate-900'
                        }
                      >
                        {ev.targetLabel}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                      {ev.summary}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                      <span className={`font-medium ${meta.accentText}`}>{meta.categoryLabel}</span>
                      {ev.detail && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono tabular-nums text-slate-600">{ev.detail}</span>
                        </>
                      )}
                      <span className="text-slate-300">·</span>
                      <span
                        title={new Date(ev.createdAtMs).toLocaleString()}
                        className="font-mono tabular-nums text-slate-400"
                      >
                        {formatRelativeTime(ev.createdAtMs, nowMs)} ({formatClockTime(ev.createdAtMs)})
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleEventJump(ev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:border-blue-600 hover:text-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0 self-start cursor-pointer"
                >
                  <span>{getActionLabel(ev)}</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer expansion control when more than 6 events exist */}
      {filteredEvents.length > 6 && (
        <div className="px-4 py-2 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between text-[11px] text-slate-500">
          <span className="font-mono tabular-nums">
            Showing {visibleEvents.length} of {filteredEvents.length} events
          </span>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
          >
            {expanded ? 'Show compact feed' : `Show more (${Math.min(20, filteredEvents.length)})`}
          </button>
        </div>
      )}
    </section>
  );
}
