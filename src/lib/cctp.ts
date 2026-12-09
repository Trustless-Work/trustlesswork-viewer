/**
 * Circle CCTP (cross-chain payout) helpers for escrow viewer display.
 *
 * Two independent features:
 * 1. **Receiver destination** — stored on-chain; used on release only.
 * 2. **Dispute / withdraw payouts** — per-transaction only; never stored.
 *    See docs/CCTP_INTEGRATION.md and the dispute-withdraw frontend guide.
 */

/** CCTP destination domains accepted by Trustless Work contracts. */
export const CCTP_DOMAIN_NAMES = {
  0: "Ethereum",
  1: "Avalanche",
  2: "OP",
  3: "Arbitrum",
  5: "Solana",
  6: "Base",
  7: "Polygon PoS",
} as const;

export type CctpDomainId = keyof typeof CCTP_DOMAIN_NAMES;

/** Circle USDC Stellar Asset Contract IDs (token address, not the name). */
export const CIRCLE_USDC_SAC = {
  testnet: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  mainnet: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
} as const;

/**
 * Escrow WASM hashes that support dispute/withdraw cross-chain entries
 * (factories of 2026-12-08 on testnet). Mainnet not deployed yet.
 */
export const CCTP_DISPUTE_PAYOUT_WASM_HASHES = new Set([
  // testnet single — 2026-12-08
  "20acea4875ad1fa39b538e922f2561b5df7685cafe871958e87693e6d259b9c3",
  // testnet multi — 2026-12-08
  "e0cfb835862c4bef48e4f308b08d2a4b2fcd163a4ceb6c6e608b9afa604a65bf",
]);

/**
 * Escrow WASM hashes known to support receiver-registered destinations
 * (release CCTP) but not dispute/withdraw cross-chain entries.
 */
export const CCTP_RECEIVER_ONLY_WASM_HASHES = new Set([
  // testnet current (2026-11-26)
  "06c502e3821749576526013f479a202e03a0f4f827e30db91e6c3b4d0d8e66ae",
  "fbf8d3b734469893e804539cf15f544d2dd2af4585b7f783428807a290c03707",
  // testnet previous (2026-11-18)
  "28b9c93555699feb29a4170ff02eee7212aa1fed45e7a3f41b189024c72be243",
  "9539d85456a010bed9f79b069d9ec0adaeab959f9bc3d96c5e973892fbdf1597",
  // mainnet (2026-11-24) — receiver destination only
  "48cc3fae079fe0c959fd6049539c87737bdccace368f2f910988d443624b3deb",
  "4cb1fd3e443dbdfca99299dfad1529a56e97f5c39da62381a39202bdef6f4a26",
]);

export type CctpWasmSupport = "dispute-payouts" | "receiver-destination" | "unknown";

export interface CctpCapabilities {
  wasmHash: string | null;
  wasmSupport: CctpWasmSupport;
  /** Receiver can register a stored destination used on release. */
  receiverDestination: boolean;
  /** Dispute resolver can send resolve/withdraw entries cross-chain (per tx). */
  disputePayouts: boolean;
  /** Escrow trustline SAC is Circle USDC for this network. */
  circleUsdc: boolean;
}

export function classifyCctpWasm(wasmHash: string | null | undefined): CctpWasmSupport {
  if (!wasmHash) return "unknown";
  const hash = wasmHash.toLowerCase();
  if (CCTP_DISPUTE_PAYOUT_WASM_HASHES.has(hash)) return "dispute-payouts";
  if (CCTP_RECEIVER_ONLY_WASM_HASHES.has(hash)) return "receiver-destination";
  return "unknown";
}

export function isCircleUsdcSac(
  contractId: string | null | undefined,
  network: "testnet" | "mainnet",
): boolean {
  if (!contractId) return false;
  return contractId === CIRCLE_USDC_SAC[network];
}

