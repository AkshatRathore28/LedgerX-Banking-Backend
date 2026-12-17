
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const userModel = require("../models/user.model.js");
const accountModel = require("../models/account.model.js");
const refreshTokenModel = require("../models/refreshToken.model.js");
const profileImageModel = require("../models/profileImage.model.js");
const contactChangeRequestModel = require("../models/contactChangeRequest.model.js");
const { sendContactChangeVerificationEmail } = require("../services/email.service.js");


const { uploadFile } = require("../services/imageStorage.service.js");
const { deleteFile } = require("../services/imageStorage.service.js");


// =====================================================
// COMMON HELPERS
// =====================================================

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const MOBILE_REGEX = /^[6-9]\d{9}$/;

const asyncHandler = (controller) => {
    return async (req, res) => {
        try {
            await controller(req, res);
        } catch (error) {
            console.error("User Controller Error:", error);

            if (error.code === 11000) {
                return res.status(409).json({
                    message: "This information already exists."
                });
            }

            if (error.name === "ValidationError") {
                return res.status(400).json({
                    message: error.message
                });
            }

            if (error.name === "CastError") {
                return res.status(400).json({
                    message: "Invalid ID or input value."
                });
            }

            return res.status(500).json({
                message: "Internal server error.",
                error: process.env.NODE_ENV === "development"
                    ? error.message
                    : undefined
            });
        }
    };
};


// =====================================================
// 1. FETCH LOGGED-IN USER INFORMATION
// GET /api/users/user-info
// =====================================================

const userInfoController = asyncHandler(async (req, res) => {
    const userId = req.user?._id;

    if (!userId) {
        return res.status(401).json({
            message: "User authentication required."
        });
    }

    const user = await userModel.findById(userId).select(
        "_id name email mobile isEmailVerified dateOfBirth address settings createdAt +systemUser"
    );

    if (!user) {
        return res.status(404).json({
            message: "User not found."
        });
    }

    const profileImage = await profileImageModel.findOne({
        user: userId
    }).select("uri");

    return res.status(200).json({
        message: "User information fetched successfully.",
        user: {
            ...user.toObject(),
            profileImage: profileImage?.uri || null
        }
    });
});


// =====================================================
// 2. UPDATE PERSONAL INFORMATION
// PATCH /api/users/update-user-info
// =====================================================

const updateUserInfoController = asyncHandler(async (req, res) => {
    const userId = req.user?._id;
    const { name, dateOfBirth, address } = req.body;

    if (!userId) {
        return res.status(401).json({
            message: "User authentication required."
        });
    }

    const updateFields = {};

    if (name !== undefined) {
        if (typeof name !== "string" || name.trim().length < 2) {
            return res.status(400).json({
                message: "Name must contain at least 2 characters."
            });
        }

        updateFields.name = name.trim();
    }

    if (dateOfBirth !== undefined) {
        if (dateOfBirth === null || dateOfBirth === "") {
            updateFields.dateOfBirth = null;
        } else {
            const parsedDate = new Date(dateOfBirth);

            if (Number.isNaN(parsedDate.getTime())) {
                return res.status(400).json({
                    message: "Invalid date of birth."
                });
            }

            if (parsedDate > new Date()) {
                return res.status(400).json({
                    message: "Date of birth cannot be in the future."
                });
            }

            updateFields.dateOfBirth = parsedDate;
        }
    }

    if (address !== undefined) {
        if (typeof address !== "string" || address.length > 300) {
            return res.status(400).json({
                message: "Address must be a valid string of maximum 300 characters."
            });
        }

        updateFields.address = address.trim();
    }

    if (Object.keys(updateFields).length === 0) {
        return res.status(400).json({
            message: "At least one valid field is required."
        });
    }

    const user = await userModel.findByIdAndUpdate(
        userId,
        { $set: updateFields },
        {
            new: true,
            runValidators: true
        }
    ).select(
        "_id name email mobile isEmailVerified dateOfBirth address settings"
    );

    if (!user) {
        return res.status(404).json({
            message: "User not found."
        });
    }

    return res.status(200).json({
        message: "Personal information updated successfully.",
        user
    });
});


