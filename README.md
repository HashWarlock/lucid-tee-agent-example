## Lucid TEE Agent Example
## Overview

This TEE agent implements message signing and remote attestation using Phala's dstack-sdk with proper integration for both EVM (Viem) and Solana blockchains.

## Key Technologies

### 1. **dstack-sdk Integration**

The agent uses dstack-sdk's secure account creation functions:

```typescript
import { toViemAccountSecure } from "@phala/dstack-sdk/viem";
import { toKeypairSecure } from "@phala/dstack-sdk/solana";

const keyResult = await dstack.getKey(derivationPath, keyName);
const viemAccount = toViemAccountSecure(keyResult);
const solanaKeypair = toKeypairSecure(keyResult);
```

**Why `Secure` versions?**
- Adds SHA256 hashing layer for enhanced security
- Recommended by dstack-sdk documentation
- Provides better key derivation than standard functions

### 2. **Deterministic Key Generation**

Keys are generated deterministically using two parameters:

- **`WALLET_SECRET_PATH`**: Derivation path (e.g., `"ethereum/main"`, `"solana/main"`)
- **`WALLET_KEY_NAME`**: Key identifier (defaults to `"agent-wallet"`)

The combination of these two values ensures:
- Same inputs always generate the same keys
- Different names on same path create different keys
- Keys are isolated within the TEE environment

### 3. **Viem Account Implementation**

All EVM operations use Viem's account abstraction:

**Signing:**
```typescript
const signature = await viemAccount.signMessage({
  message: "Hello, World!"
});
```

**Verification:**
```typescript
import { verifyMessage } from "viem";

const valid = await verifyMessage({
  address: evmAddress,
  message: originalMessage,
  signature: signatureToVerify,
});
```

**Benefits:**
- Automatic EIP-191 message formatting
- Type-safe signature handling
- Standard-compliant signatures
- Works with MetaMask, WalletConnect, etc.

### 4. **Solana Keypair Support**

Solana keypair is created using `toKeypairSecure()`:

```typescript
const solanaKeypair = toKeypairSecure(keyResult);
const address = solanaKeypair.publicKey.toBase58();
```

Ready for Solana transactions with `@solana/web3.js`.

## Entrypoints

### 1. `get_addresses`
Returns both EVM and Solana addresses derived from the TEE key.

**Use case:** Query wallet addresses before sending funds or verifying identity.

### 2. `sign`
Signs arbitrary messages using Viem's `signMessage`.

**Use case:**
- Prove ownership of the TEE-derived address
- Sign authentication challenges
- Create verifiable statements

### 3. `verify`
Verifies signatures using Viem's `verifyMessage`.

**Use case:**
- Validate signatures created by the agent
- Verify external signatures against known addresses

### 4. `attestation`
Generates remote attestation quotes for arbitrary data.

**Use case:**
- Prove a computation happened in TEE
- Create verifiable computation proofs
- Bind data to specific TEE instance

### 5. `sign_and_attest`
Combined operation: signs a message AND generates attestation.

**Use case:**
- Cryptographic proof that signing happened in TEE
- Highest level of verifiability
- Critical operations requiring both signature and attestation

## Architecture Decisions

### Why Viem over raw crypto?

**Before:**
```typescript
// ❌ Old approach - raw HMAC
const signature = crypto
  .createHmac("sha256", privateKey)
  .update(message)
  .digest("hex");
```

**After:**
```typescript
// ✅ New approach - Viem account
const signature = await viemAccount.signMessage({
  message: message
});
```

**Reasons:**
1. **Standard Compliance**: Viem signatures follow EIP-191
2. **Interoperability**: Works with all EVM wallets and tools
3. **Type Safety**: TypeScript types prevent errors
4. **Best Practices**: Recommended by Ethereum ecosystem
5. **Verification**: Can be verified on-chain or off-chain easily

### Why Secure Account Functions?

The "Secure" variants (`toViemAccountSecure`, `toKeypairSecure`) add SHA256 hashing:

```typescript
// Inside dstack-sdk:
// Standard: privateKey = deriveKey(path, name)
// Secure:   privateKey = sha256(deriveKey(path, name))
```

**Benefits:**
- Extra layer of key derivation
- Reduces attack surface
- Recommended by dstack-sdk team
- Minimal performance impact

## Security Considerations

### 1. **Private Key Handling**

The private key is extracted only for `createAgentIdentity`:

```typescript
const privateKey = viemAccount?.source === 'privateKey'
  ? viemAccount.privateKey
  : undefined;
```

This is safe because:
- Identity registration requires raw private key
- Key never leaves the TEE boundary
- Only used during initialization

### 2. **Signature Format**

All signatures use EIP-191 format:
```
"\x19Ethereum Signed Message:\n" + len(message) + message
```

This prevents:
- Transaction signature replay attacks
- Cross-protocol signature reuse
- Ambiguity in signed data interpretation

### 3. **Attestation Binding**

The `sign_and_attest` entrypoint attests the signed data:

```typescript
const signedData = `${message}:${signature}`;
const hash = sha256(signedData);
const quote = await dstack.getQuote(hash);
```

This proves:
- The signature was created in THIS TEE instance
- The operation is verifiable and non-repudiable
- External parties can verify both signature and attestation

## Environment Variables

```bash
# Required
WALLET_SECRET_PATH=ethereum/main

# Optional
WALLET_KEY_NAME=agent-wallet    # Custom key identifier
AGENT_DOMAIN=agent.example.com  # For ERC-8004 identity
PORT=3000                        # HTTP server port

# Payments (optional)
PAYMENTS_FACILITATOR_URL=...
PAYMENTS_RECEIVABLE_ADDRESS=0x...
PAYMENTS_NETWORK=base-sepolia
PAYMENTS_DEFAULT_PRICE=0.01
```

## Dependencies

```json
{
  "@phala/dstack-sdk": "^0.5.7",
  "viem": "^2.21.26",
  "@solana/web3.js": "^1.95.8",
  "@lucid-agents/agent-kit": "latest",
  "@lucid-agents/agent-kit-hono": "latest",
  "@lucid-agents/agent-kit-identity": "latest"
}
```

## Testing

### Local Development

```bash
# 1. Set environment variables
echo "WALLET_SECRET_PATH=ethereum/main" > .env

# 2. Start agent
bun run dev

# 3. Run client
bun run client
```

### Expected Output

```
Generating deterministic key from path: ethereum/main, name: agent-wallet
Deterministic key generated successfully
EVM Address: 0x...
Solana Address: ...
Registered agent on-chain!
Agent ID: ...
```

## Future Enhancements

1. **Transaction Signing**: Add entrypoints for signing EVM/Solana transactions
2. **Multi-sig Support**: Create entrypoint for collaborative signing
3. **Batch Operations**: Sign multiple messages in one call
4. **Custom Signatures**: Support EIP-712 typed data signing
5. **Hardware Binding**: Bind keys to specific TEE hardware measurements

## References
- [Phala Cloud](https://phala.com)
- [dstack-sdk Documentation](https://github.com/Phala-Network/dstack-sdk)
- [Viem Documentation](https://viem.sh/)
- [EIP-191: Signed Data Standard](https://eips.ethereum.org/EIPS/eip-191)
- [EIP-712: Typed structured data hashing and signing](https://eips.ethereum.org/EIPS/eip-712)
- [Solana Web3.js](https://solana-labs.github.io/solana-web3.js/)
