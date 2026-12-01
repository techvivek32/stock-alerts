import bcrypt from "bcryptjs";
import { ObjectId } from "mongodb";
import { type UserDoc, usersCollection } from "../mongo";

/**
 * Cost 12 takes roughly a quarter-second per hash on normal hardware, which
 * is slow enough to make offline cracking expensive and fast enough that a
 * login still feels instant.
 */
const BCRYPT_ROUNDS = 12;

export const PASSWORD_MIN_LENGTH = 8;

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export interface PasswordProblem {
  ok: boolean;
  reason?: string;
}

export function checkPasswordStrength(password: string): PasswordProblem {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      reason: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    };
  }
  if (password.length > 200) {
    return { ok: false, reason: "Password is too long" };
  }
  return { ok: true };
}

export async function findUserByEmail(email: string): Promise<UserDoc | null> {
  const col = await usersCollection();
  return col.findOne({ email: normaliseEmail(email) });
}

export async function findUserById(id: string): Promise<UserDoc | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await usersCollection();
  return col.findOne({ _id: new ObjectId(id) });
}

/**
 * Authenticate a login attempt.
 *
 * When the email is unknown a bcrypt comparison is still run against a dummy
 * hash, so a missing account and a wrong password take the same time and
 * cannot be told apart by timing.
 */
const DUMMY_HASH =
  "$2a$12$C6UzMDM.H6dfI/f/IKcEe.7Ln/Z1Eo8W2kQ1xB1b3Qe0cQ0ZbC9Oi";

export async function authenticate(
  email: string,
  password: string,
): Promise<UserDoc | null> {
  const user = await findUserByEmail(email);

  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    return null;
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) return null;

  const col = await usersCollection();
  await col.updateOne(
    { _id: user._id as ObjectId },
    { $set: { lastLoginAt: new Date() } },
  );

  return user;
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  const user = await findUserById(userId);
  if (!user) return { ok: false, error: "Account not found" };

  const valid = await verifyPassword(currentPassword, user.passwordHash);
  if (!valid) return { ok: false, error: "Current password is incorrect" };

  const strength = checkPasswordStrength(newPassword);
  if (!strength.ok) return { ok: false, error: strength.reason };

  if (await verifyPassword(newPassword, user.passwordHash)) {
    return { ok: false, error: "New password must differ from the current one" };
  }

  const col = await usersCollection();
  await col.updateOne(
    { _id: user._id as ObjectId },
    {
      $set: {
        passwordHash: await hashPassword(newPassword),
        updatedAt: new Date(),
      },
      // Invalidates every existing session, including any stolen cookie.
      $inc: { tokenVersion: 1 },
    },
  );

  return { ok: true };
}

export async function countUsers(): Promise<number> {
  const col = await usersCollection();
  return col.countDocuments();
}
