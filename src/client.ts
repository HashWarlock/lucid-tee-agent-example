import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import {
  wrapFetchWithPayment,
  createSigner,
  decodeXPaymentResponse,
  type Hex,
} from 'x402-fetch';

type EntrypointKey =
  | 'sign'
  | 'attestation'
  | 'verify'
  | 'sign_and_attest'
  | 'get_addresses';

const BASE_URL = process.env.TEE_AGENT_URL ?? 'http://localhost:3000';
let fetchClient: typeof fetch = fetch;

async function callEntrypoint<TInput, TResult>(
  key: EntrypointKey,
  inputPayload: TInput
): Promise<TResult> {
  const url = `${BASE_URL}/entrypoints/${key}/invoke`;
  const response = await fetchClient(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ input: inputPayload }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Request to ${key} failed: ${response.status} ${text}`);
  }

  const paymentHeader = response.headers.get('x-payment-response');
  if (paymentHeader) {
    try {
      const paymentSummary = decodeXPaymentResponse(paymentHeader);
      console.log('💳 Payment summary:', paymentSummary);
    } catch (error) {
      console.warn('Failed to decode x-payment-response header:', error);
    }
  }

  const raw = (await response.json()) as { output?: TResult };
  console.log(`\n↩️ Response [${key}]:`);
  console.dir(raw, { depth: null });

  if (raw && typeof raw === 'object' && 'output' in raw && raw.output) {
    return raw.output;
  }
  return raw as unknown as TResult;
}

type SignInput = {
  message: string;
  algorithm?: 'sha256' | 'sha512';
};

type SignOutput = {
  message: string;
  signature: string;
  algorithm: string;
  public_key?: string;
  signed_at: number;
};

type AttestationInput = {
  data: string;
  hash_algorithm?: 'sha256' | 'sha512';
};

type AttestationOutput = {
  original_data: string;
  data_hash: string;
  quote: string;
  event_log: string;
  report_data?: string;
  vm_config?: string;
  rtmrs: string[];
  hash_algorithm: string;
  attested_at: number;
};

type VerifyInput = {
  message: string;
  signature: string;
  algorithm?: 'sha256' | 'sha512';
};

type VerifyOutput = {
  valid: boolean;
  message: string;
  signature: string;
  algorithm: string;
  verified_at: number;
};

type SignAndAttestInput = {
  message: string;
  algorithm?: 'sha256' | 'sha512';
};

type SignAndAttestOutput = {
  message: string;
  signature: string;
  attestation: {
    data_hash: string;
    quote: string;
    event_log: string;
    report_data?: string;
    vm_config?: string;
    rtmrs: string[];
  };
  algorithm: string;
  created_at: number;
};

type GetAddressesOutput = {
  evm_address?: string;
  solana_address?: string;
  has_private_key: boolean;
};

async function main(): Promise<void> {
  const privateKey = process.env.PRIVATE_KEY as Hex | undefined;
  if (privateKey) {
    console.log('🔐 Using x402 payments with supplied PRIVATE_KEY.');
    const signer = await createSigner(
      (process.env.X402_NETWORK ?? 'base') as Parameters<
        typeof createSigner
      >[0],
      privateKey
    );
    fetchClient = wrapFetchWithPayment(fetch, signer, 10000000n);
  } else {
    console.warn(
      'PRIVATE_KEY not set — paid endpoints will fail with 402 responses.'
    );
  }

  const rl = readline.createInterface({ input, output });

  console.log('🔒 TEE Agent Client - Signing & Attestation Demo\n');

  // Step 1: Get TEE wallet addresses
  console.log('📍 Step 1: Fetching TEE wallet addresses...');
  const addresses = await callEntrypoint<
    Record<string, never>,
    GetAddressesOutput
  >('get_addresses', {});

  console.log('\n🌐 TEE Wallet Addresses:');
  console.log(`EVM Address: ${addresses.evm_address ?? 'N/A'}`);
  console.log(`Solana Address: ${addresses.solana_address ?? 'N/A'}`);
  console.log(`Has Private Key: ${addresses.has_private_key}`);

  // Step 2: Sign a message
  const message = await rl.question(
    '\n✍️  Enter a message to sign (or press Enter for default): '
  );
  const messageToSign =
    message || `Hello from TEE at ${new Date().toISOString()}`;
  const algorithm =
    ((await rl.question(
      'Choose hash algorithm (sha256/sha512, default: sha256): '
    )) as 'sha256' | 'sha512') || 'sha256';

  console.log('\n📝 Step 2: Signing message...');
  const signResult = await callEntrypoint<SignInput, SignOutput>('sign', {
    message: messageToSign,
    algorithm,
  });

  console.log('\n✅ Message Signed:');
  console.log(`Message: ${signResult.message}`);
  console.log(`Signature: ${signResult.signature.substring(0, 32)}...`);
  console.log(`Algorithm: ${signResult.algorithm}`);
  console.log(`Public Key: ${signResult.public_key ?? 'N/A'}`);

  // Step 3: Verify the signature
  console.log('\n🔍 Step 3: Verifying signature...');
  const verifyResult = await callEntrypoint<VerifyInput, VerifyOutput>(
    'verify',
    {
      message: signResult.message,
      signature: signResult.signature,
      algorithm: signResult.algorithm as 'sha256' | 'sha512',
    }
  );

  console.log('\n✅ Verification Result:');
  console.log(
    `Valid: ${verifyResult.valid ? '✅ YES' : '❌ NO (signature mismatch)'}`
  );

  // Step 4: Generate attestation
  const dataToAttest = await rl.question(
    '\n🛡️  Enter data to attest (or press Enter to attest the signed message): '
  );
  const attestData =
    dataToAttest || `${messageToSign}:${signResult.signature}`;

  console.log('\n📜 Step 4: Generating remote attestation...');
  const attestResult = await callEntrypoint<
    AttestationInput,
    AttestationOutput
  >('attestation', {
    data: attestData,
    hash_algorithm: algorithm,
  });

  console.log('\n✅ Attestation Generated:');
  console.log(`Data: ${attestResult.original_data.substring(0, 50)}...`);
  console.log(`Data Hash: ${attestResult.data_hash}`);
  console.log(`Quote: ${attestResult.quote.substring(0, 50)}...`);
  console.log(`Event Log: ${attestResult.event_log.substring(0, 50)}...`);
  console.log(`RTMRs: ${attestResult.rtmrs.length} values`);

  // Step 5: Combined sign + attest
  const runCombined = await rl.question(
    '\n🔗 Run combined sign & attest operation? (y/n, default: y): '
  );

  if (runCombined.toLowerCase() !== 'n') {
    const combinedMessage = await rl.question(
      '\n✍️  Enter message for combined operation (or press Enter for default): '
    );
    const msgForCombined =
      combinedMessage || `Combined operation at ${new Date().toISOString()}`;

    console.log('\n⚡ Step 5: Running combined sign & attest...');
    const combinedResult = await callEntrypoint<
      SignAndAttestInput,
      SignAndAttestOutput
    >('sign_and_attest', {
      message: msgForCombined,
      algorithm,
    });

    console.log('\n✅ Combined Operation Complete:');
    console.log(`Message: ${combinedResult.message}`);
    console.log(
      `Signature: ${combinedResult.signature.substring(0, 32)}...`
    );
    console.log(
      `Attestation Hash: ${combinedResult.attestation.data_hash.substring(0, 32)}...`
    );
    console.log(
      `Attestation Quote: ${combinedResult.attestation.quote.substring(0, 32)}...`
    );
    console.log(`RTMRs Count: ${combinedResult.attestation.rtmrs.length}`);
  }

  console.log(
    '\n🎉 Demo complete! All TEE operations executed successfully.\n'
  );

  // Summary
  console.log('📊 Summary:');
  console.log('✓ Retrieved TEE wallet addresses');
  console.log('✓ Signed a message with TEE private key');
  console.log('✓ Verified the signature');
  console.log('✓ Generated remote attestation');
  if (runCombined.toLowerCase() !== 'n') {
    console.log('✓ Executed combined sign & attest operation');
  }

  rl.close();
}

main().catch(error => {
  if (
    error instanceof Error &&
    /402/.test(error.message) &&
    !process.env.PRIVATE_KEY
  ) {
    console.error(
      'Client failed due to missing payment credentials. Set PRIVATE_KEY to automatically settle x402 invoices.'
    );
    return;
  }
  console.error('Client run failed:', error);
  process.exit(1);
});
