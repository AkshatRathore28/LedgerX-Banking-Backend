const userModel = require("../models/user.model.js");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const emailService = require("../services/email.service.js")
const tokenBlackListModel = require("../models/blackList.models.js");
const refreshTokenModel = require("../models/refreshToken.model.js");
const { tokenOptions, refreshTokenOptions } = require("../utils/cookieOptions.util.js");
const crypto = require("crypto");
/** 
* - user register controller
* - POST /api/auth/register
*/
async function userRegisterController(req, res) {
    const { email, mobile, name, password } = req.body;
    const isExist = await userModel.findOne({ email });
    if (isExist) {
        return res.status(422).json({
            message: "User already exist with this email",
            status: "failed"
        })
    }

    const user = await userModel.create({
        email: email,
        mobile: mobile,
        name: name,
        password: password
    });

    // Generate Verification Token
    const verificationToken = crypto.randomBytes(32).toString("hex");
    const hashVerificationToken = crypto
        .createHash("sha256")
        .update(verificationToken)
        .digest("hex");

    console.log("HashVerificationToken : ", hashVerificationToken);

    user.emailVerificationToken = hashVerificationToken;
    user.emailVerificationExpires = Date.now() + 60 * 60 * 24 * 1000;
    await user.save();

    const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET_KEY, { expiresIn: "2d" });
    res.cookie("token", token);

    // Final Response
    res.status(201).json({
        message: "User Register Successfully",
        user: {
            id: user._id,
            name: user.name,
            email: user.email,
            mobile: user.mobile
        },
        token,
        verificationToken,
    });

    await emailService.sendRegistrationEmail(user.email, user.name, user.mobile);
}

/**
* - User Login Controller
* - POST /api/auth/login
*/


async function userLoginController(req, res) {
    try {
        const { email, password } = req.body;

        // Find user
        const user = await userModel.findOne({
            email: email?.trim().toLowerCase()
        }).select("+password +systemUser name email isEmailVerified status");

        if (!user) {
            return res.status(401).json({
                success: false,
                message: "Invalid Credentials"
            });
        }

        // Verify password
        const isValidPassword = await user.comparePassword(password);

        if (!isValidPassword) {
            return res.status(401).json({
                success: false,
                message: "Invalid Credentials"
            });
        }

        // Verify email
        if (!user.isEmailVerified) {
            return res.status(400).json({
                success: false,
                message: "Please verify email before logging in."
            });
        }

        // Check customer status
        if (!user.systemUser && user.status === "BLOCKED") {
            return res.status(403).json({
                success: false,
                message: "You are blocked by admin. Please contact support team."
            });
        }

        if (!user.systemUser && user.status !== "ACTIVE") {
            return res.status(403).json({
                success: false,
                message: "Your account is currently unavailable. Please contact support team."
            });
        }

        // ==========================================
        // CREATE NEW SESSION
        // ==========================================

        const sessionId = crypto.randomUUID();

        const token = jwt.sign(
            {
                userId: user._id,
                sessionId
            },
            process.env.JWT_SECRET_KEY,
            { expiresIn: "15m" }
        );

        // Revoke all previous active sessions of this user
        await refreshTokenModel.updateMany(
            {
                user: user._id,
                isRevoked: false,
            },
            {
                $set: {
                    isRevoked: true,
                },
            }
        );

        const refreshToken = jwt.sign(
            {
                userId: user._id,
                sessionId
            },
            process.env.JWT_SECRET_KEY,
            { expiresIn: "30d" }
        );

        const hashedRefreshToken = await bcrypt.hash(refreshToken, 10);

        // Device information
        const deviceInfo =
            req.headers["user-agent"] || "Unknown Device";

        // Client IP address
        const ipAddress =
            req.ip || req.socket?.remoteAddress || null;

        // Session expiry
        const expiresAt = new Date(
            Date.now() + 30 * 24 * 60 * 60 * 1000
        );

        // Save new session
        await refreshTokenModel.create({
            user: user._id,
            refreshToken: hashedRefreshToken,
            sessionId,
            expiresAt,
            deviceInfo,
            ipAddress,
            lastActiveAt: new Date()
        });

        // ==========================================
        // SET AUTH COOKIES
        // ==========================================

        res.cookie("token", token, tokenOptions);

        res.cookie("refreshToken", refreshToken, refreshTokenOptions);

        return res.status(200).json({
            success: true,
            message: "User logged in successfully.",
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                systemUser: user.systemUser
            }
        });

    } catch (error) {
        console.error("Login Error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to login. Please try again later."
        });
    }
}



