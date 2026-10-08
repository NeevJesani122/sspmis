import dotenv from "dotenv";

import express from "express";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";


/*
 * =========================================================
 * LOCAL ENVIRONMENT
 * =========================================================
 *
 * Local development settings live in backend/.env.local.
 *
 * Firebase Cloud Functions does not deploy this file.
 * Production secrets such as FIREBASE_WEB_API_KEY are
 * supplied by Firebase Secret Manager instead.
 */

dotenv.config({
  path: fileURLToPath(
    new URL(
      "./.env.local",
      import.meta.url
    )
  )
});

import {
  dispatchAppsScriptFunction
} from "./src/controllers/legacy.controller.js";

import {
  authenticateFirebaseToken
} from "./src/middleware/authenticate.js";

import {
  ROLES,
  hasRole
} from "./src/middleware/authorize.js";


const app = express();

const PORT =
  process.env.PORT || 3000;


/*
 * =========================================================
 * CORS
 * =========================================================
 *
 * Local Vite ports plus the standard Firebase Hosting
 * domains are permitted.
 *
 * Additional production/custom domains can be supplied
 * through FRONTEND_ORIGIN as a comma-separated list.
 */

const configuredOrigins =
  String(
    process.env.FRONTEND_ORIGIN || ""
  )
    .split(",")
    .map(origin => origin.trim())
    .filter(Boolean);


const allowedOrigins =
  new Set([
    "http://localhost:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",

    "https://sspmis-cfaf7.web.app",
    "https://sspmis-cfaf7.firebaseapp.com",

    ...configuredOrigins
  ]);


app.use(
  cors({
    origin: (
      origin,
      callback
    ) => {

      /*
       * Requests without an Origin header include things such
       * as curl, health checks and server-to-server requests.
       */

      if (!origin) {
        return callback(
          null,
          true
        );
      }


      if (
        allowedOrigins.has(
          origin
        )
      ) {
        return callback(
          null,
          true
        );
      }


      return callback(
        new Error(
          `CORS origin not permitted: ${origin}`
        )
      );
    },

    credentials: true,

    allowedHeaders: [
      "Content-Type",
      "Authorization"
    ],

    methods: [
      "GET",
      "POST",
      "OPTIONS"
    ]
  })
);


/*
 * =========================================================
 * BODY PARSER
 * =========================================================
 */

app.use(
  express.json({
    limit: "15mb"
  })
);


/*
 * =========================================================
 * HEALTH CHECK
 * =========================================================
 */

app.get(
  "/api/health",
  (_req, res) => {
    return res.json({
      success: true,
      message:
        "MIS backend is running",
      time:
        new Date().toISOString()
    });
  }
);


/*
 * =========================================================
 * FUNCTION ACCESS GROUPS
 * =========================================================
 */


/*
 * PUBLIC
 */

const PUBLIC_FUNCTIONS =
  new Set([
    "authenticateUser",
    "refreshAuthToken"
  ]);


/*
 * SUPER ADMIN ONLY
 */

const SUPER_ADMIN_FUNCTIONS =
  new Set([
    "createNewUser",
    "updateUserDirectoryRecord",
    "adminResetUserPassword",
    "createAnnouncement",
    "updateAnnouncement",
    "deleteAnnouncement",
    "updateBulletinSettings",
    "superDeleteTask"
  ]);


/*
 * ADMIN + SUPER ADMIN
 */

const ADMIN_FUNCTIONS =
  new Set([
    "updateRootTriageWithNote",
    "updateRootTriage",
    "adminRejectTask",
    "allocateTask",
    "handleDisputeDecision",
    "editTaskDetails",
    "toggleMorningDisplay",
    "incrementReminder"
  ]);


/*
 * COMMENTS
 *
 * REVIEWER accounts can comment while remaining read-only
 * for all other task modifications.
 */

const COMMENT_FUNCTIONS =
  new Set([
    "addTaskComment"
  ]);


/*
 * NORMAL MIS WRITES
 *
 * Allowed:
 *
 * SUPER_ADMIN
 * ADMIN
 * USER
 *
 * Blocked:
 *
 * REVIEWER
 * DISPLAY_TV
 */

const NORMAL_MIS_FUNCTIONS =
  new Set([
    "submitTask",
    "resolveDeadline",
    "updateTaskStatus",
    "completeUserPasswordReset"
  ]);


/*
 * READ / DISPLAY DATA
 */

const TV_COMPATIBLE_FUNCTIONS =
  new Set([
    "getInitialData"
  ]);


/*
 * =========================================================
 * AUTHENTICATION GATE
 * =========================================================
 */

function legacyAuthenticationGate(
  req,
  res,
  next
) {
  const functionName =
    req.params.functionName;


  if (
    PUBLIC_FUNCTIONS.has(
      functionName
    )
  ) {
    return next();
  }


  return authenticateFirebaseToken(
    req,
    res,
    next
  );
}


