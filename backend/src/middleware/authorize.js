/**
 * MIS role authorization helpers.
 *
 * Authentication happens first in authenticate.js.
 * By the time these functions run, req.user should contain
 * the trusted Firestore MIS profile.
 */

export const ROLES = Object.freeze({
  SUPER_ADMIN: "SUPER_ADMIN",
  ADMIN: "ADMIN",
  REVIEWER: "REVIEWER",
  USER: "USER",
  DISPLAY_TV: "DISPLAY_TV"
});


/**
 * Normalise role values before comparing them.
 */
export function normalizeRole(role) {
  return String(role || "")
    .trim()
    .toUpperCase();
}


/**
 * Check whether the authenticated user has one of the
 * supplied roles.
 *
 * Example:
 *
 * hasRole(req.user, ROLES.ADMIN, ROLES.SUPER_ADMIN)
 */
export function hasRole(user, ...allowedRoles) {
  const role =
    normalizeRole(user?.role);

  const normalizedAllowedRoles =
    allowedRoles.map(
      normalizeRole
    );

  return normalizedAllowedRoles.includes(
    role
  );
}


/**
 * Express middleware requiring one of the supplied roles.
 *
 * Example:
 *
 * requireRole(
 *   ROLES.ADMIN,
 *   ROLES.SUPER_ADMIN
 * )
 */
export function requireRole(
  ...allowedRoles
) {
  const normalizedAllowedRoles =
    allowedRoles.map(
      normalizeRole
    );

  return (req, res, next) => {
    /*
     * authenticateFirebaseToken should always run before
     * this middleware.
     */
    if (!req.user) {
      return res
        .status(401)
        .json({
          success: false,
          message:
            "Authentication required."
        });
    }

    const role =
      normalizeRole(
        req.user.role
      );

    if (
      !normalizedAllowedRoles.includes(
        role
      )
    ) {
      return res
        .status(403)
        .json({
          success: false,
          message:
            "You do not have permission to perform this action."
        });
    }

    return next();
  };
}


/**
 * Super Administrator
 *
 * Used for the most sensitive administrative operations,
 * including user administration and permanent task deletion.
 */
export function requireSuperAdmin(
  req,
  res,
  next
) {
  return requireRole(
    ROLES.SUPER_ADMIN
  )(
    req,
    res,
    next
  );
}


/**
 * Administrator-level access.
 *
 * SUPER_ADMIN is also considered an administrator.
 */
export function requireAdmin(
  req,
  res,
  next
) {
  return requireRole(
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN
  )(
    req,
    res,
    next
  );
}


/**
 * Roles permitted to use the normal MIS application.
 *
 * DISPLAY_TV is deliberately excluded.
 */
export function requireMISAccess(
  req,
  res,
  next
) {
  return requireRole(
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.REVIEWER,
    ROLES.USER
  )(
    req,
    res,
    next
  );
}


/**
 * Check whether a user is an administrator without using
 * Express middleware.
 *
 * Useful inside task-specific authorization rules.
 */
export function isAdmin(user) {
  return hasRole(
    user,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN
  );
}


/**
 * Check whether a user is a Super Administrator.
 */
export function isSuperAdmin(user) {
  return hasRole(
    user,
    ROLES.SUPER_ADMIN
  );
}


/**
 * Check whether a user is a reviewer.
 */
export function isReviewer(user) {
  return hasRole(
    user,
    ROLES.REVIEWER
  );
}


/**
 * Check whether this is the dedicated TV account.
 */
export function isDisplayTV(user) {
  return hasRole(
    user,
    ROLES.DISPLAY_TV
  );
}