/**
 * - User Logout Controller
 * - POST /api/auth/logout
*/

async function userLogoutController(req, res) {
    try {
        const token = req.cookies.token;
        const { refreshToken } = req.cookies;

        // Blacklist access token
        if (token) {
            await tokenBlackListModel.create({
                token,
            });
        }

        // Verify refresh token and revoke its database session
        if (refreshToken) {
            try {
                const decoded = jwt.verify(
                    refreshToken,
                    process.env.JWT_SECRET_KEY
                );

                await refreshTokenModel.findOneAndUpdate(
                    {
                        user: decoded.userId,
                        sessionId: decoded.sessionId,
                        isRevoked: false,
                    },
                    {
                        $set: { isRevoked: true },
                    }
                );
            } catch (error) {
                console.log("Refresh token verification failed during logout.");
            }
        }

        // Clear both cookies
        res.clearCookie("token", tokenOptions);
        res.clearCookie("refreshToken", refreshTokenOptions);

        return res.status(200).json({
            message: "User logged out successfully.",
        });

    } catch (error) {
        console.error("Logout Error:", error);

        return res.status(500).json({
            message: "Unable to logout. Please try again.",
        });
    }
}


/**
 * - RefreshTokenController
 * - POST /api/auth/refreshToken*/
async function refreshTokenController(req, res) {
    try {
        // Get refresh token from cookies
        const { refreshToken } = req.cookies;

        if (!refreshToken) {
            return res.status(401).json({
                message: "Unauthorized! Refresh token is required.",
            });
        }

        // Verify refresh token
        const decoded = jwt.verify(
            refreshToken,
            process.env.JWT_SECRET_KEY
        );

        // Find stored refresh token
        const tokenDoc = await refreshTokenModel.findOne({
            user: decoded.userId,
            sessionId: decoded.sessionId,
            isRevoked: false,
            expiresAt: { $gt: new Date() },
        });

        if (!tokenDoc) {
            return res.status(401).json({
                message: "Refresh token not found.",
            });
        }

        // Compare refresh token with hashed token stored in DB
        const isMatch = await tokenDoc.compareRefreshToken(refreshToken);

        if (!isMatch) {
            return res.status(401).json({
                message: "Invalid refresh token.",
            });
        }

        // Generate new access token
        const token = jwt.sign(
            {
                userId: decoded.userId,
                sessionId: decoded.sessionId,
            },
            process.env.JWT_SECRET_KEY,
            { expiresIn: "15m" }
        );

        // Generate new refresh token
        const newRefreshToken = jwt.sign(
            {
                userId: decoded.userId,
                sessionId: decoded.sessionId,
            },
            process.env.JWT_SECRET_KEY,
            { expiresIn: "30d" }
        );

        // Hash refresh token before storing
        tokenDoc.refreshToken = await bcrypt.hash(newRefreshToken, 10);


        // Update expiry date
        tokenDoc.expiresAt = new Date(
            Date.now() + 30 * 24 * 60 * 60 * 1000
        );

        tokenDoc.lastActiveAt = new Date();

        await tokenDoc.save();

        // Update cookies
        res.cookie("token", token, tokenOptions);
        res.cookie("refreshToken", newRefreshToken, refreshTokenOptions);

        return res.status(200).json({
            message: "Token refreshed successfully.",
        });

    } catch (error) {
        console.log(error);
        return res.status(401).json({
            message: "Invalid or expired refresh token.",
        });
    }
}


