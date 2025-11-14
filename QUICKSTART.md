# TEE Agent Client

Interactive client for testing the TEE Agent's signing and attestation capabilities.

## Features

The client demonstrates all TEE agent entrypoints:

1. **Get Addresses** - Retrieve EVM and Solana wallet addresses
2. **Sign Message** - Sign arbitrary messages with TEE-backed keys
3. **Verify Signature** - Verify previously signed messages
4. **Generate Attestation** - Create remote attestation quotes
5. **Combined Sign & Attest** - Sign and attest in one operation

## Prerequisites

1. Install dependencies:
```bash
bun install
```

2. Set up environment variables in `.env`:
```bash
# Required for deterministic key generation
# Format: "ethereum/main", "solana/main", etc.
WALLET_SECRET_PATH=ethereum/main

# Optional: Custom wallet name (defaults to 'agent-wallet')
WALLET_KEY_NAME=agent-wallet

# Optional: Agent URL (defaults to http://localhost:3000)
TEE_AGENT_URL=http://localhost:3000

# Optional: For x402 payment-enabled endpoints
PRIVATE_KEY=0x...
X402_NETWORK=base
```

## Running the Client

### 1. Start the TEE Agent

In one terminal:
```bash
bun run dev
```

The agent will:
- Generate deterministic keys from `WALLET_SECRET_PATH`
- Display EVM and Solana addresses
- Start listening on port 8787

### 2. Run the Client

In another terminal:
```bash
bun run client
```

## Interactive Demo Flow

The client will guide you through:

### Step 1: Fetch TEE Wallet Addresses
```
🌐 TEE Wallet Addresses:
EVM Address: 0x...
Solana Address: ...
Has Private Key: true
```

### Step 2: Sign a Message
- Enter a custom message or use the default
- Choose hash algorithm (sha256 or sha512)
- Receive signature and public key

### Step 3: Verify Signature
- Automatically verifies the signature from step 2
- Shows validation result

### Step 4: Generate Attestation
- Enter data to attest (or attest the signed message)
- Receive remote attestation quote with RTMRs

### Step 5: Combined Operation (Optional)
- Sign and attest a message in one call
- Proves the signing happened inside the TEE

## Example Output

```
✅ Message Signed:
Message: Hello from TEE at 2025-11-11T...
Signature: a3f5b2c1...
Algorithm: sha256
Public Key: 0x...

✅ Verification Result:
Valid: ✅ YES

✅ Attestation Generated:
Data Hash: e3b0c442...
Quote: 04000000...
RTMRs: 4 values
```

## API Reference

### Entrypoint: `sign`
**Input:**
```typescript
{
  message: string;
  algorithm?: 'sha256' | 'sha512';
}
```

**Output:**
```typescript
{
  message: string;
  signature: string;
  algorithm: string;
  public_key?: string;
  signed_at: number;
}
```

### Entrypoint: `attestation`
**Input:**
```typescript
{
  data: string;
  hash_algorithm?: 'sha256' | 'sha512';
}
```

**Output:**
```typescript
{
  original_data: string;
  data_hash: string;
  quote: string;
  event_log: string;
  rtmrs: string[];
  hash_algorithm: string;
  attested_at: number;
}
```

### Entrypoint: `verify`
**Input:**
```typescript
{
  message: string;
  signature: string;
  algorithm?: 'sha256' | 'sha512';
}
```

**Output:**
```typescript
{
  valid: boolean;
  message: string;
  signature: string;
  algorithm: string;
  verified_at: number;
}
```

### Entrypoint: `sign_and_attest`
**Input:**
```typescript
{
  message: string;
  algorithm?: 'sha256' | 'sha512';
}
```

**Output:**
```typescript
{
  message: string;
  signature: string;
  attestation: {
    data_hash: string;
    quote: string;
    event_log: string;
    rtmrs: string[];
  };
  algorithm: string;
  created_at: number;
}
```

### Entrypoint: `get_addresses`
**Input:** None (empty object)

**Output:**
```typescript
{
  evm_address?: string;
  solana_address?: string;
  has_private_key: boolean;
}
```

## Using with cURL

You can also test entrypoints directly with cURL:

```bash
# Get addresses
curl -X POST http://localhost:8787/entrypoints/get_addresses/invoke \
  -H "Content-Type: application/json" \
  -d '{"input": {}}'

# Sign a message
curl -X POST http://localhost:8787/entrypoints/sign/invoke \
  -H "Content-Type: application/json" \
  -d '{"input": {"message": "Hello TEE!", "algorithm": "sha256"}}'

# Generate attestation
curl -X POST http://localhost:8787/entrypoints/attestation/invoke \
  -H "Content-Type: application/json" \
  -d '{"input": {"data": "Sensitive data", "hash_algorithm": "sha256"}}'

# Verify signature
curl -X POST http://localhost:8787/entrypoints/verify/invoke \
  -H "Content-Type: application/json" \
  -d '{"input": {"message": "Hello TEE!", "signature": "<sig>", "algorithm": "sha256"}}'
```

## x402 Payments

If your agent has payment-enabled entrypoints, set `PRIVATE_KEY` to automatically handle x402 payments:

```bash
PRIVATE_KEY=0x... bun run client
```

The client will:
- Automatically detect payment requirements (402 responses)
- Sign and send payment transactions
- Display payment summaries after each request

## Troubleshooting

### "Private key not available"
Make sure `WALLET_SECRET_PATH` is set in your `.env` file with the correct format (e.g., `ethereum/main` or `solana/main`) and the agent is running.

### "Connection refused"
Ensure the TEE agent is running on the correct port (default: 3000). Update `TEE_AGENT_URL` if using a different port.

### "402 Payment Required"
If you see 402 errors and want to use paid endpoints, set `PRIVATE_KEY` in your environment.

### Key Generation Examples

Different derivation paths for different networks:
- **Ethereum Mainnet**: `WALLET_SECRET_PATH=ethereum/main`
- **Solana Mainnet**: `WALLET_SECRET_PATH=solana/main`
- **Custom paths**: `WALLET_SECRET_PATH=my-custom/path`

The combination of `WALLET_SECRET_PATH` + `WALLET_KEY_NAME` determines the derived keys.

## Implementation Details

### Secure Account Creation

The agent uses dstack-sdk's secure account creation functions:

- **EVM**: `toViemAccountSecure()` - Creates a Viem account with SHA256 hashing for enhanced security
- **Solana**: `toKeypairSecure()` - Creates a Solana keypair with SHA256 hashing

These functions provide better security than standard account creation by adding an extra layer of hashing.

### Signing with Viem

All message signing uses Viem's native `signMessage` function:

```typescript
const signature = await viemAccount.signMessage({
  message: "Your message here"
});
```

This ensures:
- Proper EIP-191 message formatting
- Secure signature generation within the TEE
- Compatibility with standard EVM signature verification

### Signature Verification

Signatures are verified using Viem's `verifyMessage`:

```typescript
const valid = await verifyMessage({
  address: evmAddress,
  message: originalMessage,
  signature: signatureToVerify,
});
```

## Security Notes

- The private key is only accessible within the TEE
- All signing operations use Viem's secure account implementation
- Signatures follow EIP-191 standard for message signing
- Remote attestation quotes prove operations occurred in the TEE
- The deterministic key ensures the same addresses across restarts
- SHA256 hashing is applied for enhanced key security
