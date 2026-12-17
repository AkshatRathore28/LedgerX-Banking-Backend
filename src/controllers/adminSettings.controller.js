
const userModel = require("../models/user.model.js");
const profileImageModel = require("../models/profileImage.model.js");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const {
     sendAdminContactChangeOTP
} = require("../services/email.service.js");

// ==========================================
// COMMON ASYNC HANDLER
// ==========================================

const asyncHandler = (controller) => {
     return async (req, res) => {
          try {
               await controller(req, res);
          } catch (error) {
               console.error("Admin Settings Controller Error:", error);

               if (error.code === 11000) {
                    return res.status(409).json({
                         success: false,
                         message: "This information already exists."
                    });
               }

               if (error.name === "ValidationError") {
                    return res.status(400).json({
                         success: false,
                         message: error.message
                    });
               }

               return res.status(500).json({
                    success: false,
                    message: "Internal server error.",
                    error: process.env.NODE_ENV === "development"
                         ? error.message
                         : undefined
               });
          }
     };
};


// ==========================================
// GET ADMIN PROFILE
// GET /api/admin/settings/profile
// ==========================================

const getAdminProfileController = asyncHandler(async (req, res) => {
     const adminId = req.user?._id;

     if (!adminId) {
          return res.status(401).json({
               success: false,
               message: "Admin authentication required."
          });
     }

     // Only system users can access this profile.
     const admin = await userModel.findOne({
          _id: adminId,
          systemUser: true
     }).select(
          "_id name email mobile isEmailVerified dateOfBirth address createdAt updatedAt +systemUser"
     );

     if (!admin) {
          return res.status(404).json({
               success: false,
               message: "Admin profile not found."
          });
     }

     const profileImage = await profileImageModel.findOne({
          user: adminId
     }).select("uri");

     return res.status(200).json({
          success: true,
          message: "Admin profile fetched successfully.",
          profile: {
               _id: admin._id,
               name: admin.name,
               email: admin.email,
               mobile: admin.mobile,
               isEmailVerified: admin.isEmailVerified,
               dateOfBirth: admin.dateOfBirth || null,
               address: admin.address || "",
               profileImage: profileImage?.uri || null,
               createdAt: admin.createdAt,
               updatedAt: admin.updatedAt
          }
     });
});


// ==========================================
// UPDATE ADMIN PROFILE
// PATCH /api/admin/settings/profile
// ==========================================

const updateAdminProfileController = asyncHandler(async (req, res) => {
     const adminId = req.user?._id;
     const { name, dateOfBirth, address } = req.body;

     if (!adminId) {
          return res.status(401).json({
               success: false,
               message: "Admin authentication required."
          });
     }

     const updateFields = {};

     // Validate name
     if (name !== undefined) {
          if (
               typeof name !== "string" ||
               name.trim().length < 2 ||
               name.trim().length > 100
          ) {
               return res.status(400).json({
                    success: false,
                    message: "Name must contain 2 to 100 characters."
               });
          }

          updateFields.name = name.trim();
     }

     // Validate date of birth
     if (dateOfBirth !== undefined) {
          if (dateOfBirth === null || dateOfBirth === "") {
               updateFields.dateOfBirth = null;
          } else {
               const parsedDate = new Date(dateOfBirth);

               if (Number.isNaN(parsedDate.getTime())) {
                    return res.status(400).json({
                         success: false,
                         message: "Invalid date of birth."
                    });
               }

               if (parsedDate > new Date()) {
                    return res.status(400).json({
                         success: false,
                         message: "Date of birth cannot be in the future."
                    });
               }

               updateFields.dateOfBirth = parsedDate;
          }
     }

     // Validate address
     if (address !== undefined) {
          if (
               typeof address !== "string" ||
               address.trim().length > 300
          ) {
               return res.status(400).json({
                    success: false,
                    message: "Address must not exceed 300 characters."
               });
          }

          updateFields.address = address.trim();
     }

     if (Object.keys(updateFields).length === 0) {
          return res.status(400).json({
               success: false,
               message: "At least one profile field is required."
          });
     }

     const updatedAdmin = await userModel.findOneAndUpdate(
          {
               _id: adminId,
               systemUser: true
          },
          {
               $set: updateFields
          },
          {
               new: true,
               runValidators: true
          }
     ).select(
          "_id name email mobile isEmailVerified dateOfBirth address createdAt updatedAt +systemUser"
     );

     if (!updatedAdmin) {
          return res.status(404).json({
               success: false,
               message: "Admin profile not found."
          });
     }

     const profileImage = await profileImageModel.findOne({
          user: adminId
     }).select("uri");

     return res.status(200).json({
          success: true,
          message: "Admin profile updated successfully.",
          profile: {
               _id: updatedAdmin._id,
               name: updatedAdmin.name,
               email: updatedAdmin.email,
               mobile: updatedAdmin.mobile,
               isEmailVerified: updatedAdmin.isEmailVerified,
               dateOfBirth: updatedAdmin.dateOfBirth || null,
               address: updatedAdmin.address || "",
               profileImage: profileImage?.uri || null,
               createdAt: updatedAdmin.createdAt,
               updatedAt: updatedAdmin.updatedAt
          }
     });
});



