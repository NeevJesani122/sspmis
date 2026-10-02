/**
 * Google Apps Script compatibility layer.
 *
 * Existing UI code can continue using:
 *
 * google.script.run
 *   .withSuccessHandler(...)
 *   .withFailureHandler(...)
 *   .someFunction(...)
 *
 * Calls are translated into requests to the Node/Firebase backend.
 */
(() => {
  const API_BASE =
    window.__API_BASE__ || "/api";

  /*
   * ========================================================
   * AUTH STORAGE
   * ========================================================
   */

  const ID_TOKEN_KEY =
    "ssp_mis_id_token";

  const REFRESH_TOKEN_KEY =
    "ssp_mis_refresh_token";

  const TOKEN_EXPIRY_KEY =
    "ssp_mis_token_expiry";

  function getIdToken() {
    return localStorage.getItem(
      ID_TOKEN_KEY
    );
  }

  function getRefreshToken() {
    return localStorage.getItem(
      REFRESH_TOKEN_KEY
    );
  }

  function getTokenExpiry() {
    const value =
      localStorage.getItem(
        TOKEN_EXPIRY_KEY
      );

    return value
      ? Number(value)
      : 0;
  }

  function saveAuthentication(
    result
  ) {
    if (!result?.idToken) {
      return;
    }

    localStorage.setItem(
      ID_TOKEN_KEY,
      result.idToken
    );

    if (result.refreshToken) {
      localStorage.setItem(
        REFRESH_TOKEN_KEY,
        result.refreshToken
      );
    }

    /*
     * Firebase normally gives us expiresIn in seconds.
     *
     * Refresh five minutes early rather than waiting
     * for the token to expire during an API request.
     */
    const expiresIn =
      Number(result.expiresIn || 3600);

    const expiry =
      Date.now() +
      expiresIn * 1000 -
      5 * 60 * 1000;

    localStorage.setItem(
      TOKEN_EXPIRY_KEY,
      String(expiry)
    );
  }

  function clearAuthentication() {
    localStorage.removeItem(
      ID_TOKEN_KEY
    );

    localStorage.removeItem(
      REFRESH_TOKEN_KEY
    );

    localStorage.removeItem(
      TOKEN_EXPIRY_KEY
    );
  }

  /*
   * ========================================================
   * TOKEN REFRESH
   * ========================================================
   */

  let refreshPromise = null;

  async function refreshFirebaseToken() {
    const refreshToken =
      getRefreshToken();

    if (!refreshToken) {
      clearAuthentication();
      return null;
    }

    /*
     * Prevent several simultaneous API calls from
     * refreshing the same token at the same time.
     */
    if (refreshPromise) {
      return refreshPromise;
    }

    refreshPromise =
      (async () => {
        try {
          /*
           * Refreshing the token is handled by our backend
           * rather than exposing additional authentication
           * logic throughout the legacy frontend.
           */
          const response = await fetch(
            `${API_BASE}/refreshAuthToken`,
            {
              method: "POST",
              headers: {
                "Content-Type":
                  "application/json"
              },
              body: JSON.stringify({
                args: [
                  refreshToken
                ]
              })
            }
          );

          const data =
            await response.json();

          if (
            !response.ok ||
            !data?.success ||
            !data?.idToken
          ) {
            clearAuthentication();
            return null;
          }

          saveAuthentication(data);

          return data.idToken;

        } catch (error) {
          console.error(
            "Unable to refresh authentication:",
            error
          );

          clearAuthentication();

          return null;

        } finally {
          refreshPromise = null;
        }
      })();

    return refreshPromise;
  }

  async function getValidIdToken() {
    const token =
      getIdToken();

    if (!token) {
      return null;
    }

    const expiry =
      getTokenExpiry();

    /*
     * Token is still considered valid.
     */
    if (
      expiry &&
      Date.now() < expiry
    ) {
      return token;
    }

    /*
     * Token is near expiry.
     */
    return refreshFirebaseToken();
  }

  /*
   * ========================================================
   * API REQUEST
   * ========================================================
   */

  async function callApi(
    method,
    args
  ) {
    const headers = {
      "Content-Type":
        "application/json"
    };

    /*
     * authenticateUser itself cannot require an
     * existing token.
     */
    if (
      method !== "authenticateUser" &&
      method !== "refreshAuthToken"
    ) {
      const token =
        await getValidIdToken();

      if (token) {
        headers.Authorization =
          `Bearer ${token}`;
      }
    }

    const response =
      await fetch(
        `${API_BASE}/${encodeURIComponent(
          method
        )}`,
        {
          method: "POST",
          headers,
          credentials: "include",
          body: JSON.stringify({
            args
          })
        }
      );

    let data;

    try {
      data =
        await response.json();
    } catch {
      throw new Error(
        `Invalid API response (${response.status})`
      );
    }

    /*
     * If the backend rejects an authenticated request,
     * try refreshing the token once.
     */
    if (
      response.status === 401 &&
      method !== "authenticateUser" &&
      method !== "refreshAuthToken"
    ) {
      const refreshedToken =
        await refreshFirebaseToken();

      if (refreshedToken) {
        const retryResponse =
          await fetch(
            `${API_BASE}/${encodeURIComponent(
              method
            )}`,
            {
              method: "POST",
              headers: {
                "Content-Type":
                  "application/json",

                Authorization:
                  `Bearer ${refreshedToken}`
              },

              credentials:
                "include",

              body:
                JSON.stringify({
                  args
                })
            }
          );

        let retryData;

        try {
          retryData =
            await retryResponse.json();
        } catch {
          throw new Error(
            `Invalid API response (${retryResponse.status})`
          );
        }

        if (!retryResponse.ok) {
          throw new Error(
            retryData?.message ||
            `API request failed (${retryResponse.status})`
          );
        }

        return retryData;
      }
    }

    if (!response.ok) {
      throw new Error(
        data?.message ||
        `API request failed (${response.status})`
      );
    }

    return data;
  }

  /*
   * ========================================================
   * GOOGLE.SCRIPT.RUN COMPATIBILITY
   * ========================================================
   */

  function buildRunner(
    successHandler = null,
    failureHandler = null
  ) {
    return new Proxy(
      {},
      {
        get(
          _target,
          method
        ) {
          if (
            method ===
            "withSuccessHandler"
          ) {
            return handler =>
              buildRunner(
                handler,
                failureHandler
              );
          }

          if (
            method ===
            "withFailureHandler"
          ) {
            return handler =>
              buildRunner(
                successHandler,
                handler
              );
          }

          return async (...args) => {
            try {
              const data =
                await callApi(
                  method,
                  args
                );

              /*
               * Successful login:
               *
               * save Firebase authentication so all
               * subsequent API calls can send the
               * Bearer token.
               */
              if (
                method ===
                  "authenticateUser" &&
                data?.success
              ) {
                saveAuthentication(
                  data
                );
              }

              if (
                typeof successHandler ===
                "function"
              ) {
                successHandler(
                  data
                );
              }

              return data;

            } catch (error) {
              if (
                typeof failureHandler ===
                "function"
              ) {
                failureHandler(
                  error
                );
              } else {
                console.error(
                  `API error in ${method}:`,
                  error
                );
              }
            }
          };
        }
      }
    );
  }

  /*
   * ========================================================
   * EXPOSE AUTH HELPERS
   * ========================================================
   *
   * These will be useful when we migrate logout.
   */

  window.SSPMISAuth = {
    clear: clearAuthentication,

    hasToken() {
      return Boolean(
        getIdToken()
      );
    }
  };

  /*
   * ========================================================
   * INSTALL LEGACY API
   * ========================================================
   */

  window.google =
    window.google || {};

  window.google.script =
    window.google.script || {};

  window.google.script.run =
    buildRunner();
})();