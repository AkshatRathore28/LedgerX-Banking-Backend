const accountModel = require("../models/account.model.js");
const transactionModel = require("../models/transaction.model.js");
const accountCloseRequestModel = require("../models/accountCloseRequest.model.js");
const crypto = require("crypto");
const {
    sendDebitRestrictionOTP,
} = require("../services/email.service.js");


const OTP_EXPIRY_MINUTES = 5;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const MAX_OTP_RESENDS = 3;
const MAX_OTP_ATTEMPTS = 5;

// ==========================================
// RESTRICT DEBIT / UNRESTRICT DEBIT HELPER FUNCTIONS
// ==========================================

function generateDebitOTP() {
    return crypto.randomInt(100000, 1000000).toString();
}

function hashDebitOTP(otp) {
    return crypto.createHash("sha256").update(otp).digest("hex");
}

function clearDebitOTP(account) {
    account.debitRestrictionOTPHash = null;
    account.debitRestrictionOTPExpiresAt = null;
    account.debitRestrictionOTPPurpose = null;
    account.debitRestrictionOTPAttempts = 0;
    account.debitRestrictionOTPResendCount = 0;
    account.debitRestrictionOTPLastSentAt = null;
}

function isValidDebitOTP(enteredOTP, storedHash) {
    const enteredHash = hashDebitOTP(enteredOTP);

    const enteredBuffer = Buffer.from(enteredHash, "hex");
    const storedBuffer = Buffer.from(storedHash, "hex");

    return (
        enteredBuffer.length === storedBuffer.length &&
        crypto.timingSafeEqual(enteredBuffer, storedBuffer)
    );
}


async function createAccountController(req, res) {
    try {
        const user = req.user;
        const { accountType } = req.body;

        // Validate account type
        if (!["SAVING", "CURRENT"].includes(accountType)) {
            return res.status(400).json({
                message: "Invalid account type. Choose SAVING or CURRENT.",
            });
        }

        // Check existing application/account of the same type.
        // REJECTED applications are excluded so the user can apply again.
        const existingAccount = await accountModel.findOne({
            user: user._id,
            accountType: accountType,
            status: { $ne: "REJECTED" },
        });

        if (existingAccount) {
            let message = "You already have an account of this type.";

            if (existingAccount.status === "PENDING") {
                message = "Your account application is already pending.";
            }

            return res.status(400).json({ message });
        }

        // Create account application (without account number)
        const accountApplication = await accountModel.create({
            user: user._id,
            accountHolder: user.name,
            accountType: accountType,
            status: "PENDING",
        });

        return res.status(201).json({
            message: "Account application submitted successfully. Awaiting admin approval.",
            account: accountApplication,
        });

    } catch (error) {
        console.log("Create Account Application Error:", error);

        return res.status(500).json({
            message: "Internal server error while submitting account application.",
        });
    }
}


async function getUserAccountController(req, res) {
    const userId = req.user;

    const account = await accountModel.find({
        user: userId,
    });

    if (account.length === 0) {
        return res.status(400).json({
            message: "Account Not Fount!",
        });
    }

    res.status(200).json(account);
}

async function fetchAccountBalanceController(req, res) {

    const account = await accountModel.find({
        user: req.user._id,
    });

    if (account.length === 0) {
        return res.status(400).json({
            message: "Account Not fount!",
        });
    }

    const accountDetails = await Promise.all(
        account.map(async (account) => {
            const balance = await account.getBalance();
            return {
                account: account,
                balance: balance
            }
        })
    )

    res.status(200).json({
        totalAccounts: accountDetails.length,
        accounts: accountDetails,
    });
}

// Not Working : always giving Account not found....
async function fetchSingleAccountBalanceController(req, res) {
    const { accountNumber } = req.params;

    const account = await accountModel.findOne({
        user: req.user._id,
        $or: [
            { accountNumber: accountNumber },
            { _id: accountNumber }
        ]
    });

    console.log(account);

    if (!account) {
        return res.status(404).json({
            message: "Account not found!",
        });
    }

    const balance = await account.getBalance();

    return res.status(200).json({
        accountHolder: account.accountHolder,
        account,
        balance,
    });
}

