"use client";

import Image from "next/image";
import {
  getCctpDomainIcon,
  getCctpDomainName,
  type CctpChainSummaryItem,
} from "@/lib/cctp";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type IconSize = "sm" | "md" | "lg";

const SIZE_PX: Record<IconSize, number> = {
  sm: 16,
  md: 20,
  lg: 24,
};

interface CctpChainIconProps {
  domain: number;
  size?: IconSize;
  className?: string;
  /** Show tooltip with chain name. Default true. */
  withTooltip?: boolean;
}

/**
 * Official-style CCTP destination chain icon.
 * Always sits in a fixed square so flex rows stay vertically centered.
 */
export const CctpChainIcon = ({
  domain,
  size = "md",
  className,
  withTooltip = true,
}: CctpChainIconProps) => {
  const px = SIZE_PX[size];
  const name = getCctpDomainName(domain);
  const src = getCctpDomainIcon(domain);

  const icon = (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-background ring-1 ring-border/80",
        className,
      )}
      style={{ width: px, height: px }}
      aria-hidden={withTooltip ? undefined : true}
      aria-label={withTooltip ? undefined : name}
    >
      {src ? (
        <Image
          src={src}
          alt=""
          width={px}
          height={px}
          className="size-full object-cover"
        />
      ) : (
        <span className="font-mono text-[9px] font-semibold leading-none text-muted-foreground">
          {domain}
        </span>
      )}
    </span>
  );

  if (!withTooltip) return icon;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="inline-flex size-fit shrink-0 cursor-default items-center justify-center rounded-full outline-none transition-transform duration-150 hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label={name}
        >
          {icon}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {name}
        <span className="ml-1 font-mono text-muted-foreground">({domain})</span>
      </TooltipContent>
    </Tooltip>
  );
};

interface CctpChainIconStackProps {
  chains: CctpChainSummaryItem[];
  size?: IconSize;
  className?: string;
  max?: number;
}

/** Overlapping stack — icons share one baseline via flex + fixed squares. */
export const CctpChainIconStack = ({
  chains,
  size = "md",
  className,
  max = 6,
}: CctpChainIconStackProps) => {
  if (chains.length === 0) return null;

  const visible = chains.slice(0, max);
  const overflow = chains.length - visible.length;
  const overlapClass = size === "lg" ? "-space-x-2" : "-space-x-1.5";

  return (
    <div
      className={cn(
        "flex h-fit items-center",
        overlapClass,
        className,
      )}
      aria-label={`CCTP chains: ${chains.map((c) => c.name).join(", ")}`}
    >
      {visible.map((chain, index) => (
        <span
          key={chain.domain}
          className="relative inline-flex items-center justify-center"
          style={{ zIndex: index + 1 }}
        >
          <CctpChainIcon domain={chain.domain} size={size} />
        </span>
      ))}
      {overflow > 0 ? (
        <span
          className="relative z-20 inline-flex items-center justify-center rounded-full bg-muted font-mono text-[10px] font-medium leading-none text-muted-foreground ring-1 ring-border"
          style={{ width: SIZE_PX[size], height: SIZE_PX[size] }}
        >
          +{overflow}
        </span>
      ) : null}
    </div>
  );
};

interface CctpChainsSummaryProps {
  chains: CctpChainSummaryItem[];
  className?: string;
}

/** Header-only: chain icons with name tooltips — no labels. */
export const CctpChainsSummary = ({
  chains,
  className,
}: CctpChainsSummaryProps) => {
  if (chains.length === 0) return null;

  return (
    <CctpChainIconStack
      chains={chains}
      size="sm"
      className={cn("h-5", className)}
    />
  );
};
