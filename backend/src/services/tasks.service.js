import {
  getDb
} from "../config/firebase.js";


import {
  addActivity,
  createInitialHistory
} from "../utils/taskHistory.js";

import {
  uploadTaskImage
} from "./storage.service.js";


const tasks = () =>
  getDb().collection("tasks");


/*
 * =========================================================
 * HELPERS
 * =========================================================
 */

function clean(value) {
  return String(value ?? "").trim();
}


function getTaskRef(taskId) {
  return tasks().doc(clean(taskId));
}


async function loadTask(taskId) {
  const cleanTaskId =
    clean(taskId);

  if (!cleanTaskId) {
    return {
      exists: false,
      message: "Task ID is required."
    };
  }

  const ref =
    getTaskRef(cleanTaskId);

  const snapshot =
    await ref.get();

  if (!snapshot.exists) {
    return {
      exists: false,
      message: "Task not found"
    };
  }

  return {
    exists: true,
    ref,
    snapshot,
    task: {
      taskId: snapshot.id,
      ...snapshot.data()
    }
  };
}


/*
 * =========================================================
 * GENERATE NEXT SSC TASK ID
 * =========================================================
 */

async function generateNextTaskId() {
  const db =
    getDb();

  const counterRef =
    db.collection("config")
      .doc("taskCounter");

  return db.runTransaction(
    async transaction => {
      const counterSnapshot =
        await transaction.get(
          counterRef
        );

      let nextNumber;

      if (counterSnapshot.exists) {
        const counterData =
          counterSnapshot.data() || {};

        const currentNumber =
          Number(
            counterData.lastNumber
          ) || 0;

        nextNumber =
          currentNumber + 1;

      } else {
        const existingTasksSnapshot =
          await transaction.get(
            tasks()
          );

        let highestNumber = 0;

        existingTasksSnapshot.docs.forEach(
          doc => {
            const taskData =
              doc.data() || {};

            const candidates = [
              doc.id,
              taskData.taskId
            ];

            candidates.forEach(
              candidate => {
                const value =
                  clean(candidate);

                const match =
                  /^SSC-(\d+)$/i.exec(
                    value
                  );

                if (!match) {
                  return;
                }

                const number =
                  Number(match[1]);

                if (
                  Number.isFinite(number) &&
                  number > highestNumber
                ) {
                  highestNumber =
                    number;
                }
              }
            );
          }
        );

        nextNumber =
          highestNumber + 1;
      }

      const generatedTaskId =
        `SSC-${String(
          nextNumber
        ).padStart(4, "0")}`;

      const taskRef =
        tasks().doc(
          generatedTaskId
        );

      const existingTask =
        await transaction.get(
          taskRef
        );

      if (existingTask.exists) {
        throw new Error(
          `Task ID ${generatedTaskId} already exists.`
        );
      }

      transaction.set(
        counterRef,
        {
          lastNumber:
            nextNumber,

          lastTaskId:
            generatedTaskId,

          updatedAt:
            new Date().toISOString()
        },
        {
          merge: true
        }
      );

      return generatedTaskId;
    }
  );
}


/*
 * =========================================================
 * READ TASKS
 * =========================================================
 */

export async function getTasks() {
  const snapshot =
    await tasks()
      .orderBy(
        "createdAt",
        "desc"
      )
      .get();

  return snapshot.docs.map(
    doc => {
      const data =
        doc.data();

      const history =
        data.history &&
        typeof data.history === "object" &&
        !Array.isArray(data.history)
          ? data.history
          : {
              activity: [],
              comments: []
            };

      const activity =
        Array.isArray(
          history.activity
        )
          ? history.activity
          : [];

      const comments =
        Array.isArray(
          history.comments
        )
          ? history.comments
          : [];

      return {
        taskId:
          data.taskId ||
          doc.id,

        ...data,

        history: {
          ...history,
          activity,
          comments
        },

        activity,
        comments
      };
    }
  );
}


