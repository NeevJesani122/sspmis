import {
  getFirebaseApp,
  getDb
} from "../config/firebase.js";

import {
  getUserByUsername,
  getUserByUid,
  sanitizeUser
} from "./users.service.js";


/**
 * Converts an MIS username into the internal email address
 * used for Firebase Authentication.
 *
 * Example:
 *
 * Mantra
 * ->
 * mantra@auth.sspmis.internal
 */
function authEmailForUsername(username) {
  const normalized = String(
    username || ""
  )
    .trim()
    .toLowerCase();

  return `${normalized}@auth.sspmis.internal`;
}


/**
 * Returns the Firebase Web API key used by the Identity
 * Toolkit / Secure Token REST APIs.
 */


/*
 * Legacy Apps Script short-password compatibility.
 *
 * Firebase Authentication requires passwords of at least
 * 6 characters. Some existing SSP MIS users have shorter
 * passwords which must remain unchanged from the user's
 * perspective during migration.
 *
 * Only the internally submitted Firebase password is wrapped.
 * The user's actual password is never stored in Firestore.
 */
function firebasePasswordForProfile(profile, password) {
  const raw = String(password ?? "");

  if (profile?.legacyShortPassword !== true) {
    return raw;
  }

  const uid = String(
    profile?.userId ||
    profile?.uid ||
    ""
  ).trim();

  return `SSPMIS_LEGACY:${uid}:${raw}`;
}

function getFirebaseWebApiKey() {
  const apiKey =
    process.env.SSPMIS_WEB_API_KEY ||
    process.env.FIREBASE_WEB_API_KEY;

  if (!apiKey) {
    throw new Error(
      "FIREBASE_WEB_API_KEY is missing from the backend environment."
    );
  }

  return apiKey;
}


/**
 * Verify a username/password combination using Firebase
 * Authentication.
 *
 * Firebase Admin does not provide a direct password
 * verification method, so the Firebase Authentication REST
 * API is used here.
 */
async function firebasePasswordSignIn(
  email,
  password
) {
  const apiKey =
    getFirebaseWebApiKey();

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(
      apiKey
    )}`,
    {
      method: "POST",

      headers: {
        "Content-Type":
          "application/json"
      },

      body: JSON.stringify({
        email,
        password,
        returnSecureToken: true
      })
    }
  );

  const result =
    await response.json();

  if (!response.ok) {
    const firebaseMessage =
      result?.error?.message ||
      "AUTHENTICATION_FAILED";

    const error =
      new Error(
        firebaseMessage
      );

    error.code =
      "INVALID_LOGIN";

    throw error;
  }

  return result;
}


/**
 * Exchange a Firebase refresh token for a new ID token.
 *
 * Firebase ID tokens normally expire after approximately
 * one hour.
 */
async function firebaseRefreshToken(
  refreshToken
) {
  const apiKey =
    getFirebaseWebApiKey();

  const response = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(
      apiKey
    )}`,
    {
      method: "POST",

      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded"
      },

      body:
        new URLSearchParams({
          grant_type:
            "refresh_token",

          refresh_token:
            refreshToken
        }).toString()
    }
  );

  const result =
    await response.json();

  if (!response.ok) {
    const firebaseMessage =
      result?.error?.message ||
      "TOKEN_REFRESH_FAILED";

    const error =
      new Error(
        firebaseMessage
      );

    error.code =
      "INVALID_REFRESH_TOKEN";

    throw error;
  }

  return result;
}


/**
 * Authenticate using the existing MIS username/password UI.
 */
