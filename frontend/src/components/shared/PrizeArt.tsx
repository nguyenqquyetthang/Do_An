import {
  Banknote,
  Car,
  Home,
  Plane,
  Smartphone,
  Sparkles,
  Video,
  type LucideIcon,
} from "lucide-react";

import type { PrizeCategory, Program } from "@/data/types";
import { cn } from "@/lib/utils";

const categoryVisual: Record<PrizeCategory, { gradient: string; icon: LucideIcon; tone: string; orb: string }> = {
  tech: { gradient: "bg-gradient-tech", icon: Smartphone, tone: "text-blue-600", orb: "bg-blue-400/20" },
  vehicle: { gradient: "bg-gradient-vehicle", icon: Car, tone: "text-violet-600", orb: "bg-violet-400/20" },
  cash: { gradient: "bg-gradient-cash", icon: Banknote, tone: "text-amber-600", orb: "bg-amber-400/25" },
  travel: { gradient: "bg-gradient-travel", icon: Plane, tone: "text-cyan-600", orb: "bg-cyan-400/20" },
  home: { gradient: "bg-gradient-home", icon: Home, tone: "text-emerald-600", orb: "bg-emerald-400/20" },
  other: { gradient: "bg-gradient-other", icon: Sparkles, tone: "text-slate-600", orb: "bg-slate-400/20" },
};

const sizes = {
  sm: { frame: "h-32", icon: "h-10 w-10", badge: "p-3.5" },
  md: { frame: "h-44", icon: "h-14 w-14", badge: "p-5" },
  lg: { frame: "h-64 sm:h-72", icon: "h-20 w-20", badge: "p-7" },
} as const;

interface PrizeArtProps {
  program: Program;
  size?: keyof typeof sizes;
  className?: string;
  showMediaLabel?: boolean;
}

/** Displays uploaded prize media when available, otherwise a category illustration. */
export function PrizeArt({ program, size = "md", className, showMediaLabel = true }: PrizeArtProps) {
  const visual = categoryVisual[program.category] ?? categoryVisual.other;
  const Icon = visual.icon;
  const dimension = sizes[size];

  return (
    <div
      className={cn(
        "relative isolate flex items-center justify-center overflow-hidden rounded-lg border border-border",
        visual.gradient,
        dimension.frame,
        className,
      )}
    >
      <div className="surface-grid-lines absolute inset-0 opacity-40" aria-hidden />
      <div
        className={cn("absolute -right-10 -top-10 h-44 w-44 rounded-full blur-2xl", visual.orb)}
        aria-hidden
      />
      <div
        className={cn("absolute -bottom-12 -left-10 h-40 w-40 rounded-full blur-2xl", visual.orb)}
        aria-hidden
      />
      {program.mediaUrl ? (
        program.mediaKind === "video" ? (
          <video
            src={program.mediaUrl}
            controls
            playsInline
            preload="metadata"
            aria-label={`Video giải thưởng: ${program.prizeName}`}
            className="absolute inset-0 z-10 h-full w-full bg-black object-contain"
          />
        ) : (
          <img
            src={program.mediaUrl}
            alt={`Giải thưởng: ${program.prizeName}`}
            loading="lazy"
            className="absolute inset-0 z-10 h-full w-full object-contain"
          />
        )
      ) : (
        <div className={cn("animate-float relative z-10 rounded-2xl bg-white/80 shadow-e2 backdrop-blur-sm ring-1 ring-white/80", dimension.badge)}>
          <Icon
            className={cn(visual.tone, dimension.icon)}
            strokeWidth={1.6}
          />
        </div>
      )}
      <span className="absolute left-3 top-3 z-20 rounded-full border border-border bg-white/90 px-2.5 py-1 font-mono-nums text-[11px] font-semibold tracking-[0.08em] text-foreground shadow-sm backdrop-blur">
        {program.code}
      </span>
      {showMediaLabel && program.mediaName ? (
        <span className="absolute bottom-3 left-3 z-20 flex max-w-[70%] items-center gap-1.5 truncate rounded-full border border-border bg-white/90 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur">
          {program.mediaKind === "video" ? <Video className="h-3 w-3" /> : null}
          <span className="truncate">{program.mediaName}</span>
        </span>
      ) : null}
    </div>
  );
}
