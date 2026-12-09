# Frontend guide: cross-chain (CCTP) payouts in Resolve Dispute and Withdraw Remaining Funds

**Audience:** frontend developers at Trustless Work and the AI assistants that help them.
**Goal:** know everything a frontend must show, validate and handle for this feature.
**Checked against the code on:** 2026-12-10.

Sources of truth:
- Contracts: `trustlesswork-smart-contract-stellar`, branches `single-release-main-v2-cctp` @ `fbbf913` and `multi-release-main-v2-cctp` @ `fd0db67`. The testnet variants are `*-develop-v2-cctp`.
- Core API: `trustlesswork-core-api#105`.
- SDKs: `trustlesswork-sdk-js#2` (`@trustless-work/escrow-js`) and `trustlesswork-sdk-react#9` (`@trustless-work/escrow`).
- Reference UI: backoffice PR `trustlesswork-backoffice#243`.

If this guide and the code disagree, the code wins.

---

## 1. What the feature is

Until now, an escrow could pay **on another chain** in one case only: the **receiver** registered a cross-chain destination, and the release burned their share on Stellar. Circle's Forwarding Service then minted it as USDC on the destination chain. That feature still exists and doesn't change (section 10).

**New:** the **dispute resolver** can pay **any entry** of **Resolve Dispute** and **Withdraw Remaining Funds** as native USDC on another chain:
- Each entry is either a Stellar entry `{ address, amount }` or a cross-chain entry `{ amount, crossChain: { destinationDomain, recipientAddress } }`.
- A cross-chain entry has **no Stellar address**.
- Both kinds can be **mixed in one call**.
- The dispute resolver signs once, on Stellar. Nobody signs on the destination chain: the recipient just receives USDC there.
- **Nothing is stored on-chain.** The chain and address apply to that one transaction.

---

## 2. Availability (check before showing the feature)

| Network | Escrows that support cross-chain entries |
|---|---|
| Testnet | Escrows deployed from the factories of 2026-12-08: Single `CD4UZWN7MRMW7B6C74F6ES4YMKTZGGN6UBRSDCA5QKNQSRZYS6EPTZEQ` (escrow wasm `20acea4875ad1fa39b538e922f2561b5df7685cafe871958e87693e6d259b9c3`), Multi `CCDDHX3DIEMW7LPXYSJ5QDNCRDGH7POPWT5FTKJY65KUMT5IYJUKNG4W` (escrow wasm `e0cfb835862c4bef48e4f308b08d2a4b2fcd163a4ceb6c6e692b9afa604a65bf`). |
| Mainnet | **Not yet.** The mainnet factories of 2026-11-24 support only the receiver destination. Once the new version is deployed, its factory IDs and wasm hashes go here: `<MAINNET_SINGLE_FACTORY>` / `<MAINNET_MULTI_FACTORY>`. |

Older escrows answer `409 CCTP_NOT_SUPPORTED_BY_ESCROW` when a request has a cross-chain entry. That includes escrows on older CCTP contracts that do support the receiver destination. The same request without cross-chain entries works on every v2 escrow.

**How a frontend can tell in advance.** The API's escrow read has no field for this: `contractVersion` only says `v1`/`v2`. Two options:
1. Show the option and handle `409 CCTP_NOT_SUPPORTED_BY_ESCROW` with a clear message. This is what the backoffice does.
2. Read the escrow's wasm hash from Stellar RPC (`getLedgerEntries` on the contract instance) and compare it with the hashes in the table above.

**The escrow token must be Circle's USDC.** The contract asks Circle's own contract whether it can burn the token. The check uses the token's **contract address**, so a token named "USDC" from another issuer is rejected. A frontend should hide or disable the cross-chain option when `escrow.trustline.address` is not:

