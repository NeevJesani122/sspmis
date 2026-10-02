import { getDb } from "../config/firebase.js";

const users = () => getDb().collection("users");

/**
 * Return all MIS user profiles.
 *
 * IMPORTANT:
 * Passwords are never stored or returned here.
 */
export async function getUsers() {
  const snapshot = await users()
    .orderBy("fullName")
    .get();

  return snapshot.docs.map(doc => ({
    userId: doc.id,
    ...doc.data()
  }));
}

/**
 * Find a user using their MIS username.
 *
 * Usernames are treated as case-insensitive.
 */
export async function getUserByUsername(username) {
  const normalizedUsername = String(
    username || ""
  )
    .trim()
    .toLowerCase();

  if (!normalizedUsername) {
    return null;
  }

  const normalizedSnapshot = await users()
    .where(
      "usernameLower",
      "==",
      normalizedUsername
    )
    .limit(1)
    .get();

  if (!normalizedSnapshot.empty) {
    const doc = normalizedSnapshot.docs[0];

    return {
      userId: doc.id,
      ...doc.data()
    };
  }

  /*
   * Temporary fallback for older migrated records.
   */
  const snapshot = await users().get();

  const matchingDoc = snapshot.docs.find(doc => {
    const data = doc.data();

    return String(data.username || "")
      .trim()
      .toLowerCase() === normalizedUsername;
  });

  if (!matchingDoc) {
    return null;
  }

  return {
    userId: matchingDoc.id,
    ...matchingDoc.data()
  };
}

/**
 * Get a user directly from their Firebase UID.
 *
 * Firebase Auth UID === Firestore User_ID
 */
export async function getUserByUid(uid) {
  const normalizedUid = String(
    uid || ""
  ).trim();

  if (!normalizedUid) {
    return null;
  }

  const doc = await users()
    .doc(normalizedUid)
    .get();

  if (!doc.exists) {
    return null;
  }

  return {
    userId: doc.id,
    ...doc.data()
  };
}

/**
 * Return a safe version of a user profile.
 *
 * IMPORTANT:
 *
 * The original migrated Firestore documents use:
 *
 *   mustResetPassword
 *
 * The new frontend/API uses:
 *
 *   mustReset
 *
 * We therefore translate the legacy Firestore field into
 * the API field here.
 */
export function sanitizeUser(user) {
  if (!user) {
    return null;
  }

  return {
    userId:
      user.userId || "",

    fullName:
      user.fullName || "",

    seva:
      user.seva || "",

    username:
      user.username || "",

    role:
      user.role || "USER",

    isActive:
      user.isActive === true,

    mustReset:
      user.mustResetPassword === true ||
      user.mustReset === true
  };
}