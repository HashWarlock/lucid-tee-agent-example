import { z } from "zod";

import { createAgentApp } from "@lucid-agents/agent-kit-hono";

import {
  createAgentIdentity,
  getTrustConfig,
} from "@lucid-agents/agent-kit-identity";

import { DstackClient } from "@phala/dstack-sdk";
import { toViemAccountSecure } from "@phala/dstack-sdk/viem";
import { toKeypairSecure } from "@phala/dstack-sdk/solana";
import type { Account } from "viem";
import { verifyMessage } from "viem";
import type { Keypair } from "@solana/web3.js";
import crypto from "crypto";

// Initialize dstack client for key generation
const dstack = new DstackClient();

// Generate deterministic key from WALLET_SECRET_PATH if provided
// WALLET_SECRET_PATH should be in format like "ethereum/main" or "solana/main"
let viemAccount: Account | undefined;
let solanaKeypair: Keypair | undefined;
let evmAddress: string | undefined;
let solanaAddress: string | undefined;

if (process.env.WALLET_SECRET_PATH) {
  const derivationPath = process.env.WALLET_SECRET_PATH;
  const keyName = process.env.WALLET_KEY_NAME ?? 'agent-wallet';

  console.log(`Generating deterministic key from path: ${derivationPath}, name: ${keyName}`);
  try {
    const keyResult = await dstack.getKey(derivationPath, keyName);

    // Create secure Viem account for EVM
    viemAccount = toViemAccountSecure(keyResult);
    evmAddress = viemAccount.address;

    // Create secure Solana keypair
    solanaKeypair = toKeypairSecure(keyResult);
    solanaAddress = solanaKeypair.publicKey.toBase58();

    console.log("Deterministic key generated successfully");
    console.log("EVM Address:", evmAddress);
    console.log("Solana Address:", solanaAddress);
  } catch (error) {
    console.error("Failed to generate deterministic key:", error);
    throw error;
  }
} else {
  console.warn("WALLET_SECRET_PATH not set - using random key generation");
}

// Identity feature setup
// Extract private key from Viem account for identity registration
const privateKey = viemAccount?.source === 'privateKey' ? viemAccount.privateKey : undefined;

const identity = await createAgentIdentity({
  domain: process.env.AGENT_DOMAIN,
  privateKey,
});

if (identity.didRegister) {
  console.log("Registered agent on-chain!");
  console.log("Transaction:", identity.transactionHash);
} else if (identity.trust) {
  console.log("Found existing registration");
  console.log("Agent ID:", identity.record?.agentId);
}

const trustConfig = getTrustConfig(identity);

// Compose features: trust only (payments disabled for development)
const appOptions = {
  trust: trustConfig,
  // Payments configuration commented out - re-enable when facilitator is properly configured
  // useConfigPayments: true,
  // config: {
  //   payments: {
  //     facilitatorUrl: process.env.PAYMENTS_FACILITATOR_URL,
  //     payTo: process.env.PAYMENTS_RECEIVABLE_ADDRESS,
  //     network: process.env.PAYMENTS_NETWORK,
  //     defaultPrice: process.env.PAYMENTS_DEFAULT_PRICE,
  //   },
  // },
};

const { app, addEntrypoint } = createAgentApp(
  {
    name: process.env.AGENT_NAME,
    version: process.env.AGENT_VERSION,
    description: process.env.AGENT_DESCRIPTION,
  },
  typeof appOptions !== 'undefined' ? appOptions : {}
);

// Sign a message using TEE-backed keys
addEntrypoint({
  key: "sign",
  description: "Sign a message with the TEE's private key and return the signature.",
  input: z.object({
    message: z.string().min(1, "Message cannot be empty"),
    algorithm: z.enum(["sha256", "sha512"]).optional().default("sha256"),
  }),
  output: z.object({
    message: z.string(),
    signature: z.string(),
    algorithm: z.string(),
    public_key: z.string().optional(),
    signed_at: z.number(),
  }),
  handler: async ({ input }) => {
    console.log("Signing message:", input.message.substring(0, 50));

    if (!viemAccount) {
      throw new Error("Viem account not available. Set WALLET_SECRET_PATH environment variable.");
    }

    // Sign the message using the Viem account
    const signature = await viemAccount.signMessage({
      message: input.message,
    });

    console.log("Message signed successfully with Viem account");

    return {
      output: {
        message: input.message,
        signature,
        algorithm: input.algorithm ?? "sha256",
        public_key: evmAddress,
        signed_at: Date.now(),
      },
    };
  },
});