// =====================================================
// ADMIN EMAIL CHANGE - REQUEST OTP
// POST /api/admin/settings/contact/email/request
// =====================================================

const requestAdminEmailChangeOTPController = asyncHandler(async (req, res) => {

     const adminId = req.user?._id;
     const { newEmail, password } = req.body;

     if (!adminId) {
          return res.status(401).json({
               success: false,
               message: "Admin authentication required."
          });
     }

     if (!newEmail || !password) {
          return res.status(400).json({
               success: false,
               message: "New email and current password are required."
          });
     }

     const normalizedEmail = newEmail.trim().toLowerCase();

     // Validate email format
     const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

     if (!emailRegex.test(normalizedEmail)) {
          return res.status(400).json({
               success: false,
               message: "Please enter a valid email address."
          });
     }

     // Fetch admin and hidden OTP fields
     const admin = await userModel.findOne({
          _id: adminId,
          systemUser: true
     }).select(
          "+password +adminPendingEmail +adminEmailChangeOTPHash +adminEmailChangeOTPExpiresAt +adminEmailChangeOTPAttempts +adminEmailChangeOTPLastSentAt"
     );

     if (!admin) {
          return res.status(404).json({
               success: false,
               message: "Admin account not found."
          });
     }

     // Verify current password
     const isPasswordCorrect = await bcrypt.compare(
          password,
          admin.password
     );

     if (!isPasswordCorrect) {
          return res.status(401).json({
               success: false,
               message: "Current password is incorrect."
          });
     }

     // Prevent requesting the existing email
     if (normalizedEmail === admin.email) {
          return res.status(400).json({
               success: false,
               message: "New email must be different from current email."
          });
     }

     // Check email uniqueness
     const existingUser = await userModel.findOne({
          email: normalizedEmail
     });

     if (existingUser) {
          return res.status(409).json({
               success: false,
               message: "This email is already registered."
          });
     }

     // Prevent repeated OTP requests within 5 minutes
     if (admin.adminEmailChangeOTPLastSentAt) {

          const elapsedTime =
               Date.now() - new Date(
                    admin.adminEmailChangeOTPLastSentAt
               ).getTime();

          const cooldown = 5 * 60 * 1000;

          if (elapsedTime < cooldown) {
               const remainingSeconds = Math.ceil(
                    (cooldown - elapsedTime) / 1000
               );

               return res.status(429).json({
                    success: false,
                    message: "Please wait before requesting another OTP.",
                    remainingSeconds
               });
          }
     }

     // Generate 6-digit OTP
     const otp = crypto.randomInt(100000, 1000000).toString();

     // Hash OTP using a server-side secret
     const otpHash = crypto
          .createHmac(
               "sha256",
               process.env.OTP_HASH_SECRET || process.env.JWT_SECRET
          )
          .update(otp)
          .digest("hex");

     // Save pending email and OTP details
     admin.adminPendingEmail = normalizedEmail;
     admin.adminEmailChangeOTPHash = otpHash;
     admin.adminEmailChangeOTPExpiresAt =
          new Date(Date.now() + 5 * 60 * 1000);

     admin.adminEmailChangeOTPAttempts = 0;
     admin.adminEmailChangeOTPLastSentAt = new Date();

     await admin.save();

     // Send OTP to new email
     await sendAdminContactChangeOTP(
          normalizedEmail,
          admin.name,
          otp
     );

     return res.status(200).json({
          success: true,
          message: "Email verification OTP sent successfully.",
          pendingEmail: normalizedEmail,
          expiresIn: 300
     });

});



