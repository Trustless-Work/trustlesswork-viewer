import { Contract, xdr, Address } from "@stellar/stellar-sdk";
import { NetworkType, getNetworkConfig } from "@/lib/network-config";

// Define types for the escrow data map
interface EscrowKey {
  symbol: string;
}

export interface EscrowValue {
  i128?: string | { hi: number | string; lo: number | string };
  u128?: string | { hi: number | string; lo: number | string };
  u32?: number;
  u64?: string | number;
  i64?: string | number;
  string?: string;
  address?: string;
  bool?: boolean;
  bytes?: string;
  vec?: EscrowMapEntry[]; // For nested structures like milestones
  map?: EscrowMapEntry[]; // Ensure map is an array
}

interface EscrowMapEntry {
  key: EscrowKey;
  val: EscrowValue;
  map?: EscrowMapEntry[];
}

export type EscrowMap = EscrowMapEntry[];

interface StorageEntry {
  key: { vec?: { symbol: string }[]; symbol?: string };
  val: { map?: EscrowMapEntry[] };
}

// Possible keys the escrow contract might use
const ESCROW_KEYS = ["Escrow", "EscrowData", "escrow", "State", "Data"];

function matchesEscrowKey(entry: StorageEntry): boolean {
  for (const k of ESCROW_KEYS) {
    // Vec format: { vec: [{ symbol: "Escrow" }] }
    if (entry.key?.vec && entry.key.vec[0]?.symbol === k) return true;
    // Symbol format: { symbol: "Escrow" }
    if (entry.key?.symbol === k) return true;
  }
  return false;
}

/**
 * Build a LedgerKey for persistent ContractData with a Vec[Symbol] key.
 * This is how Soroban DataKey enum variants are stored (e.g. DataKey::Escrow).
 * Optional `index` appends a U32 (e.g. Multi Release `CrossChainDestination(i)`).
 */
function buildPersistentEscrowLedgerKey(
  contractId: string,
  keySymbol: string,
  index?: number,
): string {
  const keyParts = [xdr.ScVal.scvSymbol(keySymbol)];
  if (typeof index === "number") {
    keyParts.push(xdr.ScVal.scvU32(index));
  }
  const ledgerKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec(keyParts),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
  return ledgerKey.toXDR("base64");
}

/**
 * Try reading the escrow from persistent storage.
 * Used as a fallback when contract_instance.storage is null (new contracts).
 */
async function fetchFromPersistentStorage(
  contractId: string,
  rpcUrl: string,
): Promise<EscrowMap | null> {
  for (const keySymbol of ESCROW_KEYS) {
    let keyBase64: string;
    try {
      keyBase64 = buildPersistentEscrowLedgerKey(contractId, keySymbol);
    } catch {
      continue;
    }

    const requestBody = {
      jsonrpc: "2.0",
      id: 8675309,
      method: "getLedgerEntries",
      params: {
        keys: [keyBase64],
        xdrFormat: "json",
      },
    };

    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    if (!res.ok) continue;

    const json = await res.json();
    if (json.error || !json.result?.entries?.length) continue;

    const entry = json.result.entries[0];
    const val = entry?.dataJson?.contract_data?.val;

    console.log(
      `[DEBUG] Persistent storage (key="${keySymbol}"):`,
      JSON.stringify(val, null, 2),
    );

    if (val?.map && Array.isArray(val.map)) {
      return val.map as EscrowMap;
    }
  }
  return null;
}