// =====================================================
// 3. UPDATE USER SETTINGS
// PATCH /api/users/update-settings
// =====================================================

const updateUserSettingsController = asyncHandler(async (req, res) => {
    const userId = req.user?._id;
    const { notifications, privacy, language } = req.body;

    if (!userId) {
        return res.status(401).json({
            message: "User authentication required."
        });
    }

    const allowedNotificationFields = [
        "email",
        "sms",
        "transactions",
        "promotional"
    ];

    const allowedPrivacyFields = [
        "loginAlerts",
        "trustedDevice",
        "profileVisibility"
    ];

    const updateFields = {};

    if (notifications !== undefined) {
        if (
            !notifications ||
            typeof notifications !== "object" ||
            Array.isArray(notifications)
        ) {
            return res.status(400).json({
                message: "Invalid notification settings."
            });
        }

        for (const [key, value] of Object.entries(notifications)) {
            if (!allowedNotificationFields.includes(key)) {
                return res.status(400).json({
                    message: `Invalid notification setting: ${key}`
                });
            }

            if (typeof value !== "boolean") {
                return res.status(400).json({
                    message: `${key} must be a boolean value.`
                });
            }

            updateFields[`settings.notifications.${key}`] = value;
        }
    }

    if (privacy !== undefined) {
        if (
            !privacy ||
            typeof privacy !== "object" ||
            Array.isArray(privacy)
        ) {
            return res.status(400).json({
                message: "Invalid privacy settings."
            });
        }

        for (const [key, value] of Object.entries(privacy)) {
            if (!allowedPrivacyFields.includes(key)) {
                return res.status(400).json({
                    message: `Invalid privacy setting: ${key}`
                });
            }

            if (typeof value !== "boolean") {
                return res.status(400).json({
                    message: `${key} must be a boolean value.`
                });
            }

            updateFields[`settings.privacy.${key}`] = value;
        }
    }

    if (language !== undefined) {
        if (!["en", "hi", "mr"].includes(language)) {
            return res.status(400).json({
                message: "Supported languages are en, hi and mr."
            });
        }

        updateFields["settings.language"] = language;
    }

    if (Object.keys(updateFields).length === 0) {
        return res.status(400).json({
            message: "No valid settings provided."
        });
    }

    const user = await userModel.findByIdAndUpdate(
        userId,
        { $set: updateFields },
        {
            new: true,
            runValidators: true
        }
    ).select("settings");

    if (!user) {
        return res.status(404).json({
            message: "User not found."
        });
    }

    return res.status(200).json({
        message: "Settings updated successfully.",
        settings: user.settings
    });
});


// =====================================================
// 4. CREATE EMAIL / MOBILE CHANGE REQUEST
// POST /api/users/contact-change-request
// =====================================================

