import { randomUUID } from "crypto";

import {
  getStorage
} from "../config/firebase.js";


/*
 * =========================================================
 * TASK IMAGE STORAGE
 * =========================================================
 *
 * Replaces the original Google Drive image uploader.
 *
 * Images are stored in Firebase Storage under:
 *
 *   MIS_Taskboard_Images/SSC-xxxx_filename.ext
 *
 * A Firebase download token is added so the frontend can
 * display the image without requiring a signed-in Google
 * account or exposing the Storage bucket publicly.
 */


/*
 * ---------------------------------------------------------
 * HELPERS
 * ---------------------------------------------------------
 */

function clean(value) {
  return String(
    value ?? ""
  ).trim();
}


function sanitizeFilename(
  filename
) {
  const original =
    clean(filename) ||
    "attachment.png";

  return original.replace(
    /[^a-zA-Z0-9._-]/g,
    "_"
  );
}


function normalizeMimeType(
  mimeType
) {
  const value =
    clean(mimeType);

  if (!value) {
    return "image/png";
  }

  return value;
}


/*
 * ---------------------------------------------------------
 * UPLOAD TASK IMAGE
 * ---------------------------------------------------------
 */

export async function uploadTaskImage(
  base64Data,
  filename,
  mimeType,
  taskId
) {
  const cleanBase64 =
    clean(base64Data);

  const cleanTaskId =
    clean(taskId);


  if (!cleanBase64) {
    return "";
  }


  if (!cleanTaskId) {
    throw new Error(
      "Task ID is required before uploading an image."
    );
  }


  /*
   * Only image attachments are expected by the current MIS
   * frontend.
   */

  const contentType =
    normalizeMimeType(
      mimeType
    );


  if (
    !contentType
      .toLowerCase()
      .startsWith(
        "image/"
      )
  ) {
    throw new Error(
      "Only image attachments are supported."
    );
  }


  let fileBuffer;


  try {
    fileBuffer =
      Buffer.from(
        cleanBase64,
        "base64"
      );

  } catch {
    throw new Error(
      "The uploaded image could not be decoded."
    );
  }


  if (
    !fileBuffer ||
    fileBuffer.length === 0
  ) {
    throw new Error(
      "The uploaded image is empty."
    );
  }


  /*
   * 10 MB limit.
   *
   * This protects the Node/Cloud Functions backend from
   * excessively large Base64 requests.
   */

  const maxBytes =
    10 * 1024 * 1024;


  if (
    fileBuffer.length >
    maxBytes
  ) {
    throw new Error(
      "Image must be smaller than 10 MB."
    );
  }


  const safeFilename =
    sanitizeFilename(
      filename
    );


  const storagePath =
    `MIS_Taskboard_Images/${cleanTaskId}_${safeFilename}`;


  const bucket =
    getStorage();


  const file =
    bucket.file(
      storagePath
    );


  /*
   * Firebase download token.
   *
   * This gives us a stable media URL similar to the old
   * Google Drive "anyone with link" behaviour.
   */

  const downloadToken =
    randomUUID();


  await file.save(
    fileBuffer,
    {
      resumable: false,

      metadata: {
        contentType,

        metadata: {
          firebaseStorageDownloadTokens:
            downloadToken,

          taskId:
            cleanTaskId,

          originalFilename:
            safeFilename
        }
      }
    }
  );


  const encodedPath =
    encodeURIComponent(
      storagePath
    );


  const bucketName =
    bucket.name;


  const downloadUrl =
    `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${downloadToken}`;


  return downloadUrl;
}