/*
 * =========================================================
 * CREATE TASK
 * =========================================================
 */

export async function createTask(data) {
  const taskId =
    await generateNextTaskId();

  const ref =
    tasks().doc(taskId);

  const now =
    new Date().toISOString();


  /*
   * -------------------------------------------------------
   * ATTACHMENT
   * -------------------------------------------------------
   *
   * Preserve the original Apps Script behaviour:
   *
   * 1. Start with the manually supplied link.
   * 2. If an image was uploaded, the Firebase Storage URL
   *    replaces that manual link.
   */

  let finalAttachmentUrl =
    clean(
      data.link
    );


  if (
    data.imageBase64 &&
    data.imageFilename
  ) {
    finalAttachmentUrl =
      await uploadTaskImage(
        data.imageBase64,
        data.imageFilename,
        data.imageMimeType,
        taskId
      );
  }


  const isAnonymous =
    data.isAnonymous === true ||
    clean(data.isAnonymous)
      .toLowerCase() === "true";


  const submitterName =
    isAnonymous
      ? "Anonymous"
      : clean(data.name);


  const submitterEmail =
    isAnonymous
      ? "Anonymous"
      : clean(
          data.username ||
          "Web User"
        );


  const task = {
    taskId,

    timestamp:
      now,

    createdAt:
      now,

    submitterName,

    submitterEmail,

    /*
     * Internal authenticated audit identity.
     *
     * This is separate from the visible submitter.
     * An Anonymous task can therefore remain Anonymous
     * in the portal while retaining the authenticated
     * account that actually created the request.
     */

    submittedByUserId:
      clean(
        data.submittedByUserId
      ),

    submittedByUsername:
      clean(
        data.submittedByUsername
      ),

    submittedByName:
      clean(
        data.submittedByName
      ),

    category:
      clean(
        data.category ||
        "General"
      ),

    department:
      clean(
        data.department ||
        "ADM"
      ),

    details:
      clean(
        data.details
      ),

    suggestion:
      clean(
        data.suggestion
      ),

    urgency:
      clean(
        data.urgency ||
        "Medium"
      ),

    attachmentLink:
      finalAttachmentUrl,

    rootTriage:
      "Unassigned",

    samiti:
      "",

    responsibleSaint:
      "",

    responsibleMuktaLead:
      "",

    mainResponsible:
      "",

    supportCollaborators:
      "",

    collaboratorReason:
      "",

    initialDeadline:
      "",

    deadlineStatus:
      "Pending Review",

    proposedDeadline:
      "",

    feasibilityNote:
      "",

    taskStatus:
      "Pending",

    rejectionNote:
      "",

    displayOnMorningScreen:
      "No",

    reminderCount:
      0,

    assignedSeva:
      "",

    history:
      createInitialHistory(
        isAnonymous
          ? "Task submitted anonymously"
          : `Task submitted by ${submitterName}`
      )
  };


  await ref.set(
    task
  );


  return {
    success: true,

    taskId,

    fileUrl:
      finalAttachmentUrl
  };
}

/*
 * =========================================================
 * GENERIC TASK UPDATE
 * =========================================================
 */

export async function updateTask(
  taskId,
  updates,
  actorName
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const history =
    addActivity(
      task.history,
      {
        icon: "\u{1F7E1}",

        text:
          `Task updated by ${
            clean(actorName) ||
            "User"
          }`
      }
    );

  await ref.update({
    ...updates,

    history,

    updatedAt:
      new Date().toISOString()
  });

  return {
    success: true
  };
}


/*
 * =========================================================
 * ROOT TRIAGE WITH NOTE
 * =========================================================
 */

