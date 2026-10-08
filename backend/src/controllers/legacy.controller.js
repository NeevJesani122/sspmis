import {
  getUsers
} from "../services/users.service.js";


import {
  getTasks,
  createTask,
  updateRootTriageWithNote,
  updateRootTriage,
  adminRejectTask,
  allocateTask,
  resolveDeadline,
  handleDisputeDecision,
  updateTaskStatus,
  incrementReminder,
  toggleMorningDisplay,
  addTaskComment,
  editTaskDetails,
  superDeleteTask
} from "../services/tasks.service.js";


import {
  getMasterData
} from "../services/masterData.service.js";


import {
  authenticateWithUsername,
  refreshAuthentication,
  completeUserPasswordReset,
  adminResetUserPassword,
  createNewUser,
  updateUserDirectoryRecord
} from "../services/auth.service.js";



import {
  getBulletinData,
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  updateBulletinSettings
} from "../services/announcements.service.js";


const notMigrated = (name) => ({
  success: false,

  message:
    `${name} is identified but has not yet been migrated to Firebase.`
});


/*
 * =========================================================
 * TRUSTED ACTOR
 * =========================================================
 */

function getActorName(req) {
  return String(
    req.user?.fullName ||
    req.user?.username ||
    req.user?.userId ||
    "User"
  ).trim();
}


/*
 * =========================================================
 * TASK PRIVACY
 * =========================================================
 *
 * Authenticated submission audit identity is stored in
 * Firestore, but should not normally be exposed to users.
 *
 * SUPER_ADMIN can see the audit fields.
 *
 * ADMIN
 * REVIEWER
 * USER
 *
 * do not receive:
 *
 * submittedByUserId
 * submittedByUsername
 * submittedByName
 */

function sanitizeTasksForRole(
  taskList,
  role
) {
  const normalizedRole =
    String(
      role || ""
    )
      .trim()
      .toUpperCase();


  if (
    normalizedRole ===
    "SUPER_ADMIN"
  ) {
    return taskList;
  }


  return (
    Array.isArray(taskList)
      ? taskList
      : []
  ).map(
    task => {
      const {
        submittedByUserId,
        submittedByUsername,
        submittedByName,
        ...safeTask
      } =
        task || {};


      return safeTask;
    }
  );
}


/*
 * =========================================================
 * APPS SCRIPT COMPATIBILITY CONTROLLER
 * =========================================================
 */

