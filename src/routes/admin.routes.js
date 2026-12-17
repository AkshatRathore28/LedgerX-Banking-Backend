
const { Router } = require("express");

const adminRouters = Router();

const authMiddleware = require("../middlewares/auth.middleware.js");
const adminController = require("../controllers/admin.controller.js");
const adminSettingsController = require("../controllers/adminSettings.controller.js");
const authController = require("../controllers/auth.controller.js");
const userController = require("../controllers/user.controller.js");
const multer = require("multer");

const adminAuth = authMiddleware.authMiddlewareForSystemUser;

const storage = multer.memoryStorage();

const upload = multer({
     storage,
     limits: {
          fileSize: 5 * 1024 * 1024
     }
})

// ==========================================
// ADMIN: MANAGE USERS
// ==========================================

// User statistics
adminRouters.get(
     "/users/stats",
     adminAuth,
     adminController.getUserStatsController
);

// ==========================================
// ADMIN: DASHBOARD STATISTICS
// ==========================================

adminRouters.get(
     "/dashboard/stats",
     adminAuth,
     adminController.getDashboardStatsController
);

// ==========================================
// ADMIN: OVERVIEW ANALYTICS
// ==========================================

adminRouters.get(
     "/overview-analytics",
     adminAuth,
     adminController.getOverviewAnalyticsController
);

// Get all users
adminRouters.get(
     "/users",
     adminAuth,
     adminController.getUsersController
);

// Individual user details
adminRouters.get(
     "/users/:userId",
     adminAuth,
     adminController.userDetailsController
);

// User accounts
adminRouters.get(
     "/users/:userId/accounts",
     adminAuth,
     adminController.getUserAccountsByUserController
);

// User cards
adminRouters.get(
     "/users/:userId/cards",
     adminAuth,
     adminController.getUserCardsController
);

// User transactions
adminRouters.get(
     "/users/:userId/transactions",
     adminAuth,
     adminController.userTransactionsController
);

// Block / Unblock user
adminRouters.patch(
     "/users/:userId/block",
     adminAuth,
     adminController.blockUserController
);

adminRouters.patch(
     "/users/:userId/unblock",
     adminAuth,
     adminController.unblockUserController
);


// ==========================================
// ADMIN: ACCOUNT MANAGEMENT
// ==========================================

// Get all accounts
adminRouters.get(
     "/accounts",
     adminAuth,
     adminController.getUserAccounts
);

// Individual account details
adminRouters.get(
     "/accounts/:accountId",
     adminAuth,
     adminController.getAccountDetailsController
);

// Account transaction history
adminRouters.get(
     "/accounts/:accountId/transactions",
     adminAuth,
     adminController.getAccountTransactionHistoryController
);

// Block / Unblock account
adminRouters.patch(
     "/accounts/:accountId/block",
     adminAuth,
     adminController.blockAccountController
);

adminRouters.patch(
     "/accounts/:accountId/unblock",
     adminAuth,
     adminController.unblockAccountController
);

// Restrict / Unrestrict debit
adminRouters.patch(
     "/accounts/:accountId/restrict-debit",
     adminAuth,
     adminController.adminRestrictDebitController
);

adminRouters.patch(
     "/accounts/:accountId/unrestrict-debit",
     adminAuth,
     adminController.adminUnrestrictDebitController
);


// ==========================================
// ADMIN: ACCOUNT OPENING REQUESTS
// ==========================================

adminRouters.get(
     "/account-requests",
     adminAuth,
     adminController.getAccountRequestsController
);

adminRouters.patch(
     "/account-requests/:accountId",
     adminAuth,
     adminController.reviewAccountRequestController
);


// ==========================================
// ADMIN: ACCOUNT CLOSING REQUESTS
// ==========================================

adminRouters.patch(
     "/account-close-request/:id/approve",
     adminAuth,
     adminController.approvedAccountCloseRequestController
);

adminRouters.patch(
     "/account-close-request/:id/reject",
     adminAuth,
     adminController.rejectedAccountCloseRequestController
);


// ==========================================
// ADMIN: CUSTOMER ACCOUNTS
// ==========================================

// Get all customer accounts
adminRouters.get(
     "/customer-accounts",
     adminAuth,
     adminController.getAllCustomerAccountsController
);

