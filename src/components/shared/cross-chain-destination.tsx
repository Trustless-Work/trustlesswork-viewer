"use client";

import { DetailRow } from "@/components/shared/detail-row";
import { InfoTooltip } from "@/components/shared/info-tooltip";
import { CctpChainIcon } from "@/components/shared/cctp-chain-icon";
import { FIELD_TOOLTIPS } from "@/lib/escrow-constants";
import { ADDRESS_CHARS } from "@/lib/format-address";
import type { CrossChainDestination } from "@/lib/cctp";
import { cn } from "@/lib/utils";

interface CrossChainDestinationBlockProps {
  destination: CrossChainDestination;
  /**
   * `card` — bordered block for TitleCard (single-release).
   * `inline` — nested under milestone receiver rows (multi-release).
   */
  variant?: "card" | "inline";
  className?: string;
  addressChars?: number;
}

/**
 * Shows a registered CCTP payout destination.
 * Render only when a destination exists — unset = Stellar payout (no UI).
 */
export const CrossChainDestinationBlock = ({
  destination,
  variant = "card",
  className,
  addressChars = ADDRESS_CHARS.md,
}: CrossChainDestinationBlockProps) => {
  const chainValue = (
    <span className="inline-flex min-w-0 items-center gap-2 leading-none">
      <CctpChainIcon
        domain={destination.destinationDomain}
        size="sm"
        withTooltip={false}
      />
      <span className="truncate text-sm font-medium leading-none">
        {destination.domainName}
        <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">
          ({destination.destinationDomain})
        </span>
      </span>
    </span>
  );

  const body = (
    <div className="flex flex-col gap-1">
      <DetailRow
        label="Destination chain"
        value={chainValue}
        tooltip={FIELD_TOOLTIPS.cctp_destination_domain}
      />
      <DetailRow
        label="Mint recipient"
        value={destination.recipient}
        tooltip={FIELD_TOOLTIPS.cctp_mint_recipient}
        canCopy
        isAddress
        addressChars={addressChars}
      />
      <DetailRow
        label="Max forwarding fee"
        value={destination.maxFeeFormatted}
        tooltip={FIELD_TOOLTIPS.cctp_max_fee}
      />
    </div>
  );

  if (variant === "inline") {
    return (
      <div
        className={cn(
          "mt-2 rounded-xl border border-border/80 bg-muted/30 px-3 py-2.5",
          className,
        )}
      >
        <div className="mb-2 flex h-5 items-center gap-2">
          <CctpChainIcon
            domain={destination.destinationDomain}
            size="sm"
            withTooltip={false}
          />
          <span className="text-xs font-medium leading-none text-foreground">
            Cross-chain payout
          </span>
          <span className="font-mono text-[10px] uppercase leading-none tracking-wide text-muted-foreground">
            CCTP
          </span>
          <InfoTooltip content={FIELD_TOOLTIPS.cross_chain_destination} />
        </div>
        {body}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "rounded-2xl border border-border bg-muted/30 p-4",
        className,
      )}
    >
      <div className="mb-3 flex h-6 items-center gap-2.5">
        <CctpChainIcon
          domain={destination.destinationDomain}
          size="md"
          withTooltip={false}
        />
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="truncate text-sm font-medium leading-none">
            Cross-chain payout
          </span>
          <span className="shrink-0 rounded-4xl border border-border px-1.5 py-0.5 font-mono text-[10px] uppercase leading-none tracking-wide text-muted-foreground">
            CCTP · {destination.domainName}
          </span>
          <InfoTooltip content={FIELD_TOOLTIPS.cross_chain_destination} />
        </div>
      </div>
      {body}
    </div>
  );
};
