import {
  onRequest
} from "firebase-functions/v2/https";

import app from "./server.js";


export const api =
  onRequest(
    {
      region:
        "asia-south1",

      memory:
        "512MiB",

      timeoutSeconds:
        60,

      secrets: [
        "SSPMIS_WEB_API_KEY"
      ]
    },

    app
  );