// Individual customer account
adminRouters.get(
     "/customer-accounts/:accountId",
     adminAuth,
     adminController.getCustomerAccountController
);


// ==========================================
// ADMIN: CASH DEPOSIT TRANSACTIONS
// ==========================================

adminRouters.get(
     "/cash-deposit-transactions",
     adminAuth,
     adminController.getCashDepositTransactionsController
);


// ==========================================
// ADMIN: LEDGER ENTRIES
// ==========================================

adminRouters.get(
     "/ledger-entries",
     adminAuth,
     adminController.getLedgerEntriesController
);


// ==========================================
// ADMIN: CARD MANAGEMENT
// ==========================================

// Card statistics
adminRouters.get(
     "/cards/stats",
     adminAuth,
     adminController.getCardStatsController
);

// Get all cards
adminRouters.get(
     "/cards",
     adminAuth,
     adminController.getAllCardsController
);

// Card opening requests
adminRouters.get(
     "/cards/requests",
     adminAuth,
     adminController.getCardRequestsController
);

adminRouters.patch(
     "/cards/requests/:cardId",
     adminAuth,
     adminController.reviewCardRequestController
);

// Card closure requests
adminRouters.get(
     "/cards/closure-requests",
     adminAuth,
     adminController.getCardClosureRequestsController
);

adminRouters.patch(
     "/cards/closure-requests/:cardId",
     adminAuth,
     adminController.reviewCardClosureRequestController
);

// Individual card details
adminRouters.get(
     "/cards/:cardId",
     adminAuth,
     adminController.getCardDetailsController
);

// Block / Unblock card
adminRouters.patch(
     "/cards/:cardId/block",
     adminAuth,
     adminController.blockCardController
);

adminRouters.patch(
     "/cards/:cardId/unblock",
     adminAuth,
     adminController.unblockCardController
);


// ==========================================
// ADMIN: CONTACT CHANGE REQUESTS
// ==========================================

adminRouters.get(
     "/contact-change-requests",
     adminAuth,
     adminController.adminGetContactChangeRequestsController
);

adminRouters.patch(
     "/contact-change-requests/:requestId",
     adminAuth,
     adminController.adminReviewContactChangeRequestController
);


// ==========================================
// ADMIN: SETTINGS - PROFILE
// ==========================================

adminRouters.get(
     "/settings/profile",
     adminAuth,
     adminSettingsController.getAdminProfileController
);

adminRouters.patch(
     "/settings/profile",
     adminAuth,
     adminSettingsController.updateAdminProfileController
);

adminRouters.post(
     "/settings/profile/image",
     adminAuth,
     upload.single("profileImage"),
     userController.uploadUserProfileImageController
);

adminRouters.get(
     "/settings/profile/image",
     adminAuth,
     userController.fetchUserProfileImageController
);

adminRouters.delete(
     "/settings/profile/image",
     adminAuth,
     userController.deleteUserProfileImageController
);

// ADMIN EMAIL CHANGE - REQUEST OTP
adminRouters.post(
     "/settings/contact/email/request",
     adminAuth,
     adminSettingsController.requestAdminEmailChangeOTPController
);

// ADMIN EMAIL CHANGE - VERIFY OTP
adminRouters.post(
     "/settings/contact/email/verify",
     adminAuth,
     adminSettingsController.verifyAdminEmailChangeOTPController
);

adminRouters.post(
     "/settings/contact/email/resend",
     adminAuth,
     adminSettingsController.resendAdminEmailChangeOTPController
)


// Password Management
adminRouters.post(
     "/settings/change-password",
     adminAuth,
     authController.changePasswordController
);


// ==========================================
// ADMIN: SESSION MANAGEMENT
// ==========================================

// Get all active customer sessions
adminRouters.get(
     "/users/sessions/active-sessions",
     adminAuth,
     adminController.getAllActiveUserSessionsController
);

// Revoke all customer sessions
adminRouters.delete(
     "/users/sessions",
     adminAuth,
     adminController.revokeAllUserSessionsController
);

// Selected user's active sessions
adminRouters.get(
     "/users/:userId/sessions",
     adminAuth,
     adminController.getUserActiveSessionsController
);

// Revoke selected user's session
adminRouters.delete(
     "/users/:userId/sessions/:sessionId",
     adminAuth,
     adminController.revokeUserSessionController
);


module.exports = adminRouters;