export async function dispatchAppsScriptFunction(
  req,
  res
) {
  const {
    functionName
  } = req.params;


  const args =
    Array.isArray(
      req.body?.args
    )
      ? req.body.args
      : [];


  try {
    switch (functionName) {


      /*
       * =====================================================
       * INITIAL DATA
       * =====================================================
       */

      case "getInitialData": {
        const role =
          String(
            req.user?.role || ""
          )
            .trim()
            .toUpperCase();


        /*
         * ---------------------------------------------------
         * DISPLAY TV
         * ---------------------------------------------------
         *
         * DISPLAY_TV accounts only receive information that
         * is required to render the communal TV screen.
         *
         * They do NOT receive:
         *
         * - the user directory
         * - usernames
         * - user IDs
         * - roles
         * - seva teams
         * - master allocation data
         * - hidden/non-broadcast tasks
         * - authenticated submission audit data
         */

        if (
          role === "DISPLAY_TV"
        ) {
          const [
            tasks,
            bulletinData
          ] =
            await Promise.all([
              getTasks(),
              getBulletinData(req.user)
            ]);


          const tvTasks =
            tasks
              .filter(
                task =>
                  task.displayOnMorningScreen === "Yes" &&
                  task.taskStatus !== "Rejected"
              )
              .map(
                task => ({
                  taskId:
                    task.taskId,

                  details:
                    task.details,

                  department:
                    task.department,

                  taskStatus:
                    task.taskStatus,

                  displayOnMorningScreen:
                    task.displayOnMorningScreen,

                  initialDeadline:
                    task.initialDeadline,

                  proposedDeadline:
                    task.proposedDeadline,

                  comments:
                    Array.isArray(
                      task.comments
                    )
                      ? task.comments.map(
                          comment => ({
                            text:
                              comment.text,

                            time:
                              comment.time
                          })
                        )
                      : []
                })
              );


          return res.json({
            tasks:
              tvTasks,

            users:
              [],

            samitis:
              [],

            sevaTeams:
              [],

            announcements:
              bulletinData.announcements || [],

            bulletinSettings:
              bulletinData.settings || {
                tickerSpeed: 80
              }
          });
        }


        /*
         * ---------------------------------------------------
         * STANDARD PORTAL USERS
         * ---------------------------------------------------
         */

        const [
          tasks,
          users,
          masterData,
          bulletinData
        ] =
          await Promise.all([
            getTasks(),
            getUsers(),
            getMasterData(),
            getBulletinData(req.user)
          ]);


        /*
         * Only SUPER_ADMIN receives the authenticated
         * submission audit identity.
         */

        const safeTasks =
          sanitizeTasksForRole(
            tasks,
            role
          );


        return res.json({
          tasks:
            safeTasks,

          users,

          samitis:
            masterData.samitis,

          sevaTeams:
            masterData.sevaTeams,

          announcements:
            bulletinData.announcements || [],

          bulletinSettings:
            bulletinData.settings || {
              tickerSpeed: 80
            }
        });
      }


      /*
       * =====================================================
       * BULLETIN BOARD
       * =====================================================
       */

      case "createAnnouncement": {
        const data =
          args[0] || {};

        const result =
          await createAnnouncement(
            data,
            req.user
          );

        return res.json(
          result
        );
      }


      case "updateAnnouncement": {
        const announcementId =
          args[0];

        const data =
          args[1] || {};

        const result =
          await updateAnnouncement(
            announcementId,
            data,
            req.user
          );

        return res.json(
          result
        );
      }


      case "deleteAnnouncement": {
        const announcementId =
          args[0];

        const result =
          await deleteAnnouncement(
            announcementId,
            req.user
          );

        return res.json(
          result
        );
      }


      case "updateBulletinSettings": {
        const data =
          args[0] || {};

        const result =
          await updateBulletinSettings(
            data,
            req.user
          );

        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * AUTHENTICATION
       * =====================================================
       */

      case "authenticateUser": {
        const username =
          args[0];


        const password =
          args[1];


        const result =
          await authenticateWithUsername(
            username,
            password
          );


        return res.json(
          result
        );
      }


      case "refreshAuthToken": {
        const refreshToken =
          args[0];


        const result =
          await refreshAuthentication(
            refreshToken
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * COMPLETE USER PASSWORD RESET
       * =====================================================
       */

      case "completeUserPasswordReset": {
        const username =
          args[0];


        const currentPassword =
          args[1];


        const newPassword =
          args[2];


        const result =
          await completeUserPasswordReset(
            username,
            currentPassword,
            newPassword,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * ADMIN RESET USER PASSWORD
       * =====================================================
       */

      case "adminResetUserPassword": {
        const targetUsername =
          args[0];


        const temporaryPassword =
          args[1];


        const result =
          await adminResetUserPassword(
            targetUsername,
            temporaryPassword,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * CREATE NEW USER
       * =====================================================
       */

      case "createNewUser": {
        const userData =
          args[0] || {};


        const result =
          await createNewUser(
            userData,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * UPDATE USER DIRECTORY RECORD
       * =====================================================
       *
       * Legacy frontend arguments:
       *
       * args[0] = target user ID
       * args[1] = updates object
       * args[2] = legacy admin object
       *
       * args[2] is deliberately ignored.
       *
       * Authorization comes from the authenticated Firebase
       * identity attached to req.user.
       */

      case "updateUserDirectoryRecord": {
        const targetUserId =
          args[0];


        const updates =
          args[1] || {};


        const result =
          await updateUserDirectoryRecord(
            targetUserId,
            updates,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * SUBMIT TASK
       * =====================================================
       *
       * The existing MIS intentionally allows a logged-in
       * user to:
       *
       * 1. select another valid MIS user as the visible
       *    submitter
       *
       * 2. submit anonymously
       *
       * We preserve that behaviour.
       *
       * However:
       *
       * - browser-supplied username is not trusted
       * - named submitters must exist in the directory
       * - named submitters must be active
       * - DISPLAY_TV cannot be selected as a submitter
       * - authenticated creator identity is always recorded
       *   separately for auditing
       */

      case "submitTask": {
        const formData =
          args[0] || {};


        const isAnonymous =
          formData.isAnonymous === true ||
          String(
            formData.isAnonymous || ""
          )
            .trim()
            .toLowerCase() === "true";


        /*
         * ---------------------------------------------------
         * TRUSTED AUTHENTICATED AUDIT IDENTITY
         * ---------------------------------------------------
         *
         * These values come from Firebase authentication,
         * never from browser-supplied form fields.
         */

        const trustedFormData = {
          ...formData,

          submittedByUserId:
            String(
              req.user?.userId || ""
            ).trim(),

          submittedByUsername:
            String(
              req.user?.username || ""
            ).trim(),

          submittedByName:
            String(
              req.user?.fullName || ""
            ).trim()
        };


        /*
         * ---------------------------------------------------
         * ANONYMOUS
         * ---------------------------------------------------
         *
         * Visible identity stays Anonymous.
         *
         * Internal authenticated audit identity remains in
         * submittedBy* fields.
         */

        if (
          isAnonymous
        ) {
          trustedFormData.name =
            "Anonymous";

          trustedFormData.username =
            "";

          trustedFormData.isAnonymous =
            true;
        }


        /*
         * ---------------------------------------------------
         * NAMED SUBMITTER
         * ---------------------------------------------------
         */

        else {
          const selectedName =
            String(
              formData.name || ""
            ).trim();


          if (
            !selectedName
          ) {
            return res
              .status(400)
              .json({
                success: false,

                message:
                  "Please select a valid submitter."
              });
          }


          const directoryUsers =
            await getUsers();


          const selectedUser =
            directoryUsers.find(
              user => {
                const fullName =
                  String(
                    user.fullName || ""
                  ).trim();


                const userRole =
                  String(
                    user.role || ""
                  )
                    .trim()
                    .toUpperCase();


                const isActive =
                  user.isActive === true ||
                  String(
                    user.isActive || ""
                  )
                    .trim()
                    .toLowerCase() === "true";


                return (
                  fullName === selectedName &&
                  isActive &&
                  userRole !== "DISPLAY_TV"
                );
              }
            );


          if (
            !selectedUser
          ) {
            return res
              .status(400)
              .json({
                success: false,

                message:
                  "The selected submitter is not a valid active MIS user."
              });
          }


          /*
           * Replace browser identity values with trusted
           * directory values.
           */

          trustedFormData.name =
            String(
              selectedUser.fullName || ""
            ).trim();


          trustedFormData.username =
            String(
              selectedUser.username || ""
            ).trim();


          trustedFormData.isAnonymous =
            false;
        }


        const result =
          await createTask(
            trustedFormData
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * ROOT TRIAGE WITH NOTE
       * =====================================================
       */

      case "updateRootTriageWithNote": {
        const taskId =
          args[0];


        const decision =
          args[1];


        const note =
          args[2];


        /*
         * Browser actor identity is deliberately ignored.
         */

        const actorName =
          getActorName(
            req
          );


        const result =
          await updateRootTriageWithNote(
            taskId,
            decision,
            note,
            actorName
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * ROOT TRIAGE
       * =====================================================
       */

      case "updateRootTriage": {
        const taskId =
          args[0];


        const decision =
          args[1];


        const actorName =
          getActorName(
            req
          );


        const result =
          await updateRootTriage(
            taskId,
            decision,
            actorName
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * ADMIN REJECT TASK
       * =====================================================
       */

      case "adminRejectTask": {
        const taskId =
          args[0];


        const comment =
          args[1];


        /*
         * Ignore admin identity supplied by the browser.
         */

        const adminName =
          getActorName(
            req
          );


        const result =
          await adminRejectTask(
            taskId,
            comment,
            adminName
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * ALLOCATE TASK
       * =====================================================
       */

      case "allocateTask": {
        const taskId =
          args[0];


        const allocData =
          args[1] || {};


        const actorName =
          getActorName(
            req
          );


        const result =
          await allocateTask(
            taskId,
            allocData,
            actorName
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * RESOLVE DEADLINE
       * =====================================================
       *
       * Browser identity is ignored.
       *
       * The authenticated Firebase user is supplied to the
       * service so assignment and role checks occur
       * server-side.
       */

      case "resolveDeadline": {
        const taskId =
          args[0];


        const resolution =
          args[1] || {};


        const result =
          await resolveDeadline(
            taskId,
            resolution,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * HANDLE DISPUTE DECISION
       * =====================================================
       */

      case "handleDisputeDecision": {
        const taskId =
          args[0];


        const decision =
          args[1];


        const finalDate =
          args[2];


        const adminNote =
          args[3];


        const actorName =
          getActorName(
            req
          );


        const result =
          await handleDisputeDecision(
            taskId,
            decision,
            finalDate,
            adminNote,
            actorName
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * UPDATE TASK STATUS
       * =====================================================
       *
       * Old browser actor argument is ignored.
       */

      case "updateTaskStatus": {
        const taskId =
          args[0];


        const status =
          args[1];


        const result =
          await updateTaskStatus(
            taskId,
            status,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * INCREMENT REMINDER
       * =====================================================
       *
       * WhatsApp itself is still opened by the frontend.
       *
       * Reminder audit identity comes from Firebase auth.
       */

      case "incrementReminder": {
        const taskId =
          args[0];


        const result =
          await incrementReminder(
            taskId,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * TOGGLE MORNING DISPLAY
       * =====================================================
       *
       * server.js restricts this to ADMIN / SUPER_ADMIN.
       */

      case "toggleMorningDisplay": {
        const taskId =
          args[0];


        const showOnScreen =
          args[1];


        const result =
          await toggleMorningDisplay(
            taskId,
            showOnScreen
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * ADD TASK COMMENT
       * =====================================================
       *
       * Legacy frontend arguments:
       *
       * args[0] = taskId
       * args[1] = browser author
       * args[2] = comment
       * args[3] = browser username
       *
       * args[1] and args[3] are deliberately ignored.
       *
       * Comment author identity is derived from req.user.
       */

      case "addTaskComment": {
        const taskId =
          args[0];


        const commentText =
          args[2];


        const result =
          await addTaskComment(
            taskId,
            commentText,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * EDIT TASK DETAILS
       * =====================================================
       */

      case "editTaskDetails": {
        const taskId =
          args[0];


        const editData =
          args[1] || {};


        const result =
          await editTaskDetails(
            taskId,
            editData,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * SUPER ADMIN PERMANENT DELETE
       * =====================================================
       */

      case "superDeleteTask": {
        const taskId =
          args[0];


        const result =
          await superDeleteTask(
            taskId,
            req.user
          );


        return res.json(
          result
        );
      }


      /*
       * =====================================================
       * NOT MIGRATED / UNKNOWN
       * =====================================================
       *
       * server.js should already deny unknown function names.
       *
       * This remains as defence in depth.
       */

      default:
        return res
          .status(501)
          .json(
            notMigrated(
              functionName
            )
          );
    }


  } catch (error) {
    console.error(
      `Migration API error [${functionName}]`,
      error
    );


    return res
      .status(500)
      .json({
        success: false,

        message:
          error.message ||
          "Internal server error."
      });
  }
}