| Network | USDC SAC contract | Issuer |
|---|---|---|
| Testnet | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` |
| Mainnet | `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` | `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN` |

If a request goes through anyway, the contract rejects it with `ESCROW_CROSS_CHAIN_UNSUPPORTED_BURN_TOKEN` (422). The API does not pre-check the token.

---

## 3. When each action is allowed (UI visibility)

These are contract rules. The API and the contract reject anything else.

### Resolve Dispute
- **Who:** a wallet in `roles.disputeResolvers`.
- **Single Release:** the escrow is disputed and not yet resolved.
- **Multi Release:** each milestone in `milestoneIndexes` is disputed and not yet resolved. The indexes must be unique and must exist. One call resolves all of them with the same distributions.

### Withdraw Remaining Funds
- **Who:** a wallet in `roles.disputeResolvers`.
- **Single Release:** the escrow is **released, or its dispute is resolved**.
- **Multi Release:** the escrow has at least one milestone, and **every** milestone is released or dispute-resolved.
- A previous dispute is **not** required. A plain release is enough. Older UIs wrongly required a dispute; the backoffice fixed this in PR #243.
- It is blocked while a dispute is open and unresolved.
- Only show it when the escrow still has a balance above 0.

Reference logic from the backoffice:

```ts
// Single Release
canWithdrawRemainingFunds =
  isDisputeResolver && balance > 0 && (escrow.released || escrow.dispute.resolved);

// Multi Release
canWithdrawRemainingFunds =
  isDisputeResolver &&
  balance > 0 &&
  milestones.length > 0 &&
  milestones.every((m) => m.released || m.dispute?.resolved);