async function forgotPasswordController(req, res) {
    try {
        const { email } = req.body;

        if (!email || typeof email !== "string") {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid email address."
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const user = await userModel.findOne({
            email: normalizedEmail
        }).select(
            "+systemUser +passwordResetOtpAttempts +passwordResetOtpLastSentAt +passwordResetOtpLockedUntil"
        );

        // Same response if email does not exist.
        if (!user) {
            return res.status(200).json({
                success: true,
                message: "If an account exists with this email, a password reset OTP will be sent."
            });
        }

        const now = Date.now();

        // Check 24-hour email lockout.
        if (
            user.passwordResetOtpLockedUntil &&
            user.passwordResetOtpLockedUntil.getTime() > now
        ) {
            return res.status(429).json({
                success: false,
                message: "Password reset requests are temporarily blocked for this email. Please try again after 24 hours."
            });
        }

        // 120 seconds resend cooldown.
        if (user.passwordResetOtpLastSentAt) {
            const timeDifference =
                now - user.passwordResetOtpLastSentAt.getTime();

            if (timeDifference < 120 * 1000) {
                const remainingSeconds = Math.ceil(
                    (120 * 1000 - timeDifference) / 1000
                );

                return res.status(429).json({
                    success: false,
                    message: `Please wait ${remainingSeconds} seconds before requesting another OTP.`,
                    remainingSeconds
                });
            }
        }

        // Generate secure 6-digit OTP.
        const otp = crypto.randomInt(100000, 1000000).toString();

        // Hash OTP using server secret.
        const otpSecret =
            process.env.PASSWORD_RESET_OTP_SECRET ||
            process.env.JWT_SECRET_KEY;

        if (!otpSecret) {
            throw new Error("Password reset OTP secret is not configured.");
        }

        const otpHash = crypto
            .createHmac("sha256", otpSecret)
            .update(otp)
            .digest("hex");

        // Save OTP details.
        user.passwordResetToken = otpHash;
        user.passwordResetExpires = new Date(
            now + 5 * 60 * 1000
        );

        user.passwordResetOtpAttempts = 0;
        user.passwordResetOtpLastSentAt = new Date(now);

        await user.save();

        try {
            await emailService.sendPasswordResetOtpEmail(
                user.email,
                user.name,
                otp
            );
        } catch (emailError) {
            // Invalidate OTP if email delivery fails.
            user.passwordResetToken = null;
            user.passwordResetExpires = null;
            user.passwordResetOtpAttempts = 0;
            user.passwordResetOtpLastSentAt = null;

            await user.save();

            throw emailError;
        }

        return res.status(200).json({
            success: true,
            message: "If an account exists with this email, a password reset OTP will be sent."
        });

    } catch (error) {
        console.error("Forgot Password Error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to process password reset request. Please try again later."
        });
    }
}

