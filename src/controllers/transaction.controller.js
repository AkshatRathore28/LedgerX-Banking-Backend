
const mongoose = require("mongoose");

const accountModel = require("../models/account.model.js");
const transactionModel = require("../models/transaction.model.js");
const ledgerModel = require("../models/ledger.model.js");

// --------------------------------------------------
// HELPER FUNCTIONS
// --------------------------------------------------

const sendError = (res, statusCode, message) => {
    return res.status(statusCode).json({ message });
};

const isValidAmount = (amount) => {
    const parsedAmount = Number(amount);

    return (
        amount !== "" &&
        amount !== null &&
        amount !== undefined &&
        Number.isFinite(parsedAmount) &&
        parsedAmount > 0
    );
};

const getBalanceInSession = async (accountId, session) => {
    const balanceData = await ledgerModel.aggregate([
        {
            $match: {
                account: new mongoose.Types.ObjectId(accountId),
            },
        },
        {
            $group: {
                _id: null,
                totalDebit: {
                    $sum: {
                        $cond: [
                            { $eq: ["$type", "DEBIT"] },
                            "$amount",
                            0,
                        ],
                    },
                },
                totalCredit: {
                    $sum: {
                        $cond: [
                            { $eq: ["$type", "CREDIT"] },
                            "$amount",
                            0,
                        ],
                    },
                },
            },
        },
        {
            $project: {
                _id: 0,
                balance: {
                    $subtract: ["$totalCredit", "$totalDebit"],
                },
            },
        },
    ]).session(session);

    return balanceData.length ? balanceData[0].balance : 0;
};

// Write-lock: same sender account par concurrent transactions ko serialize karta hai.
const lockSenderAccount = async (accountId, session) => {
    const lockResult = await accountModel.updateOne(
        {
            _id: accountId,
            status: "ACTIVE",
        },
        {
            $inc: { balanceVersion: 1 },
        },
        { session }
    );

    if (lockResult.modifiedCount !== 1) {
        const error = new Error(
            "Sender account is not active or could not be locked."
        );
        error.statusCode = 400;
        throw error;
    }
};

const getExistingTransaction = async (
    idempotencyKey,
    senderAccount,
    receiverAccount,
    amount
) => {
    const existingTransaction = await transactionModel.findOne({
        idempotencyKey,
    });

    if (!existingTransaction) return null;

    // Same key ko different transaction details ke saath reuse nahi kar sakte.
    const sameRequest =
        existingTransaction.senderAccount.toString() === senderAccount.toString() &&
        existingTransaction.receiverAccount.toString() === receiverAccount.toString() &&
        Number(existingTransaction.amount) === Number(amount);

    if (!sameRequest) {
        const error = new Error(
            "This idempotency key has already been used for another transaction."
        );
        error.statusCode = 409;
        throw error;
    }

    return existingTransaction;
};

// --------------------------------------------------
// 1. CREATE USER TRANSACTION
// --------------------------------------------------