export function buildCctpCapabilities(input: {
  wasmHash: string | null;
  network: "testnet" | "mainnet";
  tokenContractId: string | null | undefined;
  /** True when a destination is already stored (proves receiver CCTP path exists). */
  hasStoredDestination?: boolean;
}): CctpCapabilities {
  const wasmSupport = classifyCctpWasm(input.wasmHash);
  const circleUsdc = isCircleUsdcSac(input.tokenContractId, input.network);
  const disputePayouts = wasmSupport === "dispute-payouts";
  const receiverDestination =
    disputePayouts ||
    wasmSupport === "receiver-destination" ||
    Boolean(input.hasStoredDestination);

  return {
    wasmHash: input.wasmHash,
    wasmSupport,
    receiverDestination,
    disputePayouts,
    circleUsdc,
  };
}

/** Official-style chain icons under `/public/chains`. */
export const CCTP_DOMAIN_ICONS = {
  0: "/chains/ethereum.svg",
  1: "/chains/avalanche.svg",
  2: "/chains/optimism.svg",
  3: "/chains/arbitrum.svg",
  5: "/chains/solana.svg",
  6: "/chains/base.svg",
  7: "/chains/polygon.svg",
} as const satisfies Record<CctpDomainId, string>;

export function getCctpDomainIcon(domain: number): string | null {
  if (domain in CCTP_DOMAIN_ICONS) {
    return CCTP_DOMAIN_ICONS[domain as CctpDomainId];
  }
  return null;
}

export interface CctpChainSummaryItem {
  domain: number;
  name: string;
  icon: string | null;
  /** How many destinations (milestones / escrow) use this chain. */
  count: number;
}

/**
 * Unique CCTP chains used by an escrow — single destination and/or per-milestone.
 * Ordered by first appearance.
 */
export function collectCctpChainSummary(input: {
  crossChainDestination?: CrossChainDestination | null;
  milestones?: Array<{ crossChainDestination?: CrossChainDestination | null }>;
}): CctpChainSummaryItem[] {
  const order: number[] = [];
  const counts = new Map<number, number>();

  const push = (destination: CrossChainDestination | null | undefined) => {
    if (!destination) return;
    const domain = destination.destinationDomain;
    if (!counts.has(domain)) {
      order.push(domain);
      counts.set(domain, 1);
    } else {
      counts.set(domain, (counts.get(domain) ?? 0) + 1);
    }
  };

  push(input.crossChainDestination);
  for (const milestone of input.milestones ?? []) {
    push(milestone.crossChainDestination);
  }

  return order.map((domain) => ({
    domain,
    name: getCctpDomainName(domain),
    icon: getCctpDomainIcon(domain),
    count: counts.get(domain) ?? 1,
  }));
}

export interface CrossChainDestination {
  destinationDomain: number;
  /** Human-readable chain name when known. */
  domainName: string;
  /** Decoded recipient on the destination chain (0x… or Solana base58). */
  recipient: string;
  /** Raw mint_recipient hex (32 bytes), for copy/debug. */
  mintRecipientHex: string;
  /** Forwarding fee cap in token units (Stellar decimals, typically 7). */
  maxFeeFormatted: string;
  /** Raw max_fee in stroops / smallest units. */
  maxFeeRaw: string;
}

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Encode bytes to Bitcoin/Solana-style base58. */
export function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";

  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;

  const size = Math.ceil(((bytes.length - zeros) * 138) / 100) + 1;
  const encoded = new Uint8Array(size);
  let length = 0;

  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i]!;
    let j = 0;
    for (let k = size - 1; (carry !== 0 || j < length) && k >= 0; k--, j++) {
      carry += 256 * encoded[k]!;
      encoded[k] = carry % 58;
      carry = (carry / 58) | 0;
    }
    length = j;
  }

  let start = size - length;
  while (start < size && encoded[start] === 0) start++;

  let result = "1".repeat(zeros);
  for (let i = start; i < size; i++) {
    result += BASE58_ALPHABET[encoded[i]!]!;
  }
  return result;
}