export async function authenticateWithUsername(
  username,
  password
) {
  const normalizedUsername =
    String(
      username || ""
    ).trim();

  const normalizedPassword =
    String(
      password || ""
    );

  if (
    !normalizedUsername ||
    !normalizedPassword
  ) {
    return {
      success: false,

      message:
        "Username and password are required."
    };
  }


  /*
   * Locate the MIS profile first.
   */

  const profile =
    await getUserByUsername(
      normalizedUsername
    );


  /*
   * Keep login failures generic so the endpoint does not
   * reveal whether a particular username exists.
   */

  if (!profile) {
    return {
      success: false,

      message:
        "Invalid username or password."
    };
  }

  if (
    profile.isActive !== true
  ) {
    return {
      success: false,

      message:
        "This account is currently disabled."
    };
  }


  const authEmail =
    authEmailForUsername(
      profile.username
    );

  let authResult;


  try {
    authResult =
      await firebasePasswordSignIn(
        authEmail,
        firebasePasswordForProfile(
          profile,
          normalizedPassword
        )
      );

  } catch (error) {
    if (
      error.code ===
      "INVALID_LOGIN"
    ) {
      return {
        success: false,

        message:
          "Invalid username or password."
      };
    }

    throw error;
  }


  /*
   * Firebase returns the UID as localId.
   *
   * Our migration deliberately used:
   *
   * Firebase UID === Firestore User_ID
   */

  const uid =
    authResult.localId;

  if (!uid) {
    return {
      success: false,

      message:
        "Authentication failed."
    };
  }


  /*
   * Reload the profile using the authenticated UID.
   */

  const authenticatedProfile =
    await getUserByUid(
      uid
    );

  if (!authenticatedProfile) {
    return {
      success: false,

      message:
        "MIS user profile could not be found."
    };
  }

  if (
    authenticatedProfile.isActive !==
    true
  ) {
    return {
      success: false,

      message:
        "This account is currently disabled."
    };
  }


  getFirebaseApp();


  return {
    success: true,

    user:
      sanitizeUser(
        authenticatedProfile
      ),

    idToken:
      authResult.idToken,

    refreshToken:
      authResult.refreshToken,

    expiresIn:
      Number(
        authResult.expiresIn ||
        3600
      )
  };
}


/**
 * Refresh an existing Firebase session.
 *
 * The refresh token is exchanged with Firebase for a new
 * ID token.
 *
 * We then verify the new token and reload the user's
 * Firestore profile so disabled/deleted MIS accounts cannot
 * continue using an old session.
 */
export async function refreshAuthentication(
  refreshToken
) {
  const normalizedRefreshToken =
    String(
      refreshToken || ""
    ).trim();

  if (!normalizedRefreshToken) {
    return {
      success: false,

      message:
        "Refresh token is required."
    };
  }


  let refreshResult;


  try {
    refreshResult =
      await firebaseRefreshToken(
        normalizedRefreshToken
      );

  } catch (error) {
    if (
      error.code ===
      "INVALID_REFRESH_TOKEN"
    ) {
      return {
        success: false,

        message:
          "Your session has expired. Please sign in again."
      };
    }

    throw error;
  }


  /*
   * Firebase Secure Token API uses snake_case field names.
   */

  const newIdToken =
    refreshResult.id_token;

  const newRefreshToken =
    refreshResult.refresh_token;

  const expiresIn =
    Number(
      refreshResult.expires_in ||
      3600
    );


  if (!newIdToken) {
    return {
      success: false,

      message:
        "Unable to refresh authentication."
    };
  }


  /*
   * Verify the newly issued token using Firebase Admin.
   */

  getFirebaseApp();

  let decodedToken;


  try {
    const {
      admin
    } =
      await import(
        "../config/firebase.js"
      );

    decodedToken =
      await admin
        .auth()
        .verifyIdToken(
          newIdToken
        );

  } catch {
    return {
      success: false,

      message:
        "Unable to verify refreshed authentication."
    };
  }


  if (!decodedToken?.uid) {
    return {
      success: false,

      message:
        "Unable to verify refreshed authentication."
    };
  }


  /*
   * Reload the current MIS profile.
   */

  const profile =
    await getUserByUid(
      decodedToken.uid
    );


  if (!profile) {
    return {
      success: false,

      message:
        "MIS user profile could not be found."
    };
  }


  if (
    profile.isActive !== true
  ) {
    return {
      success: false,

      message:
        "This account is currently disabled."
    };
  }


  return {
    success: true,

    user:
      sanitizeUser(
        profile
      ),

    idToken:
      newIdToken,

    /*
     * Firebase may rotate refresh tokens.
     * Always return the newest one when Firebase supplies it.
     */

    refreshToken:
      newRefreshToken ||
      normalizedRefreshToken,

    expiresIn
  };
}