export async function updateRootTriageWithNote(
  taskId,
  decision,
  note,
  actorName
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const cleanDecision =
    clean(decision);

  const cleanNote =
    clean(note);

  const cleanActor =
    clean(actorName);

  const updates = {
    rootTriage:
      cleanDecision,

    updatedAt:
      new Date().toISOString()
  };

  if (cleanNote) {
    updates.rejectionNote =
      cleanNote;
  }

  if (
    cleanDecision ===
    "Rejected by Super Admin"
  ) {
    updates.taskStatus =
      "Rejected";

    updates.displayOnMorningScreen =
      "No";
  }

  const icon =
    cleanDecision ===
    "Rejected by Super Admin"
      ? "\u{1F7E1}"
      : "\u{1F7E1}";

  const userText =
    cleanActor
      ? ` by ${cleanActor}`
      : "";

  updates.history =
    addActivity(
      task.history,
      {
        icon,

        text:
          `Triage decision: ${cleanDecision}${userText}`
      }
    );

  await ref.update(updates);

  return {
    success: true
  };
}


/*
 * =========================================================
 * ROOT TRIAGE
 * =========================================================
 */

export async function updateRootTriage(
  taskId,
  decision,
  actorName
) {
  return updateRootTriageWithNote(
    taskId,
    decision,
    "",
    actorName
  );
}


/*
 * =========================================================
 * ADMIN REJECT TASK
 * =========================================================
 */

export async function adminRejectTask(
  taskId,
  comment,
  adminName
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const cleanComment =
    clean(comment);

  const cleanAdmin =
    clean(adminName);

  const history =
    addActivity(
      task.history,
      {
        icon: "\u{1F7E1}",

        text:
          `Rejected by Admin (${
            cleanAdmin ||
            "Admin"
          })`
      }
    );

  const updates = {
    rootTriage:
      "Rejected by Admin",

    taskStatus:
      "Rejected",

    rejectionNote:
      cleanComment,

    displayOnMorningScreen:
      "No",

    history,

    updatedAt:
      new Date().toISOString()
  };

  if (cleanAdmin) {
    updates.mainResponsible =
      `Rejected by: ${cleanAdmin}`;
  }

  await ref.update(updates);

  return {
    success: true
  };
}


/*
 * =========================================================
 * ALLOCATE TASK
 * =========================================================
 */

export async function allocateTask(
  taskId,
  allocData,
  actorName
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const allocation =
    allocData || {};

  const mainResponsible =
    clean(
      allocation.mainResponsible
    );

  const assignedSeva =
    clean(
      allocation.assignedSeva
    );

  const initialDeadline =
    clean(
      allocation.initialDeadline
    );

  if (!mainResponsible) {
    return {
      success: false,
      message:
        "Main Responsible is required."
    };
  }

  if (!initialDeadline) {
    return {
      success: false,
      message:
        "Initial Deadline is required."
    };
  }

  if (!assignedSeva) {
    return {
      success: false,
      message:
        "Assigned Seva / Team is required."
    };
  }

  const history =
    addActivity(
      task.history,
      {
        icon: "\u{1F7E1}",

        text:
          `Assigned to ${mainResponsible} (${assignedSeva})`
      }
    );

  await ref.update({
    mainResponsible,

    supportCollaborators:
      clean(
        allocation.supportCollaborators
      ),

    initialDeadline,

    deadlineStatus:
      "Pending Review",

    taskStatus:
      "Pending",

    displayOnMorningScreen:
      allocation.displayOnMorningScreen
        ? "Yes"
        : "No",

    assignedSeva,

    history,

    updatedAt:
      new Date().toISOString()
  });

  return {
    success: true
  };
}


/*
 * =========================================================
 * RESOLVE DEADLINE
 * =========================================================
 */

