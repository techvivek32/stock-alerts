import crypto from "node:crypto";

/**
 * RFC 6238 TOTP, implemented directly on node:crypto.
 *
 * This replaces the `otplib` dependency, whose CommonJS `require('crypto')`
 * could not be resolved by the Next.js dev bundler when the auth module was
 * pulled in through `instrumentation.ts`. The algorithm is small and fixed, so
 * owning it is cheaper than fighting the bundler.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Decode an RFC 4648 base32 secret (the format auth apps and brokers issue). */
export function base32Decode(input: string): Buffer {
  const clean = input
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/=+$/, "");

  if (clean.length === 0) {
    throw new Error("TOTP secret is empty");
  }

  const bytes: number[] = [];
  let buffer = 0;
  let bitsHeld = 0;

  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error(
        `TOTP secret contains "${char}", which is not valid base32. Copy the secret exactly as Groww shows it.`,
      );
    }
    buffer = (buffer << 5) | index;
    bitsHeld += 5;

    if (bitsHeld >= 8) {
      bytes.push((buffer >>> (bitsHeld - 8)) & 0xff);
      bitsHeld -= 8;
    }
  }

  // Any remaining bits are padding and are discarded by design.
  return Buffer.from(bytes);
}

export interface TotpOptions {
  /** Seconds per code. 30 is the universal default. */
  step?: number;
  digits?: number;
  algorithm?: "sha1" | "sha256" | "sha512";
  /** Override the clock, for testing. */
  nowMs?: number;
}

export function generateTotp(secret: string, options: TotpOptions = {}): string {
  const step = options.step ?? 30;
  const digits = options.digits ?? 6;
  const algorithm = options.algorithm ?? "sha1";
  const nowMs = options.nowMs ?? Date.now();

  const key = base32Decode(secret);
  const counter = BigInt(Math.floor(nowMs / 1000 / step));

  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(counter);

  const digest = crypto
    .createHmac(algorithm, key)
    .update(counterBytes)
    .digest();

  // Dynamic truncation: the low nibble of the last byte picks the offset.
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** Seconds until the current code rolls over — handy for diagnostics. */
export function secondsUntilRollover(step = 30, nowMs = Date.now()): number {
  return step - (Math.floor(nowMs / 1000) % step);
}
