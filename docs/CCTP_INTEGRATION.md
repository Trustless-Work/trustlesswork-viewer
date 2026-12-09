# CCTP in Trustless Work contracts (v2, Stellar)

This document summarizes what was done in the v2 escrow contracts to support cross-chain payments with Circle CCTP. Everything here was verified against branch code and against the network on 2026-11-30.

Repo: `Trustless-Work/trustlesswork-smart-contract-stellar`

---

## 1. Summary

- The **receiver** can choose to collect their share in native USDC on another chain, instead of on Stellar.
- On release, the contract burns that share on Stellar via Circle's `TokenMessengerMinter` (CCTP v2). Then Circle's **Forwarding Service** mints it on the destination chain. The receiver does not sign anything or pay gas on the destination chain.
- The escrow still lives on Stellar. Roles, funding, approvals, milestones, and disputes do not change. On release, only the receiver's share crosses chains. In a dispute resolution or a withdrawal of remaining funds, the dispute resolver can send any entry to another chain.
- It exists in Single Release and Multi Release. In Multi Release the destination is **per milestone**.
- CCTP functions live on their own branches, outside the `*-develop-v2` and `*-main-v2` branches that go into the audit.

---

## 2. Branches and commits

| Branch                           | Ref       | What it is             |
| -------------------------------- | --------- | ---------------------- |
| `single-release-develop-v2-cctp` | `95c08ce` | v2 + CCTP, testnet     |
| `multi-release-develop-v2-cctp`  | `65ec880` | v2 + CCTP, testnet     |
| `single-release-main-v2-cctp`    | `3e0e29c` | mainnet variant        |
| `multi-release-main-v2-cctp`     | `8adb173` | mainnet variant        |

Commits on top of `*-develop-v2` (the same on both branches, except where noted):

| Commit (single / multi) | What it does                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `c9d630d` / `b9e0305`   | Adds receiver-controlled CCTP payment on top of v2                                            |
| `56759a9` (single only) | Clears the destination if the receiver or amount changes                                      |
| `f0afaef` / `c4f4677`   | `extend_contract_ttl` also extends the destination TTL                                        |
| `d61ef52` (single only) | Aligns `CctpError` codes with Multi Release                                                   |
| `bf06833` / `e921547`   | Removes burn without forwarding; only burn with forwarding remains                            |
| `b88c88b` / `5a355c1`   | Only accepts destinations if Circle can burn the token; clears destination if token changes   |
| `07d3166` / `00b2ea3`   | Test that pins `cctp-forward` hook bytes to the value Circle publishes                        |
| `bdf81fe` / `acfc2bd`   | Bumps to soroban-sdk 30.0.0 (develop-v2 remains on 29.0.1)                                    |
| `95c08ce` / `65ec880`   | Removes unused `safe_mul` and `safe_div`                                                      |

Mainnet-variant commits, on top of `*-develop-v2-cctp`:

| Commit (single / multi)                     | What it does                                                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| `509c5bd` / `caa052f`                       | Trustless Work fee address hardcoded (same as `*-main-v2`)                       |
| `f168a01`, `e7d7ca2` / `4f0ab15`, `02e960c` | Tests adjusted for the hardcoded address                                         |
| `68fd024` / `52a6155`                       | Docs without the `trustless_work_address` parameter                              |
| `47ab228` / `a087ce6`                       | Uses the mainnet `TokenMessengerMinter`                                          |
| `3e0e29c` / `8adb173`                       | Removes `safe_mul` and `safe_div`                                                |

---

## 3. New and modified files

New, under `contracts/escrow/src/modules/cctp/`:

| File           | Contents                                                                                                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client.rs`    | Circle `TokenMessengerMinter` client: `deposit_for_burn_with_hook`, `get_min_fee_amount`, and `get_max_burn_amount_per_message`                                      |
| `constants.rs` | `TokenMessengerMinter` address, valid destination domains, Stellar domain (27), Standard finality threshold (2000), and `cctp-forward` hook bytes                    |
| `decimal.rs`   | Conversion from 7 decimals (USDC on Stellar) to 6 (CCTP) and remainder calculation                                                                                   |
| `release.rs`   | `validate_destination`, `validate_burn_token`, and burn with forwarding                                                                                              |

Modified:

- `contract.rs`: three new public functions; `extend_contract_ttl` covers the destination.
- `core/escrow.rs`: release chooses between Stellar and CCTP; edits clear the destination.
- `error.rs`: new `CctpError` enum.
- `storage/types.rs`: `CrossChainDestination` struct and `DataKey::CrossChainDestination` key.
- `tests/cctp.rs`: CCTP tests.

---

## 4. New contract functions

| Function                        | Single Release                                          | Multi Release                                                            | Who signs                                |
| ------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------- |
| `set_cross_chain_destination`   | `receiver, destination_domain, mint_recipient, max_fee` | `receiver, milestone_index, destination_domain, mint_recipient, max_fee` | the receiver (in Multi, the milestone's) |
| `clear_cross_chain_destination` | `receiver`                                              | `receiver, milestone_index`                                              | the receiver (in Multi, the milestone's) |
| `get_cross_chain_destination`   | no parameters                                           | `milestone_index`                                                        | read-only                                |

What is stored:

```rust
pub struct CrossChainDestination {
    pub destination_domain: u32,     // CCTP domain of the destination chain
    pub mint_recipient: BytesN<32>,  // destination address in 32 bytes (EVM left-padded)
    pub max_fee: i128,               // forwarding fee cap, in stroops (7 decimals)
}
```

- Single Release: `DataKey::CrossChainDestination`.
- Multi Release: `DataKey::CrossChainDestination(milestone_index)`.

`max_fee` is computed by the API from Circle's quote when building the transaction. The receiver approves it by signing. It is stored on the destination and is not a release argument, so the release signer cannot change it.

`set` and `clear` do not emit events.

---

## 5. How release works

Applies to `release_funds` and `approve_and_release_milestones`, in Single Release and Multi Release. Those function signatures do not change.

1. The contract calculates fees as usual and pays Trustless Work's fee and the platform fee on Stellar.
2. If no destination is registered, it transfers the receiver's share on Stellar, same as before.
3. If there is a destination:
   - Truncates the receiver's share to 6 decimals (`burn_amount`). The 7th-decimal remainder is transferred to the receiver on Stellar.
   - Queries Circle's live protocol fee (`get_min_fee_amount`) and adds it to the approved `max_fee`.
   - Approves the `TokenMessengerMinter` for `burn_amount`, with a 100,000-ledger expiration.
   - Calls `deposit_for_burn_with_hook` with:
     - `destination_caller` set to zero (if non-zero, Circle will not forward);
     - `min_finality_threshold` set to 2000 (Standard Transfer);
     - the `cctp-forward` hook (`0x636374702d666f7277617264` followed by 20 zero bytes).
4. Circle attests the burn and its Forwarding Service mints USDC on the destination chain. Its fee is taken from the minted amount.

The destination is not cleared after release.

`resolve_dispute` and `withdraw_remaining_funds` ignore the registered destination. Since 2026-12-04 the dispute resolver can instead call `resolve_dispute_cross_chain` / `withdraw_remaining_cross_chain`, which take the usual Stellar `distributions` plus a list of cross-chain payouts `{amount, destination_domain, mint_recipient, max_fee}`:

- A cross-chain payout needs no Stellar address, and nothing about it is stored in the escrow.
- At most 5 per transaction, and each `max_fee` is capped at 10% of what that entry receives after fees.
- Fees are paid on Stellar first. The 7th-decimal remainder of a cross-chain payout goes to the escrow's platform address.
- Each payout is a separate burn through the same `TokenMessengerMinter` and emits a `tw_cctp_payout` event (`engagement_id`, `amount`, `destination_domain`, `mint_recipient`).

---

## 6. Rules enforced by the contract

- **Only the receiver** can register or clear the destination. In Multi Release, only that milestone's receiver.
- **Valid domains:** 0 Ethereum, 1 Avalanche, 2 OP, 3 Arbitrum, 5 Solana, 6 Base, and 7 Polygon PoS. Domain 27 (Stellar) and any other are rejected.
- **Recipient:** cannot be 32 zero bytes.
- **Fee cap:** `max_fee` cannot be negative or exceed 10% of the escrow amount (Single Release) or milestone amount (Multi Release).
- **Token:** the contract asks the `TokenMessengerMinter` whether it can burn the escrow token (`get_max_burn_amount_per_message`). As of 2026-11-20, USDC passed and EURC did not, on both testnet and mainnet. There is no hardcoded token list in the contract.
- **Edits that clear the destination:**
  - Single Release: `update_escrow` that changes the receiver, amount, or token.
  - Multi Release: token change in `update_escrow` (clears destinations for all milestones), or milestone amount change in `manage_milestones` (clears that milestone's).
- **No state check:** `set` and `clear` are accepted at any time; the destination only matters on the next release.
- **TTL:** the destination is stored with the same TTL as the escrow, and `extend_contract_ttl` extends it as well.

---

## 7. Errors (`CctpError`)

| Code | Name                            | When                                                                                                                          |
| ---- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1    | `InvalidDestinationDomain`      | Domain outside 0, 1, 2, 3, 5, 6, 7                                                                                            |
| 2    | `InvalidRecipient`              | Zero recipient                                                                                                                |
| 3    | `OnlyReceiverCanSetDestination` | Signer is not the receiver (or the milestone's)                                                                               |
| 4    | `DestinationNotSet`             | No destination registered                                                                                                     |
| 5    | `MilestoneNotFound`             | Multi Release only: milestone does not exist. In Single Release code 5 is left unused so both share the same numbering        |
| 6    | `MaxFeeExceedsCap`              | `max_fee` negative or greater than 10%                                                                                        |
| 7    | `UnsupportedBurnToken`          | Circle cannot burn the escrow token                                                                                           |

---

## 8. Differences between the testnet and mainnet variants

|                                    | `*-develop-v2-cctp` (testnet)                                                                                                           | `*-main-v2-cctp` (mainnet)                                                    |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `TokenMessengerMinter`             | `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP`                                                                              | `CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL`                    |
| Trustless Work fee address         | `trustless_work_address` parameter on `release_funds`, `approve_and_release_milestones`, `resolve_dispute`, `withdraw_remaining_funds` and their `*_cross_chain` variants | hardcoded: `GBWWSOATPLIC72ZBOIM7WJCT7VCAHNWW4QUBZ2H4FORMCCIUM5ZVKSZN`         |

The rest of the code is the same.

---

## 9. Deployments

### Testnet, current (2026-12-08) — dispute / withdraw cross-chain

Supports receiver destinations **and** cross-chain entries on Resolve Dispute / Withdraw Remaining Funds. See `docs/CCTP_DISPUTE_WITHDRAW_FRONTEND.md`.

|                | Factory                                                    | WASM hash                                                          |
| -------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ |
| Single Release | `CD4UZWN7MRMW7B6C74F6ES4YMKTZGGN6UBRSDCA5QKNQSRZYS6EPTZEQ` | `20acea4875ad1fa39b538e922f2561b5df7685cafe871958e87693e6d259b9c3` |
| Multi Release  | `CCDDHX3DIEMW7LPXYSJ5QDNCRDGH7POPWT5FTKJY65KUMT5IYJUKNG4W` | `e0cfb835862c4bef48e4f308b08d2a4b2fcd163a4ceb6c6e608b9afa604a65bf` |

### Testnet, previous (2026-11-26) — receiver destination only

Built from `95c08ce` and `65ec880`. Escrows from these factories still work; dispute/withdraw cross-chain entries return `409 CCTP_NOT_SUPPORTED_BY_ESCROW`.

|                | Factory                                                    | WASM hash                                                          |
| -------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ |
| Single Release | `CADN2NT4FJ6JSFBFLCRJ7KMXNLQFHLZE2KED2DXUOPO5L5ZSSH42XD3H` | `06c502e3821749576526013f479a202e03a0f4f827e30db91e6c3b4d0d8e66ae` |
| Multi Release  | `CB3KMVI5ZB72YFCBFL2XCDAFNJWZUCSMFN56LMDQPFWD3T7DCW7C4NNA` | `fbf8d3b734469893e804539cf15f544d2dd2af4585b7f783428807a290c03707` |

### Testnet, previous (2026-11-18)

Still on the network, and escrows created with them do not change. Their code predates token validation, removal of burn without forwarding, and soroban-sdk 30.

|                | Factory                                                    | WASM hash                                                          |
| -------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ |
| Single Release | `CAQUNA2YWNNYFWA4IRUXVZNZ64RARQV5UK3MSQLWIEUF6V7XTITMSOXR` | `28b9c93555699feb29a4170ff02eee7212aa1fed45e7a3f41b189024c72be243` |
| Multi Release  | `CCU3ZMVBVOVM3JDOD7GKVI5EZ72BK7LG5H4CPCRDFL3DYWFFIAKBYF4X` | `9539d85456a010bed9f79b069d9ec0adaeab959f9bc3d96c5e973892fbdf1597` |

### Mainnet (2026-11-24) — receiver destination only

Dispute/withdraw cross-chain entries are **not** on mainnet yet. Placeholders once deployed: `<MAINNET_SINGLE_FACTORY>` / `<MAINNET_MULTI_FACTORY>`.

|                | Factory                                                    | WASM hash                                                          | Built from |
| -------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ | ---------- |
| Single Release | `CCSUCH5ZPGLS4Q7VQR7LONZWAHUVE54T4FHQR2OJNWQNPY3IX72RJR4B` | `48cc3fae079fe0c959fd6049539c87737bdccace368f2f910988d443624b3deb` | `3e0e29c`  |
| Multi Release  | `CBXE3I7Y2SNTKIAXRZHHMHKT7HARXU4GQ4VGEYUXAKIOA5P2HNYB6CBT` | `4cb1fd3e443dbdfca99299dfad1529a56e97f5c39da62381a39202bdef6f4a26` | `8adb173`  |

In all of them, each factory has its own WASM as `approved_wasm_hash`. To use them:

- **Core:** `SINGLE_RELEASE_V2_CONTRACT_ID`, `SINGLE_RELEASE_V2_WASM_HASH`, `MULTI_RELEASE_V2_CONTRACT_ID`, and `MULTI_RELEASE_V2_WASM_HASH`.
- **Indexer:** hashes go in `ESCROW_APPROVED_WASM_HASHES`.

---

## 10. Tests

File: `contracts/escrow/src/tests/cctp.rs`, plus tests in `decimal.rs` and `constants.rs`. As of 2026-11-26 they all passed: 75 in Single Release and 96 in Multi Release.

What they cover, in both variants:

- CCTP release when a destination is set, and Stellar when it is not;
- only the receiver (or the milestone's) can register the destination;
- rejection of invalid domain, zero recipient, `max_fee` over 10%, and a token Circle cannot burn;
- `clear` returns payment to Stellar;
- the 7th-decimal remainder is paid on Stellar;
- edits that must clear the destination do clear it (in Single Release, other edits are also tested to keep it);
- `extend_contract_ttl` extends the destination;
- hook bytes match what Circle publishes.

In Multi Release, a nonexistent `milestone_index` is also rejected.

---

## 11. Sample escrow that used CCTP (testnet)

**Single Release** escrow that paid out on Base Sepolia. One of the six end-to-end cases from 2026-11-19. Created from the previous testnet factory (`CAQUNA2Y…`, WASM `28b9c935…`); the forwarding release logic is the same as in the current code.

|                    |                                                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract ID        | [`CCQZXXHDSFQSVCMB5WATYLF3R4LAC5P3I3GKZTHMTKDNZ37QDGBEIQRD`](https://stellar.expert/explorer/testnet/contract/CCQZXXHDSFQSVCMB5WATYLF3R4LAC5P3I3GKZTHMTKDNZ37QDGBEIQRD) |
| Title              | CCTP 01 - Payment to Base (`engagement_id` `cctp-01`)                                                                                                                   |
| Created            | 2026-11-19 21:09:55 UTC                                                                                                                                                 |
| Token              | Circle USDC on testnet (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`)                                                                                     |
| Amount             | 5 USDC, `platform_fee` 0                                                                                                                                                |
| Registered destination | domain 6 (Base Sepolia), `0x3025b4e63cdbbf2a12981ff38e7678c5a52e0d34`, `max_fee` 585541 stroops (0.0585541 USDC)                                                     |
| Current state      | `released: true`; destination still stored                                                                                                                              |