// ==========================================
// ADMIN EMAIL CHANGE - VERIFY OTP
// POST /api/admin/settings/contact/email/verify
// ==========================================

const verifyAdminEmailChangeOTPController = asyncHandler(async (req, res) => {
     const adminId = req.user?._id;
     const { otp } = req.body;

     if (!adminId) {
          return res.status(401).json({
               success: false,
               message: "Admin authentication required."
          });
     }

     // Validate OTP format
     if (
          typeof otp !== "string" ||
          !/^\d{6}$/.test(otp)
     ) {
          return res.status(400).json({
               success: false,
               message: "Please enter a valid 6-digit OTP."
          });
     }

     // Fetch admin and OTP fields
     const admin = await userModel.findOne({
          _id: adminId,
          systemUser: true
     }).select(
          "+adminPendingEmail " +
          "+adminEmailChangeOTPHash " +
          "+adminEmailChangeOTPExpiresAt " +
          "+adminEmailChangeOTPAttempts"
     );

     if (!admin) {
          return res.status(404).json({
               success: false,
               message: "Admin account not found."
          });
     }

     // Check whether an email change request exists
     if (
          !admin.adminPendingEmail ||
          !admin.adminEmailChangeOTPHash ||
          !admin.adminEmailChangeOTPExpiresAt
     ) {
          return res.status(400).json({
               success: false,
               message: "No pending email verification request found. Please request a new OTP."
          });
     }

     // Maximum 5 incorrect attempts
     if (admin.adminEmailChangeOTPAttempts >= 5) {
          await userModel.updateOne(
               { _id: adminId, systemUser: true },
               {
                    $set: {
                         adminPendingEmail: null,
                         adminEmailChangeOTPHash: null,
                         adminEmailChangeOTPExpiresAt: null,
                         adminEmailChangeOTPAttempts: 0,
                         adminEmailChangeOTPLastSentAt: null
                    }
               }
          );

          return res.status(429).json({
               success: false,
               message: "Maximum OTP attempts exceeded. Please request a new OTP."
          });
     }

     // Check OTP expiry
     if (new Date() > admin.adminEmailChangeOTPExpiresAt) {
          await userModel.updateOne(
               { _id: adminId, systemUser: true },
               {
                    $set: {
                         adminPendingEmail: null,
                         adminEmailChangeOTPHash: null,
                         adminEmailChangeOTPExpiresAt: null,
                         adminEmailChangeOTPAttempts: 0,
                         adminEmailChangeOTPLastSentAt: null
                    }
               }
          );

          return res.status(400).json({
               success: false,
               message: "OTP has expired. Please request a new OTP."
          });
     }

     // Generate hash of entered OTP
     const otpSecret = process.env.OTP_HASH_SECRET;

     if (!otpSecret) {
          throw new Error("OTP_HASH_SECRET is not configured.");
     }

     const enteredOTPHash = crypto
          .createHmac("sha256", otpSecret)
          .update(otp)
          .digest("hex");

     // Constant-time hash comparison
     const storedHash = Buffer.from(
          admin.adminEmailChangeOTPHash,
          "hex"
     );

     const enteredHash = Buffer.from(
          enteredOTPHash,
          "hex"
     );

     const isOTPValid =
          storedHash.length === enteredHash.length &&
          crypto.timingSafeEqual(storedHash, enteredHash);


     // Incorrect OTP
     if (!isOTPValid) {
          const updatedAttempts = admin.adminEmailChangeOTPAttempts + 1;

          const updateFields = {
               adminEmailChangeOTPAttempts: updatedAttempts
          };

          if (updatedAttempts >= 5) {
               updateFields.adminPendingEmail = null;
               updateFields.adminEmailChangeOTPHash = null;
               updateFields.adminEmailChangeOTPExpiresAt = null;
               updateFields.adminEmailChangeOTPAttempts = 0;
               updateFields.adminEmailChangeOTPLastSentAt = null;
          }

          await userModel.updateOne(
               { _id: adminId, systemUser: true },
               { $set: updateFields }
          );

          return res.status(updatedAttempts >= 5 ? 429 : 400).json({
               success: false,
               message: updatedAttempts >= 5
                    ? "Maximum OTP attempts reached. Please request a new OTP."
                    : "Incorrect OTP.",
               attemptsRemaining: Math.max(5 - updatedAttempts, 0)
          });
     }


     // Check email uniqueness again
     const existingUser = await userModel.findOne({
          email: admin.adminPendingEmail,
          _id: { $ne: adminId }
     });

     if (existingUser) {
          return res.status(409).json({
               success: false,
               message: "This email is already registered."
          });
     }

     // Update actual email and clear OTP fields
     await userModel.updateOne(
          {
               _id: adminId,
               systemUser: true
          },
          {
               $set: {
                    email: admin.adminPendingEmail,
                    isEmailVerified: true,

                    adminPendingEmail: null,
                    adminEmailChangeOTPHash: null,
                    adminEmailChangeOTPExpiresAt: null,
                    adminEmailChangeOTPAttempts: 0,
                    adminEmailChangeOTPLastSentAt: null
               }
          },
          {
               runValidators: true
          }
     );

     return res.status(200).json({
          success: true,
          message: "Admin email address updated successfully.",
          email: admin.adminPendingEmail,
          isEmailVerified: true
     });
});