const changeUserContactController = asyncHandler(async (req, res) => {
    const userId = req.user?._id;
    const { requestType, newValue, password } = req.body;

    if (!userId) {
        return res.status(401).json({
            message: "User authentication required."
        });
    }

    if (!requestType || !newValue || !password) {
        return res.status(400).json({
            message: "Request type, new value and current password are required."
        });
    }

    if (!["EMAIL", "MOBILE"].includes(requestType)) {
        return res.status(400).json({
            message: "Request type must be EMAIL or MOBILE."
        });
    }

    let normalizedValue = String(newValue).trim();

    if (requestType === "EMAIL") {
        normalizedValue = normalizedValue.toLowerCase();

        if (!EMAIL_REGEX.test(normalizedValue)) {
            return res.status(400).json({
                message: "Please enter a valid email address."
            });
        }
    }

    if (requestType === "MOBILE") {
        normalizedValue = normalizedValue.replace(/^\+91/, "").replace(/\s/g, "");

        if (!MOBILE_REGEX.test(normalizedValue)) {
            return res.status(400).json({
                message: "Please enter a valid 10-digit Indian mobile number."
            });
        }
    }

    const user = await userModel.findById(userId).select(
        "+password email mobile name"
    );

    if (!user) {
        return res.status(404).json({
            message: "User not found."
        });
    }

    const passwordMatches = await bcrypt.compare(
        password,
        user.password
    );

    if (!passwordMatches) {
        return res.status(401).json({
            message: "Current password is incorrect."
        });
    }

    const oldValue = requestType === "EMAIL"
        ? user.email
        : user.mobile;

    if (normalizedValue === oldValue) {
        return res.status(400).json({
            message: "New contact information is the same as your current information."
        });
    }

    const existingUser = await userModel.findOne({
        [requestType === "EMAIL" ? "email" : "mobile"]: normalizedValue,
        _id: { $ne: userId }
    });

    if (existingUser) {
        return res.status(409).json({
            message: `This ${requestType.toLowerCase()} is already registered.`
        });
    }

    const pendingRequest = await contactChangeRequestModel.findOne({
        requestType,
        status: "PENDING",
        user: userId
    });

    if (pendingRequest) {
        return res.status(409).json({
            message: `You already have a pending ${requestType.toLowerCase()} change request.`
        });
    }

    const valueAlreadyRequested = await contactChangeRequestModel.findOne({
        requestType,
        newValue: normalizedValue,
        status: { $in: ["PENDING", "APPROVED"] }
    });

    if (valueAlreadyRequested) {
        return res.status(409).json({
            message: "This contact information is already part of another active request."
        });
    }

    const request = await contactChangeRequestModel.create({
        user: userId,
        requestType,
        oldValue,
        newValue: normalizedValue,
        status: "PENDING"
    });

    return res.status(201).json({
        message: "Contact change request submitted successfully. Waiting for admin approval.",
        request: {
            id: request._id,
            requestType: request.requestType,
            oldValue: request.oldValue,
            newValue: request.newValue,
            status: request.status,
            createdAt: request.createdAt
        }
    });
});


// =====================================================
// FETCH EMAIL / MOBILE CHANGE REQUEST
// GET /api/users/contact-change-requests
// =====================================================
const getMyContactChangeRequestsController = asyncHandler(async (req, res) => {
    try {
        const userId = req.user?._id;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "User authentication required.",
            });
        }

        const requests = await contactChangeRequestModel
            .find({ user: userId })
            .select(
                "requestType oldValue newValue status reviewedAt adminRemark verifiedAt createdAt updatedAt"
            )
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            message: "Contact change requests fetched successfully.",
            totalRequests: requests.length,
            requests,
        });

    } catch (error) {
        console.error("Get Contact Change Requests Error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch contact change requests.",
            error: error.message,
        });
    }
});



// =====================================================
// 5. VERIFY APPROVED NEW EMAIL
// GET /api/users/verify-contact-change?token=...
// =====================================================

const verifyEmailChangeController = asyncHandler(async (req, res) => {
    const { token } = req.query;

    if (!token) {
        return res.status(400).json({
            message: "Verification token is required."
        });
    }

    const tokenHash = crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");

    const request = await contactChangeRequestModel.findOne({
        requestType: "EMAIL",
        status: "APPROVED",
        verificationTokenHash: tokenHash,
        verificationExpiresAt: { $gt: new Date() }
    }).select("+verificationTokenHash");

    if (!request) {
        return res.status(400).json({
            message: "Invalid, expired or already used verification token."
        });
    }

    const user = await userModel.findById(request.user);

    if (!user) {
        return res.status(404).json({
            message: "User not found."
        });
    }

    const emailAlreadyUsed = await userModel.findOne({
        email: request.newValue,
        _id: { $ne: user._id }
    });

    if (emailAlreadyUsed) {
        return res.status(409).json({
            message: "This email address is already registered."
        });
    }

    user.email = request.newValue;
    user.isEmailVerified = true;

    await user.save({ validateModifiedOnly: true });

    request.status = "COMPLETED";
    request.verifiedAt = new Date();
    request.verificationTokenHash = null;
    request.verificationExpiresAt = null;

    await request.save();

    return res.status(200).json({
        message: "Your new email address has been verified and updated successfully.",
        email: user.email,
        isEmailVerified: user.isEmailVerified
    });
});


