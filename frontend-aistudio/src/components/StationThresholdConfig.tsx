import { useEffect, useState } from 'react';
import { Check, Loader2, LogIn, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import type { HydrologyStation, StationThresholdOverride } from '../types/telemetry.ts';
import { computeFloodIntensity } from '../utils/telemetry.ts';

interface StationThresholdConfigProps {
  stations: HydrologyStation[];
  overrides: StationThresholdOverride[];
  loading: boolean;
  error: string | null;
  isAuthenticated: boolean;
  onSignIn: () => void;
  onSaveThreshold: (stationKey: string, dangerThresholdM: number) => Promise<void>;
  onResetThreshold: (stationKey: string) => Promise<void>;
}

export function StationThresholdConfig({
  stations,
  overrides,
  loading,
  error,
  isAuthenticated,
  onSignIn,
  onSaveThreshold,
  onResetThreshold,
}: StationThresholdConfigProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [resettingKey, setResettingKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});

  // Sync draft inputs whenever stations or saved overrides update
  useEffect(() => {
    setDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const station of stations) {
        const key = station.station_key;
        next[key] = prev[key] !== undefined ? prev[key] : station.danger_threshold_m.toFixed(2);
      }
      return next;
    });
  }, [stations]);

  // Keep saved override values reflected when overrides change from server
  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const station of stations) {
        next[station.station_key] = station.danger_threshold_m.toFixed(2);
      }
      return next;
    });
  }, [overrides, stations]);

  const overrideMap = new Map(overrides.map((item) => [item.stationKey.toUpperCase(), item]));

  const handleSave = async (stationKey: string) => {
    const raw = drafts[stationKey] ?? '';
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed < 0.5 || parsed > 15) {
      setFieldErrors((prev) => ({
        ...prev,
        [stationKey]: 'Enter a danger threshold between 0.50m and 15.00m.',
      }));
      return;
    }

    setFieldErrors((prev) => ({ ...prev, [stationKey]: null }));

    if (!isAuthenticated) {
      onSignIn();
      return;
    }

    setSavingKey(stationKey);
    try {
      await onSaveThreshold(stationKey, Number(parsed.toFixed(2)));
      setSavedKey(stationKey);
      window.setTimeout(() => {
        setSavedKey((current) => (current === stationKey ? null : current));
      }, 2200);
    } catch (err) {
      setFieldErrors((prev) => ({
        ...prev,
        [stationKey]:
          err instanceof Error ? err.message : 'Unable to save station danger threshold.',
      }));
    } finally {
      setSavingKey(null);
    }
  };

  const handleReset = async (stationKey: string) => {
    if (!isAuthenticated) {
      onSignIn();
      return;
    }
    setFieldErrors((prev) => ({ ...prev, [stationKey]: null }));
    setResettingKey(stationKey);
    try {
      await onResetThreshold(stationKey);
    } catch (err) {
      setFieldErrors((prev) => ({
        ...prev,
        [stationKey]:
          err instanceof Error ? err.message : 'Unable to reset station danger threshold.',
      }));
    } finally {
      setResettingKey(null);
    }
  };

  return (
    <div
      data-testid="station-threshold-config"
      className="command-scroll flex-1 space-y-3 overflow-y-auto p-4"
    >
      <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-slate-100">
              Hydrology Danger Thresholds
            </h3>
          </div>
          <span className="font-mono text-[10px] text-slate-400 tabular-nums">
            {overrides.length} custom
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
          Adjust <code className="font-mono text-sky-300">danger_threshold_m</code> per JPS
          Infobanjir gauge to recalibrate live flood intensity and warning status across the map
          and 3D basin.
        </p>

        {!isAuthenticated && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-950/25 px-2.5 py-2">
            <span className="text-[11px] text-emerald-200">
              Sign in with Google to persist threshold updates.
            </span>
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-emerald-400 whitespace-nowrap"
            >
              <LogIn className="h-3 w-3" aria-hidden="true" />
              Sign In
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {loading && overrides.length === 0 ? (
        <div className="flex items-center justify-center py-6 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
          Loading saved station thresholds…
        </div>
      ) : (
        <div className="space-y-2.5">
          {stations.map((station) => {
            const key = station.station_key;
            const customEntry = overrideMap.get(key.toUpperCase());
            const intensity = computeFloodIntensity(
              station.water_level_m,
              station.danger_threshold_m,
            );
            const draftValue = drafts[key] ?? station.danger_threshold_m.toFixed(2);
            const isSaving = savingKey === key;
            const isResetting = resettingKey === key;
            const isSaved = savedKey === key;
            const fieldError = fieldErrors[key];

            return (
              <form
                key={key}
                data-testid={`threshold-card-${key}`}
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSave(key);
                }}
                className="rounded-lg border border-slate-800/90 bg-slate-950/75 p-3 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[11px] font-bold text-sky-300">{key}</span>
                      {customEntry && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-emerald-300">
                          CUSTOM
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs font-medium text-slate-200" title={station.name}>
                      {station.name}
                    </p>
                  </div>

                  <span
                    className={`shrink-0 font-mono text-[11px] font-bold ${
                      station.status === 'DANGER'
                        ? 'text-red-400'
                        : station.status === 'WARNING'
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                    }`}
                  >
                    {station.status}
                  </span>
                </div>

                {/* Live level vs active danger threshold progress */}
                <div>
                  <div className="flex items-center justify-between font-mono text-[10.5px] text-slate-400 tabular-nums">
                    <span>
                      Current: <strong className="text-slate-200">{station.water_level_m.toFixed(2)}m</strong>
                    </span>
                    <span>
                      Danger: <strong className="text-slate-200">{station.danger_threshold_m.toFixed(2)}m</strong> ({intensity.percentage}%)
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, intensity.percentage)}%`,
                        backgroundColor: intensity.color,
                      }}
                    />
                  </div>
                </div>

                {/* Editable danger_threshold_m control */}
                <div className="flex items-end gap-2">
                  <div className="flex-1 min-w-0">
                    <label
                      htmlFor={`threshold-input-${key}`}
                      className="block text-[10.5px] font-medium text-slate-400"
                    >
                      danger_threshold_m (m)
                    </label>
                    <input
                      id={`threshold-input-${key}`}
                      type="number"
                      step="0.05"
                      min="0.5"
                      max="15"
                      value={draftValue}
                      aria-label={`Danger threshold in meters for ${key}`}
                      onChange={(e) => {
                        setDrafts((prev) => ({ ...prev, [key]: e.target.value }));
                        if (fieldErrors[key]) {
                          setFieldErrors((prev) => ({ ...prev, [key]: null }));
                        }
                      }}
                      className="mt-1 w-full rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 tabular-nums focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSaving || isResetting}
                    aria-label={`Save danger threshold for ${key}`}
                    className={`inline-flex h-[32px] shrink-0 items-center justify-center gap-1 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60 ${
                      isSaved
                        ? 'bg-emerald-600 text-white'
                        : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    }`}
                  >
                    {isSaving ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        Saving
                      </>
                    ) : isSaved ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Saved
                      </>
                    ) : (
                      <>
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        {isAuthenticated ? 'Save' : 'Sign in'}
                      </>
                    )}
                  </button>

                  {customEntry && isAuthenticated && (
                    <button
                      type="button"
                      onClick={() => void handleReset(key)}
                      disabled={isSaving || isResetting}
                      aria-label={`Reset danger threshold for ${key} to JPS default`}
                      title="Reset to JPS default"
                      className="inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-100 disabled:opacity-50"
                    >
                      {isResetting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>

                {fieldError && (
                  <p role="alert" className="text-[11px] text-red-400">
                    {fieldError}
                  </p>
                )}
              </form>
            );
          })}
        </div>
      )}
    </div>
  );
}
