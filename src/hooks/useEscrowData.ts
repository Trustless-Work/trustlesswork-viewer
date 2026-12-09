// src/hooks/useEscrowData.ts
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  getContractWasmHash,
  getCrossChainDestinationRaw,
  getFundedAmount,
  getLedgerKeyContractCode,
  type EscrowMap,
  type EscrowValue,
} from "@/utils/ledgerkeycontract";
import {
  detectEscrowVersion,
  organizeEscrowData,
  type OrganizedEscrowData,
} from "@/mappers/escrow-mapper";
import { isValidEscrowMap } from "@/lib/resolve-escrow";
import type { NetworkType } from "@/lib/network-config";
import {
  buildCctpCapabilities,
  parseCrossChainDestination,
} from "@/lib/cctp";

const ESCROW_TOAST_ID = "escrow-fetch";

/** CCTP max_fee is stored in Stellar stroops (7 decimals) per contract docs. */
const CCTP_FEE_DECIMALS = 7;

function hasAnyStoredDestination(organized: OrganizedEscrowData): boolean {
  if (organized.crossChainDestination) return true;
  return organized.milestones.some((m) => Boolean(m.crossChainDestination));
}

/**
 * Soft-enrich organized escrow with CCTP destinations + wasm capabilities (v2 only).
 * Never throws — missing keys / non-CCTP wasm leave fields unset.
 */
async function enrichWithCctp(
  organized: OrganizedEscrowData,
  contractId: string,
  network: NetworkType,
): Promise<OrganizedEscrowData> {
  if (organized.version !== "v2") return organized;

  let next: OrganizedEscrowData = organized;

  if (organized.escrowType === "single-release") {
    const raw = await getCrossChainDestinationRaw(contractId, network);
    const destination = parseCrossChainDestination(raw, CCTP_FEE_DECIMALS);
    if (destination) {
      next = { ...next, crossChainDestination: destination };
    }
  } else {
    const destinations = await Promise.all(
      organized.milestones.map((_, index) =>
        getCrossChainDestinationRaw(contractId, network, index),
      ),
    );

    let changed = false;
    const milestones = organized.milestones.map((milestone, index) => {
      const destination = parseCrossChainDestination(
        destinations[index],
        CCTP_FEE_DECIMALS,
      );
      if (!destination) return milestone;
      changed = true;
      return { ...milestone, crossChainDestination: destination };
    });

    if (changed) {
      next = { ...next, milestones };
    }
  }

  const wasmHash = await getContractWasmHash(contractId, network);
  const cctpCapabilities = buildCctpCapabilities({
    wasmHash,
    network,
    tokenContractId: next.trustline.contractId,
    hasStoredDestination: hasAnyStoredDestination(next),
  });

  return { ...next, cctpCapabilities };
}

/**
 * Loads raw escrow contract storage and maps it to OrganizedEscrowData for UI.
 * Purely client-side; no caching layer yet.
 *
 * Hard failures surface via `error` so the page can auto-switch / redirect;
 * success still uses a short Sonner toast.
 */
export function useEscrowData(
  contractId: string,
  network: NetworkType,
) {
  const [raw, setRaw] = useState<EscrowMap | null>(null);
  const [organized, setOrganized] = useState<OrganizedEscrowData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!contractId) return;
    setLoading(true);
    setError(null);

    toast.loading("Loading escrow", {
      id: ESCROW_TOAST_ID,
      description: "Fetching contract data from the network.",
    });

    try {
      const data = await getLedgerKeyContractCode(contractId, network);

      if (!data.length || !isValidEscrowMap(data)) {
        setRaw(null);
        setOrganized(null);
        const message = "This is not a valid Trustless Work escrow.";
        setError(message);
        toast.dismiss(ESCROW_TOAST_ID);
        return;
      }

      let fundedAmount: EscrowValue | null = null;
      if (detectEscrowVersion(data) === "v2") {
        fundedAmount = await getFundedAmount(contractId, network);
      }

      setRaw(data);
      const base = organizeEscrowData(data, contractId, network, fundedAmount);
      if (!base) {
        setOrganized(null);
        toast.dismiss(ESCROW_TOAST_ID);
        return;
      }

      // Show escrow immediately; CCTP enrichment is best-effort and must not block.
      setOrganized(base);
      toast.success("Escrow loaded", {
        id: ESCROW_TOAST_ID,
        description: "Contract details are ready to view.",
      });

      try {
        const enriched = await enrichWithCctp(base, contractId, network);
        setOrganized(enriched);
      } catch {
        // Keep base organized data — CCTP is optional display only.
      }
    } catch (e) {
      setRaw(null);
      setOrganized(null);
      const message =
        e instanceof Error ? e.message : "Failed to fetch escrow data";
      setError(message);
      // Leave toast dismissal to the page recover flow (auto-switch / redirect)
      toast.dismiss(ESCROW_TOAST_ID);
    } finally {
      setLoading(false);
    }
  }, [contractId, network]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { raw, organized, loading, error, refresh };
}
