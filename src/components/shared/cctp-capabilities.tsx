"use client";

import type { CctpCapabilities } from "@/lib/cctp";
import { FIELD_TOOLTIPS } from "@/lib/escrow-constants";
import { InfoTooltip } from "@/components/shared/info-tooltip";
import { cn } from "@/lib/utils";

interface CctpCapabilitiesNoteProps {
  capabilities: CctpCapabilities | null | undefined;
  className?: string;
}

/**
 * Read-only note about what CCTP this escrow's wasm supports.
 * Dispute/withdraw destinations are never stored — only receiver release destinations are.
 */
export const CctpCapabilitiesNote = ({
  capabilities,
  className,
}: CctpCapabilitiesNoteProps) => {
  if (!capabilities) return null;
  if (!capabilities.receiverDestination && !capabilities.disputePayouts) {
    return null;
  }

  const lines: string[] = [];
  if (capabilities.receiverDestination) {
    lines.push("Receiver can register a release destination (stored on-chain).");
  }
  if (capabilities.disputePayouts) {
    lines.push(
      "Dispute resolver can pay resolve/withdraw entries on another chain (per transaction, not stored).",
    );
  } else if (capabilities.receiverDestination) {
    lines.push(
      "Dispute and withdraw payouts stay on Stellar for this contract version.",
    );
  }
  if (!capabilities.circleUsdc) {
    lines.push("Cross-chain burns require Circle USDC as the escrow token.");
  }

  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-xl border border-border/80 bg-muted/20 px-3 py-2 text-xs text-muted-foreground",
        className,
      )}
    >
      <p className="min-w-0 flex-1 leading-relaxed">
        <span className="font-medium text-foreground">CCTP · </span>
        {lines.join(" ")}
      </p>
      <InfoTooltip content={FIELD_TOOLTIPS.cctp_capabilities} />
    </div>
  );
};