/*
 * =========================================================
 * COMPLETE USER PASSWORD RESET
 * =========================================================
 *
 * Firebase replacement for the original Apps Script
 * completeUserPasswordReset function.
 *
 * IMPORTANT:
 *
 * Passwords are NOT stored in Firestore.
 *
 * The current temporary password is verified directly
 * against Firebase Authentication.
 *
 * The new password is then written to Firebase
 * Authentication using Firebase Admin.
 *
 * Firestore only stores:
 *
 *   mustReset: false
 */

export async function completeUserPasswordReset(
  username,
  currentPassword,
  newPassword,
  authenticatedUser
) {
  const cleanUsername =
    String(
      username || ""
    )
      .trim()
      .toLowerCase();

  const cleanCurrent =
    String(
      currentPassword || ""
    ).trim();

  const cleanNew =
    String(
      newPassword || ""
    ).trim();


  /*
   * -------------------------------------------------------
   * VALIDATE NEW PASSWORD
   * -------------------------------------------------------
   *
   * This matches the original Apps Script requirement.
   */

  if (
    !cleanNew ||
    cleanNew.length < 6
  ) {
    return {
      success: false,

      message:
        "New password must be at least 6 characters."
    };
  }


  if (
    cleanNew === cleanCurrent
  ) {
    return {
      success: false,

      message:
        "New password cannot be identical to the temporary password."
    };
  }


  /*
   * -------------------------------------------------------
   * AUTHENTICATED USER
   * -------------------------------------------------------
   */

  const authenticatedUid =
    String(
      authenticatedUser?.userId ||
      authenticatedUser?.uid ||
      ""
    ).trim();

  const authenticatedUsername =
    String(
      authenticatedUser?.username ||
      ""
    )
      .trim()
      .toLowerCase();


  if (!authenticatedUid) {
    return {
      success: false,

      message:
        "Unable to verify the authenticated user."
    };
  }


  /*
   * A logged-in user may only complete their OWN forced
   * password reset.
   *
   * Never trust a different username supplied by the
   * browser.
   */

  if (
    cleanUsername &&
    authenticatedUsername &&
    cleanUsername !==
      authenticatedUsername
  ) {
    return {
      success: false,

      message:
        "You can only reset the password for your own account."
    };
  }


  /*
   * -------------------------------------------------------
   * LOAD CURRENT PROFILE
   * -------------------------------------------------------
   */

  const profile =
    await getUserByUid(
      authenticatedUid
    );


  if (!profile) {
    return {
      success: false,

      message:
        "User account not found."
    };
  }


  if (
    profile.isActive !== true
  ) {
    return {
      success: false,

      message:
        "This account is currently disabled."
    };
  }


  /*
   * Use the username from the trusted Firestore profile,
   * rather than relying on the username supplied by the
   * browser.
   */

  const trustedUsername =
    String(
      profile.username || ""
    )
      .trim()
      .toLowerCase();


  if (!trustedUsername) {
    return {
      success: false,

      message:
        "User account not found."
    };
  }


  /*
   * -------------------------------------------------------
   * VERIFY CURRENT TEMPORARY PASSWORD
   * -------------------------------------------------------
   *
   * Firebase Admin cannot check a password directly.
   *
   * We therefore authenticate against Firebase's password
   * sign-in endpoint exactly as normal login does.
   */

  const authEmail =
    authEmailForUsername(
      trustedUsername
    );

  let verification;


  try {
    verification =
      await firebasePasswordSignIn(
        authEmail,
        firebasePasswordForProfile(
          profile,
          cleanCurrent
        )
      );

  } catch (error) {
    if (
      error.code ===
      "INVALID_LOGIN"
    ) {
      return {
        success: false,

        message:
          "Current temporary password is incorrect."
      };
    }

    throw error;
  }


  /*
   * Ensure the password verification resolved to the same
   * Firebase account as the authenticated request.
   */

  if (
    !verification?.localId ||
    String(
      verification.localId
    ).trim() !==
      authenticatedUid
  ) {
    return {
      success: false,

      message:
        "Current temporary password is incorrect."
    };
  }


  /*
   * -------------------------------------------------------
   * CHANGE FIREBASE AUTH PASSWORD
   * -------------------------------------------------------
   */

  getFirebaseApp();

  const {
    admin
  } =
    await import(
      "../config/firebase.js"
    );


  await admin
    .auth()
    .updateUser(
      authenticatedUid,
      {
        password:
          cleanNew
      }
    );


  /*
   * -------------------------------------------------------
   * CLEAR MUST-RESET FLAG
   * -------------------------------------------------------
   *
   * No password is written to Firestore.
   */

  await getDb()
    .collection("users")
    .doc(authenticatedUid)
    .update({
      mustResetPassword:
        false,

      legacyShortPassword:
        false,

      updatedAt:
        new Date().toISOString()
    });


  return {
    success: true
  };
}
/*
 * =========================================================
 * ADMIN RESET USER PASSWORD
 * =========================================================
 *
 * Firebase replacement for the original Apps Script
 * adminResetUserPassword function.
 *
 * Only a verified SUPER_ADMIN may perform this action.
 *
 * Passwords are stored only in Firebase Authentication.
 * Firestore stores only the forced-reset state.
 */