```

Placement: the backoffice shows Withdraw Remaining in the "Releases & Disputes" group, next to Resolve Dispute, not under "Funding". It is a payout, not a deposit.

---

## 4. Validation rules (run them before building the transaction)

### 4.1 The list of entries
| Rule | Detail | Rejected with |
|---|---|---|
| At least 1 entry | | `400 BAD_REQUEST` |
| At most 50 entries per call | Counts Stellar and cross-chain entries together | `400 BAD_REQUEST` |
| **At most 5 cross-chain entries per call** | Each one adds a CCTP burn to the transaction | `422 CCTP_TOO_MANY_CROSS_CHAIN_PAYOUTS` (contract: `ESCROW_TOO_MANY_CROSS_CHAIN_PAYOUTS`) |
| No duplicate Stellar addresses | Stellar entries are unique by address. Cross-chain entries may repeat a recipient. | `400 BAD_REQUEST` |
| Every amount > 0 | Human units, up to 7 decimals | `400 BAD_REQUEST` (negative) or `ESCROW_AMOUNTS_TO_TRANSFER_SHOULD_BE_POSITIVE` (zero) |

### 4.2 The total
| Action | The sum of all entries (Stellar + cross-chain) must be |
|---|---|
| Resolve, Single | **exactly** the escrow's current balance |
| Resolve, Multi | **exactly** the sum of the `amount` of the selected milestones (the escrow must hold at least that) |
| Withdraw, Single and Multi | **exactly** the escrow's current balance |

A mismatch fails with `ESCROW_DISTRIBUTIONS_MUST_EQUAL_BALANCE`, or with `ESCROW_INSUFFICIENT_FUNDS_FOR_RESOLUTION` when the escrow holds less than the total.

**Use the on-chain balance.** The `balance` on the API's escrow reads is projected from indexed events, so it can lag behind. For the exact-match check, read the live balance with `GET /escrow/{type}/v2/escrow-balances`, which reads the chain. A frontend can offer a "fill the rest" helper that puts the remaining amount on the last row.

### 4.3 Each Stellar entry
- `address`: a valid Stellar public key (`G…`, StrKey).

### 4.4 Each cross-chain entry
| Field | Rule |
|---|---|
| `address` | Leave it out. If it is sent, it is ignored. |
| `crossChain.destinationDomain` | One of `0` Ethereum, `1` Avalanche, `2` OP, `3` Arbitrum, `5` Solana, `6` Base, `7` Polygon. Anything else: `422 CCTP_INVALID_DESTINATION_DOMAIN`. |
| `crossChain.recipientAddress`, EVM domains | `/^0x[0-9a-fA-F]{40}$/`, not the zero address. No checksum check. Otherwise `422 CCTP_INVALID_RECIPIENT`. |
| `crossChain.recipientAddress`, Solana (5) | The recipient's **wallet** address: base58, 32 bytes. The backoffice uses `/^[1-9A-HJ-NP-Za-km-z]{32,44}$/`. The API derives the USDC token account itself, so don't ask for a token account. Otherwise `422 CCTP_INVALID_RECIPIENT`. |
| Escrow token | Circle's USDC for the network (section 2). |

### 4.5 The forwarding fee (per cross-chain entry)
- Get it with `GET /cctp/fee-quote/{destinationDomain}`, which returns `{ destinationDomain, estimatedFeeUsdc }`. This is the same `max_fee` the API will use when it builds the transaction (Circle's live quote plus the API's 10% margin).
- **Rule:** the fee must be **≤ 10% of what that entry receives after fees**:

```ts
// platformFee is the escrow's platform fee in percent (0–100), as the API exposes it.
// The Trustless Work fee is 0.3% (30 bps).
const receivedAfterFees = amount * (1 - 0.003 - platformFee / 100);
const ok = estimatedFeeUsdc <= receivedAfterFees / 10;
// Smallest amount that passes: amount >= (estimatedFeeUsdc * 10) / (1 - 0.003 - platformFee / 100)
```

- Otherwise the API answers `422 CCTP_MAX_FEE_EXCEEDS_CAP` (contract: `ESCROW_CROSS_CHAIN_MAX_FEE_EXCEEDS_CAP`). Its message names the recipient and suggests paying that entry on Stellar or giving it a larger share.
- The quote changes over time. Check it again at submit, and treat the API's answer as final.
- If Circle's fee API is down, the API answers `503` (`CCTP_FORWARDING_FEE_UNAVAILABLE`, `CCTP_IRIS_ERROR` or `CCTP_IRIS_UNREACHABLE`). These are safe to retry.

---

## 5. What the recipient actually gets (show it in the UI)

For each entry the contract does this:
1. It takes the Trustless Work fee (0.3%) and the platform fee from the total, on Stellar.
2. Each entry gets its proportional share of what is left. Integer rounding goes to the last Stellar entry, or to the last cross-chain entry when none is on Stellar.
3. For a cross-chain entry, CCTP carries **6 decimals** and Stellar USDC has 7. The remainder below the 6th decimal goes to the **escrow's platform address**.
4. Circle deducts the forwarding fee from the USDC minted on the destination chain.

So a cross-chain recipient gets about `amount × (1 − 0.003 − platformFee%) − forwarding fee`, rounded down to 6 decimals.

UX recommendations:
- Show the estimated fee next to each cross-chain row. The backoffice text is: "Forwarding fee ~$X USDC, taken from this payout. It must stay under 10% of what the payout receives."
- **A wrong `recipientAddress` loses the funds:** no escrow role can recover them. Show a confirmation step that repeats the chain and the address.
- The dispute resolver needs only their Stellar wallet. No EVM or Solana wallet is involved.

---

## 6. API

The base paths are `/escrow/single-release/v2` and `/escrow/multi-release/v2`. Authentication is the same as for the other endpoints.

| Action | Endpoint | Body |
|---|---|---|
| Resolve (Single) | `POST /escrow/single-release/v2/resolve-dispute` | `{ contractId, disputeResolver, distributions }` |
| Resolve (Multi) | `POST /escrow/multi-release/v2/resolve-dispute` | `{ contractId, disputeResolver, milestoneIndexes, distributions }` |
| Withdraw | `POST /escrow/{type}/v2/withdraw-remaining-funds` | `{ contractId, disputeResolver, distributions }` |
| Fee preview | `GET /cctp/fee-quote/{destinationDomain}` | returns `{ destinationDomain, estimatedFeeUsdc }` |
| Submit | `POST /stellar/send-transaction` | `{ signedXdr }` → `{ txHash, … }` |
| Track the transfer | `GET /cctp/attestation/{burnTxHash}` | returns `{ status: "pending" \| "complete", message?, attestation?, forwardTxHash?, feeExecuted? }` |

The build endpoints return `{ unsignedXdr, txHash }`. The dispute resolver signs the XDR, and the frontend submits it with Send Transaction.

Example body (Single resolve, one entry on Stellar and one on Base):

```json
{
  "contractId": "C…",
  "disputeResolver": "G…",
  "distributions": [
    { "address": "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", "amount": 60 },
    {
      "amount": 40,
      "crossChain": {
        "destinationDomain": 6,
        "recipientAddress": "0x18C385B1748ae257179483564A5FB11bc5C18Ab7"
      }
    }
  ]
}
```

**Tracking.** Poll Get Attestation with the `txHash` of the resolve or withdraw until `status` is `complete` and `forwardTxHash` appears. That is the mint transaction on the destination chain.

**Known limit:** the endpoint currently returns **only the first** CCTP transfer of a transaction. A resolve or withdraw with several cross-chain entries shows one of them. This is tracked in `trustlesswork-core-api#106`. Don't build UI that assumes one attestation per entry until that is fixed.