async function closeAccountController(req, res) {
    const accountNumber = req.params.accountNumber;
    if (!accountNumber) {
        return res.status(400).json({ message: "Account Number is required to delete account." })
    }

    const account = await accountModel.findById(accountNumber);
    console.log("account : ", account.user.toString());
    if (!account) {
        return res.status(400).json({ message: "Account not exists." });
    }

    if (account.user.toString() !== req.user._id.toString()) {
        return res.status(403).json({
            message: "You are not authorized",
        });
    }

    if (account.status === 'CLOSED') {
        return res.status(409).json({
            message: "Account already closed!",
        });
    }

    const accountBalance = await account.getBalance();

    if (accountBalance > 0) {
        return res.status(400).json({
            message: "Withdraw or transfer all funds before closing account.",
            balance: accountBalance
        });
    }

    const pendingTransaction = await transactionModel.findOne({
        $or: [
            { receiverAccount: account._id },
            { senderAccount: account._id }
        ],
        status: "PENDING",
    });

    if (pendingTransaction) {
        return res.status(400).json({
            message: "Pending transaction exists.",
        });
    }

    account.status = 'CLOSED';
    await account.save();

    return res.status(200).json({
        message: "Account Closed Successfully",
    });
}

async function accountCloseRequestController(req, res) {
    const accountNumber = req.params.id;
    const { requestReason } = req.body;
    if (!accountNumber || !requestReason) {
        return res.status(400).json({ message: "Account number and account close request reason is required to raise account close request." });
    }

    const account = await accountModel.findById(accountNumber);
    if (!account) {
        return res.status(400).json({
            message: "Account not exist!",
        });
    }

    if (account._id.toString() !== accountNumber.toString()) {
        return res.status(403).json({
            message: "You are not authorized to raise account close request for this account.",
        });
    }

    if (account.status === "CLOSED") {
        return res.status(200).json({
            message: "Account already CLOSED.",
        });
    }

    const existingRequest = await accountCloseRequestModel.findOne({
        account: accountNumber,
        status: "PENDING",
    });

    if (existingRequest) {
        return res.status(409).json({
            message: "Account close request already raised and pending for approval.",
        });
    }

    const accountCloseRequest = await accountCloseRequestModel.create({
        account: account._id,
        user: req.user._id,
        reason: requestReason.trim(),
    });

    return res.status(200).json({
        message: "Account close request raised successfully! You will shortly received conformation mail.",
        accountCloseRequest
    });

    // CloseAccountRequest Model.
}

async function cancleAccountCloseRequestController(req, res) {
    const requestId = req.params.id;
    if (!requestId) {
        return res.status(400).json({ message: "Request Id is required to CANCLE account close request!" });
    }

    const closeRequest = await accountCloseRequestModel.findById(requestId);
    if (!closeRequest) {
        return res.status(404).json({ message: "Close request not found!" });
    }

    if (closeRequest.user.toString() !== req.user._id.toString()) {
        return res.status(400).json({ message: "You are not authorized to cancel this request!" });
    }

    if (closeRequest.status !== "PENDING") {
        return res.status(400).json({
            message: "Only PENDING request can be CANCELLED!",
        });
    }

    closeRequest.status = "CANCELLED";
    closeRequest.cancelledAt = Date.now();
    await closeRequest.save();

    return res.status(200).json({
        message: "Account Close Request CANCELLED successfully.",
    });

}