export async function adminResetUserPassword(
  targetUsername,
  temporaryPassword,
  authenticatedUser
) {
  const role =
    String(
      authenticatedUser?.role || ""
    )
      .trim()
      .toUpperCase();

  /*
   * -------------------------------------------------------
   * AUTHORISATION
   * -------------------------------------------------------
   */

  if (role !== "SUPER_ADMIN") {
    return {
      success: false,
      message:
        "Unauthorized action. Only Super Admin can force password resets."
    };
  }


  const cleanTarget =
    String(
      targetUsername || ""
    )
      .trim()
      .toLowerCase();

  const cleanTemp =
    String(
      temporaryPassword || ""
    ).trim();


  if (!cleanTarget) {
    return {
      success: false,
      message:
        "Target user not found in directory."
    };
  }


  /*
   * Firebase Authentication requires passwords to contain
   * at least 6 characters.
   *
   * The old Apps Script allowed 4 characters, but that
   * cannot be retained with Firebase Authentication.
   */

  if (
    !cleanTemp ||
    cleanTemp.length < 6
  ) {
    return {
      success: false,
      message:
        "Temporary password must be at least 6 characters."
    };
  }


  /*
   * -------------------------------------------------------
   * FIND TARGET USER
   * -------------------------------------------------------
   */

  const targetUser =
    await getUserByUsername(
      cleanTarget
    );


  if (!targetUser) {
    return {
      success: false,
      message:
        "Target user not found in directory."
    };
  }


  const targetUid =
    String(
      targetUser.userId || ""
    ).trim();


  if (!targetUid) {
    return {
      success: false,
      message:
        "Target user not found in directory."
    };
  }


  /*
   * -------------------------------------------------------
   * UPDATE FIREBASE AUTHENTICATION
   * -------------------------------------------------------
   *
   * The temporary password exists only in Firebase Auth.
   */

  getFirebaseApp();

  const {
    admin
  } =
    await import(
      "../config/firebase.js"
    );


  try {
    await admin
      .auth()
      .updateUser(
        targetUid,
        {
          password:
            cleanTemp
        }
      );

  } catch (error) {
    if (
      error?.code ===
      "auth/user-not-found"
    ) {
      return {
        success: false,
        message:
          "Target user does not have a Firebase Authentication account."
      };
    }

    throw error;
  }


  /*
   * -------------------------------------------------------
   * FORCE PASSWORD CHANGE ON NEXT LOGIN
   * -------------------------------------------------------
   *
   * Never store the temporary password in Firestore.
   */

  await getDb()
    .collection("users")
    .doc(targetUid)
    .update({
      mustResetPassword:
        true,

      legacyShortPassword:
        false,

      updatedAt:
        new Date().toISOString()
    });


  return {
    success: true,

    message:
      `Temporary password set for ${targetUser.username}. User will be prompted to reset upon next login.`
  };
}