---

## 7. Errors to handle

Errors use problem-details JSON: `{ type, title, status, code, detail, traceId, extensions? }`. Switch on `code`.

| Code | Status | When | Suggested message |
|---|---|---|---|
| `CCTP_TOO_MANY_CROSS_CHAIN_PAYOUTS` | 422 | More than 5 cross-chain entries | "At most 5 payouts can go to another chain in one transaction." |
| `CCTP_INVALID_DESTINATION_DOMAIN` | 422 | Domain not supported | "That chain is not supported." |
| `CCTP_INVALID_RECIPIENT` | 422 | Address doesn't fit the chain | Show `detail`; it says what was expected. |
| `CCTP_MAX_FEE_EXCEEDS_CAP` | 422 | Fee > 10% of what the entry receives | Show `detail`; suggest Stellar or a larger share. |
| `CCTP_NOT_SUPPORTED_BY_ESCROW` | 409 | The escrow's contract has no cross-chain dispute payouts | "This escrow can't pay disputes or withdrawals on another chain. Pay on Stellar." |
| `CCTP_FORWARDING_FEE_UNAVAILABLE`, `CCTP_IRIS_ERROR`, `CCTP_IRIS_UNREACHABLE` | 503 | Circle's API failed | "Circle's service is unavailable. Try again." (retry is safe) |
| `ESCROW_TOO_MANY_CROSS_CHAIN_PAYOUTS` | 422 | Contract-side version of the 5 limit | Same as the API code |
| `ESCROW_CROSS_CHAIN_INVALID_DESTINATION_DOMAIN` | 422 | Contract-side | Same as the API code |
| `ESCROW_CROSS_CHAIN_INVALID_RECIPIENT` | 422 | Contract-side: empty recipient | Same as the API code |
| `ESCROW_CROSS_CHAIN_MAX_FEE_EXCEEDS_CAP` | 422 | Contract-side fee cap | Same as the API code |
| `ESCROW_CROSS_CHAIN_UNSUPPORTED_BURN_TOKEN` | 422 | Escrow token is not Circle's USDC | "Only USDC escrows can pay on another chain." |
| `ESCROW_DISTRIBUTIONS_MUST_EQUAL_BALANCE` | 422 | Wrong total | "The amounts must add up to exactly {expected}." |
| `ESCROW_INSUFFICIENT_FUNDS_FOR_RESOLUTION` | 422 | The escrow holds less than the total | "The escrow doesn't hold that much." |
| `ESCROW_NOT_IN_DISPUTE` | 422 | Resolve on an escrow or milestone that is not disputed; or Withdraw on an escrow where nothing was released or resolved | Hide the action (section 3). |
| `ESCROW_NOT_FULLY_PROCESSED` | 422 | Withdraw while a dispute is open, or (Multi) while a milestone is neither released nor resolved | Hide the action (section 3). |
| `BAD_REQUEST` | 400 | Schema: missing fields, more than 50 entries, duplicate Stellar address | Field errors are in `extensions.errors`. |
| `STELLAR_SIMULATION_FAILED` | varies | Simulation failed for another reason, including Soroban's CPU/memory budget | Generic error |
| `STELLAR_RESOURCE_LIMIT_EXCEEDED` | 422 | **Only after `trustlesswork-core-api#107` ships:** the transaction is too heavy for Soroban | "Too many entries for one transaction. Send fewer." |

