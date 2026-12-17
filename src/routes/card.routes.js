
const express = require("express");

const router = express.Router();

const authMiddleware = require("../middlewares/auth.middleware.js");
const cardController = require("../controllers/card.controller.js");

const userAuth = authMiddleware.authMiddleware;


// ==========================================
// CARD: REQUESTS & FETCH
// ==========================================

// Request a new debit card
router.post(
     "/request",
     userAuth,
     cardController.requestCardController
);

// Fetch user's card requests
router.get(
     "/myRequests",
     userAuth,
     cardController.getMyCardRequestsController
);

// Fetch user's issued cards
router.get(
     "/myCards",
     userAuth,
     cardController.getMyCardsController
);


// ==========================================
// CARD: ACTIVATION & STATUS MANAGEMENT
// ==========================================

// Activate approved debit card
router.patch(
     "/activate/:cardId",
     userAuth,
     cardController.activateCardController
);

// Freeze card
router.patch(
     "/freeze/:cardId",
     userAuth,
     cardController.freezeCardController
);

// Unfreeze card
router.patch(
     "/unfreeze/:cardId",
     userAuth,
     cardController.unfreezeCardController
);

// Permanently close card
router.patch(
     "/close/:cardId",
     userAuth,
     cardController.closeCardController
);


// ==========================================
// CARD: TRANSACTION SETTINGS
// ==========================================

// Update card daily limit
router.patch(
     "/limit/:cardId",
     userAuth,
     cardController.updateCardDailyLimitController
);

// Update online transactions
router.patch(
     "/online-transactions/:cardId",
     userAuth,
     cardController.updateOnlineTransactionsController
);

// Update international transactions
router.patch(
     "/international-transactions/:cardId",
     userAuth,
     cardController.updateInternationalTransactionsController
);

// Update contactless payments
router.patch(
     "/contactless/:cardId",
     userAuth,
     cardController.updateContactlessPaymentsController
);


// ==========================================
// CARD: PIN MANAGEMENT
// ==========================================

// Set card PIN
router.patch(
     "/set-pin/:cardId",
     userAuth,
     cardController.setCardPinController
);

// Change card PIN
router.patch(
     "/change-pin/:cardId",
     userAuth,
     cardController.changeCardPinController
);


// ==========================================
// CARD: FORGOT & RESET PIN
// ==========================================

// Send card PIN reset OTP
router.post(
     "/forgot-pin/:cardId",
     userAuth,
     cardController.sendCardPinResetOTPController
);

// Verify card PIN reset OTP
router.post(
     "/verify-pin-otp/:cardId",
     userAuth,
     cardController.verifyCardPinOTPController
);

// Reset card PIN
router.patch(
     "/reset-pin/:cardId",
     userAuth,
     cardController.resetCardPinController
);


// ==========================================
// CARD: SECURITY & DETAILS
// ==========================================

// View card details
router.post(
     "/view-details/:cardId",
     userAuth,
     cardController.viewCardDetailsController
);


module.exports = router;