async function resetPasswordController(req, res) {
    try {
        const {
            email,
            otp,
            newPassword,
            confirmPassword
        } = req.body;

        // Validate required fields.
        if (!email || !otp || !newPassword || !confirmPassword) {
            return res.status(400).json({
                success: false,
                message: "Email, OTP, new password and confirm password are required."
            });
        }

        if (typeof email !== "string" || typeof otp !== "string") {
            return res.status(400).json({
                success: false,
                message: "Invalid email or OTP."
            });
        }

        if (!/^\d{6}$/.test(otp)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid 6-digit OTP."
            });
        }

        if (typeof newPassword !== "string" || newPassword.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Password must be at least 8 characters long."
            });
        }

        if (newPassword !== confirmPassword) {
            return res.status(400).json({
                success: false,
                message: "New password and confirm password do not match."
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const user = await userModel.findOne({
            email: normalizedEmail
        }).select(
            "+systemUser +passwordResetOtpAttempts +passwordResetOtpLastSentAt +passwordResetOtpLockedUntil"
        );

        if (!user) {
            return res.status(400).json({
                success: false,
                message: "Invalid or expired OTP."
            });
        }

        const now = Date.now();

        // Check 24-hour lockout.
        if (
            user.passwordResetOtpLockedUntil &&
            user.passwordResetOtpLockedUntil.getTime() > now
        ) {
            return res.status(429).json({
                success: false,
                message: "Password reset is blocked for this email for 24 hours due to multiple incorrect OTP attempts."
            });
        }

        // Check OTP availability.
        if (!user.passwordResetToken || !user.passwordResetExpires) {
            return res.status(400).json({
                success: false,
                message: "OTP not found. Please request a new OTP."
            });
        }

        // Check OTP expiry.
        if (user.passwordResetExpires.getTime() <= now) {
            user.passwordResetToken = null;
            user.passwordResetExpires = null;

            await user.save();

            return res.status(400).json({
                success: false,
                message: "OTP has expired. Please request a new OTP."
            });
        }

        // Role-based incorrect OTP attempt limit.
        const maxAttempts = user.systemUser ? 3 : 5;

        const otpSecret =
            process.env.PASSWORD_RESET_OTP_SECRET ||
            process.env.JWT_SECRET_KEY;

        if (!otpSecret) {
            throw new Error("Password reset OTP secret is not configured.");
        }

        // Hash received OTP.
        const receivedOtpHash = crypto
            .createHmac("sha256", otpSecret)
            .update(otp)
            .digest("hex");

        const storedOtpBuffer = Buffer.from(
            user.passwordResetToken,
            "hex"
        );

        const receivedOtpBuffer = Buffer.from(
            receivedOtpHash,
            "hex"
        );

        const isOtpValid =
            storedOtpBuffer.length === receivedOtpBuffer.length &&
            crypto.timingSafeEqual(
                storedOtpBuffer,
                receivedOtpBuffer
            );

        // Handle incorrect OTP.
        if (!isOtpValid) {
            user.passwordResetOtpAttempts =
                (user.passwordResetOtpAttempts || 0) + 1;

            const remainingAttempts =
                maxAttempts - user.passwordResetOtpAttempts;

            // Lock email after reaching attempt limit.
            if (user.passwordResetOtpAttempts >= maxAttempts) {
                user.passwordResetOtpLockedUntil = new Date(
                    now + 24 * 60 * 60 * 1000
                );

                user.passwordResetToken = null;
                user.passwordResetExpires = null;

                await user.save();

                return res.status(429).json({
                    success: false,
                    message: "Maximum incorrect OTP attempts reached. Password reset is blocked for this email for 24 hours."
                });
            }

            await user.save();

            return res.status(400).json({
                success: false,
                message: `Incorrect OTP. ${remainingAttempts} attempt(s) remaining.`,
                remainingAttempts
            });
        }

        // OTP verified successfully.
        user.password = newPassword;

        // Clear password reset OTP data.
        user.passwordResetToken = null;
        user.passwordResetExpires = null;
        user.passwordResetOtpAttempts = 0;
        user.passwordResetOtpLastSentAt = null;
        user.passwordResetOtpLockedUntil = null;

        await user.save();

        // Revoke all active refresh token sessions.
        await refreshTokenModel.updateMany(
            {
                user: user._id,
                isRevoked: false
            },
            {
                $set: {
                    isRevoked: true
                }
            }
        );

        return res.status(200).json({
            success: true,
            message: "Password reset successfully. Please login with your new password."
        });

    } catch (error) {
        console.error("Reset Password Error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to reset password. Please try again later."
        });
    }
}


async function changePasswordController(req, res) {
    try {
        const userId = req.user._id;

        const {
            currentPassword,
            newPassword,
            confirmPassword
        } = req.body;

        if (!currentPassword || !newPassword || !confirmPassword) {
            return res.status(400).json({
                message: "Current Password, New Password and Confirm Password are required!"
            });
        }

        if (currentPassword === newPassword) {
            return res.status(400).json({
                message: "Current Password and New Password should not be same!"
            });
        }

        if (newPassword !== confirmPassword) {
            return res.status(400).json({
                message: "New Password and Confirm Password should be same!"
            });
        }

        if (newPassword.length < 8) {
            return res.status(400).json({
                message: "Password must contain at least 8 characters!"
            });
        }

        const user = await userModel.findById(userId).select("+password");

        if (!user) {
            return res.status(404).json({
                message: "User not found!"
            });
        }

        const isPasswordCorrect = await bcrypt.compare(
            currentPassword,
            user.password
        );

        if (!isPasswordCorrect) {
            return res.status(400).json({
                message: "Current Password is incorrect!"
            });
        }

        user.password = newPassword;
        await user.save({ validateModifiedOnly: true });

        return res.status(200).json({
            message: "Password Updated Successfully"
        });

    } catch (error) {
        console.error("Password Change api error : ", error)
        return res.status(500).json({
            message: "Internal Server Error",
            error: error.message
        });
    }
}