export function getCctpDomainName(domain: number): string {
  if (domain in CCTP_DOMAIN_NAMES) {
    return CCTP_DOMAIN_NAMES[domain as CctpDomainId];
  }
  return `Domain ${domain}`;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, "").toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/.test(clean)) {
    throw new Error("Invalid hex");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Decode Circle mint_recipient (32 bytes) for display.
 * EVM domains: last 20 bytes as 0x… address.
 * Solana (5): full 32 bytes as base58.
 */
export function decodeMintRecipient(
  hexBytes: string,
  destinationDomain: number,
): string {
  const bytes = hexToBytes(hexBytes);
  if (bytes.length !== 32) {
    return hexBytes.startsWith("0x") ? hexBytes : `0x${hexBytes}`;
  }

  if (destinationDomain === 5) {
    return encodeBase58(bytes);
  }

  const evm = bytes.slice(12);
  return `0x${Array.from(evm, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function formatCctpMaxFee(
  raw: string | number | bigint,
  decimals = 7,
): string {
  let value: bigint;
  try {
    value = typeof raw === "bigint" ? raw : BigInt(String(raw));
  } catch {
    return String(raw);
  }

  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const base = BigInt(10) ** BigInt(decimals);
  const whole = abs / base;
  const fraction = abs % base;
  const fracStr = fraction.toString().padStart(decimals, "0").replace(/0+$/, "");
  const formatted = fracStr.length > 0 ? `${whole}.${fracStr}` : whole.toString();
  return negative ? `-${formatted}` : formatted;
}

export interface RawCrossChainDestinationMap {
  destination_domain?: { u32?: number };
  max_fee?: { i128?: string | { hi?: number | string; lo?: number | string } };
  mint_recipient?: { bytes?: string };
}

function i128RawToString(
  raw: string | { hi?: number | string; lo?: number | string } | undefined,
): string | null {
  if (raw == null) return null;
  if (typeof raw === "string") return raw;
  try {
    const hi = BigInt(String(raw.hi ?? 0));
    const lo = BigInt(String(raw.lo ?? 0));
    return ((hi << BigInt(64)) + lo).toString();
  } catch {
    return null;
  }
}

/**
 * Parse RPC JSON map for `CrossChainDestination` into a display model.
 * Returns null when required fields are missing or invalid.
 */
export function parseCrossChainDestination(
  val: unknown,
  decimals = 7,
): CrossChainDestination | null {
  if (!val || typeof val !== "object") return null;

  const mapEntries = (val as { map?: Array<{ key?: { symbol?: string }; val?: unknown }> })
    .map;
  if (!Array.isArray(mapEntries)) return null;

  const record: Record<string, unknown> = {};
  for (const entry of mapEntries) {
    const sym = entry.key?.symbol;
    if (sym) record[sym] = entry.val;
  }

  const domainVal = record.destination_domain as { u32?: number } | undefined;
  const domain = domainVal?.u32;
  if (typeof domain !== "number") return null;

  const recipientVal = record.mint_recipient as { bytes?: string } | undefined;
  const mintHex = recipientVal?.bytes;
  if (typeof mintHex !== "string" || !mintHex) return null;

  const maxFeeVal = record.max_fee as
    | { i128?: string | { hi?: number | string; lo?: number | string } }
    | undefined;
  const maxFeeRaw = i128RawToString(maxFeeVal?.i128);
  if (maxFeeRaw == null) return null;

  let recipient: string;
  try {
    recipient = decodeMintRecipient(mintHex, domain);
  } catch {
    recipient = mintHex.startsWith("0x") ? mintHex : `0x${mintHex}`;
  }

  return {
    destinationDomain: domain,
    domainName: getCctpDomainName(domain),
    recipient,
    mintRecipientHex: mintHex.startsWith("0x") ? mintHex : `0x${mintHex}`,
    maxFeeFormatted: formatCctpMaxFee(maxFeeRaw, decimals),
    maxFeeRaw,
  };
}