async function createTransaction(req, res) {
    let session;

    try {
        const {
            senderAccount,
            receiverAccount,
            amount,
            idempotencyKey,
        } = req.body;

        // 1. Required fields
        if (
            !senderAccount ||
            !receiverAccount ||
            amount === undefined ||
            amount === null ||
            !idempotencyKey
        ) {
            return sendError(
                res,
                400,
                "senderAccount, receiverAccount, amount and idempotencyKey are required."
            );
        }

        // 2. Validate account IDs
        if (
            !mongoose.Types.ObjectId.isValid(senderAccount) ||
            !mongoose.Types.ObjectId.isValid(receiverAccount)
        ) {
            return sendError(res, 400, "Invalid sender or receiver account ID.");
        }

        // 3. Validate amount
        if (!isValidAmount(amount)) {
            return sendError(
                res,
                400,
                "Transaction amount must be a valid number greater than zero."
            );
        }

        const transferAmount = Number(amount);

        // Avoid floating-point amounts with more than 2 decimal places.
        if (Math.round(transferAmount * 100) !== transferAmount * 100) {
            return sendError(
                res,
                400,
                "Transaction amount can have a maximum of 2 decimal places."
            );
        }

        // 4. Validate idempotency key
        if (
            typeof idempotencyKey !== "string" ||
            !idempotencyKey.trim() ||
            idempotencyKey.length > 128
        ) {
            return sendError(res, 400, "Invalid idempotencyKey.");
        }

        const cleanIdempotencyKey = idempotencyKey.trim();

        // 5. Sender must belong to logged-in user
        const senderUserAccount = await accountModel.findOne({
            _id: senderAccount,
            user: req.user._id,
        });

        if (!senderUserAccount) {
            return sendError(
                res,
                404,
                "Sender account not found or does not belong to you."
            );
        }

        // 6. Receiver account must exist
        const receiverUserAccount = await accountModel.findById(
            receiverAccount
        );

        if (!receiverUserAccount) {
            return sendError(res, 404, "Receiver account not found.");
        }

        // 7. Prevent self-transfer
        if (
            senderUserAccount._id.toString() ===
            receiverUserAccount._id.toString()
        ) {
            return sendError(
                res,
                400,
                "You cannot transfer funds to your own account."
            );
        }

        // 8. Validate account status
        const allowedReceiverStatuses = ["ACTIVE", "DEBIT_RESTRICTED"];

        if (!allowedReceiverStatuses.includes(receiverUserAccount.status)) {
            return sendError(
                res,
                400,
                "Receiver account is not eligible to receive funds."
            );
        }

        if (receiverUserAccount.status !== "ACTIVE") {
            return sendError(
                res,
                400,
                "Receiver account is not active."
            );
        }

        // 9. Currency validation
        if (senderUserAccount.currency !== receiverUserAccount.currency) {
            return sendError(
                res,
                400,
                "Transfers between different currencies are not supported."
            );
        }

        // 10. Idempotency check
        const existingTransaction = await getExistingTransaction(
            cleanIdempotencyKey,
            senderAccount,
            receiverAccount,
            transferAmount
        );

        if (existingTransaction) {
            if (existingTransaction.status === "COMPLETED") {
                return res.status(200).json({
                    message: "Transaction already processed successfully.",
                    transaction: existingTransaction,
                });
            }

            if (existingTransaction.status === "PENDING") {
                return res.status(409).json({
                    message: "This transaction is already being processed.",
                });
            }

            return res.status(409).json({
                message:
                    "This idempotency key belongs to a transaction that was not completed. Please generate a new key.",
            });
        }

        // 11. Start MongoDB transaction
        session = await mongoose.startSession();

        let completedTransaction;

        await session.withTransaction(
            async () => {
                // Lock sender account to prevent concurrent overspending.
                await lockSenderAccount(senderAccount, session);

                // Re-fetch accounts inside transaction.
                const sender = await accountModel.findOne({
                    _id: senderAccount,
                    user: req.user._id,
                    status: "ACTIVE",
                }).session(session);

                const receiver = await accountModel.findOne({
                    _id: receiverAccount,
                    status: { $in: ["ACTIVE", "DEBIT_RESTRICTED"] },
                }).session(session);

                if (!sender || !receiver) {
                    const error = new Error(
                        "Sender or receiver account is 1longer active."
                    );
                    error.statusCode = 400;
                    throw error;
                }

                if (sender._id.toString() === receiver._id.toString()) {
                    const error = new Error(
                        "You cannot transfer funds to your own account."
                    );
                    error.statusCode = 400;
                    throw error;
                }

                if (sender.currency !== receiver.currency) {
                    const error = new Error(
                        "Currency mismatch between sender and receiver."
                    );
                    error.statusCode = 400;
                    throw error;
                }

                // Calculate balance inside the same transaction/session.
                const currentBalance = await getBalanceInSession(
                    sender._id,
                    session
                );

                if (currentBalance < transferAmount) {
                    const error = new Error(
                        `Insufficient balance. Available balance: ${currentBalance}.`
                    );
                    error.statusCode = 400;
                    throw error;
                }

                // Create transaction record.
                const [transaction] = await transactionModel.create(
                    [
                        {
                            senderAccount: sender._id,
                            senderAccountHolder: sender.accountHolder,
                            senderAccountNumber: sender.accountNumber,

                            receiverAccount: receiver._id,
                            receiverAccountHolder: receiver.accountHolder,
                            receiverAccountNumber: receiver.accountNumber,

                            amount: transferAmount,
                            idempotencyKey: cleanIdempotencyKey,
                            status: "PENDING",
                        },
                    ],
                    { session }
                );

                // Debit entry
                await ledgerModel.create(
                    [
                        {
                            account: sender._id,
                            accountHolder: sender.accountHolder,
                            accountNumber: sender.accountNumber,
                            amount: transferAmount,
                            transaction: transaction._id,
                            type: "DEBIT",
                        },
                    ],
                    { session }
                );

                // Credit entry
                await ledgerModel.create(
                    [
                        {
                            account: receiver._id,
                            accountHolder: receiver.accountHolder,
                            accountNumber: receiver.accountNumber,
                            amount: transferAmount,
                            transaction: transaction._id,
                            type: "CREDIT",
                        },
                    ],
                    { session }
                );

                // Update transaction status.
                transaction.status = "COMPLETED";
                await transaction.save({ session });

                completedTransaction = transaction.toObject();
            },
            {
                readPreference: "primary",
                readConcern: { level: "snapshot" },
                writeConcern: { w: "majority" },
            }
        );

        return res.status(201).json({
            success: true,
            message: "Transaction completed successfully.",
            transaction: completedTransaction,
        });

    } catch (error) {
        console.error("Create Transaction Error:", error);

        // Duplicate idempotency key race condition.
        if (error.code === 11000) {
            return sendError(
                res,
                409,
                "This transaction request has already been processed or is being processed."
            );
        }

        return sendError(
            res,
            error.statusCode || 500,
            error.statusCode
                ? error.message
                : "Unable to process transaction. Please try again."
        );

    } finally {
        if (session) {
            await session.endSession();
        }
    }
}