// =====================================================
// 6. RESEND VERIFY APPROVED NEW EMAIL
// GET /api/users/verify-contact-change?token=...
// =====================================================

async function resendContactChangeVerificationController(req, res) {
    try {
        const userId = req.user?._id;
        const { requestId } = req.params;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "User authentication required."
            });
        }

        if (!requestId) {
            return res.status(400).json({
                success: false,
                message: "Request ID is required."
            });
        }

        // Find this user's approved email change request
        const request = await contactChangeRequestModel.findOne({
            _id: requestId,
            user: userId,
            requestType: "EMAIL",
            status: "APPROVED"
        });

        if (!request) {
            return res.status(404).json({
                success: false,
                message: "Approved email change request not found."
            });
        }

        const user = await userModel.findById(userId).select("name email");

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found."
            });
        }

        if (!process.env.FRONTEND_URL) {
            return res.status(500).json({
                success: false,
                message: "Frontend URL is not configured."
            });
        }

        // Generate a fresh verification token
        const verificationToken = crypto.randomBytes(32).toString("hex");

        const verificationTokenHash = crypto
            .createHash("sha256")
            .update(verificationToken)
            .digest("hex");

        const verificationExpiresAt = new Date(
            Date.now() + 15 * 60 * 1000
        );

        // Replace old token with new token
        request.verificationTokenHash = verificationTokenHash;
        request.verificationExpiresAt = verificationExpiresAt;

        await request.save({ validateModifiedOnly: true });

        const frontendUrl = process.env.FRONTEND_URL.replace(/\/+$/, "");

        const verificationUrl =
            `${frontendUrl}/profile/verify-contact-change?token=${verificationToken}`;

        try {
            await sendContactChangeVerificationEmail(
                request.newValue,
                user.name,
                verificationUrl
            );
        } catch (emailError) {
            // Invalidate the newly generated token if email sending fails
            await contactChangeRequestModel.updateOne(
                {
                    _id: request._id,
                    verificationTokenHash
                },
                {
                    $unset: {
                        verificationTokenHash: 1,
                        verificationExpiresAt: 1
                    }
                }
            );

            throw emailError;
        }

        return res.status(200).json({
            success: true,
            message: "A new email verification link has been sent.",
            expiresIn: "15 minutes"
        });

    } catch (error) {
        console.error("Resend Contact Verification Error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to resend verification email."
        });
    }
}






// =====================================================
// 8. DELETE USER ACCOUNT
// DELETE /api/users/me
// =====================================================

const deleteUserController = asyncHandler(async (req, res) => {
    const userId = req.user?._id;

    if (!userId) {
        return res.status(401).json({
            message: "User authentication required."
        });
    }

    const user = await userModel.findById(userId);

    if (!user) {
        return res.status(404).json({
            message: "User not found."
        });
    }

    const userAccounts = await accountModel.find({
        user: userId
    }).select("_id balance status");

    // Banking records must not be deleted just because the balance is zero.
    // Account closure should be a separate, audited workflow.
    if (userAccounts.length > 0) {
        return res.status(409).json({
            message: "Please close all your bank accounts through the account closure process before deleting your profile.",
            accountCount: userAccounts.length
        });
    }

    await refreshTokenModel.deleteMany({
        user: userId
    });

    await contactChangeRequestModel.deleteMany({
        user: userId
    });

    await profileImageModel.deleteOne({
        user: userId
    });

    await userModel.findByIdAndDelete(userId);

    res.clearCookie("token");
    res.clearCookie("refreshToken");

    return res.status(200).json({
        message: "User profile deleted successfully."
    });
});


