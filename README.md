# TokenX Render Qwen service

This service is the cloud-side orchestrator for the Meta Earth Beta public test
demo. It uses a dedicated testnet supplier wallet from a secret environment
variable, calls the free AI Horde Qwen queue, and submits only validated
signal and deliver methods to the public OpenCompute contract.

The repository contains no keys, prompts, ledgers, customer data or mainnet
configuration. The free Render service can sleep or be rate limited. A failed
inference leaves the buyer's escrow refundable.

Required Render secrets are SUPPLIER_PRIVATE_KEY, OPENCOMPUTE_ADDRESS,
GUARANTOR_ADDRESS, and PLATFORM_ADDRESS. Public configuration may set
ME_RPC_URL, ME_CHAIN_ID, and MAX_CALLS_PER_MINUTE.

`GET /health` is read-only and never signs a transaction. The service only
attempts `signal` on `POST /api/activate`, and only attempts `deliver` after a
validated order id is supplied to `POST /api/fulfil`. The free plan and the
volunteer queue can sleep, rate-limit, or fail. The UI must keep the refund
path visible when delivery is unavailable.

