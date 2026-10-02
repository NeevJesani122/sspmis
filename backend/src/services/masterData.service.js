import {
  getDb
} from "../config/firebase.js";


/*
 * =========================================================
 * MASTER DATA SERVICE
 * =========================================================
 *
 * Reads the configuration generated during the original
 * Google Sheets -> Firestore migration.
 *
 * Firestore:
 *
 * config/
 *   masterData
 *     samitis: [...]
 *     sevaTeams: [...]
 */


/*
 * =========================================================
 * GET MASTER DATA
 * =========================================================
 */

export async function getMasterData() {
  const db =
    getDb();

  const snapshot =
    await db
      .collection("config")
      .doc("masterData")
      .get();


  if (!snapshot.exists) {
    return {
      samitis: [],
      sevaTeams: []
    };
  }


  const data =
    snapshot.data() || {};


  const samitis =
    Array.isArray(data.samitis)
      ? data.samitis
      : [];


  const sevaTeams =
    Array.isArray(data.sevaTeams)
      ? data.sevaTeams
      : [];


  return {
    samitis,
    sevaTeams
  };
}


/*
 * =========================================================
 * GET MASTER ASSIGNMENTS
 * =========================================================
 *
 * These are the complete migrated Master Sheet rows.
 *
 * We aren't sending all of this to the frontend yet, but
 * keeping this function here means we can later reproduce
 * the old automatic responsible-Saint / task-head logic
 * without duplicating Firestore queries elsewhere.
 */

export async function getMasterAssignments() {
  const db =
    getDb();

  const snapshot =
    await db
      .collection(
        "masterAssignments"
      )
      .orderBy(
        "masterId"
      )
      .get();


  return snapshot.docs.map(
    doc => ({
      masterId:
        doc.id,

      ...doc.data()
    })
  );
}


/*
 * =========================================================
 * FIND ASSIGNMENT BY SEVA
 * =========================================================
 *
 * Useful later when allocation needs information from the
 * corresponding Master Sheet row.
 */

export async function getMasterAssignmentBySeva(
  assignedSeva
) {
  const cleanSeva =
    String(
      assignedSeva || ""
    ).trim();


  if (!cleanSeva) {
    return null;
  }


  const db =
    getDb();


  const snapshot =
    await db
      .collection(
        "masterAssignments"
      )
      .where(
        "assignedSeva",
        "==",
        cleanSeva
      )
      .limit(1)
      .get();


  if (snapshot.empty) {
    return null;
  }


  const doc =
    snapshot.docs[0];


  return {
    masterId:
      doc.id,

    ...doc.data()
  };
}