export async function getLedgerKeyContractCode(
  contractId: string,
  network: NetworkType = "testnet",
): Promise<EscrowMap> {
  const networkConfig = getNetworkConfig(network);
  const { rpcUrl } = networkConfig;

  // ── Step 1: fetch contract instance storage ──────────────────────────────
  const instanceKey = new Contract(contractId).getFootprint();
  const instanceKeyBase64 = instanceKey.toXDR("base64");

  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 8675309,
      method: "getLedgerEntries",
      params: { keys: [instanceKeyBase64], xdrFormat: "json" },
    }),
  });

  if (!res.ok) {
    throw new Error(`RPC request failed (HTTP ${res.status})`);
  }

  const json = await res.json();

  if (json.error) {
    throw new Error(json.error.message || "RPC returned an error");
  }

  const entry = json.result?.entries?.[0];
  if (!entry) {
    throw new Error(
      "Contract not found. Check the contract ID and selected network.",
    );
  }

  const contractData = entry?.dataJson?.contract_data?.val?.contract_instance;
  if (!contractData) {
    throw new Error("Contract is not a Soroban instance contract.");
  }

  const storage = contractData.storage;

  // ── Step 2: try instance storage first ───────────────────────────────────
  if (storage && Array.isArray(storage)) {
    console.log(
      "[DEBUG] Raw contract instance storage:",
      JSON.stringify(storage, null, 2),
    );

    const escrowEntry = storage.find((s: StorageEntry) => matchesEscrowKey(s));

    if (escrowEntry) {
      if (!escrowEntry.val?.map || !Array.isArray(escrowEntry.val.map)) {
        return [];
      }
      return escrowEntry.val.map as EscrowMap;
    }
  }

  // ── Step 3: instance storage is null/empty → try persistent storage ──────
  // New contract versions store escrow data via env.storage().persistent()
  const persistentMap = await fetchFromPersistentStorage(contractId, rpcUrl);
  if (persistentMap !== null) {
    return persistentMap;
  }

  throw new Error(
    "Escrow data not found in contract storage. " +
      "This contract may not be a Trustless Work escrow, or the contract schema has changed.",
  );
}

/**
 * Read the deployed WASM hash from the contract instance (`executable.wasm`).
 * Soft-fails to null when the instance is missing or unreadable.
 */
export async function getContractWasmHash(
  contractId: string,
  network: NetworkType = "testnet",
): Promise<string | null> {
  const { rpcUrl } = getNetworkConfig(network);

  let instanceKeyBase64: string;
  try {
    instanceKeyBase64 = new Contract(contractId).getFootprint().toXDR("base64");
  } catch {
    return null;
  }

  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 8675312,
        method: "getLedgerEntries",
        params: {
          keys: [instanceKeyBase64],
          xdrFormat: "json",
        },
      }),
    });

    if (!res.ok) return null;

    const json = await res.json();
    if (json.error || !json.result?.entries?.length) return null;

    const executable =
      json.result.entries[0]?.dataJson?.contract_data?.val?.contract_instance
        ?.executable;
    const wasm =
      typeof executable?.wasm === "string"
        ? executable.wasm
        : typeof executable?.wasm_hash === "string"
          ? executable.wasm_hash
          : null;

    return wasm ? String(wasm).toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Read optional `DataKey::FundedAmount` (v2 persistent). Absent before first fund.
 * Returns the raw EscrowValue (typically i128) or null when the key is missing.
 */
export async function getFundedAmount(
  contractId: string,
  network: NetworkType = "testnet",
): Promise<EscrowValue | null> {
  const { rpcUrl } = getNetworkConfig(network);

  let keyBase64: string;
  try {
    keyBase64 = buildPersistentEscrowLedgerKey(contractId, "FundedAmount");
  } catch {
    return null;
  }

  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 8675310,
      method: "getLedgerEntries",
      params: {
        keys: [keyBase64],
        xdrFormat: "json",
      },
    }),
  });

  if (!res.ok) return null;

  const json = await res.json();
  if (json.error || !json.result?.entries?.length) return null;

  const val = json.result.entries[0]?.dataJson?.contract_data?.val;
  if (!val || typeof val !== "object") return null;
  return val as EscrowValue;
}

/**
 * Read optional `DataKey::CrossChainDestination` (CCTP).
 * - Single Release: unit key `CrossChainDestination`
 * - Multi Release: `CrossChainDestination(milestoneIndex)`
 * Soft-fails to null when absent (non-CCTP wasm or unset destination).
 */
export async function getCrossChainDestinationRaw(
  contractId: string,
  network: NetworkType = "testnet",
  milestoneIndex?: number,
): Promise<EscrowValue | null> {
  const { rpcUrl } = getNetworkConfig(network);

  let keyBase64: string;
  try {
    keyBase64 = buildPersistentEscrowLedgerKey(
      contractId,
      "CrossChainDestination",
      milestoneIndex,
    );
  } catch {
    return null;
  }

  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 8675311,
        method: "getLedgerEntries",
        params: {
          keys: [keyBase64],
          xdrFormat: "json",
        },
      }),
    });

    if (!res.ok) return null;

    const json = await res.json();
    if (json.error || !json.result?.entries?.length) return null;

    const val = json.result.entries[0]?.dataJson?.contract_data?.val;
    if (!val || typeof val !== "object") return null;
    return val as EscrowValue;
  } catch {
    return null;
  }
}
