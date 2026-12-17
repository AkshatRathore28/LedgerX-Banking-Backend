
const express = require("express");
const multer = require("multer");

const authMiddleware = require("../middlewares/auth.middleware.js");
const userController = require("../controllers/user.controller.js");

const userRouters = express.Router();

const userAuth = authMiddleware.authMiddleware;


// =====================================================
// MULTER CONFIGURATION - PROFILE IMAGE UPLOAD
// =====================================================

const storage = multer.memoryStorage();

const upload = multer({
    storage,

    limits: {
        fileSize: 5 * 1024 * 1024
    },

    fileFilter: (req, file, callback) => {
        if (!file.mimetype || !file.mimetype.startsWith("image/")) {
            return callback(
                new Error("Only image files are allowed.")
            );
        }

        callback(null, true);
    }
});


// =====================================================
// MULTER ERROR HANDLING
// =====================================================

const handleProfileUpload = (req, res, next) => {
    upload.single("image")(req, res, (error) => {
        if (error instanceof multer.MulterError) {
            if (error.code === "LIMIT_FILE_SIZE") {
                return res.status(400).json({
                    message: "Image size must not exceed 5 MB."
                });
            }

            return res.status(400).json({
                message: error.message
            });
        }

        if (error) {
            return res.status(400).json({
                message: error.message
            });
        }

        next();
    });
};


// =====================================================
// USER: PROFILE MANAGEMENT
// =====================================================

// Fetch logged-in user information
userRouters.get(
    "/user-info",
    userAuth,
    userController.userInfoController
);

// Update personal information
userRouters.patch(
    "/update-user-info",
    userAuth,
    userController.updateUserInfoController
);

// Delete logged-in user's profile
userRouters.delete(
    "/me",
    userAuth,
    userController.deleteUserController
);


// =====================================================
// USER: PROFILE IMAGE MANAGEMENT
// =====================================================

// Upload profile image
userRouters.post(
    "/upload-profile-image",
    userAuth,
    handleProfileUpload,
    userController.uploadUserProfileImageController
);

// Fetch profile image
userRouters.get(
    "/fetch-profile-image",
    userAuth,
    userController.fetchUserProfileImageController
);

// Delete Profile Image
userRouters.delete(
    "/delete-profile-image",
    userController.deleteUserProfileImageController
)


// =====================================================
// USER: SETTINGS MANAGEMENT
// =====================================================

// Update notification, privacy and language settings
userRouters.patch(
    "/update-settings",
    userAuth,
    userController.updateUserSettingsController
);


// =====================================================
// USER: CONTACT CHANGE REQUESTS
// =====================================================

// Submit email or mobile change request
userRouters.post(
    "/contact-change-request",
    userAuth,
    userController.changeUserContactController
);

// Fetch user's contact change requests
userRouters.get(
    "/contact-change-requests",
    userAuth,
    userController.getMyContactChangeRequestsController
);

// Resend contact change verification
userRouters.post(
    "/contact-change-requests/:requestId/resend-verification",
    userAuth,
    userController.resendContactChangeVerificationController
);


// =====================================================
// USER: CONTACT CHANGE VERIFICATION
// =====================================================

// Verify approved new email
// Public route: user opens verification link from email
userRouters.get(
    "/verify-contact-change",
    userController.verifyEmailChangeController
);


module.exports = userRouters;
