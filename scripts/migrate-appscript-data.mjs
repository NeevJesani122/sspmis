import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { execSync } from "child_process";
import { parse } from "csv-parse/sync";
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "migration-data");
const SERVICE_ACCOUNT = path.join(
  ROOT,
  "backend",
  "firebase-service-account.json"
);

const BACKUP_ROOT = path.join(
  ROOT,
  "migration-backups"
);

const WRITE_MODE =
  process.argv.includes("--write");

const EXPECTED_BRANCH =
  "migration/appscript-data";

const PROJECT_ID =
  "sspmis-cfaf7";

const SOURCE_EXPORT =
  "2026-10-08";


function clean(value) {
  return String(
    value ?? ""
  ).trim();
}


function bool(value) {
  return [
    "true",
    "yes",
    "1",
    "y"
  ].includes(
    clean(value).toLowerCase()
  );
}


function numberOrZero(value) {
  const number =
    Number(
      clean(value)
    );

  return Number.isFinite(number)
    ? number
    : 0;
}


function yesNo(value) {
  return bool(value)
    ? "Yes"
    : "No";
}


function splitNames(value) {
  const text =
    clean(value);

  if (!text) {
    return [];
  }

  return text
    .split(",")
    .map(
      item =>
        item.trim()
    )
    .filter(Boolean);
}


function readCsv(filename) {

  const file =
    path.join(
      DATA_DIR,
      filename
    );

  if (
    !fs.existsSync(file)
  ) {
    throw new Error(
      `Missing migration CSV: ${file}`
    );
  }

  return parse(
    fs.readFileSync(
      file,
      "utf8"
    ),
    {
      columns: true,
      skip_empty_lines: false,
      bom: true,
      relax_column_count: true,
      trim: true
    }
  );
}


