import { cn } from "@/lib/utils";
import { STATE_LABELS, type AgentState } from "@/lib/agent-state";

const SIZES = { xs: 14, sm: 22, md: 32, lg: 56, xl: 104 } as const;

/** Pure CSS orb (see .orb in globals.css). Animations are disabled under prefers-reduced-motion. */
export function AgentOrb({ state, size = "md", className, label }: {
  state: AgentState; size?: keyof typeof SIZES; className?: string; label?: string;
}) {
  return (
    <span
      className={cn("orb", className)} data-state={state}
      style={{ ["--orb-size" as string]: `${SIZES[size]}px` }}
      role="img" aria-label={label ?? `Genie: ${STATE_LABELS[state]}`}
    />
  );
}
