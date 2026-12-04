import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Power,
  XCircle,
} from 'lucide-react';
import type { HealthStatus } from '../lib/api';

interface HealthStatusBadgeProps {
  status?: HealthStatus | string | null;
  latencyMs?: number | null;
  failureReason?: string | null;
  showLatency?: boolean;
  className?: string;
}

export function HealthStatusBadge({
  status,
  latencyMs,
  failureReason,
  showLatency = true,
  className = '',
}: HealthStatusBadgeProps) {
  const normalizedStatus = (status ?? 'unknown').toLowerCase();

  switch (normalizedStatus) {
    case 'healthy':
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full bg-[#E6F4EA] px-2.5 py-0.5 text-[11px] font-medium text-[#1E8E3E] border border-[#CEEAD6] ${className}`}
          title={showLatency && latencyMs ? `Healthy (${latencyMs}ms)` : 'Healthy'}
        >
          <CheckCircle2 className="h-3 w-3 shrink-0" />
          <span>Healthy</span>
          {showLatency && latencyMs !== null && latencyMs !== undefined && (
            <span className="text-[10px] text-emerald-500/80 font-mono">
              {latencyMs}ms
            </span>
          )}
        </span>
      );

    case 'degraded':
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-[#E37400] border border-amber-500/20 ${className}`}
          title={failureReason || 'Performance degraded or recent transient error'}
        >
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span>Degraded</span>
          {showLatency && latencyMs !== null && latencyMs !== undefined && (
            <span className="text-[10px] text-amber-500/80 font-mono">
              {latencyMs}ms
            </span>
          )}
        </span>
      );

    case 'unhealthy':
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full bg-[#FCE8E6] px-2.5 py-0.5 text-[11px] font-medium text-[#D93025] border border-[#FAD2CF] ${className}`}
          title={failureReason || 'Provider credential unhealthy; routing disabled'}
        >
          <XCircle className="h-3 w-3 shrink-0" />
          <span>Unhealthy</span>
        </span>
      );

    case 'disabled':
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full bg-[#F8F9FA] px-2.5 py-0.5 text-[11px] font-medium text-slate-600 border border-[#DADCE0] ${className}`}
          title="Credential disabled by user"
        >
          <Power className="h-3 w-3 shrink-0" />
          <span>Disabled</span>
        </span>
      );

    case 'unknown':
    default:
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full bg-blue-500/10 px-2.5 py-0.5 text-[11px] font-medium text-blue-400 border border-blue-500/20 ${className}`}
          title="Not yet tested by health monitor"
        >
          <HelpCircle className="h-3 w-3 shrink-0" />
          <span>Unknown</span>
        </span>
      );
  }
}