export async function resolveDeadline(
  taskId,
  resolution,
  authenticatedUser
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const role =
    clean(
      authenticatedUser?.role
    ).toUpperCase();

  const fullName =
    clean(
      authenticatedUser?.fullName
    );

  const username =
    clean(
      authenticatedUser?.username
    );

  const userId =
    clean(
      authenticatedUser?.userId
    );

  const actorName =
    fullName ||
    username ||
    userId ||
    "User";

  const isAdmin =
    role === "ADMIN" ||
    role === "SUPER_ADMIN";

  if (
    role === "REVIEWER" ||
    role === "DISPLAY_TV"
  ) {
    return {
      success: false,

      message:
        "You do not have permission to respond to this deadline."
    };
  }

  if (!isAdmin) {
    const assignedText =
      clean(
        task.mainResponsible
      ).toLowerCase();

    const possibleIdentities = [
      fullName,
      username,
      userId
    ]
      .map(
        value =>
          clean(value)
            .toLowerCase()
      )
      .filter(Boolean);

    const isAssigned =
      possibleIdentities.some(
        identity =>
          assignedText.includes(
            identity
          )
      );

    if (!isAssigned) {
      return {
        success: false,

        message:
          "Only the Main Responsible person can accept or dispute this deadline."
      };
    }
  }

  const deadlineResolution =
    resolution || {};

  const status =
    clean(
      deadlineResolution.status
    );

  if (
    status === "Accepted"
  ) {
    const history =
      addActivity(
        task.history,
        {
          icon: "\u{2705}",

          text:
            `Deadline accepted by ${actorName}`
        }
      );

    await ref.update({
      deadlineStatus:
        "Accepted",

      history,

      updatedAt:
        new Date().toISOString()
    });

    return {
      success: true
    };
  }

  if (
    status === "Disputed"
  ) {
    const proposed =
      clean(
        deadlineResolution.proposed
      );

    const note =
      clean(
        deadlineResolution.note
      );

    if (
      !proposed ||
      !note
    ) {
      return {
        success: false,

        message:
          "Proposed deadline and dispute reason are required."
      };
    }

    const history =
      addActivity(
        task.history,
        {
          icon: "\u{1F7E1}",

          text:
            `Deadline disputed by ${actorName} (Proposed: ${proposed}). Reason: ${note}`
        }
      );

    await ref.update({
      deadlineStatus:
        "Disputed",

      proposedDeadline:
        proposed,

      feasibilityNote:
        note,

      history,

      updatedAt:
        new Date().toISOString()
    });

    return {
      success: true
    };
  }

  return {
    success: false,

    message:
      "Invalid deadline resolution."
  };
}

/*
 * =========================================================
 * HANDLE DISPUTE DECISION
 * =========================================================
 */

export async function handleDisputeDecision(
  taskId,
  decision,
  finalDate,
  adminNote,
  actorName
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const cleanDecision =
    clean(decision);

  const cleanFinalDate =
    clean(finalDate);

  const cleanAdminNote =
    clean(adminNote);

  const actor =
    clean(actorName) ||
    "Admin";

  let finalDeadline =
    cleanFinalDate ||
    clean(task.initialDeadline);

  if (
    cleanDecision ===
    "APPROVE"
  ) {
    if (!finalDeadline) {
      finalDeadline =
        clean(
          task.proposedDeadline
        );
    }

    const noteText =
      cleanAdminNote
        ? ` (Note: ${cleanAdminNote})`
        : "";

    const history =
      addActivity(
        task.history,
        {
          icon: "\u{2705}",

          text:
            `Dispute approved by ${actor}. Deadline updated to ${finalDeadline}${noteText}`
        }
      );

    await ref.update({
      initialDeadline:
        finalDeadline,

      deadlineStatus:
        "Accepted",

      proposedDeadline:
        "",

      feasibilityNote:
        "",

      history,

      updatedAt:
        new Date().toISOString()
    });

    return {
      success: true
    };
  }

  finalDeadline =
    cleanFinalDate ||
    clean(task.initialDeadline);

  const responseText =
    cleanAdminNote
      ? ` (Admin response: ${cleanAdminNote})`
      : "";

  const history =
    addActivity(
      task.history,
      {
        icon: "\u{1F7E1}",

        text:
          `Dispute rejected by ${actor}. Official deadline maintained at ${finalDeadline}${responseText}`
      }
    );

  await ref.update({
    initialDeadline:
      finalDeadline,

    deadlineStatus:
      "Accepted",

    proposedDeadline:
      "",

    feasibilityNote:
      "",

    history,

    updatedAt:
      new Date().toISOString()
  });

  return {
    success: true
  };
}


