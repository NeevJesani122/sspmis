import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parse } from "csv-parse/sync";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "migration-data");
const SERVICE_ACCOUNT = path.join(
  ROOT,
  "backend",
  "firebase-service-account.json"
);

// Normal run = dry run.
// Firebase is only written to when you explicitly add --write.
const DRY_RUN = !process.argv.includes("--write");

// ------------------------------------------------------------
// CSV HELPERS
// ------------------------------------------------------------

function readCsv(filename) {
  const filePath = path.join(DATA_DIR, filename);

  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing file: ${filePath}`);
  }

  return parse(fs.readFileSync(filePath, "utf8"), {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
    trim: true
  });
}

function clean(value) {
  if (value === undefined || value === null) {
    return "";
  }

  return String(value).trim();
}

function nullable(value) {
  const result = clean(value);
  return result === "" ? null : result;
}

function bool(value) {
  return ["true", "yes", "1", "y"].includes(
    clean(value).toLowerCase()
  );
}

function numberOrZero(value) {
  const number = Number(clean(value));

  return Number.isFinite(number)
    ? number
    : 0;
}

function splitNames(value) {
  const stringValue = clean(value);

  if (!stringValue) {
    return [];
  }

  return stringValue
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

// ------------------------------------------------------------
// TASK HISTORY
// ------------------------------------------------------------

function parseLegacyJson(value) {
  const stringValue = clean(value);

  if (!stringValue) {
    return {
      activity: [],
      comments: []
    };
  }

  try {
    const parsed = JSON.parse(stringValue);

    return {
      activity: Array.isArray(parsed?.activity)
        ? parsed.activity
        : [],

      comments: Array.isArray(parsed?.comments)
        ? parsed.comments
        : []
    };
  } catch (error) {
    console.warn(
      "WARNING: Could not parse task history JSON:",
      error.message
    );

    return {
      activity: [],
      comments: [],
      raw: stringValue
    };
  }
}

// ------------------------------------------------------------
// DATE CONVERSION
// ------------------------------------------------------------

function parseSheetTimestamp(value) {
  const stringValue = clean(value);

  if (!stringValue) {
    return null;
  }

  const match = stringValue.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/
  );

  if (!match) {
    return stringValue;
  }

  const [
    ,
    day,
    month,
    year,
    hour,
    minute,
    second = "00"
  ] = match;

  /*
   * Preserve the original wall-clock timestamp.
   *
   * We deliberately don't convert timezone here because
   * the old Google Sheet stored formatted local timestamps.
   */
  return (
    `${year}-` +
    `${month.padStart(2, "0")}-` +
    `${day.padStart(2, "0")}T` +
    `${hour.padStart(2, "0")}:` +
    `${minute}:` +
    `${second}`
  );
}

// ------------------------------------------------------------
// USER MAPPING
// ------------------------------------------------------------

function normalizeUser(row) {
  return {
    userId: clean(row["User_ID"]),

    fullName: clean(
      row["Full Name"]
    ),

    seva: nullable(
      row["Seva / Department"]
    ),

    username: clean(
      row["Username"]
    ),

    usernameLower: clean(row["Username"]).toLowerCase(),

    
    role:
      clean(row["Role"]) ||
      "USER",

    isActive: bool(
      row["Is_Active"]
    ),

    mustResetPassword: bool(
      row["Must_Reset_Password"]
    ),

    /*
     * Your CSV contains one unnamed legacy column.
     * Some rows contain values such as "do not change".
     */
    legacyNote: nullable(
      row[""]
    ),

    migratedAt:
      new Date()

    /*
     * IMPORTANT:
     *
     * Password is deliberately NOT imported.
     *
     * Firebase Authentication will handle passwords
     * separately after the Firestore migration.
     */
  };
}

// ------------------------------------------------------------
// TASK MAPPING
// ------------------------------------------------------------

function normalizeTask(row) {
  /*
   * The task CSV has an unnamed column between
   * Last_Notification_Sent and Assigned_Seva.
   *
   * This contains the old Apps Script history JSON.
   */
  const history = parseLegacyJson(
    row[""]
  );

  return {
    taskId: clean(
      row["Task_ID"]
    ),

    timestamp: parseSheetTimestamp(
      row["Timestamp"]
    ),

    createdAt: parseSheetTimestamp(
        row["Timestamp"]
    ),

    submitterName: nullable(
      row["Submitter_Name"]
    ),

    submitterEmail: nullable(
      row["Submitter_Email"]
    ),

    category: nullable(
      row["Category"]
    ),

    department: nullable(
      row["Department"]
    ),

    details: nullable(
      row["Details"]
    ),

    suggestion: nullable(
      row["Submitter_Suggestion"]
    ),

    urgency: nullable(
      row["Submitter_Urgency"]
    ),

    attachmentLink: nullable(
      row["Attachment_Link"]
    ),

    rootTriage: nullable(
      row["Root_Triage"]
    ),

    samiti: nullable(
      row["Samiti"]
    ),

    responsibleSaint: nullable(
      row["Responsible_Saint"]
    ),

    responsibleMuktaLead: nullable(
      row["Responsible_Mukta_Lead"]
    ),

    mainResponsible: nullable(
      row["Main_Responsible"]
    ),

    supportCollaborators: splitNames(
      row["Support_Collaborators"]
    ) || "",

    collaboratorReason: nullable(
      row["Collaborator_Reason"]
    ),

    initialDeadline: nullable(
      row["Initial_Deadline"]
    ),

    deadlineStatus: nullable(
      row["Deadline_Status"]
    ),

    proposedDeadline: nullable(
      row["Proposed_Deadline"]
    ),

    feasibilityConstraintNote: nullable(
      row["Feasibility_Constraint_Note"]
    ),

    feasibilityNote: nullable(
        row["Feasibility_Constraint_Note"]
    ),

    taskStatus:
      nullable(row["Task_Status"]) ||
      "Pending",

    rejectionClarityNote: nullable(
      row["Rejection_Clarity_Note"]
    ),

    rejectionNote: nullable(
        row["Rejection_Clarity_Note"]
    ),

    displayOnMorningScreen: bool(
      row["Display_On_Morning_Screen"])
      ? "Yes"
      : "No",

    reminderCount: numberOrZero(
      row["Task_Reminder_Count"]
    ),

    lastNotificationSent: nullable(
      row["Last_Notification_Sent"]
    ),

    history,

    assignedSeva: nullable(
      row["Assigned_Seva"]
    ),

    migratedAt:
      new Date()
  };
}

// ------------------------------------------------------------
// MASTER SHEET MAPPING
// ------------------------------------------------------------

function normalizeMaster(row, index) {
  return {
    masterId:
      `MASTER-${String(index + 1).padStart(3, "0")}`,

    taskHead: nullable(
      row["Mukta Name (Task Head)"]
    ),

    /*
     * The second column in the Master Sheet has no
     * heading but contains additional task heads.
     */
    secondaryTaskHeads: splitNames(
      row[""]
    ),

    email: nullable(
      row["Email"]
    ),

    samiti: nullable(
      row["Samiti"]
    ),

    responsibleSaints: splitNames(
      row["Responsible P.Saint"]
    ),

    assignedSeva: nullable(
      row["Assigned Seva / Team"]
    ),

    teamDepartment: nullable(
      row["Team / Department"]
    ),

    role:
      nullable(row["Role"]) ||
      "User",

    migratedAt:
      new Date()
  };
}

// ------------------------------------------------------------
// FIRESTORE HELPER
// ------------------------------------------------------------

function withoutUndefined(object) {
  return Object.fromEntries(
    Object.entries(object).filter(
      ([, value]) => value !== undefined
    )
  );
}

// ------------------------------------------------------------
// MIGRATION
// ------------------------------------------------------------

async function main() {
  console.log("");
  console.log("====================================");
  console.log("       SSP MIS DATA MIGRATION");
  console.log("====================================");
  console.log("");

  console.log(
    DRY_RUN
      ? "MODE: DRY RUN"
      : "MODE: WRITE TO FIREBASE"
  );

  console.log("");

  // ----------------------------------------------------------
  // READ CSV FILES
  // ----------------------------------------------------------

  const userRows = readCsv(
    "users.csv"
  ).filter(
    (row) => clean(row["User_ID"])
  );

  const taskRows = readCsv(
    "tasks.csv"
  ).filter(
    (row) => clean(row["Task_ID"])
  );

  const masterRows = readCsv(
    "master.csv"
  ).filter(
    (row) =>
      clean(row["Mukta Name (Task Head)"]) ||
      clean(row["Assigned Seva / Team"])
  );

  // ----------------------------------------------------------
  // NORMALISE DATA
  // ----------------------------------------------------------

  const users =
    userRows.map(normalizeUser);

  const tasks =
    taskRows.map(normalizeTask);

  const master =
    masterRows.map(normalizeMaster);

  // ----------------------------------------------------------
  // BUILD SEVA TEAM LIST
  // ----------------------------------------------------------

  const sevaTeams = [
    ...new Set(
      master
        .map((item) => item.assignedSeva)
        .filter(Boolean)
    )
  ].sort();

  // ----------------------------------------------------------
  // BUILD SAMITI LIST
  // ----------------------------------------------------------

  const samitis = [
    ...new Set(
      master
        .map((item) => item.samiti)
        .filter(Boolean)
    )
  ].sort();

  // ----------------------------------------------------------
  // SHOW COUNTS
  // ----------------------------------------------------------

  console.log(`Users:       ${users.length}`);
  console.log(`Tasks:       ${tasks.length}`);
  console.log(`Master rows: ${master.length}`);
  console.log(`Seva teams:  ${sevaTeams.length}`);
  console.log(`Samitis:     ${samitis.length}`);

  console.log("");

  console.log(
    "User IDs:"
  );

  console.log(
    users
      .map((user) => user.userId)
      .join(", ")
  );

  console.log("");

  console.log(
    "Task IDs:"
  );

  console.log(
    tasks
      .map((task) => task.taskId)
      .join(", ")
  );

  console.log("");

  // ----------------------------------------------------------
  // VALIDATION
  // ----------------------------------------------------------

  const badUsers = users.filter(
    (user) =>
      !user.userId ||
      !user.username ||
      !user.fullName
  );

  const badTasks = tasks.filter(
    (task) =>
      !task.taskId
  );

  if (
    badUsers.length ||
    badTasks.length
  ) {
    throw new Error(
      `Validation failed: ` +
      `${badUsers.length} invalid users, ` +
      `${badTasks.length} invalid tasks.`
    );
  }

  // ----------------------------------------------------------
  // DUPLICATE ID CHECK
  // ----------------------------------------------------------

  const findDuplicates = (array) =>
    array.filter(
      (value, index) =>
        array.indexOf(value) !== index
    );

  const duplicateUsers = [
    ...new Set(
      findDuplicates(
        users.map(
          (user) => user.userId
        )
      )
    )
  ];

  const duplicateTasks = [
    ...new Set(
      findDuplicates(
        tasks.map(
          (task) => task.taskId
        )
      )
    )
  ];

  if (
    duplicateUsers.length ||
    duplicateTasks.length
  ) {
    throw new Error(
      `Duplicate IDs found. ` +
      `Users=${duplicateUsers.join(",")} ` +
      `Tasks=${duplicateTasks.join(",")}`
    );
  }

  // ----------------------------------------------------------
  // DRY RUN STOPS HERE
  // ----------------------------------------------------------

  if (DRY_RUN) {
    console.log(
      "DRY RUN COMPLETE."
    );

    console.log(
      "Nothing was written to Firebase."
    );

    console.log("");

    console.log(
      "If everything above looks correct, " +
      "the real migration can be run with:"
    );

    console.log("");

    console.log(
      "node migrate-from-sheets.js --write"
    );

    console.log("");

    return;
  }

  // ----------------------------------------------------------
  // FIREBASE SERVICE ACCOUNT
  // ----------------------------------------------------------

  if (
    !fs.existsSync(
      SERVICE_ACCOUNT
    )
  ) {
    throw new Error(
      `Missing Firebase service account: ` +
      SERVICE_ACCOUNT
    );
  }

  const serviceAccount =
    JSON.parse(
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

const db = getFirestore();

  // ----------------------------------------------------------
  // BATCH WRITER
  // ----------------------------------------------------------

  let batch =
    db.batch();

  let operations = 0;

  async function queue(
    reference,
    data
  ) {
    batch.set(
      reference,
      withoutUndefined(data),
      {
        merge: true
      }
    );

    operations++;

    /*
     * Firestore batch maximum is 500 writes.
     * Commit at 400 for a safety margin.
     */
    if (
      operations >= 400
    ) {
      await batch.commit();

      batch =
        db.batch();

      operations = 0;
    }
  }

  // ----------------------------------------------------------
  // USERS
  // ----------------------------------------------------------

  console.log(
    "Writing users..."
  );

  for (
    const user of users
  ) {
    await queue(
      db
        .collection("users")
        .doc(user.userId),

      user
    );
  }

  // ----------------------------------------------------------
  // TASKS
  // ----------------------------------------------------------

  console.log(
    "Writing tasks..."
  );

  for (
    const task of tasks
  ) {
    await queue(
      db
        .collection("tasks")
        .doc(task.taskId),

      task
    );
  }

  // ----------------------------------------------------------
  // MASTER ASSIGNMENTS
  // ----------------------------------------------------------

  console.log(
    "Writing master assignments..."
  );

  for (
    const item of master
  ) {
    await queue(
      db
        .collection(
          "masterAssignments"
        )
        .doc(item.masterId),

      item
    );
  }

  // ----------------------------------------------------------
  // CONFIG
  // ----------------------------------------------------------

  console.log(
    "Writing master configuration..."
  );

  await queue(
    db
      .collection("config")
      .doc("masterData"),

    {
      samitis,
      sevaTeams,

      migratedAt:
        new Date()
    }
  );

  // ----------------------------------------------------------
  // FINAL COMMIT
  // ----------------------------------------------------------

  if (
    operations > 0
  ) {
    await batch.commit();
  }

  console.log("");
  console.log(
    "===================================="
  );

  console.log(
    " FIRESTORE MIGRATION COMPLETE"
  );

  console.log(
    "===================================="
  );

  console.log("");

  console.log(
    `${users.length} users migrated.`
  );

  console.log(
    `${tasks.length} tasks migrated.`
  );

  console.log(
    `${master.length} master rows migrated.`
  );

  console.log("");

  console.log(
    "Passwords were NOT stored in Firestore."
  );

  console.log(
    "Firebase Authentication users have NOT " +
    "been created yet."
  );

  console.log("");
}

// ------------------------------------------------------------
// START
// ------------------------------------------------------------

main().catch(
  (error) => {
    console.error("");
    console.error(
      "MIGRATION FAILED:"
    );

    console.error(error);

    process.exit(1);
  }
);