// Generate remote attestation quote for input data
addEntrypoint({
  key: "attestation",
  description: "Generate a remote attestation quote for the provided data, proving execution in a TEE.",
  input: z.object({
    data: z.string().min(1, "Data to attest cannot be empty"),
    hash_algorithm: z.enum(["sha256", "sha512"]).optional().default("sha256"),
  }),
  output: z.object({
    original_data: z.string(),
    data_hash: z.string(),
    quote: z.string(),
    event_log: z.string(),
    report_data: z.string().optional(),
    vm_config: z.string().optional(),
    rtmrs: z.array(z.string()),
    hash_algorithm: z.string(),
    attested_at: z.number(),
  }),
  handler: async ({ input }) => {
    const dstack = new DstackClient();
    console.log("Generating attestation for data:", input.data.substring(0, 50));

    // Hash the input data
    const hashInput = crypto
      .createHash(input.hash_algorithm ?? "sha256")
      .update(input.data)
      .digest();

    const dataHashHex = hashInput.toString("hex");
    console.log("Data hash:", dataHashHex);

    // Generate remote attestation quote
    const quoteResponse = await dstack.getQuote(hashInput);
    console.log("Quote generated successfully");

    return {
      output: {
        original_data: input.data,
        data_hash: dataHashHex,
        hash_algorithm: input.hash_algorithm ?? "sha256",
        attested_at: Date.now(),
        quote: quoteResponse.quote,
        event_log: quoteResponse.event_log,
        report_data: quoteResponse.report_data,
        vm_config: quoteResponse.vm_config,
        rtmrs: quoteResponse.replayRtmrs(),
      },
    };
  },
});

// Verify a signed message
addEntrypoint({
  key: "verify",
  description: "Verify a previously signed message's signature.",
  input: z.object({
    message: z.string().min(1, "Message cannot be empty"),
    signature: z.string().min(1, "Signature cannot be empty"),
    algorithm: z.enum(["sha256", "sha512"]).optional().default("sha256"),
  }),
  output: z.object({
    valid: z.boolean(),
    message: z.string(),
    signature: z.string(),
    algorithm: z.string(),
    verified_at: z.number(),
  }),
  handler: async ({ input }) => {
    console.log("Verifying signature for message:", input.message.substring(0, 50));

    if (!evmAddress) {
      throw new Error("EVM address not available. Set WALLET_SECRET_PATH environment variable.");
    }

    // Verify the signature using Viem's verifyMessage
    const valid = await verifyMessage({
      address: evmAddress,
      message: input.message,
      signature: input.signature as `0x${string}`,
    });

    console.log("Signature verification:", valid ? "VALID" : "INVALID");

    return {
      output: {
        valid,
        message: input.message,
        signature: input.signature,
        algorithm: input.algorithm ?? "sha256",
        verified_at: Date.now(),
      },
    };
  },
});

// Combined sign + attest endpoint
addEntrypoint({
  key: "sign_and_attest",
  description: "Sign a message and generate an attestation quote, providing cryptographic proof of TEE execution.",
  input: z.object({
    message: z.string().min(1, "Message cannot be empty"),
    algorithm: z.enum(["sha256", "sha512"]).optional().default("sha256"),
  }),
  output: z.object({
    message: z.string(),
    signature: z.string(),
    attestation: z.object({
      data_hash: z.string(),
      quote: z.string(),
      event_log: z.string(),
      report_data: z.string().optional(),
      vm_config: z.string().optional(),
      rtmrs: z.array(z.string()),
    }),
    algorithm: z.string(),
    created_at: z.number(),
  }),
  handler: async ({ input }) => {
    console.log("Signing and attesting message:", input.message.substring(0, 50));

    if (!viemAccount) {
      throw new Error("Viem account not available. Set WALLET_SECRET_PATH environment variable.");
    }

    // Step 1: Sign the message using the Viem account
    const signature = await viemAccount.signMessage({
      message: input.message,
    });

    console.log("Message signed with Viem account");

    // Step 2: Generate attestation for the signed message
    const signedData = `${input.message}:${signature}`;
    const hashInput = crypto
      .createHash(input.algorithm ?? "sha256")
      .update(signedData)
      .digest();

    const quoteResponse = await dstack.getQuote(hashInput);
    console.log("Attestation generated");

    return {
      output: {
        message: input.message,
        signature,
        attestation: {
          data_hash: hashInput.toString("hex"),
          quote: quoteResponse.quote,
          event_log: quoteResponse.event_log,
          report_data: quoteResponse.report_data,
          vm_config: quoteResponse.vm_config,
          rtmrs: quoteResponse.replayRtmrs(),
        },
        algorithm: input.algorithm ?? "sha256",
        created_at: Date.now(),
      },
    };
  },
});

// Get wallet addresses entrypoint
addEntrypoint({
  key: "get_addresses",
  description: "Get the EVM and Solana addresses derived from the TEE's deterministic key.",
  input: z.object({}).optional().default({}),
  output: z.object({
    evm_address: z.string().optional(),
    solana_address: z.string().optional(),
    has_private_key: z.boolean(),
  }),
  handler: async () => {
    return {
      output: {
        evm_address: evmAddress,
        solana_address: solanaAddress,
        has_private_key: !!viemAccount,
      },
    };
  },
});

// Export identity feature clients
export const identityClient = identity.clients?.identity;
export const reputationClient = identity.clients?.reputation;
export const validationClient = identity.clients?.validation;

// Export wallet accounts and addresses for external use
export { viemAccount, solanaKeypair, evmAddress, solanaAddress };
export { app };