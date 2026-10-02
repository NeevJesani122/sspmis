import {
  getFirebaseApp,
  admin
} from "../config/firebase.js";

import {
  getUserByUid,
  sanitizeUser
} from "../services/users.service.js";

/**
 * Verifies a Firebase Authentication ID token
 * and loads the corresponding MIS user profile.
 *
 * Expected request header:
 *
 * Authorization: Bearer <Firebase ID token>
 */
export async function authenticateFirebaseToken(
  req,
  res,
  next
) {
  try {
    /*
     * -----------------------------------------------------
     * 1. Read Authorization header
     * -----------------------------------------------------
     */

    const authHeader =
      req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authentication required."
      });
    }

    const token = authHeader
      .slice(7)
      .trim();

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Authentication required."
      });
    }

    /*
     * -----------------------------------------------------
     * 2. Verify Firebase ID token
     * -----------------------------------------------------
     */

    getFirebaseApp();

    const decodedToken =
      await admin
        .auth()
        .verifyIdToken(token);

    if (!decodedToken?.uid) {
      return res.status(401).json({
        success: false,
        message: "Invalid authentication token."
      });
    }

    /*
     * -----------------------------------------------------
     * 3. Load MIS profile from Firestore
     *
     * Firebase UID === Firestore User_ID
     *
     * Example:
     *
     * Firebase UID: USR-001
     * Firestore:    users/USR-001
     * -----------------------------------------------------
     */

    const profile =
      await getUserByUid(decodedToken.uid);

    if (!profile) {
      return res.status(403).json({
        success: false,
        message:
          "Your MIS user profile could not be found."
      });
    }

    /*
     * -----------------------------------------------------
     * 4. Reject disabled MIS accounts
     * -----------------------------------------------------
     */

    if (profile.isActive !== true) {
      return res.status(403).json({
        success: false,
        message:
          "This account is currently disabled."
      });
    }

    /*
     * -----------------------------------------------------
     * 5. Attach authenticated identity to request
     * -----------------------------------------------------
     *
     * req.auth contains Firebase information.
     *
     * req.user contains the trusted MIS profile.
     *
     * Controllers should use req.user rather than accepting
     * role/name information from the browser.
     */

    req.auth = {
      uid: decodedToken.uid,
      email: decodedToken.email || null,
      emailVerified:
        decodedToken.email_verified === true
    };

    req.user = sanitizeUser(profile);

    /*
     * -----------------------------------------------------
     * 6. Continue to protected endpoint
     * -----------------------------------------------------
     */

    return next();

  } catch (error) {
    console.error(
      "Firebase authentication middleware error:",
      error?.code || error?.message || error
    );

    return res.status(401).json({
      success: false,
      message:
        "Invalid or expired authentication token."
    });
  }
}