// --------------------------------------------------
// 2. CREATE INITIAL FUND TRANSACTION (SYSTEM USER)
// --------------------------------------------------


// --------------------------------------------------
// 2. CREATE CASH DEPOSIT TRANSACTION (SYSTEM USER)
// --------------------------------------------------


async function createCashDepositTransaction(req, res) {
    let session;

    try {
        const {
            receiverAccount,
            amount,
            idempotencyKey,
            description = "",
        } = req.body;

        // 1. Required fields
        if (
            !receiverAccount ||
            amount === undefined ||
            amount === null ||
            !idempotencyKey
        ) {
            return sendError(
                res,
                400,
                "receiverAccount, amount and idempotencyKey are required."
            );
        }

        // 2. Validate customer account number
        const receiverAccountNumber = String(receiverAccount).trim();

        if (!/^\d{12}$/.test(receiverAccountNumber)) {
            return sendError(
                res,
                400,
                "Invalid customer account number."
            );
        }

        // 3. Validate amount
        if (!isValidAmount(amount)) {
            return sendError(
                res,
                400,
                "Cash deposit amount must be a valid number greater than zero."
            );
        }

        const depositAmount = Number(amount);

        if (Math.round(depositAmount * 100) !== depositAmount * 100) {
            return sendError(
                res,
                400,
                "Amount can have a maximum of 2 decimal places."
            );
        }

        // 4. Validate idempotency key
        if (
            typeof idempotencyKey !== "string" ||
            !idempotencyKey.trim() ||
            idempotencyKey.length > 128
        ) {
            return sendError(res, 400, "Invalid idempotencyKey.");
        }

        const cleanIdempotencyKey = idempotencyKey.trim();

        // 5. Validate description
        if (
            typeof description !== "string" ||
            description.length > 250
        ) {
            return sendError(res, 400, "Invalid transaction description.");
        }

        // 6. Find customer account using account number
        const receiverUserAccount = await accountModel.findOne({
            accountNumber: receiverAccountNumber,
            accountCategory: "CUSTOMER",
            status: "ACTIVE",
        });

        if (!receiverUserAccount) {
            return sendError(
                res,
                404,
                "Active customer account not found."
            );
        }

        // 7. Find shared Cash-in-Hand account
        const cashInHandAccount = await accountModel.findOne({
            accountCategory: "CASH_IN_HAND",
            systemAccountKey: "CASH_IN_HAND",
            status: "ACTIVE",
        });

        if (!cashInHandAccount) {
            return sendError(
                res,
                404,
                "Shared Cash-in-Hand account not found. Please contact system administrator."
            );
        }

        // 8. Validate account details
        if (
            !cashInHandAccount.accountNumber ||
            !receiverUserAccount.accountNumber
        ) {
            return sendError(
                res,
                400,
                "Sender or receiver account number is missing."
            );
        }

        // 9. Currency validation
        if (cashInHandAccount.currency !== receiverUserAccount.currency) {
            return sendError(
                res,
                400,
                "Currency mismatch between Cash-in-Hand and customer account."
            );
        }

        // 10. Idempotency check
        const existingTransaction = await getExistingTransaction(
            cleanIdempotencyKey,
            cashInHandAccount._id,
            receiverUserAccount._id,
            depositAmount
        );

        if (existingTransaction) {
            if (existingTransaction.transactionType !== "CASH_DEPOSIT") {
                return sendError(
                    res,
                    409,
                    "This idempotency key belongs to another transaction type."
                );
            }

            if (existingTransaction.status === "COMPLETED") {
                return res.status(200).json({
                    success: true,
                    message: "Cash deposit already processed successfully.",
                    transaction: existingTransaction,
                });
            }

            return sendError(
                res,
                409,
                "This idempotency key has already been used."
            );
        }

        // 11. Start MongoDB transaction
        session = await mongoose.startSession();

        let completedTransaction;

        await session.withTransaction(
            async () => {
                // Lock shared Cash-in-Hand account
                await lockSenderAccount(cashInHandAccount._id, session);

                // Re-fetch both accounts inside transaction
                const sender = await accountModel.findOne({
                    _id: cashInHandAccount._id,
                    accountCategory: "CASH_IN_HAND",
                    systemAccountKey: "CASH_IN_HAND",
                    status: "ACTIVE",
                }).session(session);

                const receiver = await accountModel.findOne({
                    accountNumber: receiverAccountNumber,
                    accountCategory: "CUSTOMER",
                    status: "ACTIVE",
                }).session(session);

                if (!sender || !receiver) {
                    const error = new Error(
                        "Cash-in-Hand or customer account is no longer active."
                    );
                    error.statusCode = 400;
                    throw error;
                }

                if (sender.currency !== receiver.currency) {
                    const error = new Error("Currency mismatch.");
                    error.statusCode = 400;
                    throw error;
                }

                if (!sender.accountNumber || !receiver.accountNumber) {
                    const error = new Error(
                        "Sender or receiver account number is missing."
                    );
                    error.statusCode = 400;
                    throw error;
                }

                // Create cash deposit transaction
                const [transaction] = await transactionModel.create(
                    [
                        {
                            transactionType: "CASH_DEPOSIT",

                            senderAccount: sender._id,
                            senderAccountHolder: sender.accountHolder,
                            senderAccountNumber: sender.accountNumber,

                            receiverAccount: receiver._id,
                            receiverAccountHolder: receiver.accountHolder,
                            receiverAccountNumber: receiver.accountNumber,

                            performedBy: req.user._id,
                            description: description.trim(),

                            amount: depositAmount,
                            idempotencyKey: cleanIdempotencyKey,
                            status: "PENDING",
                        },
                    ],
                    { session }
                );

                // Debit Cash-in-Hand
                await ledgerModel.create(
                    [
                        {
                            account: sender._id,
                            accountHolder: sender.accountHolder,
                            accountNumber: sender.accountNumber,
                            amount: depositAmount,
                            transaction: transaction._id,
                            type: "DEBIT",
                        },
                    ],
                    { session }
                );

                // Credit Customer Account
                await ledgerModel.create(
                    [
                        {
                            account: receiver._id,
                            accountHolder: receiver.accountHolder,
                            accountNumber: receiver.accountNumber,
                            amount: depositAmount,
                            transaction: transaction._id,
                            type: "CREDIT",
                        },
                    ],
                    { session }
                );

                // Mark transaction completed
                transaction.status = "COMPLETED";
                await transaction.save({ session });

                completedTransaction = transaction.toObject();
            },
            {
                readPreference: "primary",
                readConcern: { level: "snapshot" },
                writeConcern: { w: "majority" },
            }
        );

        return res.status(201).json({
            success: true,
            message: "Cash deposited successfully.",
            transaction: completedTransaction,
        });

    } catch (error) {
        console.error("Cash Deposit Transaction Error:", error);

        if (error.code === 11000) {
            return sendError(
                res,
                409,
                "This cash deposit request has already been processed."
            );
        }

        return sendError(
            res,
            error.statusCode || 500,
            error.statusCode
                ? error.message
                : "Unable to process cash deposit. Please try again."
        );

    } finally {
        if (session) {
            await session.endSession();
        }
    }
}