/*
 * =========================================================
 * AUTHORIZATION GATE
 * =========================================================
 */

function legacyAuthorizationGate(
  req,
  res,
  next
) {
  const functionName =
    req.params.functionName;


  /*
   * -------------------------------------------------------
   * PUBLIC
   * -------------------------------------------------------
   */

  if (
    PUBLIC_FUNCTIONS.has(
      functionName
    )
  ) {
    return next();
  }


  /*
   * -------------------------------------------------------
   * SUPER ADMIN ONLY
   * -------------------------------------------------------
   */

  if (
    SUPER_ADMIN_FUNCTIONS.has(
      functionName
    )
  ) {
    if (
      !hasRole(
        req.user,
        ROLES.SUPER_ADMIN
      )
    ) {
      return res
        .status(403)
        .json({
          success: false,

          message:
            "Super Administrator permission is required."
        });
    }


    return next();
  }


  /*
   * -------------------------------------------------------
   * ADMIN + SUPER ADMIN
   * -------------------------------------------------------
   */

  if (
    ADMIN_FUNCTIONS.has(
      functionName
    )
  ) {
    if (
      !hasRole(
        req.user,
        ROLES.SUPER_ADMIN,
        ROLES.ADMIN
      )
    ) {
      return res
        .status(403)
        .json({
          success: false,

          message:
            "Administrator permission is required."
        });
    }


    return next();
  }


  /*
   * -------------------------------------------------------
   * COMMENTS
   * -------------------------------------------------------
   */

  if (
    COMMENT_FUNCTIONS.has(
      functionName
    )
  ) {
    if (
      !hasRole(
        req.user,
        ROLES.SUPER_ADMIN,
        ROLES.ADMIN,
        ROLES.REVIEWER,
        ROLES.USER
      )
    ) {
      return res
        .status(403)
        .json({
          success: false,

          message:
            "You do not have permission to comment on MIS tasks."
        });
    }


    return next();
  }


  /*
   * -------------------------------------------------------
   * STANDARD MIS WRITES
   * -------------------------------------------------------
   */

  if (
    NORMAL_MIS_FUNCTIONS.has(
      functionName
    )
  ) {
    if (
      !hasRole(
        req.user,
        ROLES.SUPER_ADMIN,
        ROLES.ADMIN,
        ROLES.USER
      )
    ) {
      return res
        .status(403)
        .json({
          success: false,

          message:
            "This account does not have permission to modify MIS data."
        });
    }


    return next();
  }


  /*
   * -------------------------------------------------------
   * READ / DISPLAY
   * -------------------------------------------------------
   */

  if (
    TV_COMPATIBLE_FUNCTIONS.has(
      functionName
    )
  ) {
    if (
      !hasRole(
        req.user,
        ROLES.SUPER_ADMIN,
        ROLES.ADMIN,
        ROLES.REVIEWER,
        ROLES.USER,
        ROLES.DISPLAY_TV
      )
    ) {
      return res
        .status(403)
        .json({
          success: false,

          message:
            "You do not have permission to access this data."
        });
    }


    return next();
  }


  /*
   * -------------------------------------------------------
   * DEFAULT DENY
   * -------------------------------------------------------
   */

  return res
    .status(403)
    .json({
      success: false,

      message:
        "This MIS function is not permitted."
    });
}


/*
 * =========================================================
 * LEGACY COMPATIBILITY API
 * =========================================================
 */

app.post(
  "/api/:functionName",
  legacyAuthenticationGate,
  legacyAuthorizationGate,
  dispatchAppsScriptFunction
);


/*
 * =========================================================
 * 404
 * =========================================================
 */

app.use(
  (_req, res) => {
    return res
      .status(404)
      .json({
        success: false,

        message:
          "API route not found."
      });
  }
);


/*
 * =========================================================
 * ERROR HANDLER
 * =========================================================
 */

app.use(
  (
    error,
    req,
    res,
    next
  ) => {
    console.error(
      "Unhandled backend error:",
      error
    );


    if (
      res.headersSent
    ) {
      return next(
        error
      );
    }


    return res
      .status(500)
      .json({
        success: false,

        message:
          "Internal server error."
      });
  }
);


/*
 * =========================================================
 * LOCAL DEVELOPMENT SERVER
 * =========================================================
 *
 * Firebase Functions imports this file.
 *
 * Therefore app.listen() must ONLY execute when server.js
 * itself was launched directly with Node.
 */

const currentFile =
  fileURLToPath(
    import.meta.url
  );


const launchedFile =
  process.argv[1]
    ? path.resolve(
        process.argv[1]
      )
    : "";


const isDirectRun =
  currentFile ===
  launchedFile;


if (
  isDirectRun
) {
  app.listen(
    PORT,
    () => {
      console.log(
        `MIS backend listening on http://localhost:${PORT}`
      );
    }
  );
}


export default app;