/*
 * =========================================================
 * UPDATE TASK STATUS
 * =========================================================
 */

export async function updateTaskStatus(
  taskId,
  status,
  authenticatedUser
) {
  const cleanStatus =
    clean(status);

  const allowedStatuses = [
    "Pending",
    "In Progress",
    "Done"
  ];

  if (
    !allowedStatuses.includes(
      cleanStatus
    )
  ) {
    return {
      success: false,
      message:
        "Invalid task status."
    };
  }

  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const role =
    clean(
      authenticatedUser?.role
    ).toUpperCase();

  const fullName =
    clean(
      authenticatedUser?.fullName
    );

  const username =
    clean(
      authenticatedUser?.username
    );

  const userId =
    clean(
      authenticatedUser?.userId
    );

  const actorName =
    fullName ||
    username ||
    userId ||
    "User";

  if (
    role === "REVIEWER"
  ) {
    return {
      success: false,

      message:
        "Reviewer accounts are read-only."
    };
  }

  if (
    role === "DISPLAY_TV"
  ) {
    return {
      success: false,

      message:
        "Display TV accounts are read-only."
    };
  }

  const isAdmin =
    role === "ADMIN" ||
    role === "SUPER_ADMIN";

  if (!isAdmin) {
    const assignedText =
      clean(
        task.mainResponsible
      ).toLowerCase();

    const possibleIdentities = [
      fullName,
      username,
      userId
    ]
      .map(
        value =>
          clean(value)
            .toLowerCase()
      )
      .filter(Boolean);

    const isAssigned =
      possibleIdentities.some(
        identity =>
          assignedText.includes(
            identity
          )
      );

    if (!isAssigned) {
      return {
        success: false,

        message:
          "Only the main assignee can change the task status."
      };
    }
  }

  const previousStatus =
    clean(
      task.taskStatus ||
      "Pending"
    ) ||
    "Pending";

  if (
    previousStatus ===
    cleanStatus
  ) {
    return {
      success: true,

      message:
        `Status is already ${cleanStatus}`
    };
  }

  const icon =
    cleanStatus === "Done"
      ? "\u{2705}"
      : cleanStatus === "In Progress"
        ? "\u{1F7E1}"
        : "\u{2705}";

  const history =
    addActivity(
      task.history,
      {
        icon,

        text:
          `Task status changed from ${previousStatus} to ${cleanStatus} by ${actorName}`
      }
    );

  await ref.update({
    taskStatus:
      cleanStatus,

    history,

    updatedAt:
      new Date().toISOString()
  });

  return {
    success: true,

    message:
      `Task status updated to ${cleanStatus}`
  };
}


/*
 * =========================================================
 * INCREMENT REMINDER
 * =========================================================
 *
 * WhatsApp itself is opened by the frontend.
 *
 * This records the reminder in Firestore:
 *
 * - reminderCount + 1
 * - adds reminder to Task Activity
 * - returns the new count
 *
 * The browser-supplied actor name is ignored. Identity comes
 * from the authenticated Firebase user.
 */