// --------------------------------------------------
// 3. GET USER TRANSACTIONS
// --------------------------------------------------

async function getUserTransactions(req, res) {
    try {
        const {
            accountId,
            fromDate,
            toDate,
            type,
            status,
            search,
            page = 1,
            limit = 10,
        } = req.query;

        // 1. Validate account ID
        if (!accountId || !mongoose.Types.ObjectId.isValid(accountId)) {
            return sendError(res, 400, "Valid accountId is required.");
        }

        // 2. Verify account ownership
        const selectedAccount = await accountModel.findOne({
            _id: accountId,
            user: req.user._id,
        });

        if (!selectedAccount) {
            return sendError(
                res,
                404,
                "Account not found or unauthorized access."
            );
        }

        // 3. Base filter
        const conditions = [
            {
                $or: [
                    { senderAccount: accountId },
                    { receiverAccount: accountId },
                ],
            },
        ];

        // 4. Transaction type filter
        if (type && type.toUpperCase() !== "ALL") {
            const normalizedType = type.toUpperCase();

            if (!["DEBIT", "CREDIT"].includes(normalizedType)) {
                return sendError(res, 400, "Invalid transaction type.");
            }

            conditions.push({
                [normalizedType === "DEBIT"
                    ? "senderAccount"
                    : "receiverAccount"]: accountId,
            });
        }

        // 5. Status filter
        const validStatuses = [
            "PENDING",
            "COMPLETED",
            "FAILED",
            "REVERSED",
        ];

        if (status && status.toUpperCase() !== "ALL") {
            const normalizedStatus = status.toUpperCase();

            if (!validStatuses.includes(normalizedStatus)) {
                return sendError(res, 400, "Invalid transaction status.");
            }

            conditions.push({ status: normalizedStatus });
        }

        // 6. Date filter
        if (fromDate || toDate) {
            const dateFilter = {};

            if (fromDate) {
                const startDate = new Date(`${fromDate}T00:00:00.000Z`);

                if (Number.isNaN(startDate.getTime())) {
                    return sendError(res, 400, "Invalid fromDate.");
                }

                dateFilter.$gte = startDate;
            }

            if (toDate) {
                const endDate = new Date(`${toDate}T23:59:59.999Z`);

                if (Number.isNaN(endDate.getTime())) {
                    return sendError(res, 400, "Invalid toDate.");
                }

                dateFilter.$lte = endDate;
            }

            if (
                dateFilter.$gte &&
                dateFilter.$lte &&
                dateFilter.$gte > dateFilter.$lte
            ) {
                return sendError(
                    res,
                    400,
                    "fromDate cannot be after toDate."
                );
            }

            conditions.push({ createdAt: dateFilter });
        }

        // 7. Search filter
        if (typeof search === "string" && search.trim()) {
            const searchValue = search.trim();

            // Escape regex special characters.
            const escapedSearch = searchValue.replace(
                /[.*+?^${}()|[\]\\]/g,
                "\\$&"
            );

            const searchConditions = [
                {
                    senderAccountHolder: {
                        $regex: escapedSearch,
                        $options: "i",
                    },
                },
                {
                    receiverAccountHolder: {
                        $regex: escapedSearch,
                        $options: "i",
                    },
                },
                {
                    senderAccountNumber: {
                        $regex: escapedSearch,
                        $options: "i",
                    },
                },
                {
                    receiverAccountNumber: {
                        $regex: escapedSearch,
                        $options: "i",
                    },
                },
            ];

            if (mongoose.Types.ObjectId.isValid(searchValue)) {
                searchConditions.push({ _id: searchValue });
            }

            conditions.push({ $or: searchConditions });
        }

        const filter = { $and: conditions };

        // 8. Pagination validation
        const requestedPage = Number(page);
        const requestedLimit = Number(limit);

        if (
            !Number.isInteger(requestedPage) ||
            requestedPage < 1 ||
            !Number.isInteger(requestedLimit) ||
            requestedLimit < 1
        ) {
            return sendError(
                res,
                400,
                "Page and limit must be positive integers."
            );
        }

        const currentPage = requestedPage;
        const pageLimit = Math.min(requestedLimit, 100);
        const skip = (currentPage - 1) * pageLimit;

        // 9. Fetch transactions
        const [transactions, totalTransactions] = await Promise.all([
            transactionModel
                .find(filter)
                .populate("senderAccount", "accountNumber accountType")
                .populate("receiverAccount", "accountNumber accountType")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(pageLimit)
                .lean(),

            transactionModel.countDocuments(filter),
        ]);

        // 10. Determine debit / credit for selected account
        const formattedTransactions = transactions.map((transaction) => {
            const isDebit =
                transaction.senderAccount?._id?.toString() === accountId;

            return {
                ...transaction,
                type: isDebit ? "DEBIT" : "CREDIT",
            };
        });

        return res.status(200).json({
            success: true,
            message: "Transactions fetched successfully.",

            selectedAccount: {
                _id: selectedAccount._id,
                accountNumber: selectedAccount.accountNumber,
                accountType: selectedAccount.accountType,
            },

            transactions: formattedTransactions,
            totalTransactions,
            currentPage,
            totalPages: Math.ceil(totalTransactions / pageLimit),
        });

    } catch (error) {
        console.error("Get User Transactions Error:", error);

        return sendError(
            res,
            500,
            "Unable to fetch transactions."
        );
    }
}

// --------------------------------------------------
// EXPORT CONTROLLERS
// --------------------------------------------------

module.exports = {
    createTransaction,
    createCashDepositTransaction,
    getUserTransactions,
};