The API pre-checks the CCTP rules, so the `ESCROW_*` contract codes are rare. The exception is the burn-token error, which only the contract checks.

Five cross-chain burns in one transaction have not been measured against Soroban's limits. If a 5-entry call fails on resources, ask the user to split it or move entries to Stellar.

---

## 8. SDK

The SDK changes are in `trustlesswork-sdk-js#2` and `trustlesswork-sdk-react#9`. Both are identical:

```ts
type Distribution = {
  /** Stellar address. Omit it when the entry has `crossChain`. */
  address?: string;
  amount: number;
  crossChain?: CrossChainPayout;
};

type CrossChainPayout = {
  destinationDomain: CctpDestinationDomain; // 0 | 1 | 2 | 3 | 5 | 6 | 7
  /** EVM address (0x...) or, for Solana, a base58 wallet address. */
  recipientAddress: string;
};
```

- `CrossChainPayout` is exported.
- `ESCROW_ERROR_CODES` gains `TOO_MANY_CROSS_CHAIN_PAYOUTS`, `CROSS_CHAIN_INVALID_DESTINATION_DOMAIN`, `CROSS_CHAIN_INVALID_RECIPIENT`, `CROSS_CHAIN_MAX_FEE_EXCEEDS_CAP` and `CROSS_CHAIN_UNSUPPORTED_BURN_TOKEN`.
- `CctpApiErrorCode` gains `CCTP_TOO_MANY_CROSS_CHAIN_PAYOUTS`.
- Calls: JS `client.rest.resolveDispute(payload, type)` and `client.rest.withdrawRemainingFunds(payload, type)`. React `useResolveDispute().resolveDispute(payload, type)` and `useWithdrawRemainingFunds()`. Both return `{ unsignedXdr, txHash }`. The fee quote and attestation use `getCctpFeeQuote` / `getCctpAttestation` (JS) and `useGetCctpFeeQuote` / `useGetCctpAttestation` (React).

**Until a published SDK version includes these types,** widen the payload type locally, as the backoffice does in `useEscrowActions.ts`:

```ts
type CrossChainPayout = {
  destinationDomain: 0 | 1 | 2 | 3 | 5 | 6 | 7;
  recipientAddress: string;
};
type DisputeDistribution = {
  address?: string;
  amount: number;
  crossChain?: CrossChainPayout;
};
type WithDisputeDistributions<T extends { distributions: unknown }> =
  Omit<T, "distributions"> & { distributions: DisputeDistribution[] };

// e.g. WithDisputeDistributions<SingleReleaseResolveDisputePayload>
```

Remove the cast once the SDK release is out.

---

## 9. Reference implementation (backoffice, PR #243)

The backoffice implements all of this. Reuse its approach:

