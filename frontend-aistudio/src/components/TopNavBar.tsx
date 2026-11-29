import {
  Activity,
  Bus,
  CloudRain,
  LogIn,
  LogOut,
  Menu,
  Play,
  Radio,
  ShieldAlert,
  Waves,
} from 'lucide-react';
import type { BackendConnectionMode, ScenarioType } from '../types/telemetry.ts';

interface TopNavBarProps {
  busCount: number;
  connectionMode: BackendConnectionMode;
  activeScenario: ScenarioType;
  isStreaming: boolean;
  onSelectScenario: (scenario: ScenarioType) => void;
  onRunSweep: () => void;
  onOpenMobileFleet: () => void;
  userEmail: string | null;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function TopNavBar({
  busCount,
  connectionMode,
  activeScenario,
  isStreaming,
  onSelectScenario,
  onRunSweep,
  onOpenMobileFleet,
  userEmail,
  authLoading,
  onSignIn,
  onSignOut,
}: TopNavBarProps) {
  return (
    <header className="border-b border-slate-800/90 bg-slate-950/95 backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 lg:flex-nowrap lg:px-5">
        {/* Left: Brand, GTFS-RT Live Pill, Backend Status */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileFleet}
            aria-label="Open active bus fleet sidebar"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 transition-colors hover:border-slate-700 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-500 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Waves className="h-4 w-4" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-50 whitespace-nowrap">
              JalanSmart MY
            </span>
          </div>

          <span
            data-testid="gtfs-live-pill"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-xs font-semibold text-emerald-300 whitespace-nowrap shrink-0 tabular-nums"
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            GTFS-RT LIVE ({busCount} Buses)
          </span>

          {connectionMode === 'fallback' && (
            <span
              data-testid="backend-status"
              className="hidden items-center gap-1.5 text-xs font-medium text-amber-300/90 whitespace-nowrap shrink-0 sm:inline-flex"
            >
              <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Demo Fallback Mode
            </span>
          )}
        </div>

        {/* Right: Stage Simulator Segmented Buttons, Run Sweep CTA, Operator Auth */}
        <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:flex-nowrap">
          <div
            role="group"
            aria-label="Stage Simulator Scenarios"
            className="flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-1 sm:flex-nowrap"
          >
            <button
              type="button"
              onClick={() => onSelectScenario('NORMAL')}
              aria-pressed={activeScenario === 'NORMAL'}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400 sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                activeScenario === 'NORMAL'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
              }`}
            >
              <Bus className="h-3.5 w-3.5" aria-hidden="true" />
              Normal
            </button>

            <button
              type="button"
              onClick={() => onSelectScenario('HEAVY_RAIN')}
              aria-pressed={activeScenario === 'HEAVY_RAIN'}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-amber-400 sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                activeScenario === 'HEAVY_RAIN'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
              }`}
            >
              <CloudRain className="h-3.5 w-3.5" aria-hidden="true" />
              Heavy Rain
            </button>

            <button
              type="button"
              onClick={() => onSelectScenario('FLASH_FLOOD_DANGER')}
              aria-pressed={activeScenario === 'FLASH_FLOOD_DANGER'}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-red-400 sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                activeScenario === 'FLASH_FLOOD_DANGER'
                  ? 'bg-red-600 text-white shadow-[0_0_16px_rgba(239,68,68,0.45)]'
                  : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Flash Flood (Jln P. Ramlee)
            </button>
          </div>

          <button
            type="button"
            onClick={onRunSweep}
            disabled={isStreaming}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-65 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-300"
          >
            {isStreaming ? (
              <Activity className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            )}
            {isStreaming ? 'Sweeping…' : 'Run Sweep'}
          </button>

          {!authLoading &&
            (userEmail ? (
              <button
                type="button"
                onClick={onSignOut}
                title={`Signed in as ${userEmail}`}
                aria-label="Sign out operator account"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:text-white whitespace-nowrap shrink-0"
              >
                <span className="max-w-[110px] truncate hidden xl:inline">{userEmail}</span>
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                Sign In
              </button>
            ))}
        </div>
      </div>
    </header>
  );
}