async function verifyReceiverAccount(req, res) {
    try {
        const { accountNumber } = req.body;

        // Validate account Number
        if (!accountNumber || !String(accountNumber).trim()) {
            return res.status(400).json({
                success: false,
                message: "Please enter receiver account number."
            });
        }

        // Find Receiver Account
        const receiverAccount = await accountModel.findOne({
            accountNumber: String(accountNumber).trim()
        }).select("accountHolder accountNumber _id status");

        // Account not found
        if (!receiverAccount) {
            return res.status(404).json({
                message: "Receiver's Account not found!",
            });
        }

        // Check Account Status
        if (String(receiverAccount.status).toLowerCase() !== "active") {
            return res.status(403).json({
                success: false,
                message: "Receiver's account is not eligible for transfers",
            })
        }

        // Successful verification
        return res.status(200).json({
            success: true,
            message: "Receiver's account verified successfully",
            receiver: {
                accountId: receiverAccount._id,
                accountHolder: receiverAccount.accountHolder,
                accountNumber: `****${String(receiverAccount.accountNumber).slice(-4)}`,
            }
        })
    } catch (error) {
        console.error("Receiver's Verification Error : ", error);
        return res.status(500).json({
            success: false,
            message: "Unable to verify receiver account",
        });
    }
}


// =====================================================
// RESTRICT DEBIT - CUSTOMER OTP VERIFICATION
// =====================================================

