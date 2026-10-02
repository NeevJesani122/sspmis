import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parse } from "csv-parse/sync";

import {
  cert,
  getApps,
  initializeApp
} from "firebase-admin/app";

import {
  getAuth
} from "firebase-admin/auth";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.resolve(__dirname, "..");

const USERS_CSV = path.join(
  ROOT,
  "migration-data",
  "users.csv"
);

const SERVICE_ACCOUNT = path.join(
  ROOT,
  "backend",
  "firebase-service-account.json"
);

function authEmailForUsername(username) {
  const normalized = String(username || "")
    .trim()
    .toLowerCase();

  return `${normalized}@auth.sspmis.internal`;
}

function clean(value) {
  return String(value ?? "").trim();
}

function toBoolean(value) {
  const normalized = clean(value).toLowerCase();

  return [
    "true",
    "yes",
    "y",
    "1"
  ].includes(normalized);
}

async function main() {
  const WRITE_MODE = process.argv.includes("--write");

  console.log("");
  console.log("====================================");
  console.log("   SSP MIS AUTH USER MIGRATION");
  console.log("====================================");
  console.log("");
  console.log(
    `MODE: ${
      WRITE_MODE
        ? "WRITE TO FIREBASE AUTH"
        : "DRY RUN"
    }`
  );
  console.log("");

  if (!fs.existsSync(USERS_CSV)) {
    throw new Error(
      `Missing users CSV: ${USERS_CSV}`
    );
  }

  if (!fs.existsSync(SERVICE_ACCOUNT)) {
    throw new Error(
      `Missing Firebase service account: ${SERVICE_ACCOUNT}`
    );
  }

  const csvText = fs.readFileSync(
    USERS_CSV,
    "utf8"
  );

  const rows = parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    bom: true
  });

  const users = rows
    .map(row => ({
      userId: clean(row["User_ID"]),
      fullName: clean(row["Full Name"]),
      username: clean(row["Username"]),
      password: clean(row["Password"]),
      role: clean(row["Role"]),
      isActive: toBoolean(row["Is_Active"]),
      mustResetPassword: toBoolean(
        row["Must_Reset_Password"]
      )
    }))
    .filter(user =>
      user.userId &&
      user.username
    );

  console.log(`Users found: ${users.length}`);
  console.log("");

  /*
   * Validate ALL users instead of stopping
   * after the first problem.
   */
  const validationErrors = [];

  const usernames = new Set();
  const emails = new Set();
  const userIds = new Set();

  for (const user of users) {
    const normalizedUsername =
      user.username.toLowerCase();

    const email =
      authEmailForUsername(user.username);

    if (userIds.has(user.userId)) {
      validationErrors.push(
        `${user.userId} | Duplicate User ID`
      );
    } else {
      userIds.add(user.userId);
    }

    if (usernames.has(normalizedUsername)) {
      validationErrors.push(
        `${user.userId} | ${user.username} | Duplicate username`
      );
    } else {
      usernames.add(normalizedUsername);
    }

    if (emails.has(email)) {
      validationErrors.push(
        `${user.userId} | ${user.username} | Duplicate authentication email`
      );
    } else {
      emails.add(email);
    }

    if (!user.password) {
      validationErrors.push(
        `${user.userId} | ${user.username} | Password is missing`
      );
    } else if (user.password.length < 6) {
      validationErrors.push(
        `${user.userId} | ${user.username} | Password is shorter than 6 characters`
      );
    }
  }

  if (validationErrors.length > 0) {
    console.log("VALIDATION PROBLEMS FOUND:");
    console.log("");

    for (const error of validationErrors) {
      console.log(`- ${error}`);
    }

    console.log("");
    console.log(
      `${validationErrors.length} problem(s) must be resolved before migration.`
    );
    console.log("");
    console.log(
      "No Firebase Authentication accounts were created."
    );
    console.log(
      "No passwords were written to Firestore."
    );

    process.exitCode = 1;
    return;
  }

  console.log("Validation successful.");
  console.log("No duplicate User IDs found.");
  console.log("No duplicate usernames found.");
  console.log(
    "All users have Firebase-compatible passwords."
  );
  console.log("");

  if (!WRITE_MODE) {
    console.log("Users ready for migration:");
    console.log("");

    for (const user of users) {
      console.log(
        `${user.userId} | ${user.username} | ${
          user.role || "NO_ROLE"
        } | ${
          user.isActive
            ? "ACTIVE"
            : "DISABLED"
        }`
      );
    }

    console.log("");
    console.log("====================================");
    console.log("       DRY RUN COMPLETE");
    console.log("====================================");
    console.log("");
    console.log(
      "No Firebase Authentication accounts were created."
    );
    console.log(
      "No passwords were written to Firestore."
    );
    console.log("");
    console.log(
      "To perform the real migration later, run:"
    );
    console.log("");
    console.log(
      "node migrate-auth-users.js --write"
    );

    return;
  }

  const serviceAccount = JSON.parse(
    fs.readFileSync(
      SERVICE_ACCOUNT,
      "utf8"
    )
  );

  if (getApps().length === 0) {
    initializeApp({
      credential: cert(serviceAccount)
    });
  }

  const auth = getAuth();

  let created = 0;
  let existing = 0;
  let failed = 0;

  console.log(
    "Creating Firebase Authentication accounts..."
  );
  console.log("");

  for (const user of users) {
    const email =
      authEmailForUsername(user.username);

    try {
      let existingUser = null;

      try {
        existingUser =
          await auth.getUser(user.userId);
      } catch (error) {
        if (
          error.code !== "auth/user-not-found"
        ) {
          throw error;
        }
      }

      if (!existingUser) {
        try {
          existingUser =
            await auth.getUserByEmail(email);
        } catch (error) {
          if (
            error.code !== "auth/user-not-found"
          ) {
            throw error;
          }
        }
      }

      if (existingUser) {
        console.log(
          `EXISTS: ${user.userId} | ${user.username}`
        );

        existing++;
        continue;
      }

      await auth.createUser({
        uid: user.userId,
        email,
        password: user.password,
        displayName:
          user.fullName || user.username,
        disabled: !user.isActive
      });

      console.log(
        `CREATED: ${user.userId} | ${user.username}`
      );

      created++;

    } catch (error) {
      failed++;

      console.error(
        `FAILED: ${user.userId} | ${user.username}`
      );

      console.error(
        `Reason: ${error.message}`
      );
    }
  }

  console.log("");
  console.log("====================================");
  console.log("     AUTH MIGRATION COMPLETE");
  console.log("====================================");
  console.log("");

  console.log(`Created:  ${created}`);
  console.log(`Existing: ${existing}`);
  console.log(`Failed:   ${failed}`);

  console.log("");
  console.log(
    "Passwords were NOT written to Firestore."
  );

  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error("");
  console.error("AUTH MIGRATION FAILED:");
  console.error(error);
  process.exit(1);
});