export async function incrementReminder(
  taskId,
  authenticatedUser
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const role =
    clean(
      authenticatedUser?.role
    ).toUpperCase();

  const fullName =
    clean(
      authenticatedUser?.fullName
    );

  const username =
    clean(
      authenticatedUser?.username
    );

  const userId =
    clean(
      authenticatedUser?.userId
    );

  const actorName =
    fullName ||
    username ||
    userId ||
    "Admin";


  /*
   * Reminder increments are an administrative action.
   *
   * Only ADMIN and SUPER_ADMIN may perform them.
   * USER, REVIEWER and DISPLAY_TV accounts are blocked,
   * regardless of whether they are assigned to the task.
   */
  const isAdmin =
    role === "ADMIN" ||
    role === "SUPER_ADMIN";

  if (!isAdmin) {
    return {
      success: false,
      message:
        "Administrator permission is required to send reminders."
    };
  }


  const currentCount =
    Number(
      task.reminderCount
    ) || 0;

  const newCount =
    currentCount + 1;

  const history =
    addActivity(
      task.history,
      {
        icon: "\\u{1F514}",

        text:
          `Reminder nudge sent by ${actorName}`
      }
    );

  await ref.update({
    reminderCount:
      newCount,

    history,

    updatedAt:
      new Date().toISOString()
  });

  return {
    success: true,

    count:
      newCount
  };
}


/*
 * =========================================================
 * TOGGLE MORNING DISPLAY
 * =========================================================
 *
 * Controls whether the task appears on the communal /
 * morning display.
 *
 * This intentionally DOES NOT create a Task Activity entry,
 * matching the original Apps Script implementation.
 */

export async function toggleMorningDisplay(
  taskId,
  showOnScreen
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref
  } = loaded;

  const statusValue =
    showOnScreen
      ? "Yes"
      : "No";

  await ref.update({
    displayOnMorningScreen:
      statusValue,

    updatedAt:
      new Date().toISOString()
  });

  return {
    success: true,

    newStatus:
      statusValue
  };
}


/*
 * =========================================================
 * ADD TASK COMMENT
 * =========================================================
 *
 * Adds a discussion comment to a task.
 *
 * IMPORTANT:
 * Author identity comes from the authenticated Firebase
 * user, not from values supplied by the browser.
 */

export async function addTaskComment(
  taskId,
  commentText,
  authenticatedUser
) {
  const cleanComment =
    clean(commentText);

  if (!cleanComment) {
    return {
      success: false,
      message:
        "Comment cannot be blank"
    };
  }

  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const role =
    clean(
      authenticatedUser?.role
    ).toUpperCase();

  /*
   * DISPLAY_TV is display-only and must never
   * be allowed to write comments.
   */

  if (role === "DISPLAY_TV") {
    return {
      success: false,
      message:
        "Display TV accounts are read-only."
    };
  }

  const authorName =
    clean(
      authenticatedUser?.fullName
    ) ||
    clean(
      authenticatedUser?.username
    ) ||
    "Member";

  const authorUsername =
    clean(
      authenticatedUser?.username
    );

  const history =
    task.history &&
    typeof task.history === "object"
      ? task.history
      : {
          activity: [],
          comments: []
        };

  history.activity =
    Array.isArray(history.activity)
      ? history.activity
      : [];

  history.comments =
    Array.isArray(history.comments)
      ? history.comments
      : [];

  const timeNow =
    new Date().toISOString();

  const newComment = {
    author:
      authorName,

    username:
      authorUsername,

    text:
      cleanComment,

    time:
      timeNow
  };

  history.comments.push(
    newComment
  );

  history.activity.push({
    icon: "\u{1F4AC}",

    text:
      `Comment added by ${authorName}`,

    time:
      timeNow
  });

  await ref.update({
    history,

    updatedAt:
      new Date().toISOString()
  });

  return {
    success: true,

    comment:
      newComment,

    activity:
      history.activity,

    comments:
      history.comments
  };
}


/*
 * =========================================================
 * EDIT TASK DETAILS
 * =========================================================
 *
 * Firebase replacement for the original Apps Script
 * editTaskDetails function.
 *
 * This is intentionally separate from updateTask() because
 * editing an allocated task has specific history behaviour.
 */