function parseHistory(
  raw,
  taskId
) {

  const text =
    clean(raw);

  if (!text) {
    return {
      activity: [],
      comments: []
    };
  }

  let parsed;

  try {
    parsed =
      JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Task ${taskId}: invalid history JSON: ${error.message}`
    );
  }

  return {
    activity:
      Array.isArray(
        parsed?.activity
      )
        ? parsed.activity
        : [],

    comments:
      Array.isArray(
        parsed?.comments
      )
        ? parsed.comments
        : []
  };
}


function parseIndiaTimestamp(
  value
) {

  const text =
    clean(value);

  if (!text) {
    return "";
  }

  const match =
    text.match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/
    );

  if (!match) {

    const parsed =
      new Date(text);

    if (
      !Number.isNaN(
        parsed.getTime()
      )
    ) {
      return parsed.toISOString();
    }

    throw new Error(
      `Unrecognised timestamp: ${text}`
    );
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
   * Apps Script spreadsheet timezone:
   * Asia/Kolkata UTC+05:30
   */
  const utcMilliseconds =
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second)
    ) -
    (
      (5 * 60) + 30
    ) *
    60 *
    1000;

  return new Date(
    utcMilliseconds
  ).toISOString();
}



function firebaseStoredPassword(user) {
  const raw =
    String(
      user?.legacyPassword ?? ""
    );

  if (raw.length >= 6) {
    return raw;
  }

  return `SSPMIS_LEGACY:${user.userId}:${raw}`;
}


function authEmailForUsername(
  username
) {

  return (
    clean(username)
      .toLowerCase() +
    "@auth.sspmis.internal"
  );
}


function normalizeUser(row) {

  const legacyPassword =
    clean(
      row["Password"]
    );

  return {
    userId:
      clean(
        row["User_ID"]
      ),

    fullName:
      clean(
        row["Full Name"]
      ),

    seva:
      clean(
        row["Seva / Department"]
      ),

    username:
      clean(
        row["Username"]
      ),

    usernameLower:
      clean(
        row["Username"]
      ).toLowerCase(),

    role:
      clean(
        row["Role"]
      ).toUpperCase() ||
      "USER",

    isActive:
      bool(
        row["Is_Active"]
      ),

    sourceMustResetPassword:
      bool(
        row["Must_Reset_Password"]
      ),

    /*
     * Migration policy:
     * nobody is forced to reset merely because
     * Apps Script is being replaced.
     */
    mustResetPassword:
      false,

    /*
     * Only USR-001 / USR-TV currently need this.
     */
    legacyShortPassword:
      legacyPassword.length > 0 &&
      legacyPassword.length < 6,

    legacyNote:
      clean(
        row[""]
      ),

    /*
     * Used only for Firebase Auth migration.
     * Never written into Firestore.
     */
    legacyPassword
  };
}


function normalizeTask(row) {

  const taskId =
    clean(
      row["Task_ID"]
    );

  const createdAt =
    parseIndiaTimestamp(
      row["Timestamp"]
    );

  const history =
    parseHistory(
      row[""],
      taskId
    );

  return {
    taskId,

    timestamp:
      createdAt,

    createdAt,

    submitterName:
      clean(
        row["Submitter_Name"]
      ),

    submitterEmail:
      clean(
        row["Submitter_Email"]
      ),

    category:
      clean(
        row["Category"]
      ),

    department:
      clean(
        row["Department"]
      ),

    details:
      clean(
        row["Details"]
      ),

    suggestion:
      clean(
        row[
          "Submitter_Suggestion"
        ]
      ),

    urgency:
      clean(
        row[
          "Submitter_Urgency"
        ]
      ) ||
      "Medium",

    attachmentLink:
      clean(
        row["Attachment_Link"]
      ),

    rootTriage:
      clean(
        row["Root_Triage"]
      ) ||
      "Unassigned",

    samiti:
      clean(
        row["Samiti"]
      ),

    responsibleSaint:
      clean(
        row[
          "Responsible_Saint"
        ]
      ),

    responsibleMuktaLead:
      clean(
        row[
          "Responsible_Mukta_Lead"
        ]
      ),

    mainResponsible:
      clean(
        row["Main_Responsible"]
      ),

    /*
     * Current backend expects this
     * as a comma-separated string.
     */
    supportCollaborators:
      clean(
        row[
          "Support_Collaborators"
        ]
      ),

    collaboratorReason:
      clean(
        row[
          "Collaborator_Reason"
        ]
      ),

    initialDeadline:
      clean(
        row["Initial_Deadline"]
      ),

    deadlineStatus:
      clean(
        row["Deadline_Status"]
      ) ||
      "Pending Review",

    proposedDeadline:
      clean(
        row["Proposed_Deadline"]
      ),

    feasibilityNote:
      clean(
        row[
          "Feasibility_Constraint_Note"
        ]
      ),

    taskStatus:
      clean(
        row["Task_Status"]
      ) ||
      "Pending",

    rejectionNote:
      clean(
        row[
          "Rejection_Clarity_Note"
        ]
      ),

    displayOnMorningScreen:
      yesNo(
        row[
          "Display_On_Morning_Screen"
        ]
      ),

    reminderCount:
      numberOrZero(
        row[
          "Task_Reminder_Count"
        ]
      ),

    lastNotificationSent:
      clean(
        row[
          "Last_Notification_Sent"
        ]
      ),

    assignedSeva:
      clean(
        row["Assigned_Seva"]
      ),

    history
  };
}


function normalizeMaster(
  row,
  sourceIndex
) {

  return {
    masterId:
      "MASTER-" +
      String(
        sourceIndex + 1
      ).padStart(
        3,
        "0"
      ),

    taskHead:
      clean(
        row[
          "Mukta Name (Task Head)"
        ]
      ),

    secondaryTaskHeads:
      splitNames(
        row[""]
      ),

    email:
      clean(
        row["Email"]
      ),

    samiti:
      clean(
        row["Samiti"]
      ),

    responsibleSaints:
      splitNames(
        row[
          "Responsible P.Saint"
        ]
      ),

    assignedSeva:
      clean(
        row[
          "Assigned Seva / Team"
        ]
      ),

    teamDepartment:
      clean(
        row[
          "Team / Department"
        ]
      ),

    role:
      clean(
        row["Role"]
      ) ||
      "User"
  };
}


function stable(value) {

  if (
    Array.isArray(value)
  ) {
    return value.map(stable);
  }

  if (
    value &&
    typeof value === "object" &&
    !(value instanceof Date)
  ) {

    const output = {};

    Object
      .keys(value)
      .sort()
      .forEach(
        key => {
          output[key] =
            stable(
              value[key]
            );
        }
      );

    return output;
  }

  return value;
}


function equalManaged(
  existing,
  source,
  keys
) {

  const existingManaged = {};
  const sourceManaged = {};

  for (
    const key of keys
  ) {

    existingManaged[key] =
      existing?.[key] === undefined
        ? null
        : existing[key];

    sourceManaged[key] =
      source?.[key] === undefined
        ? null
        : source[key];
  }

  return (
    JSON.stringify(
      stable(
        existingManaged
      )
    ) ===
    JSON.stringify(
      stable(
        sourceManaged
      )
    )
  );
}


function taskNumber(value) {

  const match =
    /^SSC-(\d+)$/i.exec(
      clean(value)
    );

  return match
    ? Number(match[1])
    : 0;
}


function userNumber(value) {

  const match =
    /^USR-(\d+)$/i.exec(
      clean(value)
    );

  return match
    ? Number(match[1])
    : 0;
}


function timestampForPath() {

  return new Date()
    .toISOString()
    .replace(
      /:/g,
      "-"
    )
    .replace(
      /\.\d{3}Z$/,
      "Z"
    );
}


function serialiseFirestoreData(
  value
) {

  if (
    value === null ||
    value === undefined
  ) {
    return value;
  }

  if (
    Array.isArray(value)
  ) {
    return value.map(
      serialiseFirestoreData
    );
  }

  if (
    typeof value === "object" &&
    typeof value.toDate ===
      "function"
  ) {
    return {
      __firestoreTimestamp:
        value
          .toDate()
          .toISOString()
    };
  }

  if (
    typeof value === "object" &&
    value.constructor === Object
  ) {

    return Object.fromEntries(
      Object
        .entries(value)
        .map(
          ([key, item]) => [
            key,
            serialiseFirestoreData(
              item
            )
          ]
        )
    );
  }

  return value;
}


async function readCollection(
  db,
  collectionName
) {

  const snapshot =
    await db
      .collection(
        collectionName
      )
      .get();

  return Object.fromEntries(
    snapshot.docs.map(
      doc => [
        doc.id,
        doc.data()
      ]
    )
  );
}


async function readConfigDocs(db) {

  const ids = [
    "taskCounter",
    "userCounter",
    "masterData"
  ];

  const entries =
    await Promise.all(
      ids.map(
        async id => {

          const snapshot =
            await db
              .collection("config")
              .doc(id)
              .get();

          return [
            id,
            snapshot.exists
              ? snapshot.data()
              : null
          ];
        }
      )
    );

  return Object.fromEntries(
    entries
  );
}


async function listAllAuthUsers(authClient) {

  const users = [];
  let pageToken;

  do {

    const page =
      await authClient.listUsers(
          1000,
          pageToken
        );

    users.push(
      ...page.users
    );

    pageToken =
      page.pageToken;

  } while (
    pageToken
  );

  return users;
}


function summarizePlan(
  label,
  source,
  existing,
  idKey,
  managedKeys
) {

  const create = [];
  const update = [];
  const unchanged = [];

  for (
    const item of source
  ) {

    const id =
      item[idKey];

    const current =
      existing[id];

    if (!current) {
      create.push(id);
      continue;
    }

    if (
      equalManaged(
        current,
        item,
        managedKeys
      )
    ) {
      unchanged.push(id);
    } else {
      update.push(id);
    }
  }

  console.log("");
  console.log(label);
  console.log(
    "-".repeat(
      label.length
    )
  );

  console.log(
    `Source:     ${source.length}`
  );

  console.log(
    `Create:     ${create.length}`
  );

  console.log(
    `Update:     ${update.length}`
  );

  console.log(
    `Unchanged:  ${unchanged.length}`
  );

  if (
    create.length
  ) {
    console.log(
      `Create IDs: ${create.join(", ")}`
    );
  }

  if (
    update.length
  ) {
    console.log(
      `Update IDs: ${update.join(", ")}`
    );
  }

  return {
    create,
    update,
    unchanged
  };
}


async function main() {

  console.log("");
  console.log(
    "=============================================="
  );

  console.log(
    " SSP MIS APPS SCRIPT -> FIREBASE MIGRATION"
  );

  console.log(
    "=============================================="
  );

  console.log("");

  console.log(
    WRITE_MODE
      ? "MODE: WRITE"
      : "MODE: DRY RUN - NOTHING WILL BE CHANGED"
  );


  /*
   * ---------------------------------------------------------
   * BRANCH SAFETY
   * ---------------------------------------------------------
   */

  const branch =
    clean(
      execSync(
        "git branch --show-current",
        {
          cwd: ROOT,
          encoding: "utf8"
        }
      )
    );

  console.log(
    `Git branch: ${branch}`
  );

  if (
    WRITE_MODE &&
    branch !== EXPECTED_BRANCH
  ) {

    throw new Error(
      "Write mode is only allowed on " +
      EXPECTED_BRANCH +
      ". Current branch: " +
      branch
    );
  }


  /*
   * ---------------------------------------------------------
   * READ CSV FILES
   * ---------------------------------------------------------
   */

  const userRows =
    readCsv(
      "users.csv"
    );

  const taskRows =
    readCsv(
      "tasks.csv"
    );

  const masterRows =
    readCsv(
      "master.csv"
    );


  /*
   * ---------------------------------------------------------
   * USERS
   * ---------------------------------------------------------
   */

  const users =
    userRows
      .map(
        normalizeUser
      )
      .filter(
        user =>
          user.userId
      );


  /*
   * ---------------------------------------------------------
   * TASK DUPLICATE SAFETY
   * ---------------------------------------------------------
   */

  const groupedTasks =
    new Map();

  for (
    const row of taskRows
  ) {

    const id =
      clean(
        row["Task_ID"]
      );

    if (!id) {
      continue;
    }

    if (
      !groupedTasks.has(id)
    ) {
      groupedTasks.set(
        id,
        []
      );
    }

    groupedTasks
      .get(id)
      .push(row);
  }


  const acceptedTaskRows = [];
  const skippedTaskRows = [];


  for (
    const [
      taskId,
      rows
    ] of groupedTasks.entries()
  ) {

    if (
      rows.length === 1
    ) {

      acceptedTaskRows.push(
        rows[0]
      );

      continue;
    }


    /*
     * Known duplicate:
     *
     * SSC-0012 genuine task
     * SSC-0012 later "Test request"
     *
     * Only the test row is skipped.
     */

    if (
      taskId === "SSC-0012" &&
      rows.length === 2
    ) {

      const testRows =
        rows.filter(
          row =>
            clean(
              row["Details"]
            ).toLowerCase() ===
            "test request"
        );

      if (
        testRows.length !== 1
      ) {

        throw new Error(
          "SSC-0012 duplicate exists but the single expected Test request row could not be safely identified."
        );
      }

      const realRows =
        rows.filter(
          row =>
            row !== testRows[0]
        );

      if (
        realRows.length !== 1
      ) {

        throw new Error(
          "SSC-0012 duplicate could not be safely resolved."
        );
      }

      acceptedTaskRows.push(
        realRows[0]
      );

      skippedTaskRows.push({
        taskId,

        reason:
          "Known duplicate test row",

        details:
          clean(
            testRows[0][
              "Details"
            ]
          ),

        timestamp:
          clean(
            testRows[0][
              "Timestamp"
            ]
          )
      });

      continue;
    }


    /*
     * Never guess if another duplicate
     * appears in a future export.
     */

    throw new Error(
      `Unexpected duplicate Task ID ${taskId}. Migration stopped rather than guessing.`
    );
  }


  const tasks =
    acceptedTaskRows
      .map(
        normalizeTask
      );


  /*
   * ---------------------------------------------------------
   * MASTER DATA
   * ---------------------------------------------------------
   */

  const master =
    masterRows
      .map(
        (
          row,
          index
        ) => ({
          row,
          index
        })
      )
      .filter(
        ({ row }) =>
          clean(
            row[
              "Mukta Name (Task Head)"
            ]
          ) ||
          clean(
            row[
              "Assigned Seva / Team"
            ]
          )
      )
      .map(
        ({
          row,
          index
        }) =>
          normalizeMaster(
            row,
            index
          )
      );


  const sevaTeams = [
    ...new Set(
      master
        .map(
          item =>
            item.assignedSeva
        )
        .filter(Boolean)
    )
  ].sort(
    (
      left,
      right
    ) =>
      left.localeCompare(
        right
      )
  );


  const samitis = [
    ...new Set(
      master
        .map(
          item =>
            item.samiti
        )
        .filter(Boolean)
    )
  ].sort(
    (
      left,
      right
    ) =>
      left.localeCompare(
        right
      )
  );


  /*
   * ---------------------------------------------------------
   * USER VALIDATION
   * ---------------------------------------------------------
   */

  const duplicateUserIds =
    users
      .map(
        item =>
          item.userId
      )
      .filter(
        (
          id,
          index,
          all
        ) =>
          all.indexOf(id) !==
          index
      );


  const duplicateUsernames =
    users
      .map(
        item =>
          item.usernameLower
      )
      .filter(
        (
          username,
          index,
          all
        ) =>
          all.indexOf(
            username
          ) !== index
      );


  if (
    duplicateUserIds.length ||
    duplicateUsernames.length
  ) {

    throw new Error(
      "Duplicate users found. IDs=" +
      [
        ...new Set(
          duplicateUserIds
        )
      ].join(",") +
      " usernames=" +
      [
        ...new Set(
          duplicateUsernames
        )
      ].join(",")
    );
  }


  for (
    const user of users
  ) {

    if (
      !user.fullName ||
      !user.usernameLower
    ) {

      throw new Error(
        `Invalid user row: ${user.userId}`
      );
    }
  }


  /*
   * ---------------------------------------------------------
   * SOURCE SUMMARY
   * ---------------------------------------------------------
   */

  console.log("");
  console.log(
    "SOURCE VALIDATION"
  );

  console.log(
    "-----------------"
  );

  console.log(
    `Users:             ${users.length}`
  );

  console.log(
    `Tasks in CSV:      ${
      taskRows.filter(
        row =>
          clean(
            row["Task_ID"]
          )
      ).length
    }`
  );

  console.log(
    `Tasks accepted:    ${tasks.length}`
  );

  console.log(
    `Task rows skipped: ${skippedTaskRows.length}`
  );

  console.log(
    `Master rows:       ${master.length}`
  );

  console.log(
    `Seva teams:        ${sevaTeams.length}`
  );

  console.log(
    `Samitis:           ${samitis.length}`
  );


  for (
    const skipped of
      skippedTaskRows
  ) {

    console.log(
      "SKIPPED: " +
      skipped.taskId +
      " | " +
      skipped.timestamp +
      " | " +
      skipped.details +
      " | " +
      skipped.reason
    );
  }


  /*
   * ---------------------------------------------------------
   * FIREBASE CONNECTION
   * ---------------------------------------------------------
   */

  if (
    !fs.existsSync(
      SERVICE_ACCOUNT
    )
  ) {

    throw new Error(
      `Service account missing: ${SERVICE_ACCOUNT}`
    );
  }


  const serviceAccount =
    JSON.parse(
      fs.readFileSync(
        SERVICE_ACCOUNT,
        "utf8"
      )
    );


  if (
    serviceAccount.project_id !==
    PROJECT_ID
  ) {

    throw new Error(
      "Service account belongs to " +
      serviceAccount.project_id +
      ", expected " +
      PROJECT_ID
    );
  }


  initializeApp({
    credential:
      cert(
        serviceAccount
      ),

    projectId:
      PROJECT_ID
  });


  const db =
    getFirestore();

  const auth =
    getAuth();


  console.log("");

  console.log(
    `Connected to Firebase project: ${PROJECT_ID}`
  );


  /*
   * ---------------------------------------------------------
   * CURRENT FIREBASE STATE
   * ---------------------------------------------------------
   */

  const [
    existingTasks,
    existingUsers,
    existingMaster,
    existingConfig,
    authUsers
  ] =
    await Promise.all([

      readCollection(
        db,
        "tasks"
      ),

      readCollection(
        db,
        "users"
      ),

      readCollection(
        db,
        "masterAssignments"
      ),

      readConfigDocs(
        db
      ),

      listAllAuthUsers(auth)
    ]);


  /*
   * ---------------------------------------------------------
   * MANAGED FIELDS
   * ---------------------------------------------------------
   */

  const TASK_KEYS = [
    "taskId",
    "timestamp",
    "createdAt",
    "submitterName",
    "submitterEmail",
    "category",
    "department",
    "details",
    "suggestion",
    "urgency",
    "attachmentLink",
    "rootTriage",
    "samiti",
    "responsibleSaint",
    "responsibleMuktaLead",
    "mainResponsible",
    "supportCollaborators",
    "collaboratorReason",
    "initialDeadline",
    "deadlineStatus",
    "proposedDeadline",
    "feasibilityNote",
    "taskStatus",
    "rejectionNote",
    "displayOnMorningScreen",
    "reminderCount",
    "lastNotificationSent",
    "assignedSeva",
    "history"
  ];


  const USER_KEYS = [
    "userId",
    "fullName",
    "seva",
    "username",
    "usernameLower",
    "role",
    "isActive",
    "legacyShortPassword",
    "mustResetPassword"
  ];


  const MASTER_KEYS = [
    "masterId",
    "taskHead",
    "secondaryTaskHeads",
    "email",
    "samiti",
    "responsibleSaints",
    "assignedSeva",
    "teamDepartment",
    "role"
  ];


  /*
   * ---------------------------------------------------------
   * COMPARE CSV -> FIRESTORE
   * ---------------------------------------------------------
   */

  const taskPlan =
    summarizePlan(
      "TASK PLAN",
      tasks,
      existingTasks,
      "taskId",
      TASK_KEYS
    );


  const userPlan =
    summarizePlan(
      "USER PROFILE PLAN",
      users,
      existingUsers,
      "userId",
      USER_KEYS
    );


  const masterPlan =
    summarizePlan(
      "MASTER DATA PLAN",
      master,
      existingMaster,
      "masterId",
      MASTER_KEYS
    );


  /*
   * ---------------------------------------------------------
   * FIRESTORE TASKS NOT PRESENT IN SOURCE
   * ---------------------------------------------------------
   */

  const sourceTaskIds =
    new Set(
      tasks.map(
        item =>
          item.taskId
      )
    );


  const firestoreOnlyTasks =
    Object
      .keys(
        existingTasks
      )
      .filter(
        id =>
          !sourceTaskIds.has(id)
      )
      .sort();


  console.log("");

  console.log(
    "FIRESTORE-ONLY TASKS"
  );

  console.log(
    "--------------------"
  );

  console.log(
    `Count: ${firestoreOnlyTasks.length}`
  );


  if (
    firestoreOnlyTasks.length
  ) {

    console.log(
      firestoreOnlyTasks.join(
        ", "
      )
    );

    console.log(
      "These records will NOT be deleted."
    );
  }


  /*
   * ---------------------------------------------------------
   * FIREBASE AUTH COMPARISON
   * ---------------------------------------------------------
   */

  const authByUid =
    new Map(
      authUsers.map(
        user => [
          user.uid,
          user
        ]
      )
    );


  const authByEmail =
    new Map(
      authUsers
        .filter(
          user =>
            user.email
        )
        .map(
          user => [
            clean(
              user.email
            ).toLowerCase(),
            user
          ]
        )
    );


  const authExisting = [];
  const authMissing = [];
  const authConflicts = [];
  const authPasswordIssues =
    users
      .filter(
        user =>
          !user.legacyPassword
      )
      .map(
        user =>
          user.userId
      );

  const legacyShortPasswordUsers =
    users
      .filter(
        user =>
          user.legacyPassword &&
          user.legacyPassword.length < 6
      )
      .map(
        user =>
          user.userId
      );


  for (
    const user of users
  ) {

    const expectedEmail =
      authEmailForUsername(
        user.username
      );


    const byUid =
      authByUid.get(
        user.userId
      );


    const byEmail =
      authByEmail.get(
        expectedEmail
      );


    if (
      byUid
    ) {

      if (
        clean(
          byUid.email
        ).toLowerCase() !==
        expectedEmail
      ) {

        authConflicts.push({
          userId:
            user.userId,

          reason:
            "UID exists with unexpected email " +
            (
              byUid.email ||
              "(none)"
            )
        });

      } else {

        authExisting.push(
          user.userId
        );
      }

      continue;
    }


    if (
      byEmail
    ) {

      authConflicts.push({
        userId:
          user.userId,

        reason:
          "Expected email already belongs to UID " +
          byEmail.uid
      });

      continue;
    }


    authMissing.push(
      user
    );



  }


  console.log("");

  console.log(
    "FIREBASE AUTH PLAN"
  );

  console.log(
    "------------------"
  );

  console.log(
    `Existing: ${authExisting.length}`
  );

  console.log(
    `Missing:  ${authMissing.length}`
  );

  console.log(
    `Conflicts:${authConflicts.length}`
  );


  if (
    authMissing.length
  ) {

    console.log(
      "Missing UIDs: " +
      authMissing
        .map(
          user =>
            user.userId
        )
        .join(", ")
    );
  }


  console.log(
    `Passwords to sync: ${users.length}`
  );

  console.log(
    "Forced password reset after migration: NO"
  );

  console.log(
    "WRITE mode will replace Firebase Auth passwords with the current passwords from users.csv."
  );

  console.log(
    "Legacy short-password compatibility: " +
    legacyShortPasswordUsers.length
  );

  if (
    legacyShortPasswordUsers.length
  ) {
    console.log(
      "Legacy short-password UIDs: " +
      legacyShortPasswordUsers.join(", ")
    );
  }


  if (
    authPasswordIssues.length
  ) {

    console.log(
      "PASSWORD ISSUE - Empty source password: " +
      authPasswordIssues.join(
        ", "
      )
    );
  }


  for (
    const conflict of
      authConflicts
  ) {

    console.log(
      "AUTH CONFLICT " +
      conflict.userId +
      ": " +
      conflict.reason
    );
  }


  /*
   * ---------------------------------------------------------
   * SAFE NEXT-ID COUNTERS
   * ---------------------------------------------------------
   */

  const highestTaskNumber =
    Math.max(
      0,

      ...Object
        .keys(
          existingTasks
        )
        .map(
          taskNumber
        ),

      ...tasks.map(
        task =>
          taskNumber(
            task.taskId
          )
      ),

      Number(
        existingConfig
          .taskCounter
          ?.lastNumber ||
        0
      )
    );


  const highestUserNumber =
    Math.max(
      0,

      ...Object
        .keys(
          existingUsers
        )
        .map(
          userNumber
        ),

      ...users.map(
        user =>
          userNumber(
            user.userId
          )
      ),

      Number(
        existingConfig
          .userCounter
          ?.lastNumber ||
        0
      )
    );


  console.log("");

  console.log(
    "COUNTERS"
  );

  console.log(
    "--------"
  );

  console.log(
    `taskCounter -> ${highestTaskNumber}`
  );

  console.log(
    `userCounter -> ${highestUserNumber}`
  );


  /*
   * ---------------------------------------------------------
   * REPORT
   * ---------------------------------------------------------
   */

  const report = {
    generatedAt:
      new Date()
        .toISOString(),

    mode:
      WRITE_MODE
        ? "WRITE"
        : "DRY_RUN",

    branch,

    source: {
      users:
        users.length,

      tasksInCsv:
        taskRows.filter(
          row =>
            clean(
              row["Task_ID"]
            )
        ).length,

      tasksAccepted:
        tasks.length,

      skippedTaskRows,

      masterRows:
        master.length,

      sevaTeams:
        sevaTeams.length,

      samitis:
        samitis.length
    },

    plans: {
      tasks:
        taskPlan,

      users:
        userPlan,

      master:
        masterPlan,

      firestoreOnlyTasks,

      auth: {
        existing:
          authExisting,

        missing:
          authMissing.map(
            user =>
              user.userId
          ),

        conflicts:
          authConflicts,

        passwordIssues:
          authPasswordIssues,

        legacyShortPasswordUsers,

        passwordsToSync:
          users.length,

        forcedReset:
          false
      },

      counters: {
        taskCounter:
          highestTaskNumber,

        userCounter:
          highestUserNumber
      }
    }
  };


  /*
   * ---------------------------------------------------------
   * DRY RUN ENDS HERE
   * ---------------------------------------------------------
   */

  if (
    !WRITE_MODE
  ) {

    console.log("");

    console.log(
      "DRY RUN COMPLETE."
    );

    console.log(
      "No Firestore documents, Firebase Auth accounts, passwords, or counters were changed."
    );

    console.log("");

    console.log(
      "Review this output before using --write."
    );

    console.log("");

    return;
  }


  /*
   * ---------------------------------------------------------
   * WRITE MODE PRE-FLIGHT
   * ---------------------------------------------------------
   */

  if (
    authConflicts.length
  ) {

    throw new Error(
      "Write cancelled because Firebase Auth conflicts exist."
    );
  }


  if (
    authPasswordIssues.length
  ) {

    throw new Error(
      "Write cancelled because one or more Apps Script passwords are shorter than Firebase Authentication's 6-character minimum: " +
      authPasswordIssues.join(", ")
    );
  }


  /*
   * ---------------------------------------------------------
   * BACKUP BEFORE WRITING
   * ---------------------------------------------------------
   */

  const backupDir =
    path.join(
      BACKUP_ROOT,
      timestampForPath()
    );


  fs.mkdirSync(
    backupDir,
    {
      recursive: true
    }
  );


  const firestoreBackup = {

    generatedAt:
      new Date()
        .toISOString(),

    projectId:
      PROJECT_ID,

    tasks:
      Object.fromEntries(
        Object
          .entries(
            existingTasks
          )
          .map(
            ([id, data]) => [
              id,
              serialiseFirestoreData(
                data
              )
            ]
          )
      ),

    users:
      Object.fromEntries(
        Object
          .entries(
            existingUsers
          )
          .map(
            ([id, data]) => [
              id,
              serialiseFirestoreData(
                data
              )
            ]
          )
      ),

    masterAssignments:
      Object.fromEntries(
        Object
          .entries(
            existingMaster
          )
          .map(
            ([id, data]) => [
              id,
              serialiseFirestoreData(
                data
              )
            ]
          )
      ),

    config:
      serialiseFirestoreData(
        existingConfig
      )
  };


  fs.writeFileSync(
    path.join(
      backupDir,
      "firestore-before.json"
    ),

    JSON.stringify(
      firestoreBackup,
      null,
      2
    ),

    "utf8"
  );


  const authBackup =
    authUsers.map(
      user => ({
        uid:
          user.uid,

        email:
          user.email ||
          null,

        displayName:
          user.displayName ||
          null,

        disabled:
          user.disabled,

        customClaims:
          user.customClaims ||
          null,

        metadata: {
          creationTime:
            user.metadata
              ?.creationTime ||
            null,

          lastSignInTime:
            user.metadata
              ?.lastSignInTime ||
            null
        }
      })
    );


  fs.writeFileSync(
    path.join(
      backupDir,
      "auth-before.json"
    ),

    JSON.stringify(
      authBackup,
      null,
      2
    ),

    "utf8"
  );


  console.log("");

  console.log(
    `Backup created: ${backupDir}`
  );


  /*
   * ---------------------------------------------------------
   * FIRESTORE WRITES
   * ---------------------------------------------------------
   */

  let batch =
    db.batch();

  let operations = 0;


  async function queue(
    reference,
    data
  ) {

    batch.set(
      reference,
      data,
      {
        merge: true
      }
    );

    operations++;


    if (
      operations >= 400
    ) {

      await batch.commit();

      batch =
        db.batch();

      operations = 0;
    }
  }


  const migrationTime =
    new Date()
      .toISOString();


  for (
    const task of tasks
  ) {

    await queue(
      db
        .collection(
          "tasks"
        )
        .doc(
          task.taskId
        ),

      {
        ...task,

        migratedAt:
          migrationTime,

        migration: {
          source:
            "APPS_SCRIPT_CSV",

          sourceExport:
            SOURCE_EXPORT,

          migratedAt:
            migrationTime
        }
      }
    );
  }


  /*
   * Existing Firebase users keep their current
   * mustResetPassword value.
   *
   * Missing profiles get the value from App Script.
   *
   * Passwords are NEVER placed into Firestore.
   */

  for (
    const user of users
  ) {

    const current =
      existingUsers[
        user.userId
      ];


    const profile = {
      userId:
        user.userId,

      fullName:
        user.fullName,

      seva:
        user.seva,

      username:
        user.username,

      usernameLower:
        user.usernameLower,

      role:
        user.role,

      isActive:
        user.isActive,

      /*
       * Password is being migrated directly into Firebase Auth.
       * Do not force a reset just because the platform changed.
       */
      mustResetPassword:
        false,

      legacyShortPassword:
        user.legacyPassword.length < 6,

      legacyNote:
        user.legacyNote ||
        null,

      migratedAt:
        migrationTime,

      migration: {
        source:
          "APPS_SCRIPT_CSV",

        sourceExport:
          SOURCE_EXPORT,

        migratedAt:
          migrationTime
      }
    };


    if (
      !current
    ) {

      profile.createdAt =
        migrationTime;
    }


    await queue(
      db
        .collection(
          "users"
        )
        .doc(
          user.userId
        ),

      profile
    );
  }


  for (
    const item of master
  ) {

    await queue(
      db
        .collection(
          "masterAssignments"
        )
        .doc(
          item.masterId
        ),

      {
        ...item,

        migratedAt:
          migrationTime
      }
    );
  }


  await queue(
    db
      .collection(
        "config"
      )
      .doc(
        "masterData"
      ),

    {
      samitis,
      sevaTeams,

      migratedAt:
        migrationTime
    }
  );


  await queue(
    db
      .collection(
        "config"
      )
      .doc(
        "taskCounter"
      ),

    {
      lastNumber:
        highestTaskNumber,

      updatedAt:
        migrationTime
    }
  );


  await queue(
    db
      .collection(
        "config"
      )
      .doc(
        "userCounter"
      ),

    {
      lastNumber:
        highestUserNumber,

      updatedAt:
        migrationTime
    }
  );


  if (
    operations > 0
  ) {

    await batch.commit();
  }


  /*
   * ---------------------------------------------------------
   * CREATE ONLY MISSING FIREBASE AUTH ACCOUNTS
   * ---------------------------------------------------------
   *
   * Existing accounts are completely untouched.
   *
   * Their passwords are NOT reset.
   */

  const createdAuthUids = [];
  const updatedAuthUids = [];


  /*
   * =========================================================
   * PASSWORD MIGRATION
   * =========================================================
   *
   * users.csv is now the password source of truth for this
   * migration.
   *
   * Existing Firebase passwords are replaced with the current
   * Apps Script passwords.
   *
   * Passwords are NEVER written to Firestore.
   */

  for (
    const user of users
  ) {

    const existingAuthUser =
      authByUid.get(
        user.userId
      );


    if (
      existingAuthUser
    ) {

      await auth
        .updateUser(
          user.userId,
          {
            password:
              firebaseStoredPassword(
                user
              ),

            displayName:
              user.fullName,

            disabled:
              !user.isActive
          }
        );


      updatedAuthUids.push(
        user.userId
      );

      continue;
    }


    const created =
      await auth
        .createUser({
          uid:
            user.userId,

          email:
            authEmailForUsername(
              user.username
            ),

          password:
            firebaseStoredPassword(
              user
            ),

          displayName:
            user.fullName,

          disabled:
            !user.isActive
        });


    createdAuthUids.push(
      created.uid
    );
  }


  report.write = {
    backupDir,

    createdAuthUids,

    updatedAuthUids,

    passwordSync: {
      source:
        "APPS_SCRIPT_USER_DIRECTORY",

      usersSynced:
        users.length,

      forcedReset:
        false
    }
  };


  /*
   * ---------------------------------------------------------
   * RECONCILIATION
   * ---------------------------------------------------------
   */

  const [
    afterTasks,
    afterUsers,
    afterMaster,
    afterAuth
  ] =
    await Promise.all([

      readCollection(
        db,
        "tasks"
      ),

      readCollection(
        db,
        "users"
      ),

      readCollection(
        db,
        "masterAssignments"
      ),

      listAllAuthUsers(auth)
    ]);


  const taskMismatches =
    tasks
      .filter(
        task =>
          !equalManaged(
            afterTasks[
              task.taskId
            ],

            task,

            TASK_KEYS
          )
      )
      .map(
        task =>
          task.taskId
      );


  const userMismatches =
    users
      .filter(
        user =>
          !equalManaged(
            afterUsers[
              user.userId
            ],

            user,

            USER_KEYS
          )
      )
      .map(
        user =>
          user.userId
      );


  const masterMismatches =
    master
      .filter(
        item =>
          !equalManaged(
            afterMaster[
              item.masterId
            ],

            item,

            MASTER_KEYS
          )
      )
      .map(
        item =>
          item.masterId
      );


  const afterAuthByUid =
    new Map(
      afterAuth.map(
        user => [
          user.uid,
          user
        ]
      )
    );


  const missingAuthAfter =
    users
      .filter(
        user =>
          !afterAuthByUid.has(
            user.userId
          )
      )
      .map(
        user =>
          user.userId
      );


  report.reconciliation = {
    taskMismatches,
    userMismatches,
    masterMismatches,
    missingAuthAfter
  };


  fs.writeFileSync(
    path.join(
      backupDir,
      "migration-report.json"
    ),

    JSON.stringify(
      report,
      null,
      2
    ),

    "utf8"
  );


  console.log("");

  console.log(
    "RECONCILIATION"
  );

  console.log(
    "--------------"
  );

  console.log(
    `Task mismatches:   ${taskMismatches.length}`
  );

  console.log(
    `User mismatches:   ${userMismatches.length}`
  );

  console.log(
    `Master mismatches: ${masterMismatches.length}`
  );

  console.log(
    `Missing Auth:      ${missingAuthAfter.length}`
  );


  if (
    taskMismatches.length ||
    userMismatches.length ||
    masterMismatches.length ||
    missingAuthAfter.length
  ) {

    throw new Error(
      "Migration wrote data, but reconciliation found mismatches. Do not cut over yet. Review migration-report.json."
    );
  }


  console.log("");

  console.log(
    "MIGRATION + RECONCILIATION PASSED."
  );

  console.log(
    "Report: " +
    path.join(
      backupDir,
      "migration-report.json"
    )
  );

  console.log("");
}


main().catch(
  error => {

    console.error("");

    console.error(
      "MIGRATION FAILED"
    );

    console.error(
      "----------------"
    );

    console.error(
      error?.stack ||
      error?.message ||
      error
    );

    console.error("");

    process.exit(1);
  }
);