**Release on Stellar:** tx [`c9fe463e…b469`](https://stellar.expert/explorer/testnet/tx/c9fe463ef2f4ef7feb8f1e25a3ceaa3bf6037eeb3d45406dbef2947ab2dfb469), 2026-11-19 21:12:25 UTC, `release_funds` call.

- 0.015 USDC Trustless Work fee, paid on Stellar.
- 4.985 USDC transferred to the `TokenMessengerMinter` and burned.

**Circle (Iris):** [burn message](https://iris-api-sandbox.circle.com/v2/messages/27?transactionHash=c9fe463ef2f4ef7feb8f1e25a3ceaa3bf6037eeb3d45406dbef2947ab2dfb469)

- `status: complete`, domain 27 → 6, finality 2000.
- `amount` 4985000, `maxFee` 58554, and `feeExecuted` 58554 (6 decimals).
- `hookData` equal to `cctp-forward`; `destinationCaller` zero.
- `forwardState: COMPLETE`.

**Minted on Base Sepolia:** tx [`0x82645268…99a8`](https://sepolia.basescan.org/tx/0x82645268e728a56041467b4c8e181d004819f0e5ad37fef3df5f25aedcb999a8), block 61004429, successful.

- 4.926446 USDC to recipient `0x3025b4e6…0d34`.
- 0.058554 USDC Circle fee.

The accounts balance: 5 − 0.015 = 4.985 burned, and 4.985 − 0.058554 = 4.926446 received. No Stellar remainder, because 4.985 has no 7th decimal.

The other five cases from 2026-11-19 were:

- a Multi Release paid to Base Sepolia;
- a release with no destination;
- a destination `clear`;
- an update that cleared the destination;
- a dispute that paid on Stellar.

---

## 12. Viewer notes (trustlesswork-viewer)

The viewer is **read-only**. It does not build resolve/withdraw transactions. It does:

- Read the stored **receiver** destination via persistent `CrossChainDestination` (release only).
- Classify the escrow **wasm hash** against known factories (receiver-only vs dispute/withdraw CCTP).
- Detect Circle USDC by SAC address.
- Label and enrich `tw_cctp_payout` events (chain name + decoded mint recipient).

It cannot show dispute/withdraw destinations in escrow state — those are **not stored**. Historical burns appear only as `tw_cctp_payout` events while the RPC retention window covers them.

Full action UI rules: `docs/CCTP_DISPUTE_WITHDRAW_FRONTEND.md`.

---

## 13. What the contract does not cover today

- **No mainnet dispute/withdraw CCTP:** mainnet factories (2026-11-24) support receiver destinations only.
- **No mainnet proof:** mainnet factories are deployed and verified, but there is no record of a CCTP release on mainnet.
- **Not atomic:** the Stellar release and the destination mint are separate steps. If forwarding fails, the release has already happened and nothing detects that today. Because `destination_caller` is zero, anyone could complete the mint manually with `receiveMessage`, but that has not been tested.
- **No Solana proof:** the contract accepts domain 5, but no end-to-end payment to Solana has been done.
- **Destination at escrow creation:** does not exist. The receiver registers it after the escrow is created.
- **No events on `set` and `clear`:** the indexer and GraphQL do not see the destination; it is only read via `get_cross_chain_destination`.
- **Audit:** CCTP is outside the audited branches, and no recorded decision changes that.
- **Contract documentation:** `CONTRACT_DOCUMENTATION.md` on the CCTP branches has no CCTP section.
