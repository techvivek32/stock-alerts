/**
 * Seed the admin account into MongoDB.
 *
 *   npm run seed:admin
 *
 * Idempotent: running it again reports the existing account rather than
 * overwriting it. Pass --reset-password to set a new password on an account
 * that already exists.
 *
 * Credentials come from the environment:
 *   ADMIN_EMAIL     (default admin@localhost)
 *   ADMIN_PASSWORD  (optional — a strong random one is generated if unset,
 *                    printed once, and never stored in plain text)
 *
 * No default password is hardcoded. A password committed to a repository is
 * a password everyone who clones it already knows.
 */
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { MongoClient } from "mongodb";

const GREEN = "\u001b[32m";
const RED = "\u001b[31m";
const YELLOW = "\u001b[33m";
const DIM = "\u001b[2m";
const BOLD = "\u001b[1m";
const RESET = "\u001b[0m";

const URI = process.env.MONGODB_URI?.trim() || "mongodb://127.0.0.1:27017";
const DB_NAME = process.env.MONGODB_DB || "stock_alert";
const EMAIL = (process.env.ADMIN_EMAIL || "admin@localhost")
  .trim()
  .toLowerCase();

/** 18 random bytes in base64url — ~24 characters, far beyond guessing. */
function generatePassword() {
  return crypto.randomBytes(18).toString("base64url");
}

const GENERATED = !process.env.ADMIN_PASSWORD;
const PASSWORD = process.env.ADMIN_PASSWORD || generatePassword();
const RESET_PASSWORD = process.argv.includes("--reset-password");
const BCRYPT_ROUNDS = 12;

async function main() {
  console.log("\nSeeding the stock-alert admin account\n");
  console.log(`  MongoDB   ${URI}`);
  console.log(`  Database  ${DB_NAME}`);
  console.log(`  Email     ${EMAIL}`);
  console.log("");

  const client = new MongoClient(URI, { serverSelectionTimeoutMS: 8000 });

  try {
    await client.connect();
  } catch (err) {
    console.log(`  ${RED}Cannot reach MongoDB${RESET}: ${err.message}`);
    console.log(
      `  ${DIM}Start the MongoDB service, or set MONGODB_URI in .env.local${RESET}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    const users = client.db(DB_NAME).collection("users");
    await users.createIndex({ email: 1 }, { unique: true });

    const existing = await users.findOne({ email: EMAIL });

    if (existing && !RESET_PASSWORD) {
      console.log(`  ${YELLOW}Account already exists${RESET} — left unchanged.`);
      console.log(`  ${DIM}role: ${existing.role}${RESET}`);
      console.log(
        `  ${DIM}created: ${existing.createdAt?.toISOString?.() ?? "unknown"}${RESET}`,
      );
      console.log(
        `\n  To set a new password:  ${BOLD}npm run seed:admin -- --reset-password${RESET}`,
      );
    } else if (existing && RESET_PASSWORD) {
      const passwordHash = await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS);
      await users.updateOne(
        { email: EMAIL },
        {
          $set: { passwordHash, updatedAt: new Date() },
          // Signs out every existing session.
          $inc: { tokenVersion: 1 },
        },
      );
      console.log(`  ${GREEN}Password reset${RESET} for ${EMAIL}`);
      console.log(`  ${DIM}all existing sessions were signed out${RESET}`);
      if (GENERATED) {
        console.log(`
    new password  ${BOLD}${PASSWORD}${RESET}
`);
      }
    } else {
      const passwordHash = await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS);
      await users.insertOne({
        email: EMAIL,
        passwordHash,
        role: "admin",
        createdAt: new Date(),
        updatedAt: new Date(),
        lastLoginAt: null,
        tokenVersion: 0,
      });
      console.log(`  ${GREEN}Admin account created${RESET}`);
      console.log(`  ${DIM}password stored as a bcrypt hash (cost ${BCRYPT_ROUNDS})${RESET}`);
      if (GENERATED) {
        console.log(`
  ${BOLD}Sign in with these — shown once, not stored anywhere:${RESET}
`);
        console.log(`    email     ${BOLD}${EMAIL}${RESET}`);
        console.log(`    password  ${BOLD}${PASSWORD}${RESET}
`);
        console.log(`  ${DIM}Set ADMIN_EMAIL and ADMIN_PASSWORD before running this${RESET}`);
        console.log(`  ${DIM}if you would rather choose them yourself.${RESET}`);
      }
    }

    // A session secret is required before anyone can sign in.
    const haveSecret =
      process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 32;

    console.log("");
    if (haveSecret) {
      console.log(`  ${GREEN}SESSION_SECRET is set${RESET}`);
    } else {
      const generated = crypto.randomBytes(48).toString("base64url");
      console.log(`  ${YELLOW}SESSION_SECRET is missing${RESET} — sign-in will refuse to work.`);
      console.log(`  Add this line to ${BOLD}.env.local${RESET}, then restart the server:\n`);
      console.log(`${BOLD}SESSION_SECRET=${generated}${RESET}\n`);
      console.log(
        `  ${DIM}Changing this value later signs everyone out, which is a fine way${RESET}`,
      );
      console.log(`  ${DIM}to revoke access in a hurry.${RESET}`);
    }

    console.log(`\n  Sign in at ${BOLD}http://localhost:3000/login${RESET}`);
    console.log(
      `  ${DIM}Change the password after first sign-in: Settings, Account.${RESET}\n`,
    );
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.log(`\n  ${RED}Failed${RESET}: ${err.message}\n`);
  process.exitCode = 1;
});
