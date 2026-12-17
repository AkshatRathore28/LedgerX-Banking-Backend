
const express = require("express");

const router = express.Router();

const authController = require("../controllers/auth.controller.js");
const authMiddleware = require("../middlewares/auth.middleware.js");

const userAuth = authMiddleware.authMiddleware;


// ==========================================
// AUTH: USER REGISTRATION & LOGIN
// ==========================================

// Register user
router.post(
     "/register",
     authController.userRegisterController
);

// User login
router.post(
     "/login",
     authController.userLoginController
);

// User logout
router.post(
     "/logout",
     authController.userLogoutController
);


// ==========================================
// AUTH: TOKEN MANAGEMENT
// ==========================================

// Refresh access token
router.post(
     "/refresh-token",
     authController.refreshTokenController
);


// ==========================================
// AUTH: EMAIL VERIFICATION
// ==========================================

// Verify email
router.post(
     "/verify-email",
     authController.verifyEmailController
);

// Resend verification email
router.post(
     "/resend-verify-email",
     authController.resendVerifyEmailController
);


// ==========================================
// AUTH: PASSWORD MANAGEMENT
// ==========================================

// Forgot password
router.post(
     "/forgot-password",
     authController.forgotPasswordController
);

// Reset password
router.post(
     "/reset-password",
     authController.resetPasswordController
);

// Change password (Authenticated user)
router.post(
     "/change-password",
     userAuth,
     authController.changePasswordController
);


// ==========================================
// AUTH: TRANSACTION PIN
// ==========================================

// Send transaction PIN OTP
router.post(
     "/send-transaction-pin-otp",
     userAuth,
     authController.sendTransactionPinOTPController
);




module.exports = router;
