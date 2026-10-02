import admin from "firebase-admin";
import fs from "fs";
import path from "path";
import {
  fileURLToPath
} from "url";


const __filename =
  fileURLToPath(
    import.meta.url
  );

const __dirname =
  path.dirname(
    __filename
  );


let app;


/*
 * =========================================================
 * FIREBASE CONFIG HELPERS
 * =========================================================
 */

function getFirebaseRuntimeConfig() {
  const rawConfig =
    process.env.FIREBASE_CONFIG;


  if (!rawConfig) {
    return {};
  }


  try {
    return JSON.parse(
      rawConfig
    );
  } catch {
    return {};
  }
}


function getStorageBucketName() {
  /*
   * 1. Explicit local/production environment variable
   */

  if (
    process.env.FIREBASE_STORAGE_BUCKET
  ) {
    return String(
      process.env.FIREBASE_STORAGE_BUCKET
    ).trim();
  }


  /*
   * 2. Firebase automatically provides FIREBASE_CONFIG
   *    inside Cloud Functions.
   */

  const runtimeConfig =
    getFirebaseRuntimeConfig();


  if (
    runtimeConfig.storageBucket
  ) {
    return String(
      runtimeConfig.storageBucket
    ).trim();
  }


  /*
   * 3. Known default bucket for this Firebase project.
   */

  return "sspmis-cfaf7.firebasestorage.app";
}


function getProjectId() {
  if (
    process.env.FIREBASE_PROJECT_ID
  ) {
    return String(
      process.env.FIREBASE_PROJECT_ID
    ).trim();
  }


  if (
    process.env.GCLOUD_PROJECT
  ) {
    return String(
      process.env.GCLOUD_PROJECT
    ).trim();
  }


  const runtimeConfig =
    getFirebaseRuntimeConfig();


  if (
    runtimeConfig.projectId
  ) {
    return String(
      runtimeConfig.projectId
    ).trim();
  }


  return "sspmis-cfaf7";
}


/*
 * =========================================================
 * FIREBASE ADMIN INITIALIZATION
 * =========================================================
 */

export function getFirebaseApp() {
  /*
   * Reuse our cached application.
   */

  if (app) {
    return app;
  }


  /*
   * Reuse an Admin app initialized elsewhere.
   */

  if (
    admin.apps.length
  ) {
    app =
      admin.app();

    return app;
  }


  const storageBucket =
    getStorageBucketName();


  /*
   * -------------------------------------------------------
   * LOCAL DEVELOPMENT
   * -------------------------------------------------------
   *
   * Keep supporting the local service-account JSON file.
   *
   * firebase.json explicitly excludes this file from Cloud
   * Functions deployment.
   */

  const serviceAccountPath =
    path.resolve(
      __dirname,
      "../../../firebase-service-account.json"
    );


  if (
    fs.existsSync(
      serviceAccountPath
    )
  ) {
    const serviceAccount =
      JSON.parse(
        fs.readFileSync(
          serviceAccountPath,
          "utf8"
        )
      );


    app =
      admin.initializeApp({
        credential:
          admin.credential.cert(
            serviceAccount
          ),

        storageBucket
      });


    return app;
  }


  /*
   * -------------------------------------------------------
   * OPTIONAL ENVIRONMENT-BASED SERVICE ACCOUNT
   * -------------------------------------------------------
   *
   * Retained for compatibility if the backend is ever hosted
   * somewhere other than Firebase / Google Cloud.
   */

  const projectId =
    process.env.FIREBASE_PROJECT_ID;


  const clientEmail =
    process.env.FIREBASE_CLIENT_EMAIL;


  const privateKey =
    process.env.FIREBASE_PRIVATE_KEY
      ?.replace(
        /\\n/g,
        "\n"
      );


  if (
    projectId &&
    clientEmail &&
    privateKey
  ) {
    app =
      admin.initializeApp({
        credential:
          admin.credential.cert({
            projectId,
            clientEmail,
            privateKey
          }),

        storageBucket
      });


    return app;
  }


  /*
   * -------------------------------------------------------
   * FIREBASE CLOUD FUNCTIONS / GOOGLE CLOUD
   * -------------------------------------------------------
   *
   * No private key is required here.
   *
   * Cloud Functions automatically provides Application
   * Default Credentials through its service identity.
   */

  app =
    admin.initializeApp({
      projectId:
        getProjectId(),

      storageBucket
    });


  return app;
}


/*
 * =========================================================
 * FIRESTORE
 * =========================================================
 */

export function getDb() {
  getFirebaseApp();

  return admin.firestore();
}


/*
 * =========================================================
 * STORAGE
 * =========================================================
 */

export function getStorage() {
  getFirebaseApp();

  return admin
    .storage()
    .bucket();
}


export {
  admin
};