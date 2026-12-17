
const express = require("express");

const router = express.Router();

const authMiddleware = require("../middlewares/auth.middleware.js");
const accountController = require("../controllers/account.controller.js");

const userAuth = authMiddleware.authMiddleware;


// ==========================================
// ACCOUNT: CREATE & FETCH
// ==========================================

// Create account application
router.post(
     "/createAccount",
     userAuth,
     accountController.createAccountController
);

// Get all logged-in user's accounts
router.get(
     "/getUserAccounts",
     userAuth,
     accountController.getUserAccountController
);


// ==========================================
// ACCOUNT: BALANCE
// ==========================================

// Fetch account balance
router.get(
     "/fetchBalance",
     userAuth,
     accountController.fetchAccountBalanceController
);

// Fetch single account balance
router.get(
     "/fetchBalance/:accountNumber",
     userAuth,
     accountController.fetchSingleAccountBalanceController
);


// ==========================================
// ACCOUNT: RECEIVER VERIFICATION
// ==========================================

// Verify receiver account
router.post(
     "/verifyReceiverAccount",
     userAuth,
     accountController.verifyReceiverAccount
);


// ==========================================
// ACCOUNT: DEBIT RESTRICTION
// ==========================================

// Restrict debit
router.patch(
     "/:accountId/restrict-debit",
     userAuth,
     accountController.restrictDebitController
);

// Unrestrict debit
router.patch(
     "/:accountId/unrestrict-debit",
     userAuth,
     accountController.unrestrictDebitController
);


// ==========================================
// ACCOUNT: CLOSURE REQUESTS
// ==========================================

// Submit account closure request
router.post(
     "/:id/close-request",
     userAuth,
     accountController.accountCloseRequestController
);

// Cancel account closure request
router.patch(
     "/account-close-request/:id/cancle",
     userAuth,
     accountController.cancleAccountCloseRequestController
);

// Close account
router.delete(
     "/closeAccount/:accountNumber",
     userAuth,
     accountController.closeAccountController
);


module.exports = router;