/*
 * =========================================================
 * CREATE NEW USER
 * =========================================================
 *
 * Firebase replacement for the original Apps Script
 * createNewUser function.
 *
 * A new MIS user consists of:
 *
 *   1. Firebase Authentication account
 *   2. Firestore users/{USR-xxxx} profile
 *
 * Passwords are stored ONLY in Firebase Authentication.
 */
export async function createNewUser(
  userData,
  authenticatedUser
) {
  const role =
    String(
      authenticatedUser?.role || ""
    )
      .trim()
      .toUpperCase();


  /*
   * -------------------------------------------------------
   * AUTHORISATION
   * -------------------------------------------------------
   */

  if (role !== "SUPER_ADMIN") {
    return {
      success: false,
      message:
        "Unauthorized action. Only Super Admin can create new users."
    };
  }


  const data =
    userData || {};


  const fullName =
    String(
      data.fullName || ""
    ).trim();


  const seva =
    String(
      data.seva || ""
    ).trim();


  const username =
    String(
      data.username || ""
    )
      .trim()
      .toLowerCase();


  const tempPassword =
    String(
      data.tempPassword || ""
    ).trim();


  const newRole =
    String(
      data.role || "USER"
    )
      .trim()
      .toUpperCase();


  const isActive =
    data.isActive === true;


  /*
   * -------------------------------------------------------
   * REQUIRED FIELDS
   * -------------------------------------------------------
   */

  if (
    !fullName ||
    !username ||
    !tempPassword
  ) {
    return {
      success: false,
      message:
        "Full Name, Username, and Temporary Password are required."
    };
  }


  /*
   * Firebase Authentication requires at least 6 characters.
   *
   * The old Apps Script accepted 4 characters, but Firebase
   * cannot use passwords shorter than 6.
   */

  if (
    tempPassword.length < 6
  ) {
    return {
      success: false,
      message:
        "Temporary password must be at least 6 characters long."
    };
  }


  /*
   * -------------------------------------------------------
   * VALIDATE ROLE
   * -------------------------------------------------------
   */

  const allowedRoles = [
    "SUPER_ADMIN",
    "ADMIN",
    "REVIEWER",
    "USER",
    "DISPLAY_TV"
  ];


  if (
    !allowedRoles.includes(
      newRole
    )
  ) {
    return {
      success: false,
      message:
        "Invalid user role."
    };
  }


  /*
   * -------------------------------------------------------
   * DUPLICATE USERNAME CHECK
   * -------------------------------------------------------
   */

  const existingUser =
    await getUserByUsername(
      username
    );


  if (existingUser) {
    return {
      success: false,
      message:
        `Username "${username}" already exists. Please pick a unique username.`
    };
  }


  /*
   * -------------------------------------------------------
   * GENERATE NEXT USER ID
   * -------------------------------------------------------
   *
   * Existing users use:
   *
   *   USR-0001
   *   USR-0002
   *   ...
   *
   * config/userCounter provides an atomic counter for new
   * users going forward.
   */

  const db =
    getDb();


  const counterRef =
    db
      .collection("config")
      .doc("userCounter");


  /*
   * Determine the highest existing USR number. This is only
   * needed the first time the new counter is created.
   */

  const usersSnapshot =
    await db
      .collection("users")
      .get();


  let highestExistingNumber =
    0;


  usersSnapshot.forEach(doc => {
    const match =
      String(
        doc.id || ""
      )
        .trim()
        .match(
          /^USR-(\d+)$/
        );


    if (match) {
      const numericId =
        Number(
          match[1]
        );


      if (
        Number.isFinite(
          numericId
        ) &&
        numericId >
          highestExistingNumber
      ) {
        highestExistingNumber =
          numericId;
      }
    }
  });


  const nextNumber =
    await db.runTransaction(
      async transaction => {
        const counterSnapshot =
          await transaction.get(
            counterRef
          );


        let currentNumber;


        if (
          counterSnapshot.exists
        ) {
          currentNumber =
            Number(
              counterSnapshot.data()
                ?.lastNumber || 0
            );

        } else {
          currentNumber =
            highestExistingNumber;
        }


        const generatedNumber =
          currentNumber + 1;


        transaction.set(
          counterRef,
          {
            lastNumber:
              generatedNumber,

            updatedAt:
              new Date().toISOString()
          },
          {
            merge: true
          }
        );


        return generatedNumber;
      }
    );


  const userId =
    `USR-${String(
      nextNumber
    ).padStart(
      4,
      "0"
    )}`;


  /*
   * -------------------------------------------------------
   * CREATE FIREBASE AUTH ACCOUNT
   * -------------------------------------------------------
   */

  getFirebaseApp();


  const {
    admin
  } =
    await import(
      "../config/firebase.js"
    );


  const authEmail =
    authEmailForUsername(
      username
    );


  let authUser =
    null;


  try {
    authUser =
      await admin
        .auth()
        .createUser({
          uid:
            userId,

          email:
            authEmail,

          password:
            tempPassword,

          displayName:
            fullName,

          disabled:
            !isActive
        });


  } catch (error) {
    if (
      error?.code ===
      "auth/email-already-exists"
    ) {
      return {
        success: false,
        message:
          `Username "${username}" already exists. Please pick a unique username.`
      };
    }


    if (
      error?.code ===
      "auth/uid-already-exists"
    ) {
      return {
        success: false,
        message:
          "Generated user ID already exists. Please try again."
      };
    }


    throw error;
  }


  /*
   * -------------------------------------------------------
   * CREATE FIRESTORE USER PROFILE
   * -------------------------------------------------------
   *
   * If this step fails after Firebase Auth succeeded, the
   * Auth account is deleted again so we do not leave behind
   * an incomplete user.
   */

  try {
    const now =
      new Date().toISOString();


    await db
      .collection("users")
      .doc(userId)
      .set({
        userId,
        fullName,
        seva,
        username,
        usernameLower:
          username,
        role:
          newRole,
        isActive,
        mustResetPassword:
          true,
        createdAt:
          now,
        updatedAt:
          now
      });


  } catch (error) {
    if (authUser?.uid) {
      try {
        await admin
          .auth()
          .deleteUser(
            authUser.uid
          );
      } catch (
        rollbackError
      ) {
        console.error(
          "Failed to roll back Firebase Auth user after Firestore creation failure:",
          rollbackError
        );
      }
    }


    throw error;
  }


  /*
   * -------------------------------------------------------
   * SUCCESS
   * -------------------------------------------------------
   */

  return {
    success: true,

    userId,

    message:
      `User ${fullName} (${username}) created successfully with ID ${userId}.`
  };
}

