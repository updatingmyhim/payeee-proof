# PayeeProof — demo video & submission notes

## Track
**Post-Quantum AI Agents** (QoreChain Build Before Q-Day). That category asks for an autonomous agent whose
spending and access limits are enforced on chain: a scoped EVM window; transaction, value, duration and
target limits; smart-account spending rules; and authenticated messaging. PayeeProof maps onto each one:

| Track requirement | PayeeProof |
| - | - |
| Scoped EVM window | `MsgOpenEVMWindow`: 1 target, 3 txs, 120 blocks (`scripts/diana.mjs`) |
| Tx / value / duration / target limits | window scope + `perPaymentCap` 0.50, `remainingBudget` 1.00, grant `expiresAt` |
| Smart-account spending rules | `MilestonePaymentAccount.settle()` derives payee and amount from storage |
| Authenticated messaging | EIP-712 supplier invoice envelope, bound to the text digest |

You can also enter **Best AI-Native Build** ($500). It needs the AI-native option on the form and an `AI_USAGE.md` in the repo.

## Video
- `PayeeProof-demo.mp4`: 1920×1080, 30 fps, 2:55 (limit is 3:00), H.264 + AAC, -14 LUFS.
- `featured-image.png`: 1920×1080 featured image.
- Voice: Kokoro-82M (Hugging Face, `af_heart`). The score and sound design were synthesised to the cut. The motion graphics are HTML rendered frame by frame with Playwright. Source is in `source/`.

## Honesty labels shown in the video
- App footage is the **recorded local Anvil replay** (chain 31337), served live at payeeproof.onrender.com.
- The Diana hybrid window is described as an integrated flow. The video says **testnet deployment is pending funded operator keys**,
  because `deployments/diana.json` is still `awaiting-deployment`.

## Before the deadline (2 Dec 2026 23:59 UTC)
1. Run `npm run diana:deploy`, `diana:window` and `diana:smoke` with funded keys. Then re-cut scene 12 with the real window and settlement hashes.
2. Upload the video, then submit with the repo, README, featured image and testnet addresses.