async function restrictDebitController(req, res) {
    try {
        const { accountId } = req.params;
        const { otp, resendOTP } = req.body;

        const userId = req.user?._id;
        const userEmail = req.user?.email;
        const userName = req.user?.name || "Customer";

        if (!userId || !userEmail) {
            return res.status(401).json({
                success: false,
                message: "User authentication required.",
            });
        }

        if (!mongoose.isValidObjectId(accountId)) {
            return res.status(400).json({
                success: false,
                message: "Valid account ID is required.",
            });
        }

        const account = await accountModel.findById(accountId).select(
            "+debitRestrictionOTPHash " +
            "+debitRestrictionOTPExpiresAt " +
            "+debitRestrictionOTPPurpose " +
            "+debitRestrictionOTPAttempts " +
            "+debitRestrictionOTPResendCount " +
            "+debitRestrictionOTPLastSentAt"
        );

        if (!account) {
            return res.status(404).json({
                success: false,
                message: "Account not found.",
            });
        }

        // Verify account ownership.
        if (account.user?.toString() !== userId.toString()) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to restrict this account.",
            });
        }

        if (account.accountCategory !== "CUSTOMER") {
            return res.status(400).json({
                success: false,
                message: "Debit restriction is available only for customer accounts.",
            });
        }

        if (account.status === "DEBIT_RESTRICTED") {
            return res.status(409).json({
                success: false,
                message: "Debit is already restricted on this account.",
            });
        }

        if (account.status !== "ACTIVE") {
            return res.status(400).json({
                success: false,
                message: "Only ACTIVE accounts can have debit restrictions applied.",
            });
        }

        // =================================================
        // RESEND OTP
        // =================================================

        if (resendOTP === true) {
            if (
                account.debitRestrictionOTPPurpose !== "RESTRICT" ||
                !account.debitRestrictionOTPHash ||
                !account.debitRestrictionOTPExpiresAt ||
                account.debitRestrictionOTPExpiresAt <= new Date()
            ) {
                clearDebitOTP(account);
                await account.save();

                return res.status(400).json({
                    success: false,
                    message: "No valid restriction OTP session found. Request a new OTP.",
                });
            }

            const lastSentAt = account.debitRestrictionOTPLastSentAt;

            if (lastSentAt) {
                const elapsedSeconds =
                    (Date.now() - lastSentAt.getTime()) / 1000;

                if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
                    return res.status(429).json({
                        success: false,
                        message: "Please wait before requesting another OTP.",
                        retryAfter: Math.ceil(
                            OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds
                        ),
                    });
                }
            }

            if (
                account.debitRestrictionOTPResendCount >= MAX_OTP_RESENDS
            ) {
                return res.status(429).json({
                    success: false,
                    message: "Maximum OTP resend limit reached. Please start again.",
                });
            }

            const newOTP = generateDebitOTP();

            account.debitRestrictionOTPHash = hashDebitOTP(newOTP);
            account.debitRestrictionOTPExpiresAt = new Date(
                Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000
            );
            account.debitRestrictionOTPAttempts = 0;
            account.debitRestrictionOTPResendCount += 1;
            account.debitRestrictionOTPLastSentAt = new Date();

            await account.save();

            try {
                await sendDebitRestrictionOTP(
                    userEmail,
                    userName,
                    newOTP,
                    "RESTRICT"
                );
            } catch (emailError) {
                clearDebitOTP(account);
                await account.save();

                throw emailError;
            }

            return res.status(200).json({
                success: true,
                message: "A new debit restriction OTP has been sent to your registered email.",
                expiresIn: OTP_EXPIRY_MINUTES * 60,
                resendCount: account.debitRestrictionOTPResendCount,
            });
        }

        // =================================================
        // VERIFY OTP
        // =================================================

        if (otp !== undefined) {
            if (
                typeof otp !== "string" ||
                !/^\d{6}$/.test(otp)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Please enter a valid 6-digit OTP.",
                });
            }

            if (
                account.debitRestrictionOTPPurpose !== "RESTRICT" ||
                !account.debitRestrictionOTPHash
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Please request a debit restriction OTP first.",
                });
            }

            if (
                !account.debitRestrictionOTPExpiresAt ||
                account.debitRestrictionOTPExpiresAt <= new Date()
            ) {
                clearDebitOTP(account);
                await account.save();

                return res.status(400).json({
                    success: false,
                    message: "OTP has expired. Please request a new OTP.",
                });
            }

            if (
                account.debitRestrictionOTPAttempts >= MAX_OTP_ATTEMPTS
            ) {
                clearDebitOTP(account);
                await account.save();

                return res.status(429).json({
                    success: false,
                    message: "Maximum OTP verification attempts exceeded. Request a new OTP.",
                });
            }

            if (
                !isValidDebitOTP(
                    otp,
                    account.debitRestrictionOTPHash
                )
            ) {
                account.debitRestrictionOTPAttempts += 1;

                const remainingAttempts =
                    MAX_OTP_ATTEMPTS -
                    account.debitRestrictionOTPAttempts;

                if (remainingAttempts <= 0) {
                    clearDebitOTP(account);
                }

                await account.save();

                return res.status(400).json({
                    success: false,
                    message: remainingAttempts <= 0
                        ? "Maximum OTP attempts exceeded. Request a new OTP."
                        : "Incorrect OTP.",
                    remainingAttempts: Math.max(remainingAttempts, 0),
                });
            }

            // OTP verified. Apply restriction.
            account.status = "DEBIT_RESTRICTED";
            account.debitRestrictionSource = "CUSTOMER";

            clearDebitOTP(account);

            await account.save();

            return res.status(200).json({
                success: true,
                message: "Debit restricted successfully. You can still receive money into this account.",
                accountId: account._id,
                status: account.status,
            });
        }

        // =================================================
        // INITIAL OTP REQUEST
        // =================================================

        const newOTP = generateDebitOTP();

        account.debitRestrictionOTPHash = hashDebitOTP(newOTP);
        account.debitRestrictionOTPExpiresAt = new Date(
            Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000
        );
        account.debitRestrictionOTPPurpose = "RESTRICT";
        account.debitRestrictionOTPAttempts = 0;
        account.debitRestrictionOTPResendCount = 0;
        account.debitRestrictionOTPLastSentAt = new Date();

        await account.save();

        try {
            await sendDebitRestrictionOTP(
                userEmail,
                userName,
                newOTP,
                "RESTRICT"
            );
        } catch (emailError) {
            clearDebitOTP(account);
            await account.save();

            throw emailError;
        }

        return res.status(200).json({
            success: true,
            message: "Debit restriction OTP has been sent to your registered email.",
            expiresIn: OTP_EXPIRY_MINUTES * 60,
        });

    } catch (error) {
        console.error("Restrict Debit Error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to process debit restriction request.",
        });
    }
}


