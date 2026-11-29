import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  X,
} from 'lucide-react';
import type { AdvisoryPayload } from '../types/telemetry.ts';
import { formatRiderAlertClipboard } from '../utils/telemetry.ts';

interface BilingualDispatchCardProps {
  advisory: AdvisoryPayload | null;
  canSaveIncident: boolean;
  isSavingIncident: boolean;
  saveFeedback: string | null;
  onSaveIncident: () => void;
  onDismiss?: () => void;
}

export function BilingualDispatchCard({
  advisory,
  canSaveIncident,
  isSavingIncident,
  saveFeedback,
  onSaveIncident,
  onDismiss,
}: BilingualDispatchCardProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!advisory) {
      return;
    }
    const text = formatRiderAlertClipboard(
      advisory.advisory_en,
      advisory.advisory_bm,
      advisory.advisory_zh,
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <AnimatePresence>
      {advisory && (
        <motion.div
          role="region"
          aria-label="Autonomous Dispatch Advisory"
          data-testid="dispatch-card-alert"
          initial={{ opacity: 0, y: 50, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.95 }}
          transition={{ type: 'spring', stiffness: 300, damping: 25 }}
          className="absolute bottom-4 right-4 left-4 sm:left-auto z-20 max-w-md max-h-[calc(100%-2rem)] overflow-y-auto bg-red-950/90 backdrop-blur-md border-l-4 border-l-red-500 border-y border-r border-slate-700 rounded-r-xl shadow-2xl p-5"
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 text-red-400 font-bold text-sm whitespace-nowrap">
              <AlertTriangle className="w-5 h-5 shrink-0 animate-pulse" aria-hidden="true" />
              <span>AUTONOMOUS DISPATCH ADVISORY</span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onSaveIncident}
                disabled={isSavingIncident}
                title={
                  saveFeedback ??
                  (canSaveIncident ? 'Log Advisory' : 'Sign In to Log Advisory')
                }
                aria-label={
                  saveFeedback ??
                  (canSaveIncident ? 'Log Advisory' : 'Sign In to Log Advisory')
                }
                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-red-800/60 bg-red-950/70 text-red-200 transition-colors hover:border-red-500/70 hover:text-white disabled:opacity-60"
              >
                {saveFeedback ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleCopy()}
                title={copied ? 'Copied EN / BM / ZH Alert' : 'Copy EN / BM / ZH Rider Alert'}
                aria-label={copied ? 'Copied Alert' : 'Copy Rider Alert'}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-red-800/60 bg-red-950/70 text-red-200 transition-colors hover:border-red-500/70 hover:text-white"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              {onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  title="Dismiss advisory card"
                  aria-label="Dismiss advisory card"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-red-800/60 bg-red-950/70 text-red-300 transition-colors hover:border-red-500/70 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="space-y-3">
            {/* English (Primary) */}
            <p className="text-slate-100 font-semibold text-lg leading-snug">
              {advisory.advisory_en}
            </p>

            {/* Bahasa Melayu (Secondary) */}
            <p className="text-red-200/80 italic text-sm border-t border-red-900/50 pt-3">
              {advisory.advisory_bm}
            </p>

            {/* Mandarin (Tertiary) */}
            <p className="text-red-200/90 font-medium text-[13px] tracking-wide border-t border-red-900/50 pt-2">
              {advisory.advisory_zh}
            </p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
