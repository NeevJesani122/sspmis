import {
  getDb
} from "../config/firebase.js";


const announcementsCollection = () =>
  getDb().collection("announcements");


const broadcastSettingsDoc = () =>
  getDb()
    .collection("config")
    .doc("communityBroadcast");


function clean(value) {
  return String(
    value == null ? "" : value
  ).trim();
}


function isSuperAdmin(user) {
  return clean(
    user?.role
  ).toUpperCase() === "SUPER_ADMIN";
}


/*
 * =========================================================
 * GET BULLETIN DATA
 * =========================================================
 *
 * All authenticated roles may READ active announcements.
 *
 * SUPER_ADMIN receives all announcements so they can manage
 * inactive items as well.
 */
export async function getBulletinData(
  authenticatedUser
) {
  const snapshot =
    await announcementsCollection().get();

  let announcements =
    snapshot.docs.map(doc => ({
      announcementId: doc.id,
      ...doc.data()
    }));


  announcements.sort((a, b) => {
    const priorityA =
      Number(a.priority || 0);

    const priorityB =
      Number(b.priority || 0);

    if (priorityA !== priorityB) {
      return priorityA - priorityB;
    }

    return String(
      b.createdAt || ""
    ).localeCompare(
      String(a.createdAt || "")
    );
  });


  if (!isSuperAdmin(authenticatedUser)) {
    announcements =
      announcements.filter(item =>
        item.active === true
      );
  }


  const settingsSnapshot =
    await broadcastSettingsDoc().get();

  const settingsData =
    settingsSnapshot.exists
      ? settingsSnapshot.data()
      : {};


  return {
    success: true,

    announcements,

    settings: {
      tickerSpeed:
        Number(
          settingsData.tickerSpeed || 80
        )
    }
  };
}


/*
 * =========================================================
 * CREATE ANNOUNCEMENT
 * =========================================================
 */
export async function createAnnouncement(
  data,
  authenticatedUser
) {
  if (!isSuperAdmin(authenticatedUser)) {
    return {
      success: false,
      message:
        "Only Super Administrator accounts can create announcements."
    };
  }


  const text =
    clean(data?.text);

  if (!text) {
    return {
      success: false,
      message:
        "Announcement text is required."
    };
  }


  if (text.length > 750) {
    return {
      success: false,
      message:
        "Announcements cannot exceed 750 characters."
    };
  }


  const priority =
    Number.isFinite(
      Number(data?.priority)
    )
      ? Number(data.priority)
      : 1;


  const now =
    new Date().toISOString();


  const docRef =
    announcementsCollection().doc();


  await docRef.set({
    text,

    active:
      data?.active !== false,

    priority,

    createdBy:
      clean(
        authenticatedUser?.fullName ||
        authenticatedUser?.username ||
        "Super Administrator"
      ),

    createdAt: now,
    updatedAt: now
  });


  return {
    success: true,
    announcementId: docRef.id
  };
}


/*
 * =========================================================
 * UPDATE ANNOUNCEMENT
 * =========================================================
 */
export async function updateAnnouncement(
  announcementId,
  data,
  authenticatedUser
) {
  if (!isSuperAdmin(authenticatedUser)) {
    return {
      success: false,
      message:
        "Only Super Administrator accounts can update announcements."
    };
  }


  const cleanId =
    clean(announcementId);

  if (!cleanId) {
    return {
      success: false,
      message:
        "Announcement ID is required."
    };
  }


  const ref =
    announcementsCollection().doc(
      cleanId
    );

  const snapshot =
    await ref.get();


  if (!snapshot.exists) {
    return {
      success: false,
      message:
        "Announcement not found."
    };
  }


  const update = {
    updatedAt:
      new Date().toISOString()
  };


  if (
    Object.prototype.hasOwnProperty.call(
      data || {},
      "text"
    )
  ) {
    const text =
      clean(data.text);

    if (!text) {
      return {
        success: false,
        message:
          "Announcement text cannot be empty."
      };
    }

    if (text.length > 750) {
      return {
        success: false,
        message:
          "Announcements cannot exceed 750 characters."
      };
    }

    update.text =
      text;
  }


  if (
    Object.prototype.hasOwnProperty.call(
      data || {},
      "active"
    )
  ) {
    update.active =
      data.active === true;
  }


  if (
    Object.prototype.hasOwnProperty.call(
      data || {},
      "priority"
    )
  ) {
    update.priority =
      Number(data.priority || 1);
  }


  await ref.update(
    update
  );


  return {
    success: true
  };
}


/*
 * =========================================================
 * DELETE ANNOUNCEMENT
 * =========================================================
 */
export async function deleteAnnouncement(
  announcementId,
  authenticatedUser
) {
  if (!isSuperAdmin(authenticatedUser)) {
    return {
      success: false,
      message:
        "Only Super Administrator accounts can delete announcements."
    };
  }


  const cleanId =
    clean(announcementId);

  if (!cleanId) {
    return {
      success: false,
      message:
        "Announcement ID is required."
    };
  }


  const ref =
    announcementsCollection().doc(
      cleanId
    );

  const snapshot =
    await ref.get();


  if (!snapshot.exists) {
    return {
      success: false,
      message:
        "Announcement not found."
    };
  }


  await ref.delete();


  return {
    success: true
  };
}


/*
 * =========================================================
 * UPDATE TICKER SETTINGS
 * =========================================================
 */
export async function updateBulletinSettings(
  data,
  authenticatedUser
) {
  if (!isSuperAdmin(authenticatedUser)) {
    return {
      success: false,
      message:
        "Only Super Administrator accounts can change bulletin settings."
    };
  }


  let tickerSpeed =
    Number(
      data?.tickerSpeed
    );


  if (
    !Number.isFinite(tickerSpeed)
  ) {
    tickerSpeed =
      80;
  }


  tickerSpeed =
    Math.max(
      20,
      Math.min(
        200,
        tickerSpeed
      )
    );


  await broadcastSettingsDoc().set(
    {
      tickerSpeed,
      updatedAt:
        new Date().toISOString()
    },
    {
      merge: true
    }
  );


  return {
    success: true,
    settings: {
      tickerSpeed
    }
  };
}