// =====================================================
// UPLOAD PROFILE IMAGE
// POST /api/users/upload-profile-image
// =====================================================

const uploadUserProfileImageController = asyncHandler(async (req, res) => {
    const userId = req.user?._id;
    const image = req.file;

    if (!userId) {
        return res.status(401).json({
            message: "User authentication required."
        });
    }

    if (!image) {
        return res.status(400).json({
            message: "Please select a profile image."
        });
    }

    if (!image.mimetype?.startsWith("image/")) {
        return res.status(400).json({
            message: "Only image files are allowed."
        });
    }

    if (image.size > 5 * 1024 * 1024) {
        return res.status(400).json({
            message: "Image size must not exceed 5 MB."
        });
    }

    const result = await uploadFile(
        image.buffer.toString("base64")
    );

    if (!result?.url || !result?.fileId) {
        return res.status(502).json({
            message: "Image upload failed."
        });
    }

    const profileImage = await profileImageModel.findOneAndUpdate(
        { user: userId },
        {
            $set: {
                uri: result.url,
                fileId: result.fileId,
                user: userId
            }
        },
        {
            new: true,
            upsert: true,
            runValidators: true,
            setDefaultsOnInsert: true
        }
    );

    return res.status(200).json({
        message: "Profile image uploaded successfully.",
        profileImage: {
            id: profileImage._id,
            uri: profileImage.uri,
            user: {
                _id: userId,
                name: req.user.name
            }
        }
    });
});



// =====================================================
// DELETE PROFILE IMAGE
// DELETE /api/users/delete-profile-image
// =====================================================

const deleteUserProfileImageController = asyncHandler(async (req, res) => {
    const userId = req.user?._id;

    if (!userId) {
        return res.status(401).json({
            message: "User authentication required."
        });
    }

    const profileImage = await profileImageModel.findOne({
        user: userId
    });

    if (!profileImage) {
        return res.status(404).json({
            message: "Profile image not found."
        });
    }

    if (!profileImage.fileId) {
        return res.status(400).json({
            message: "Profile image cannot be deleted because its ImageKit file ID is missing. Please upload the image again."
        });
    }

    // Delete image from ImageKit
    await deleteFile(profileImage.fileId);

    // Delete image record from MongoDB
    await profileImageModel.deleteOne({
        _id: profileImage._id,
        user: userId
    });

    return res.status(200).json({
        message: "Profile image deleted successfully."
    });
});



// =====================================================
// 12. FETCH PROFILE IMAGE
// GET /api/users/fetch-profile-image
// =====================================================

const fetchUserProfileImageController = asyncHandler(async (req, res) => {
    const userId = req.user?._id;

    if (!userId) {
        return res.status(401).json({
            message: "User authentication required."
        });
    }

    const profileImage = await profileImageModel.findOne({
        user: userId
    }).select("uri user");

    if (!profileImage) {
        return res.status(200).json({
            message: "No profile image uploaded.",
            profileImage: null
        });
    }

    return res.status(200).json({
        message: "Profile image fetched successfully.",
        profileImage
    });
});


// =====================================================
// EXPORT ALL CONTROLLERS
// =====================================================

module.exports = {
    userInfoController,
    updateUserInfoController,
    updateUserSettingsController,

    changeUserContactController,
    getMyContactChangeRequestsController,
    verifyEmailChangeController,
    resendContactChangeVerificationController,

    deleteUserController,

    uploadUserProfileImageController,
    deleteUserProfileImageController,
    fetchUserProfileImageController
};