export async function editTaskDetails(
  taskId,
  editData,
  authenticatedUser
) {
  const loaded =
    await loadTask(taskId);

  if (!loaded.exists) {
    return {
      success: false,
      message: loaded.message
    };
  }

  const {
    ref,
    task
  } = loaded;

  const role =
    clean(
      authenticatedUser?.role
    ).toUpperCase();

  const actorName =
    clean(
      authenticatedUser?.fullName
    ) ||
    clean(
      authenticatedUser?.username
    ) ||
    clean(
      authenticatedUser?.userId
    ) ||
    "User";

  if (
    role !== "ADMIN" &&
    role !== "SUPER_ADMIN"
  ) {
    return {
      success: false,
      message:
        "Administrator permission is required to edit task details."
    };
  }

  const data =
    editData || {};

  const newDetails =
    clean(
      data.details
    );

  const newMainResponsible =
    clean(
      data.mainResponsible
    );

  const newSupportCollaborators =
    clean(
      data.supportCollaborators
    );

  const newInitialDeadline =
    clean(
      data.initialDeadline
    );

  const newAssignedSeva =
    data.assignedSeva !== undefined
      ? clean(
          data.assignedSeva
        )
      : clean(
          task.assignedSeva
        );

  const newDisplayStatus =
    data.displayOnMorningScreen
      ? "Yes"
      : "No";

  const oldInitialDeadline =
    clean(
      task.initialDeadline
    );

  let history =
    addActivity(
      task.history,
      {
        icon: "\u{1F7E1}",

        text:
          `Task assignment/details updated by ${actorName}`
      }
    );

  if (
    newInitialDeadline !==
    oldInitialDeadline
  ) {
    history =
      addActivity(
        history,
        {
          icon: "\u{1F7E1}",

          text:
            `Deadline changed from ${
              oldInitialDeadline ||
              "Not set"
            } to ${
              newInitialDeadline ||
              "Not set"
            } by ${actorName}`
        }
      );
  }

  await ref.update({
    details:
      newDetails,

    mainResponsible:
      newMainResponsible,

    supportCollaborators:
      newSupportCollaborators,

    initialDeadline:
      newInitialDeadline,

    displayOnMorningScreen:
      newDisplayStatus,

    assignedSeva:
      newAssignedSeva,

    history,

    updatedAt:
      new Date().toISOString()
  });

  return {
    success: true
  };
}

/*
 * =========================================================
 * SUPER ADMIN PERMANENT DELETE
 * =========================================================
 *
 * Firebase replacement for the original Apps Script
 * superDeleteTask function.
 *
 * This permanently deletes the task document from Firestore.
 *
 * Authorization is checked using the authenticated Firebase
 * user rather than trusting an admin object supplied by the
 * browser.
 */

export async function superDeleteTask(
  taskId,
  authenticatedUser
) {
  const role =
    clean(
      authenticatedUser?.role
    ).toUpperCase();

  /*
   * Match the original Apps Script permission requirement:
   * only SUPER_ADMIN can permanently delete tasks.
   */

  if (
    role !== "SUPER_ADMIN"
  ) {
    return {
      success: false,

      message:
        "Unauthorized action. Only Super Admin can permanently delete tasks."
    };
  }


  /*
   * Validate the Task ID before querying Firestore.
   */

  const cleanTaskId =
    clean(taskId);

  if (!cleanTaskId) {
    return {
      success: false,

      message:
        "Task ID is required."
    };
  }


  /*
   * Find the task.
   */

  const loaded =
    await loadTask(
      cleanTaskId
    );

  if (!loaded.exists) {
    return {
      success: false,

      message:
        "Task not found."
    };
  }


  /*
   * Permanently remove the Firestore task document.
   *
   * This intentionally does NOT add a Task Activity entry,
   * because the document itself is being permanently
   * deleted.
   */

  await loaded.ref.delete();


  return {
    success: true,

    message:
      `Task ${cleanTaskId} was permanently deleted.`
  };
}