async function verifyEmailController(req, res) {
    try {
        const verificationToken = req.query.verificationToken;

        if (!verificationToken) {
            return res.status(400).json({
                message: "Verification token not found!",
            });
        }

        const hashVerificationToken = crypto
            .createHash("sha256")
            .update(verificationToken)
            .digest("hex");

        const user = await userModel.findOne({
            emailVerificationToken: hashVerificationToken,
            emailVerificationExpires: { $gt: Date.now() },
        });

        if (!user) {
            return res.status(400).json({
                message: "Invalid or Expired verification token!",
            });
        }

        user.isEmailVerified = true;
        user.emailVerificationToken = undefined;
        user.emailVerificationExpires = undefined;
        await user.save();

        return res.status(200).json({
            message: "Email Verification Successfully"
        });
    } catch (error) {
        return res.status(400).json({
            error: error.message,
        });
    }

}

async function resendVerifyEmailController(req, res) {
    const id = req.query.id;

    if (!id) {
        return res.status(400).json({
            message: "Id not received.",
        });
    }

    const user = await userModel.findById({ _id: id });

    if (!user) {
        return res.status(400).json({
            message: "User not found!",
        });
    }

    if (!user.isEmailVerified) {
        return res.status(200).json({
            message: "Email already verified.",
        });
    }

    const verificationToken = crypto.randomBytes(32).toString("hex");
    const hashVerificationToken = crypto
        .createHash("sha256")
        .update(verificationToken)
        .digest("hex");

    user.emailVerificationToken = hashVerificationToken;
    user.emailVerificationExpires = Date.now() + 15 * 60 * 1000;
    await user.save();

    return res.status(200).json({
        message: "Email Verification Link, is Resend on given email.",
        verificationToken
    });

}

/**
 * Send Transaction PIN OTP
 * POST /api/auth/send-transaction-pin-otp
 */
async function sendTransactionPinOTPController(req, res) {
    try {
        const userId = req.user._id;

        const user = await userModel.findById(userId).select(
            "+transactionPinHash +transactionPinOtpHash +transactionPinOtpExpires +transactionPinOtpAttempts +transactionPinOtpLastSent"
        );

        if (!user) {
            return res.status(404).json({
                message: "User not found.",
            });
        }

        if (!user.isEmailVerified) {
            return res.status(403).json({
                message: "Please verify your email first.",
            });
        }

        // Check whether PIN is already configured
        if (user.transactionPinHash) {
            return res.status(400).json({
                message: "Transaction PIN is already configured.",
            });
        }

        // 60 seconds resend cooldown
        if (user.transactionPinOtpLastSent) {
            const timeDifference =
                Date.now() - user.transactionPinOtpLastSent.getTime();

            if (timeDifference < 60 * 1000) {
                const remainingSeconds = Math.ceil(
                    (60 * 1000 - timeDifference) / 1000
                );

                return res.status(429).json({
                    message: `Please wait ${remainingSeconds} seconds before requesting another OTP.`,
                    remainingSeconds,
                });
            }
        }

        // Generate secure 6-digit OTP
        const otp = crypto.randomInt(100000, 1000000).toString();

        // Hash OTP using server secret
        const otpHash = crypto
            .createHmac("sha256", process.env.JWT_SECRET_KEY)
            .update(otp)
            .digest("hex");

        // Save OTP details
        user.transactionPinOtpHash = otpHash;
        user.transactionPinOtpExpires = new Date(
            Date.now() + 5 * 60 * 1000
        );
        user.transactionPinOtpAttempts = 0;
        user.transactionPinOtpLastSent = new Date();

        await user.save();

        try {
            await emailService.sendTransactionPinOTP(
                user.email,
                user.name,
                otp
            );
        } catch (emailError) {
            // Clear OTP if email delivery fails
            user.transactionPinOtpHash = null;
            user.transactionPinOtpExpires = null;
            user.transactionPinOtpAttempts = 0;
            user.transactionPinOtpLastSent = null;

            await user.save();

            throw emailError;
        }

        return res.status(200).json({
            message: "Transaction PIN OTP sent successfully to your registered email.",
        });

    } catch (error) {
        console.error("Send Transaction PIN OTP Error:", error);

        return res.status(500).json({
            message: "Unable to send OTP. Please try again later.",
        });
    }
}


module.exports = {
    userRegisterController,
    userLoginController,
    userLogoutController,
    refreshTokenController,
    forgotPasswordController,
    resetPasswordController,
    changePasswordController,
    verifyEmailController,
    resendVerifyEmailController,
    sendTransactionPinOTPController,
};