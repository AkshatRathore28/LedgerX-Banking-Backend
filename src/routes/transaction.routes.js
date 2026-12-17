
const { Router } = require("express");

const transactionRoutes = Router();

const authMiddleware = require("../middlewares/auth.middleware.js");
const transactionController = require("../controllers/transaction.controller.js");

const userAuth = authMiddleware.authMiddleware;
const systemUserAuth = authMiddleware.authMiddlewareForSystemUser;


// ==========================================
// CUSTOMER: TRANSACTIONS
// ==========================================

// Get logged-in user's transactions
transactionRoutes.get(
     "/",
     userAuth,
     transactionController.getUserTransactions
);

// Create customer transaction
transactionRoutes.post(
     "/",
     userAuth,
     transactionController.createTransaction
);


// ==========================================
// SYSTEM USER: CASH DEPOSIT
// ==========================================

// Create cash deposit transaction
transactionRoutes.post(
     "/system/cash-deposit",
     systemUserAuth,
     transactionController.createCashDepositTransaction
);


module.exports = transactionRoutes;