// ==========================================
// ADMIN EMAIL CHANGE - RESEND OTP
// POST /api/admin/settings/contact/email/resend
// ==========================================

const resendAdminEmailChangeOTPController = asyncHandler(async (req, res) => {
     const adminId = req.user?._id;

     if (!adminId) {
          return res.status(401).json({
               success: false,
               message: "Admin authentication required."
          });
     }

     const admin = await userModel.findOne({
          _id: adminId,
          systemUser: true
     }).select(
          "+adminPendingEmail " +
          "+adminEmailChangeOTPHash " +
          "+adminEmailChangeOTPExpiresAt " +
          "+adminEmailChangeOTPAttempts " +
          "+adminEmailChangeOTPLastSentAt"
     );

     if (!admin) {
          return res.status(404).json({
               success: false,
               message: "Admin account not found."
          });
     }

     // Check pending email request
     if (!admin.adminPendingEmail) {
          return res.status(400).json({
               success: false,
               message: "No pending email change request found. Please request an email change first."
          });
     }

     // Check whether an OTP request exists
     if (
          !admin.adminEmailChangeOTPHash ||
          !admin.adminEmailChangeOTPLastSentAt
     ) {
          return res.status(400).json({
               success: false,
               message: "No active OTP request found. Please request a new email change."
          });
     }

     // 5-minute resend cooldown
     const cooldown = 5 * 60 * 1000;

     const elapsedTime =
          Date.now() -
          new Date(admin.adminEmailChangeOTPLastSentAt).getTime();

     if (elapsedTime < cooldown) {
          const remainingSeconds = Math.ceil(
               (cooldown - elapsedTime) / 1000
          );

          return res.status(429).json({
               success: false,
               message: "Please wait until the current OTP expires before requesting another OTP.",
               remainingSeconds
          });
     }

     const otpSecret = process.env.OTP_HASH_SECRET;

     if (!otpSecret) {
          throw new Error("OTP_HASH_SECRET is not configured.");
     }

     // Generate new OTP
     const otp = crypto.randomInt(100000, 1000000).toString();

     const otpHash = crypto
          .createHmac("sha256", otpSecret)
          .update(otp)
          .digest("hex");

     // Send OTP to pending email
     await sendAdminContactChangeOTP(
          admin.adminPendingEmail,
          admin.name,
          otp
     );

     // Replace old OTP with new OTP
     admin.adminEmailChangeOTPHash = otpHash;
     admin.adminEmailChangeOTPExpiresAt = new Date(
          Date.now() + 5 * 60 * 1000
     );
     admin.adminEmailChangeOTPAttempts = 0;
     admin.adminEmailChangeOTPLastSentAt = new Date();

     await admin.save();

     return res.status(200).json({
          success: true,
          message: "New email verification OTP sent successfully.",
          pendingEmail: admin.adminPendingEmail,
          expiresIn: 300
     });
});



module.exports = {
     getAdminProfileController,
     updateAdminProfileController,
     requestAdminEmailChangeOTPController,
     verifyAdminEmailChangeOTPController,
     resendAdminEmailChangeOTPController
};