// =====================================================
// UNRESTRICT DEBIT - CUSTOMER OTP VERIFICATION
// =====================================================

async function unrestrictDebitController(req, res) {
    try {
        const { accountId } = req.params;
        const { otp, resendOTP } = req.body;

        const userId = req.user?._id;
        const userEmail = req.user?.email;
        const userName = req.user?.name || "Customer";

        if (!userId || !userEmail) {
            return res.status(401).json({
                success: false,
                message: "User authentication required.",
            });
        }

        if (!mongoose.isValidObjectId(accountId)) {
            return res.status(400).json({
                success: false,
                message: "Valid account ID is required.",
            });
        }

        const account = await accountModel.findById(accountId).select(
            "+debitRestrictionOTPHash " +
            "+debitRestrictionOTPExpiresAt " +
            "+debitRestrictionOTPPurpose " +
            "+debitRestrictionOTPAttempts " +
            "+debitRestrictionOTPResendCount " +
            "+debitRestrictionOTPLastSentAt"
        );

        if (!account) {
            return res.status(404).json({
                success: false,
                message: "Account not found.",
            });
        }

        // Verify account ownership.
        if (account.user?.toString() !== userId.toString()) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to unrestrict this account.",
            });
        }

        if (account.accountCategory !== "CUSTOMER") {
            return res.status(400).json({
                success: false,
                message: "Debit unrestriction is available only for customer accounts.",
            });
        }

        // Customer must not remove admin/system restrictions.
        if (account.status === "BLOCKED" || account.blockedByUser) {
            return res.status(403).json({
                success: false,
                message: "This account is blocked. Contact bank support.",
            });
        }

        if (account.status !== "DEBIT_RESTRICTED") {
            return res.status(400).json({
                success: false,
                message: "This account does not have an active debit restriction.",
            });
        }

        if (account.debitRestrictionSource !== "CUSTOMER") {
            return res.status(403).json({
                success: false,
                message: "This debit restriction cannot be removed by the customer.",
            });
        }

        // =================================================
        // RESEND OTP
        // =================================================

        if (resendOTP === true) {
            if (
                account.debitRestrictionOTPPurpose !== "UNRESTRICT" ||
                !account.debitRestrictionOTPHash ||
                !account.debitRestrictionOTPExpiresAt ||
                account.debitRestrictionOTPExpiresAt <= new Date()
            ) {
                clearDebitOTP(account);
                await account.save();

                return res.status(400).json({
                    success: false,
                    message: "No valid unrestriction OTP session found. Request a new OTP.",
                });
            }

            const lastSentAt = account.debitRestrictionOTPLastSentAt;

            if (lastSentAt) {
                const elapsedSeconds =
                    (Date.now() - lastSentAt.getTime()) / 1000;

                if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
                    return res.status(429).json({
                        success: false,
                        message: "Please wait before requesting another OTP.",
                        retryAfter: Math.ceil(
                            OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds
                        ),
                    });
                }
            }

            if (
                account.debitRestrictionOTPResendCount >= MAX_OTP_RESENDS
            ) {
                return res.status(429).json({
                    success: false,
                    message: "Maximum OTP resend limit reached. Please start again.",
                });
            }

            const newOTP = generateDebitOTP();

            account.debitRestrictionOTPHash = hashDebitOTP(newOTP);
            account.debitRestrictionOTPExpiresAt = new Date(
                Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000
            );
            account.debitRestrictionOTPAttempts = 0;
            account.debitRestrictionOTPResendCount += 1;
            account.debitRestrictionOTPLastSentAt = new Date();

            await account.save();

            try {
                await sendDebitRestrictionOTP(
                    userEmail,
                    userName,
                    newOTP,
                    "UNRESTRICT"
                );
            } catch (emailError) {
                clearDebitOTP(account);
                await account.save();

                throw emailError;
            }

            return res.status(200).json({
                success: true,
                message: "A new debit unrestriction OTP has been sent to your registered email.",
                expiresIn: OTP_EXPIRY_MINUTES * 60,
                resendCount: account.debitRestrictionOTPResendCount,
            });
        }

        // =================================================
        // VERIFY OTP
        // =================================================

        if (otp !== undefined) {
            if (
                typeof otp !== "string" ||
                !/^\d{6}$/.test(otp)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Please enter a valid 6-digit OTP.",
                });
            }

            if (
                account.debitRestrictionOTPPurpose !== "UNRESTRICT" ||
                !account.debitRestrictionOTPHash
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Please request a debit unrestriction OTP first.",
                });
            }

            if (
                !account.debitRestrictionOTPExpiresAt ||
                account.debitRestrictionOTPExpiresAt <= new Date()
            ) {
                clearDebitOTP(account);
                await account.save();

                return res.status(400).json({
                    success: false,
                    message: "OTP has expired. Please request a new OTP.",
                });
            }

            if (
                account.debitRestrictionOTPAttempts >= MAX_OTP_ATTEMPTS
            ) {
                clearDebitOTP(account);
                await account.save();

                return res.status(429).json({
                    success: false,
                    message: "Maximum OTP verification attempts exceeded. Request a new OTP.",
                });
            }

            if (
                !isValidDebitOTP(
                    otp,
                    account.debitRestrictionOTPHash
                )
            ) {
                account.debitRestrictionOTPAttempts += 1;

                const remainingAttempts =
                    MAX_OTP_ATTEMPTS -
                    account.debitRestrictionOTPAttempts;

                if (remainingAttempts <= 0) {
                    clearDebitOTP(account);
                }

                await account.save();

                return res.status(400).json({
                    success: false,
                    message: remainingAttempts <= 0
                        ? "Maximum OTP attempts exceeded. Request a new OTP."
                        : "Incorrect OTP.",
                    remainingAttempts: Math.max(remainingAttempts, 0),
                });
            }

            // OTP verified. Remove customer restriction.
            account.status = "ACTIVE";
            account.debitRestrictionSource = null;

            clearDebitOTP(account);

            await account.save();

            return res.status(200).json({
                success: true,
                message: "Debit unrestricted successfully. Your account is now active.",
                accountId: account._id,
                status: account.status,
            });
        }

        // =================================================
        // INITIAL OTP REQUEST
        // =================================================

        const newOTP = generateDebitOTP();

        account.debitRestrictionOTPHash = hashDebitOTP(newOTP);
        account.debitRestrictionOTPExpiresAt = new Date(
            Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000
        );
        account.debitRestrictionOTPPurpose = "UNRESTRICT";
        account.debitRestrictionOTPAttempts = 0;
        account.debitRestrictionOTPResendCount = 0;
        account.debitRestrictionOTPLastSentAt = new Date();

        await account.save();

        try {
            await sendDebitRestrictionOTP(
                userEmail,
                userName,
                newOTP,
                "UNRESTRICT"
            );
        } catch (emailError) {
            clearDebitOTP(account);
            await account.save();

            throw emailError;
        }

        return res.status(200).json({
            success: true,
            message: "Debit unrestriction OTP has been sent to your registered email.",
            expiresIn: OTP_EXPIRY_MINUTES * 60,
        });

    } catch (error) {
        console.error("Unrestrict Debit Error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to process debit unrestriction request.",
        });
    }
}


module.exports = {
    createAccountController,
    getUserAccountController,
    fetchAccountBalanceController,
    fetchSingleAccountBalanceController,
    closeAccountController,
    accountCloseRequestController,
    cancleAccountCloseRequestController,
    verifyReceiverAccount,
    restrictDebitController,
    unrestrictDebitController,
};