| File | What it does |
|---|---|
| `src/features/escrows/schemas/escrow-action.schemas.ts` | Zod schemas. `payoutDistributionSchema` is one row: it validates a Stellar address or a cross-chain recipient by chain and turns the row into the API shape. `payoutRowsSchema` is the list: at least 1 row, at most `MAX_CROSS_CHAIN_PAYOUTS = 5` cross-chain rows. Resolve and Withdraw share it. |
| `src/features/escrows/ui/actions/PayoutDestinationFields.tsx` | Per-row chain select ("Pay on Stellar" or a CCTP chain). It shows a Stellar address input or a recipient input, plus the live fee quote. |
| `src/features/escrows/ui/actions/PayoutRowsFields.tsx` | The list of rows: add, remove, amount, and errors. Used by both dialogs. |
| `src/features/escrows/ui/actions/ResolveDisputeAction.tsx` / `WithdrawFundsAction.tsx` | The dialogs. Withdraw accepts several rows, like Resolve. |
| `src/features/escrows/domain/single-release-action-policy.ts` / `multi-release-action-policy.ts` | Visibility rules (section 3). |
| `src/features/escrows/ui/detail/EscrowGeneralActions.tsx` | Withdraw sits next to Resolve, in "Releases & Disputes". |
| `src/features/escrows/hooks/useEscrowActions.ts` | The `WithDisputeDistributions` cast until the SDK is published. |

Form shape per row (before transformation): `{ address, amount, payoutChain: "stellar" | "<domain>", payoutRecipient }`. The schema turns it into the API entry.

Not in the backoffice yet: hiding the cross-chain option for non-USDC escrows (section 2) and a live on-chain balance check before withdraw (section 4.2).

---

## 10. Context: the receiver destination (existing, unchanged)

For completeness, since the same UI often shows both features:
- The **receiver** (in Multi, each milestone's receiver) can register a destination with `POST …/cross-chain-destination`, clear it with `…/cross-chain-destination/clear`, and read it with `GET …/cross-chain-destination/{contractId}[/{milestoneIndex}]`. The read returns `null` on escrows without CCTP.
- With a destination set, the **release** pays the receiver's share on that chain. Fees stay on Stellar.
- Its fee cap is 10% of the escrow amount (in Multi, the milestone amount), quoted when the destination is set. The set response includes `estimatedFeeUsdc`.
- The contract deletes the destination when the receiver, the amount or the token changes (in Multi: a milestone's amount, or the token for all milestones).
- It also requires Circle's USDC (`ESCROW_CCTP_UNSUPPORTED_BURN_TOKEN`).
- It is independent of dispute payouts. A dispute resolution does **not** use the receiver's registered destination: the resolver chooses per entry.

---

## 11. Implementation checklist

- [ ] Show Resolve and Withdraw only to dispute resolvers, under the section 3 rules. Withdraw doesn't need a prior dispute.
- [ ] Let Withdraw take several rows, like Resolve.
- [ ] Per row, let the user choose "Stellar" or a CCTP chain (0, 1, 2, 3, 5, 6, 7). Ask for a `G…` address on Stellar, or a recipient on another chain.
- [ ] Hide or disable the cross-chain choice when the escrow token isn't Circle's USDC for the network.
- [ ] Validate addresses per chain (EVM regex and non-zero; Solana base58 wallet).
- [ ] Limit cross-chain rows to 5 and total rows to 50; block duplicate Stellar addresses.
- [ ] Check that the total matches exactly: the on-chain balance (Single resolve, withdraw) or the sum of the selected milestones (Multi resolve).
- [ ] Fetch the fee quote per chosen chain. Pre-check fee ≤ 10% of what the row receives after fees, and show the fee.
- [ ] Confirm the destination chain and address before signing; a wrong address is unrecoverable.
- [ ] Map every error code in section 7 to a clear message. Handle `409 CCTP_NOT_SUPPORTED_BY_ESCROW` by offering Stellar.
- [ ] After submitting, poll Get Attestation with the `txHash` until `forwardTxHash` appears. Remember it currently reports only the first transfer.
- [ ] Use the SDK types once published; until then, use the local type widening.
