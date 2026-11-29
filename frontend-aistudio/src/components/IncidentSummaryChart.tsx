import { BarChart3, Loader2, LogIn, PlusCircle, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { IncidentSummaryResponse, ScenarioType } from '../types/telemetry.ts';

interface IncidentSummaryChartProps {
  summary: IncidentSummaryResponse;
  loading: boolean;
  error: string | null;
  isAuthenticated: boolean;
  activeScenario: ScenarioType;
  isLoggingQuick: boolean;
  onRefresh: () => void;
  onSignIn: () => void;
  onQuickLogScenario: () => void;
}

export function IncidentSummaryChart({
  summary,
  loading,
  error,
  isAuthenticated,
  activeScenario,
  isLoggingQuick,
  onRefresh,
  onSignIn,
  onQuickLogScenario,
}: IncidentSummaryChartProps) {
  const dominant = summary.distribution.reduce(
    (best, cur) => (cur.count > best.count ? cur : best),
    summary.distribution[0],
  );

  return (
    <section
      aria-label="Incident Scenario Distribution Summary Chart"
      data-testid="incident-summary-chart"
      className="rounded-lg border border-slate-800/90 bg-slate-950/80 p-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <BarChart3 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <h3 className="truncate text-xs font-semibold text-slate-100">
              Incident Scenario Distribution
            </h3>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
            {isAuthenticated
              ? `${summary.total} logged ${summary.total === 1 ? 'incident' : 'incidents'}${
                  summary.total > 0 && dominant ? ` · Top: ${dominant.label} (${dominant.percentage}%)` : ''
                }`
              : 'Sign in to view recorded scenario breakdown'}
          </p>
        </div>

        {isAuthenticated && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onQuickLogScenario}
              disabled={isLoggingQuick}
              aria-label={`Log current ${activeScenario} scenario snapshot`}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/12 px-2 py-1 text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:opacity-60 whitespace-nowrap"
            >
              <PlusCircle className="h-3 w-3" aria-hidden="true" />
              {isLoggingQuick ? 'Logging…' : 'Log Current'}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh incident scenario chart"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}
      </div>

      {!isAuthenticated ? (
        <div className="mt-3 rounded-lg border border-dashed border-slate-800 bg-slate-900/45 px-4 py-6 text-center">
          <p className="text-xs font-medium text-slate-200">Operator Sign-In Required</p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            Authenticate with Google to aggregate and visualize your saved Normal, Heavy Rain, and
            Flash Flood incident records.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            Sign in with Google
          </button>
        </div>
      ) : error ? (
        <div className="mt-3 rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2.5 text-xs text-red-300">
          {error}
        </div>
      ) : loading && summary.total === 0 ? (
        <div className="mt-3 flex h-44 items-center justify-center rounded-lg border border-slate-800/80 bg-slate-900/40 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
          Loading scenario distribution…
        </div>
      ) : (
        <>
          <div className="mt-3 h-44 w-full" data-testid="recharts-scenario-bars">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={summary.distribution}
                margin={{ top: 10, right: 12, left: -18, bottom: 2 }}
                barCategoryGap="24%"
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#cbd5e1', fontSize: 11 }}
                  axisLine={{ stroke: '#334155' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                  formatter={(value: unknown, _name: unknown, props: { payload?: { percentage?: number } }) => {
                    const count = Number(value ?? 0);
                    const pct = props?.payload?.percentage ?? 0;
                    return [`${count} (${pct}%)`, 'Incidents'];
                  }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={48}>
                  {summary.distribution.map((entry) => (
                    <Cell key={entry.scenario} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-slate-800/80 pt-2.5">
            {summary.distribution.map((item) => (
              <div
                key={item.scenario}
                className="rounded-md bg-slate-900/75 px-2 py-1.5 text-center"
              >
                <div className="flex items-center justify-center gap-1.5 text-[10px] font-medium text-slate-400">
                  <span
                    className="h-2 w-2 rounded-xs shrink-0"
                    style={{ backgroundColor: item.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums">
                  {item.count}
                  <span className="ml-1 text-[10px] font-normal text-slate-400">
                    {item.percentage}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