/*
 * =========================================================
 * UPDATE USER DIRECTORY RECORD
 * =========================================================
 *
 * Firebase replacement for the original Apps Script
 * updateUserDirectoryRecord function.
 *
 * The editable fields remain:
 *
 *   role
 *   isActive
 *   seva
 *
 * Username and full name are deliberately not changed here,
 * matching the original Apps Script behaviour.
 */
export async function updateUserDirectoryRecord(
  targetUserId,
  updates,
  authenticatedUser
) {
  const adminRole =
    String(
      authenticatedUser?.role || ""
    )
      .trim()
      .toUpperCase();

  /*
   * -------------------------------------------------------
   * AUTHORISATION
   * -------------------------------------------------------
   */

  if (adminRole !== "SUPER_ADMIN") {
    return {
      success: false,
      message:
        "Unauthorized action. Only Super Admin can modify users."
    };
  }


  const cleanUserId =
    String(
      targetUserId || ""
    ).trim();


  if (!cleanUserId) {
    return {
      success: false,
      message:
        "User ID not found."
    };
  }


  const data =
    updates || {};


  /*
   * -------------------------------------------------------
   * LOAD EXISTING USER
   * -------------------------------------------------------
   */

  const existingUser =
    await getUserByUid(
      cleanUserId
    );


  if (!existingUser) {
    return {
      success: false,
      message:
        "User ID not found."
    };
  }


  /*
   * -------------------------------------------------------
   * BUILD FIRESTORE UPDATE
   * -------------------------------------------------------
   */

  const firestoreUpdates = {
    updatedAt:
      new Date().toISOString()
  };


  /*
   * ROLE
   */

  if (
    data.role !== undefined
  ) {
    const newRole =
      String(
        data.role || ""
      )
        .trim()
        .toUpperCase();


    const allowedRoles = [
      "SUPER_ADMIN",
      "ADMIN",
      "REVIEWER",
      "USER",
      "DISPLAY_TV"
    ];


    if (
      !allowedRoles.includes(
        newRole
      )
    ) {
      return {
        success: false,
        message:
          "Invalid user role."
      };
    }


    firestoreUpdates.role =
      newRole;
  }


  /*
   * SEVA
   */

  if (
    data.seva !== undefined
  ) {
    firestoreUpdates.seva =
      String(
        data.seva || ""
      ).trim();
  }


  /*
   * ACTIVE STATUS
   */

  let activeStatusChanged =
    false;

  let newIsActive =
    existingUser.isActive === true;


  if (
    data.isActive !== undefined
  ) {
    newIsActive =
      data.isActive === true;

    firestoreUpdates.isActive =
      newIsActive;

    activeStatusChanged =
      newIsActive !==
      (existingUser.isActive === true);
  }


  /*
   * -------------------------------------------------------
   * SYNC FIREBASE AUTH DISABLED STATE
   * -------------------------------------------------------
   *
   * Firestore:
   *
   *   isActive = true
   *
   * corresponds to Firebase Auth:
   *
   *   disabled = false
   */

  getFirebaseApp();


  const {
    admin
  } =
    await import(
      "../config/firebase.js"
    );


  if (activeStatusChanged) {
    try {
      await admin
        .auth()
        .updateUser(
          cleanUserId,
          {
            disabled:
              !newIsActive
          }
        );

    } catch (error) {
      if (
        error?.code ===
        "auth/user-not-found"
      ) {
        return {
          success: false,
          message:
            "User does not have a Firebase Authentication account."
        };
      }


      throw error;
    }
  }


  /*
   * -------------------------------------------------------
   * UPDATE FIRESTORE PROFILE
   * -------------------------------------------------------
   *
   * If Firestore fails after Firebase Authentication was
   * changed, restore the original Auth disabled state.
   */

  try {
    await getDb()
      .collection("users")
      .doc(cleanUserId)
      .update(
        firestoreUpdates
      );

  } catch (error) {
    if (activeStatusChanged) {
      try {
        await admin
          .auth()
          .updateUser(
            cleanUserId,
            {
              disabled:
                existingUser.isActive !== true
            }
          );

      } catch (
        rollbackError
      ) {
        console.error(
          "Failed to restore Firebase Auth state after Firestore update failure:",
          rollbackError
        );
      }
    }


    throw error;
  }


  return {
    success: true,
    message:
      "User directory record updated successfully."
  };
}
