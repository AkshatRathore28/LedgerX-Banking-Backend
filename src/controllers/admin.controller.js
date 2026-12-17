const accountModel = require("../models/account.model.js");
const accountCloseRequestModel = require("../models/accountCloseRequest.model.js");
const transactionModel = require("../models/transaction.model.js");
const userModel = require("../models/user.model.js");
const contactChangeRequestModel = require("../models/contactChangeRequest.model.js");
const cardModel = require("../models/card.model.js");
const refreshTokenModel = require("../models/refreshToken.model.js");
const ledgerModel = require("../models/ledger.model.js");
// const mongoose = require("mongoose");
// const asyncHandler = require("express-async-handler");

// const accountModel = require("../models/account.model.js");
// const transactionModel = require("../models/transaction.model.js");

const mongoose = require("mongoose");
const crypto = require("crypto");

const {
    sendContactChangeVerificationEmail,
} = require("../services/email.service.js");




// ==========================================
// COMMON ASYNC HANDLER
// ==========================================

const asyncHandler = (controller) => {
    return async (req, res) => {
        try {
            await controller(req, res);
        } catch (error) {
            console.error("Admin Controller Error:", error);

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

            if (error.name === "CastError") {
                return res.status(400).json({
                    success: false,
                    message: "Invalid ID or input value."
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
// ADMIN: GET ALL ACCOUNTS
// ==========================================

const getUserAccounts = asyncHandler(async (req, res) => {
    const accountId = req.query._id;

    if (accountId && !mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account ID."
        });
    }

    const accounts = accountId
        ? await accountModel.findById(accountId)
            .populate("user", "name email mobile")
            .lean()
        : await accountModel.find()
            .populate("user", "name email mobile")
            .sort({ createdAt: -1 })
            .lean();

    if (!accounts || (Array.isArray(accounts) && accounts.length === 0)) {
        return res.status(404).json({
            success: false,
            message: "No account found."
        });
    }

    return res.status(200).json({
        success: true,
        message: "Accounts fetched successfully.",
        accounts
    });
});


// ==========================================
// ADMIN: GET ALL ACCOUNTS
// ==========================================
const getAllCustomerAccountsController = asyncHandler(async (req, res) => {
    const {
        search = "",
        accountType = "ALL",
        status = "ALL",
        page = 1,
        limit = 10
    } = req.query;

    // 1. Validate account type
    const validAccountTypes = ["ALL", "SAVING", "CURRENT"];

    if (!validAccountTypes.includes(accountType)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account type filter."
        });
    }

    // 2. Validate account status
    const validStatuses = [
        "ALL",
        "ACTIVE",
        "DEBIT_RESTRICTED",
        "BLOCKED",
        "CLOSED"
    ];

    if (!validStatuses.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account status filter."
        });
    }

    // 3. Pagination
    const pageNumber = Math.max(parseInt(page, 10) || 1, 1);

    const limitNumber = Math.min(
        Math.max(parseInt(limit, 10) || 10, 1),
        100
    );

    // 4. Only customer accounts
    const filter = {
        accountCategory: "CUSTOMER"
    };

    // Exclude account opening requests from Manage Accounts
    if (status === "ALL") {
        filter.status = {
            $nin: ["PENDING", "REJECTED"]
        };
    } else {
        filter.status = status;
    }

    // 5. Account type filter
    if (accountType !== "ALL") {
        filter.accountType = accountType;
    }

    // 6. Search by account number, holder or customer details
    const searchValue =
        typeof search === "string" ? search.trim() : "";

    if (searchValue) {
        const escapedSearch = searchValue.replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
        );

        const searchRegex = new RegExp(escapedSearch, "i");

        const matchingUserIds = await userModel.distinct("_id", {
            systemUser: { $ne: true },
            $or: [
                { name: searchRegex },
                { email: searchRegex },
                { mobile: searchRegex }
            ]
        });

        filter.$or = [
            { accountNumber: searchRegex },
            { accountHolder: searchRegex },
            { user: { $in: matchingUserIds } }
        ];
    }

    // 7. Fetch accounts and total count
    const [accounts, total] = await Promise.all([
        accountModel.find(filter)
            .select(
                "_id user accountHolder accountNumber accountType accountCategory normalBalance status previousStatus blockedByUser currency ifscCode createdAt updatedAt"
            )
            .populate("user", "name email mobile status")
            .sort({ createdAt: -1 })
            .skip((pageNumber - 1) * limitNumber)
            .limit(limitNumber)
            .lean(),

        accountModel.countDocuments(filter)
    ]);

    // 8. Calculate balances using ledger entries
    const accountIds = accounts.map(account => account._id);

    const ledgerBalances = accountIds.length
        ? await ledgerModel.aggregate([
            {
                $match: {
                    account: { $in: accountIds }
                }
            },
            {
                $group: {
                    _id: "$account",

                    totalDebit: {
                        $sum: {
                            $cond: [
                                { $eq: ["$type", "DEBIT"] },
                                "$amount",
                                0
                            ]
                        }
                    },

                    totalCredit: {
                        $sum: {
                            $cond: [
                                { $eq: ["$type", "CREDIT"] },
                                "$amount",
                                0
                            ]
                        }
                    }
                }
            }
        ])
        : [];

    // 9. Map balance to each account
    const balanceMap = new Map(
        ledgerBalances.map(item => [
            String(item._id),
            item
        ])
    );

    const formattedAccounts = accounts.map(account => {
        const ledgerBalance = balanceMap.get(String(account._id));

        const totalDebit = ledgerBalance?.totalDebit || 0;
        const totalCredit = ledgerBalance?.totalCredit || 0;

        const balance =
            account.normalBalance === "DEBIT"
                ? totalDebit - totalCredit
                : totalCredit - totalDebit;

        return {
            ...account,
            balance: Number(balance.toFixed(2))
        };
    });

    // 10. Response
    return res.status(200).json({
        success: true,
        message: "Customer accounts fetched successfully.",

        pagination: {
            total,
            page: pageNumber,
            limit: limitNumber,
            totalPages: Math.ceil(total / limitNumber)
        },

        accounts: formattedAccounts
    });
});


// ==========================================
// ADMIN: OVERVIEW ANALYTICS
// GET /api/admin/overview-analytics
// ==========================================


const getOverviewAnalyticsController = asyncHandler(async (req, res) => {
    const { period = "6months" } = req.query;

    const allowedPeriods = [
        "thisMonth",
        "6months",
        "12months",
        "allTime"
    ];

    if (!allowedPeriods.includes(period)) {
        return res.status(400).json({
            success: false,
            message: "Invalid analytics period."
        });
    }

    // Current date according to Indian Standard Time
    const now = new Date();

    const istNow = new Date(
        now.getTime() + (5.5 * 60 * 60 * 1000)
    );

    const currentYear = istNow.getUTCFullYear();
    const currentMonth = istNow.getUTCMonth();

    // Calculate starting month
    let monthsToFetch = 6;

    if (period === "thisMonth") {
        monthsToFetch = 1;
    } else if (period === "12months") {
        monthsToFetch = 12;
    }

    let startDate = null;

    if (period !== "allTime") {
        const startMonth = new Date(
            Date.UTC(
                currentYear,
                currentMonth - monthsToFetch + 1,
                1
            )
        );

        startDate = new Date(
            startMonth.getTime() - (5.5 * 60 * 60 * 1000)
        );
    }

    // End date = beginning of next month in IST
    const nextMonth = new Date(
        Date.UTC(currentYear, currentMonth + 1, 1)
    );

    const endDate = new Date(
        nextMonth.getTime() - (5.5 * 60 * 60 * 1000)
    );

    // Filters
    const userFilter = {
        systemUser: { $ne: true },
        createdAt: {
            $lt: endDate,
            ...(startDate && { $gte: startDate })
        }
    };

    const accountFilter = {
        accountCategory: "CUSTOMER",
        createdAt: {
            $lt: endDate,
            ...(startDate && { $gte: startDate })
        }
    };

    // Aggregate monthly users and accounts
    const [userStats, accountStats] = await Promise.all([
        userModel.aggregate([
            { $match: userFilter },
            {
                $group: {
                    _id: {
                        $dateToString: {
                            format: "%Y-%m",
                            date: "$createdAt",
                            timezone: "Asia/Kolkata"
                        }
                    },
                    count: { $sum: 1 }
                }
            }
        ]),

        accountModel.aggregate([
            { $match: accountFilter },
            {
                $group: {
                    _id: {
                        $dateToString: {
                            format: "%Y-%m",
                            date: "$createdAt",
                            timezone: "Asia/Kolkata"
                        }
                    },
                    count: { $sum: 1 }
                }
            }
        ])
    ]);

    // Convert aggregation results into Maps
    const userMap = new Map(
        userStats.map(item => [item._id, item.count])
    );

    const accountMap = new Map(
        accountStats.map(item => [item._id, item.count])
    );

    // Determine first month for All Time
    let firstMonthDate;

    if (period === "allTime") {
        const allMonthKeys = [
            ...userMap.keys(),
            ...accountMap.keys()
        ].sort();

        if (allMonthKeys.length > 0) {
            const [year, month] = allMonthKeys[0]
                .split("-")
                .map(Number);

            firstMonthDate = new Date(
                Date.UTC(year, month - 1, 1)
            );
        } else {
            firstMonthDate = new Date(
                Date.UTC(currentYear, currentMonth, 1)
            );
        }
    } else {
        firstMonthDate = new Date(
            Date.UTC(
                currentYear,
                currentMonth - monthsToFetch + 1,
                1
            )
        );
    }

    // Generate monthly chart data
    const months = [];

    const cursor = new Date(firstMonthDate);

    while (
        cursor.getUTCFullYear() < currentYear ||
        (
            cursor.getUTCFullYear() === currentYear &&
            cursor.getUTCMonth() <= currentMonth
        )
    ) {
        const year = cursor.getUTCFullYear();

        const monthNumber = String(
            cursor.getUTCMonth() + 1
        ).padStart(2, "0");

        const monthKey = `${year}-${monthNumber}`;

        const monthLabel = cursor.toLocaleString(
            "en-IN",
            {
                month: "short",
                timeZone: "UTC"
            }
        );

        months.push({
            month: monthKey,
            label: `${monthLabel} ${year}`,
            users: userMap.get(monthKey) || 0,
            accounts: accountMap.get(monthKey) || 0
        });

        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }

    return res.status(200).json({
        success: true,
        message: "Overview analytics fetched successfully.",
        period,
        timezone: "Asia/Kolkata",
        months
    });
});


// =====================================================
// ADMIN: GET CUSTOMER ACCOUNT DETAILS
// GET /api/admin/customer-accounts/:accountNumber
// =====================================================

const getCustomerAccountController = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    // Validate account number
    if (
        typeof accountId !== "string" ||
        !accountId.trim()
    ) {
        return res.status(400).json({
            success: false,
            message: "Valid account number is required."
        });
    }

    // Find only customer account
    const account = await accountModel.findOne({
        _id: accountId.trim(),
        accountCategory: "CUSTOMER"
    })
        .populate(
            "user",
            "name email mobile status dateOfBirth address"
        )
        .populate(
            "reviewedBy",
            "name email"
        );

    if (!account) {
        return res.status(404).json({
            success: false,
            message: "Customer account not found."
        });
    }

    // Calculate real-time balance from ledger entries
    const balance = await account.getBalance();

    const accountData = account.toObject();

    return res.status(200).json({
        success: true,
        message: "Customer account details fetched successfully.",
        account: {
            ...accountData,
            balance
        }
    });
});

// ==========================================
// GET CUSTOMER ACCOUNT DETAILS
// ==========================================

const getAccountDetailsController = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    if (!mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account ID.",
        });
    }

    const account = await accountModel.findOne({
        _id: accountId,
        accountCategory: "CUSTOMER",
    })
        .select(
            "_id user accountHolder accountType accountNumber ifscCode currency status normalBalance previousStatus debitRestrictionSource reviewedBy reviewedAt adminRemark blockedByUser createdAt updatedAt"
        )
        .populate("user", "_id name email mobile status")
        .populate("reviewedBy", "_id name email")
        .lean(false);

    if (!account) {
        return res.status(404).json({
            success: false,
            message: "Customer account not found.",
        });
    }

    // Balance ledger entries se calculate hoga.
    const balance = await account.getBalance();

    return res.status(200).json({
        success: true,
        message: "Account details fetched successfully.",
        account: {
            ...account.toObject(),
            balance,
        },
    });
});

// ==========================================
// ADMIN RESTRICT ACCOUNT DEBIT
// ==========================================

const adminRestrictDebitController = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    if (!mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account ID.",
        });
    }

    const account = await accountModel.findOne({
        _id: accountId,
        accountCategory: "CUSTOMER",
    }).select("_id user accountNumber accountType status debitRestrictionSource blockedByUser");

    if (!account) {
        return res.status(404).json({
            success: false,
            message: "Customer account not found.",
        });
    }

    if (account.blockedByUser) {
        return res.status(409).json({
            success: false,
            message: "This account is blocked through user-level blocking.",
        });
    }

    if (account.status !== "ACTIVE") {
        return res.status(409).json({
            success: false,
            message: "Only ACTIVE accounts can be debit restricted.",
        });
    }

    const updatedAccount = await accountModel.findOneAndUpdate(
        {
            _id: accountId,
            accountCategory: "CUSTOMER",
            status: "ACTIVE",
            blockedByUser: { $ne: true },
        },
        {
            $set: {
                status: "DEBIT_RESTRICTED",
                debitRestrictionSource: "ADMIN",
            },
            $inc: {
                balanceVersion: 1,
            },
        },
        {
            new: true,
            runValidators: true,
        }
    ).select(
        "_id accountHolder accountNumber accountType status debitRestrictionSource"
    );

    if (!updatedAccount) {
        return res.status(409).json({
            success: false,
            message: "Account status changed while restricting debit. Refresh and try again.",
        });
    }

    return res.status(200).json({
        success: true,
        message: "Account debit restricted successfully.",
        account: updatedAccount,
    });
});

// ==========================================
// ADMIN UNRESTRICT ACCOUNT DEBIT
// ==========================================

const adminUnrestrictDebitController = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    if (!mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account ID.",
        });
    }

    const account = await accountModel.findOne({
        _id: accountId,
        accountCategory: "CUSTOMER",
    }).select("_id accountNumber accountType status debitRestrictionSource blockedByUser");

    if (!account) {
        return res.status(404).json({
            success: false,
            message: "Customer account not found.",
        });
    }

    if (account.status !== "DEBIT_RESTRICTED") {
        return res.status(409).json({
            success: false,
            message: "Only DEBIT_RESTRICTED accounts can be unrestricted.",
        });
    }

    if (account.debitRestrictionSource !== "ADMIN") {
        return res.status(409).json({
            success: false,
            message: "This account was not debit restricted by admin.",
        });
    }

    const updatedAccount = await accountModel.findOneAndUpdate(
        {
            _id: accountId,
            accountCategory: "CUSTOMER",
            status: "DEBIT_RESTRICTED",
            debitRestrictionSource: "ADMIN",
        },
        {
            $set: {
                status: "ACTIVE",
                debitRestrictionSource: null,
            },
            $inc: {
                balanceVersion: 1,
            },
        },
        {
            new: true,
            runValidators: true,
        }
    ).select(
        "_id accountHolder accountNumber accountType status debitRestrictionSource"
    );

    if (!updatedAccount) {
        return res.status(409).json({
            success: false,
            message: "Account status changed while unrestricting debit. Refresh and try again.",
        });
    }

    return res.status(200).json({
        success: true,
        message: "Account debit restriction removed successfully.",
        account: updatedAccount,
    });
});

// ==========================================
// ADMIN: GET ALL USERS
// GET /api/admin/users
// ==========================================

const getUsersController = asyncHandler(async (req, res) => {
    const {
        search = "",
        status = "ALL",
        page = 1,
        limit = 10
    } = req.query;

    const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
    const limitNumber = Math.min(
        Math.max(parseInt(limit, 10) || 10, 1),
        100
    );

    const filter = {
        systemUser: { $ne: true }
    };

    if (status !== "ALL") {
        if (!["ACTIVE", "BLOCKED"].includes(status)) {
            return res.status(400).json({
                success: false,
                message: "Invalid user status filter."
            });
        }

        filter.status = status;
    }

    const searchValue = typeof search === "string"
        ? search.trim()
        : "";

    if (searchValue) {
        const escapedSearch = searchValue.replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
        );

        const searchRegex = new RegExp(escapedSearch, "i");

        filter.$or = [
            { name: searchRegex },
            { email: searchRegex },
            { mobile: searchRegex }
        ];
    }

    const [users, total] = await Promise.all([
        userModel.find(filter)
            .select(
                "_id name email mobile status isEmailVerified dateOfBirth address createdAt"
            )
            .sort({ createdAt: -1 })
            .skip((pageNumber - 1) * limitNumber)
            .limit(limitNumber)
            .lean(),

        userModel.countDocuments(filter)
    ]);

    return res.status(200).json({
        success: true,
        message: "Users fetched successfully.",
        pagination: {
            total,
            page: pageNumber,
            limit: limitNumber,
            totalPages: Math.ceil(total / limitNumber)
        },
        users
    });
});


// ==========================================
// ADMIN: USER STATISTICS
// GET /api/admin/users/stats
// ==========================================

const getUserStatsController = asyncHandler(async (req, res) => {
    const days = Math.min(
        Math.max(parseInt(req.query.days, 10) || 30, 1),
        365
    );

    const newUsersSince = new Date(
        Date.now() - days * 24 * 60 * 60 * 1000
    );

    const customerFilter = {
        systemUser: { $ne: true }
    };

    const [
        totalUsers,
        activeUsers,
        blockedUsers,
        newUsers
    ] = await Promise.all([
        userModel.countDocuments(customerFilter),

        userModel.countDocuments({
            ...customerFilter,
            status: "ACTIVE"
        }),

        userModel.countDocuments({
            ...customerFilter,
            status: "BLOCKED"
        }),

        userModel.countDocuments({
            ...customerFilter,
            createdAt: { $gte: newUsersSince }
        })
    ]);

    return res.status(200).json({
        success: true,
        message: "User statistics fetched successfully.",
        periodDays: days,
        stats: {
            totalUsers,
            activeUsers,
            blockedUsers,
            newUsers
        }
    });
});


// ==========================================
// ADMIN: DASHBOARD STATISTICS
// GET /api/admin/dashboard/stats
// ==========================================

const getDashboardStatsController = asyncHandler(async (req, res) => {

    // Calculate today's date according to IST
    const now = new Date();

    const istNow = new Date(
        now.getTime() + (5.5 * 60 * 60 * 1000)
    );

    const year = istNow.getUTCFullYear();
    const month = istNow.getUTCMonth();
    const date = istNow.getUTCDate();

    const startOfTodayIST = new Date(
        Date.UTC(year, month, date) - (5.5 * 60 * 60 * 1000)
    );

    const endOfToday = now;

    // Customer filters
    const customerUserFilter = {
        systemUser: { $ne: true }
    };

    const customerAccountFilter = {
        accountCategory: "CUSTOMER"
    };

    // Fetch all dashboard statistics
    const [
        totalUsers,
        activeAccounts,
        pendingRequests,
        approvedToday
    ] = await Promise.all([

        // Total registered customers
        userModel.countDocuments(customerUserFilter),

        // Currently active customer accounts
        accountModel.countDocuments({
            ...customerAccountFilter,
            status: "ACTIVE"
        }),

        // Pending account opening requests
        accountModel.countDocuments({
            ...customerAccountFilter,
            status: "PENDING"
        }),

        // Account requests approved today
        accountModel.countDocuments({
            ...customerAccountFilter,
            status: "ACTIVE",
            reviewedAt: {
                $gte: startOfTodayIST,
                $lt: endOfToday
            }
        })

    ]);

    return res.status(200).json({
        success: true,
        message: "Dashboard statistics fetched successfully.",

        stats: {
            totalUsers,
            activeAccounts,
            pendingRequests,
            approvedToday
        }
    });

});


// ==========================================
// ADMIN: APPROVE ACCOUNT CLOSE REQUEST
// ==========================================

const approvedAccountCloseRequestController = asyncHandler(async (req, res) => {
    const requestId = req.params.id;

    if (!mongoose.isValidObjectId(requestId)) {
        return res.status(400).json({
            success: false,
            message: "Valid request ID is required."
        });
    }

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        const closeRequest = await accountCloseRequestModel.findById(
            requestId
        ).session(session);

        if (!closeRequest) {
            await session.abortTransaction();

            return res.status(404).json({
                success: false,
                message: "Account close request not found."
            });
        }

        if (closeRequest.status !== "PENDING") {
            await session.abortTransaction();

            return res.status(409).json({
                success: false,
                message: "Request has already been processed."
            });
        }

        const account = await accountModel.findById(
            closeRequest.account
        ).session(session);

        if (!account) {
            await session.abortTransaction();

            return res.status(404).json({
                success: false,
                message: "Account not found."
            });
        }

        if (account.status !== "ACTIVE" &&
            account.status !== "DEBIT_RESTRICTED") {
            await session.abortTransaction();

            return res.status(400).json({
                success: false,
                message: "Only active or debit-restricted accounts can be closed."
            });
        }

        const accountBalance = await account.getBalance();

        if (accountBalance > 0) {
            await session.abortTransaction();

            return res.status(400).json({
                success: false,
                message: "Account balance must be zero before closing.",
                accountBalance
            });
        }

        const pendingTransaction = await transactionModel.findOne({
            $or: [
                { senderAccount: account._id },
                { receiverAccount: account._id }
            ],
            status: "PENDING"
        }).session(session);

        if (pendingTransaction) {
            await session.abortTransaction();

            return res.status(400).json({
                success: false,
                message: "Account has pending transactions. Complete them before closing."
            });
        }

        account.status = "CLOSED";
        await account.save({ session });

        closeRequest.status = "APPROVED";
        closeRequest.reviewedBy = req.user._id;
        closeRequest.reviewedAt = new Date();

        await closeRequest.save({ session });

        await session.commitTransaction();

        return res.status(200).json({
            success: true,
            message: "Account close request approved successfully.",
            closeRequest
        });

    } catch (error) {
        if (session.inTransaction()) {
            await session.abortTransaction();
        }

        throw error;

    } finally {
        await session.endSession();
    }
});


// ==========================================
// ADMIN: REJECT ACCOUNT CLOSE REQUEST
// ==========================================

const rejectedAccountCloseRequestController = asyncHandler(async (req, res) => {
    const requestId = req.params.id;
    const { rejectReason } = req.body;

    if (!mongoose.isValidObjectId(requestId)) {
        return res.status(400).json({
            success: false,
            message: "Valid request ID is required."
        });
    }

    if (
        typeof rejectReason !== "string" ||
        !rejectReason.trim()
    ) {
        return res.status(400).json({
            success: false,
            message: "Rejection reason is required."
        });
    }

    const updatedRequest = await accountCloseRequestModel.findOneAndUpdate(
        {
            _id: requestId,
            status: "PENDING"
        },
        {
            $set: {
                status: "REJECTED",
                reason: rejectReason.trim(),
                reviewedBy: req.user._id,
                reviewedAt: new Date()
            }
        },
        {
            new: true,
            runValidators: true
        }
    );

    if (!updatedRequest) {
        return res.status(404).json({
            success: false,
            message: "Pending account close request not found."
        });
    }

    return res.status(200).json({
        success: true,
        message: "Account close request rejected successfully.",
        closeRequest: updatedRequest
    });
});


// ==========================================
// ADMIN: GET ACCOUNT OPENING REQUESTS
// ==========================================

const getAccountRequestsController = asyncHandler(async (req, res) => {
    const {
        status = "PENDING",
        page = 1,
        limit = 10
    } = req.query;

    const validStatuses = [
        "PENDING",
        "ACTIVE",
        "REJECTED",
        "DEBIT_RESTRICTED",
        "BLOCKED",
        "CLOSED"
    ];

    if (!validStatuses.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account status."
        });
    }

    const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
    const limitNumber = Math.min(
        Math.max(parseInt(limit, 10) || 10, 1),
        100
    );

    const filter = { status };

    const [requests, total] = await Promise.all([
        accountModel.find(filter)
            .populate("user", "name email mobile")
            .sort({ createdAt: -1 })
            .skip((pageNumber - 1) * limitNumber)
            .limit(limitNumber)
            .lean(),

        accountModel.countDocuments(filter)
    ]);

    return res.status(200).json({
        success: true,
        message: "Account requests fetched successfully.",
        pagination: {
            total,
            page: pageNumber,
            limit: limitNumber,
            totalPages: Math.ceil(total / limitNumber)
        },
        requests
    });
});


// ==========================================
// ADMIN: REVIEW ACCOUNT OPENING REQUEST
// ==========================================

const reviewAccountRequestController = asyncHandler(async (req, res) => {
    const { accountId } = req.params;
    const { action, adminRemark = "" } = req.body;

    if (!mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Valid account ID is required."
        });
    }

    if (!["APPROVE", "REJECT"].includes(action)) {
        return res.status(400).json({
            success: false,
            message: "Invalid action. Choose APPROVE or REJECT."
        });
    }

    if (typeof adminRemark !== "string") {
        return res.status(400).json({
            success: false,
            message: "Admin remark must be a string."
        });
    }

    const reviewData = {
        status: action === "APPROVE" ? "ACTIVE" : "REJECTED",
        reviewedBy: req.user._id,
        reviewedAt: new Date(),
        adminRemark: adminRemark.trim()
    };

    if (action === "APPROVE") {
        for (let attempt = 1; attempt <= 5; attempt++) {
            const accountNumber = crypto.randomInt(
                100000000000,
                1000000000000
            ).toString();

            try {
                const updatedAccount = await accountModel.findOneAndUpdate(
                    {
                        _id: accountId,
                        status: "PENDING"
                    },
                    {
                        $set: {
                            ...reviewData,
                            accountNumber
                        }
                    },
                    {
                        new: true,
                        runValidators: true
                    }
                );

                if (!updatedAccount) {
                    return res.status(409).json({
                        success: false,
                        message: "Account request has already been processed."
                    });
                }

                return res.status(200).json({
                    success: true,
                    message: "Account request approved successfully.",
                    account: updatedAccount
                });

            } catch (error) {
                if (error.code === 11000 && attempt < 5) {
                    continue;
                }

                throw error;
            }
        }

        return res.status(500).json({
            success: false,
            message: "Unable to generate a unique account number."
        });
    }

    const updatedAccount = await accountModel.findOneAndUpdate(
        {
            _id: accountId,
            status: "PENDING"
        },
        {
            $set: reviewData
        },
        {
            new: true,
            runValidators: true
        }
    );

    if (!updatedAccount) {
        return res.status(409).json({
            success: false,
            message: "Account request has already been processed."
        });
    }

    return res.status(200).json({
        success: true,
        message: "Account request rejected successfully.",
        account: updatedAccount
    });
});

// =====================================================
// ADMIN: FETCH CONTACT CHANGE REQUESTS
// =====================================================

const adminGetContactChangeRequestsController = asyncHandler(async (req, res) => {
    const {
        status,
        requestType,
        page = 1,
        limit = 10
    } = req.query;

    const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
    const limitNumber = Math.min(
        Math.max(parseInt(limit, 10) || 10, 1),
        100
    );

    const filter = {};

    if (status) {
        const validStatuses = [
            "PENDING",
            "APPROVED",
            "REJECTED",
            "COMPLETED"
        ];

        if (!validStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                message: "Invalid request status."
            });
        }

        filter.status = status;
    }

    if (requestType) {
        if (!["EMAIL", "MOBILE"].includes(requestType)) {
            return res.status(400).json({
                success: false,
                message: "Invalid request type."
            });
        }

        filter.requestType = requestType;
    }

    const [requests, total] = await Promise.all([
        contactChangeRequestModel.find(filter)
            .populate("user", "name email mobile")
            .populate("reviewedBy", "name email")
            .sort({ createdAt: -1 })
            .skip((pageNumber - 1) * limitNumber)
            .limit(limitNumber),

        contactChangeRequestModel.countDocuments(filter)
    ]);

    return res.status(200).json({
        success: true,
        message: "Contact change requests fetched successfully.",
        pagination: {
            total,
            page: pageNumber,
            limit: limitNumber,
            totalPages: Math.ceil(total / limitNumber)
        },
        requests
    });
});


// =====================================================
// ADMIN: APPROVE / REJECT CONTACT CHANGE REQUEST
// =====================================================


const adminReviewContactChangeRequestController = asyncHandler(async (req, res) => {
    const { requestId } = req.params;
    const { action, adminRemark = "" } = req.body;

    // 1. Validate request ID
    if (!mongoose.isValidObjectId(requestId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid request ID."
        });
    }

    // 2. Validate action
    if (!["APPROVE", "REJECT"].includes(action)) {
        return res.status(400).json({
            success: false,
            message: "Action must be APPROVE or REJECT."
        });
    }

    // 3. Validate admin remark
    if (typeof adminRemark !== "string") {
        return res.status(400).json({
            success: false,
            message: "Admin remark must be a string."
        });
    }

    const remark = adminRemark.trim().slice(0, 500);

    // 4. Find pending request
    const request = await contactChangeRequestModel.findOne({
        _id: requestId,
        status: "PENDING"
    });

    if (!request) {
        const exists = await contactChangeRequestModel.exists({
            _id: requestId
        });

        return res.status(exists ? 409 : 404).json({
            success: false,
            message: exists
                ? "This request has already been processed."
                : "Contact change request not found."
        });
    }

    // 5. Validate request owner
    const user = await userModel.findOne({
        _id: request.user,
        systemUser: { $ne: true }
    }).select("_id name email mobile status");

    if (!user) {
        return res.status(404).json({
            success: false,
            message: "Request owner no longer exists."
        });
    }

    // 6. Reject request
    if (action === "REJECT") {
        const rejectedRequest =
            await contactChangeRequestModel.findOneAndUpdate(
                {
                    _id: requestId,
                    status: "PENDING"
                },
                {
                    $set: {
                        status: "REJECTED",
                        reviewedBy: req.user._id,
                        reviewedAt: new Date(),
                        adminRemark: remark
                    },
                    $unset: {
                        verificationTokenHash: 1,
                        verificationExpiresAt: 1
                    }
                },
                {
                    new: true,
                    runValidators: true
                }
            );

        if (!rejectedRequest) {
            return res.status(409).json({
                success: false,
                message: "This request has already been processed."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Contact change request rejected successfully.",
            request: rejectedRequest
        });
    }

    // 7. Validate request type
    if (!["EMAIL", "MOBILE"].includes(request.requestType)) {
        return res.status(400).json({
            success: false,
            message: "Invalid contact change request type."
        });
    }

    // 8. Blocked customers cannot get contact changes approved
    if (user.status !== "ACTIVE") {
        return res.status(409).json({
            success: false,
            message: "Contact change cannot be approved for a blocked customer."
        });
    }

    // 9. Mobile approval requires SMS OTP integration
    if (request.requestType === "MOBILE") {
        return res.status(501).json({
            success: false,
            message: "Mobile request approval requires SMS OTP integration. No mobile number has been changed."
        });
    }

    // 10. Validate that the old email is still current
    const oldEmail = String(request.oldValue || "").trim().toLowerCase();
    const currentEmail = String(user.email || "").trim().toLowerCase();

    if (oldEmail !== currentEmail) {
        return res.status(409).json({
            success: false,
            message: "The customer's email has changed since this request was submitted. This request is no longer valid."
        });
    }

    // 11. Normalize new email
    const newEmail = String(request.newValue || "").trim().toLowerCase();

    if (!newEmail) {
        return res.status(400).json({
            success: false,
            message: "New email address is missing."
        });
    }

    // 12. Check whether new email is already registered
    const existingUser = await userModel.findOne({
        email: newEmail,
        _id: { $ne: user._id }
    }).select("_id");

    if (existingUser) {
        return res.status(409).json({
            success: false,
            message: "This email address is already registered."
        });
    }

    // 13. Validate frontend URL
    const frontendUrl = process.env.FRONTEND_URL;

    if (!frontendUrl) {
        return res.status(500).json({
            success: false,
            message: "FRONTEND_URL is not configured."
        });
    }

    // 14. Generate secure verification token
    const verificationToken = crypto.randomBytes(32).toString("hex");

    const verificationTokenHash = crypto
        .createHash("sha256")
        .update(verificationToken)
        .digest("hex");

    const verificationExpiresAt = new Date(
        Date.now() + 15 * 60 * 1000
    );

    // 15. Atomically approve the request
    const approvedRequest =
        await contactChangeRequestModel.findOneAndUpdate(
            {
                _id: requestId,
                status: "PENDING"
            },
            {
                $set: {
                    status: "APPROVED",
                    newValue: newEmail,
                    reviewedBy: req.user._id,
                    reviewedAt: new Date(),
                    adminRemark: remark,
                    verificationTokenHash,
                    verificationExpiresAt
                }
            },
            {
                new: true,
                runValidators: true
            }
        );

    if (!approvedRequest) {
        return res.status(409).json({
            success: false,
            message: "This request has already been processed."
        });
    }

    // 16. Build verification URL
    const verificationUrl =
        `${frontendUrl.replace(/\/$/, "")}/verify-contact-change?token=${verificationToken}`;

    // 17. Send verification email
    try {
        await sendContactChangeVerificationEmail(
            newEmail,
            user.name,
            verificationUrl
        );

    } catch (error) {
        console.error("Contact verification email error:", error);

        // Roll back approval if email delivery fails
        await contactChangeRequestModel.updateOne(
            {
                _id: requestId,
                status: "APPROVED",
                verificationTokenHash
            },
            {
                $set: {
                    status: "PENDING",
                    reviewedBy: null,
                    reviewedAt: null,
                    adminRemark: ""
                },
                $unset: {
                    verificationTokenHash: 1,
                    verificationExpiresAt: 1
                }
            }
        );

        return res.status(502).json({
            success: false,
            message: "Verification email could not be sent. The request has been moved back to PENDING."
        });
    }

    // 18. Success response
    return res.status(200).json({
        success: true,
        message: "Email change request approved. Verification link sent to the new email address.",
        request: {
            id: approvedRequest._id,
            requestType: approvedRequest.requestType,
            oldValue: approvedRequest.oldValue,
            newValue: approvedRequest.newValue,
            status: approvedRequest.status,
            verificationExpiresAt: approvedRequest.verificationExpiresAt
        }
    });
});



// =====================================================
// ADMIN: GET INDIVIDUAL USER DETAILS
// GET /api/admin/users/:userId
// =====================================================

const userDetailsController = asyncHandler(async (req, res) => {
    const { userId } = req.params;

    if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({
            success: false,
            message: "A valid user ID is required."
        });
    }

    const user = await userModel.findOne({
        _id: userId,
        systemUser: { $ne: true }
    })
        .select(
            "_id name email mobile status isEmailVerified dateOfBirth address settings createdAt"
        )
        .lean();

    if (!user) {
        return res.status(404).json({
            success: false,
            message: "Customer not found."
        });
    }

    const accounts = await accountModel.find({ user: userId })
        .select(
            "_id accountNumber accountHolder accountType status currency ifscCode createdAt"
        )
        .sort({ createdAt: -1 });

    const accountSummaries = await Promise.all(
        accounts.map(async (account) => ({
            _id: account._id,
            accountNumber: account.accountNumber,
            accountHolder: account.accountHolder,
            accountType: account.accountType,
            status: account.status,
            currency: account.currency,
            ifscCode: account.ifscCode,
            balance: await account.getBalance(),
            createdAt: account.createdAt
        }))
    );

    return res.status(200).json({
        success: true,
        message: "User details fetched successfully.",
        data: {
            user,
            accounts: accountSummaries
        }
    });
});


// =====================================================
// ADMIN: GET SELECTED USER ACCOUNTS
// GET /api/admin/users/:userId/accounts
// =====================================================

const getUserAccountsByUserController = asyncHandler(async (req, res) => {
    const { userId } = req.params;

    if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    const user = await userModel.findOne({
        _id: userId,
        systemUser: { $ne: true }
    })
        .select("_id name email mobile status")
        .lean();

    if (!user) {
        return res.status(404).json({
            success: false,
            message: "Customer not found."
        });
    }

    const accounts = await accountModel.find({ user: userId })
        .select(
            "_id accountNumber accountHolder accountType status currency ifscCode createdAt"
        )
        .sort({ createdAt: -1 });

    const result = await Promise.all(
        accounts.map(async (account) => ({
            _id: account._id,
            accountNumber: account.accountNumber,
            accountHolder: account.accountHolder,
            accountType: account.accountType,
            status: account.status,
            currency: account.currency,
            ifscCode: account.ifscCode,
            balance: await account.getBalance(),
            createdAt: account.createdAt
        }))
    );

    return res.status(200).json({
        success: true,
        message: "Customer accounts fetched successfully.",
        user,
        accounts: result
    });
});


// =====================================================
// ADMIN: GET SELECTED USER CARDS
// GET /api/admin/users/:userId/cards
// =====================================================

const getUserCardsController = asyncHandler(async (req, res) => {
    const { userId } = req.params;

    if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    const user = await userModel.findOne({
        _id: userId,
        systemUser: { $ne: true }
    })
        .select("_id name email mobile status")
        .lean();

    if (!user) {
        return res.status(404).json({
            success: false,
            message: "Customer not found."
        });
    }

    const cards = await cardModel.find({ user: userId })
        .select(
            "-cardNumberEncrypted -cardNumberIv -cardNumberAuthTag -pinHash -pinSalt -cardPinOtpHash -pinResetTokenHash"
        )
        .populate("account", "accountNumber accountType status")
        .populate("reviewedBy", "name email")
        .sort({ createdAt: -1 })
        .lean();

    return res.status(200).json({
        success: true,
        message: "Customer cards fetched successfully.",
        user,
        cards
    });
});


// =====================================================
// ADMIN: GET SELECTED USER TRANSACTIONS
// GET /api/admin/users/:userId/transactions
// =====================================================

const userTransactionsController = asyncHandler(async (req, res) => {
    const { userId } = req.params;

    if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({
            success: false,
            message: "A valid user ID is required."
        });
    }

    const page = Math.max(
        parseInt(req.query.page, 10) || 1,
        1
    );

    const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 10, 1),
        100
    );

    const user = await userModel.findOne({
        _id: userId,
        systemUser: { $ne: true }
    })
        .select("_id name email mobile status")
        .lean();

    if (!user) {
        return res.status(404).json({
            success: false,
            message: "Customer not found."
        });
    }

    const accounts = await accountModel.find({ user: userId })
        .select("_id accountNumber accountType")
        .lean();

    const accountIds = accounts.map(account => account._id);

    if (accountIds.length === 0) {
        return res.status(200).json({
            success: true,
            message: "Customer has no bank accounts.",
            user,
            accounts: [],
            transactions: [],
            pagination: {
                total: 0,
                page,
                limit,
                totalPages: 0
            }
        });
    }

    const filter = {
        $or: [
            { senderAccount: { $in: accountIds } },
            { receiverAccount: { $in: accountIds } }
        ]
    };

    const [
        transactions,
        total
    ] = await Promise.all([
        transactionModel.find(filter)
            .select("-idempotencyKey -__v")
            .populate("senderAccount", "accountNumber accountType")
            .populate("receiverAccount", "accountNumber accountType")
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),

        transactionModel.countDocuments(filter)
    ]);

    const customerAccountIds = new Set(
        accountIds.map(id => id.toString())
    );

    const formattedTransactions = transactions.map(transaction => {
        const senderId =
            transaction.senderAccount?._id?.toString();

        return {
            ...transaction,
            direction: customerAccountIds.has(senderId)
                ? "DEBIT"
                : "CREDIT"
        };
    });

    return res.status(200).json({
        success: true,
        message: "Customer transactions fetched successfully.",
        user,
        accounts,
        transactions: formattedTransactions,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    });
});



// =====================================================
// ADMIN: GET ALL CASH DEPOSIT TRANSACTIONS
// GET /api/admin/cash-deposits
// =====================================================

const getCashDepositTransactionsController = asyncHandler(async (req, res) => {
    const {
        search = "",
        status = "ALL",
        performedBy = "",
        fromDate,
        toDate,
        page = 1,
        limit = 10
    } = req.query;

    // 1. Pagination validation
    const pageNumber = Number(page);
    const limitNumber = Number(limit);

    if (
        !Number.isInteger(pageNumber) ||
        pageNumber < 1 ||
        !Number.isInteger(limitNumber) ||
        limitNumber < 1
    ) {
        return res.status(400).json({
            success: false,
            message: "Page and limit must be positive integers."
        });
    }

    const pageLimit = Math.min(limitNumber, 100);

    // 2. Base filter: only cash deposits
    const filter = {
        transactionType: "CASH_DEPOSIT"
    };

    // 3. Status filter
    if (status !== "ALL") {
        const normalizedStatus = String(status).toUpperCase();

        if (!["PENDING", "COMPLETED", "FAILED", "REVERSED"].includes(normalizedStatus)) {
            return res.status(400).json({
                success: false,
                message: "Invalid transaction status."
            });
        }

        filter.status = normalizedStatus;
    }

    // 4. Admin filter
    if (performedBy) {
        if (!mongoose.isValidObjectId(performedBy)) {
            return res.status(400).json({
                success: false,
                message: "Invalid admin ID."
            });
        }

        filter.performedBy = performedBy;
    }

    // 5. Date filter
    if (fromDate || toDate) {
        const dateFilter = {};

        if (fromDate) {
            const startDate = new Date(`${fromDate}T00:00:00.000Z`);

            if (Number.isNaN(startDate.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid fromDate."
                });
            }

            dateFilter.$gte = startDate;
        }

        if (toDate) {
            const endDate = new Date(`${toDate}T23:59:59.999Z`);

            if (Number.isNaN(endDate.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid toDate."
                });
            }

            dateFilter.$lte = endDate;
        }

        if (
            dateFilter.$gte &&
            dateFilter.$lte &&
            dateFilter.$gte > dateFilter.$lte
        ) {
            return res.status(400).json({
                success: false,
                message: "fromDate cannot be after toDate."
            });
        }

        filter.createdAt = dateFilter;
    }

    // 6. Search filter
    if (typeof search === "string" && search.trim()) {
        const escapedSearch = search.trim().replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
        );

        filter.$or = [
            {
                senderAccountHolder: {
                    $regex: escapedSearch,
                    $options: "i"
                }
            },
            {
                senderAccountNumber: {
                    $regex: escapedSearch,
                    $options: "i"
                }
            },
            {
                receiverAccountHolder: {
                    $regex: escapedSearch,
                    $options: "i"
                }
            },
            {
                receiverAccountNumber: {
                    $regex: escapedSearch,
                    $options: "i"
                }
            },
            {
                description: {
                    $regex: escapedSearch,
                    $options: "i"
                }
            }
        ];

        if (mongoose.isValidObjectId(search.trim())) {
            filter.$or.push({
                _id: search.trim()
            });
        }
    }

    // 7. Fetch transactions
    const [transactions, total] = await Promise.all([
        transactionModel.find(filter)
            .select("-idempotencyKey -__v")
            .populate("senderAccount", "accountNumber accountHolder accountCategory")
            .populate("receiverAccount", "accountNumber accountHolder accountType")
            .populate("performedBy", "name email")
            .sort({ createdAt: -1 })
            .skip((pageNumber - 1) * pageLimit)
            .limit(pageLimit)
            .lean(),

        transactionModel.countDocuments(filter)
    ]);

    // 8. Response
    return res.status(200).json({
        success: true,
        message: "Cash deposit transactions fetched successfully.",
        pagination: {
            total,
            page: pageNumber,
            limit: pageLimit,
            totalPages: Math.ceil(total / pageLimit)
        },
        transactions
    });
});


// ==========================================
// ADMIN: GET ALL LEDGER ENTRIES
// GET /api/admin/ledger-entries
// ==========================================

const getLedgerEntriesController = asyncHandler(async (req, res) => {
    const {
        search = "",
        type = "ALL",
        accountId,
        fromDate,
        toDate,
        page = 1,
        limit = 10
    } = req.query;

    // 1. Validate ledger type
    const normalizedType = String(type).toUpperCase();

    if (!["ALL", "CREDIT", "DEBIT"].includes(normalizedType)) {
        return res.status(400).json({
            success: false,
            message: "Invalid ledger entry type."
        });
    }

    // 2. Validate account ID
    if (accountId && !mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account ID."
        });
    }

    // 3. Validate pagination
    const pageNumber = Number(page);
    const limitNumber = Number(limit);

    if (
        !Number.isInteger(pageNumber) ||
        pageNumber < 1 ||
        !Number.isInteger(limitNumber) ||
        limitNumber < 1
    ) {
        return res.status(400).json({
            success: false,
            message: "Page and limit must be positive integers."
        });
    }

    const safeLimit = Math.min(limitNumber, 100);
    const skip = (pageNumber - 1) * safeLimit;

    // 4. Build filters
    const conditions = [];

    if (normalizedType !== "ALL") {
        conditions.push({
            type: normalizedType
        });
    }

    if (accountId) {
        conditions.push({
            account: accountId
        });
    }

    // 5. Date filter
    if (fromDate || toDate) {
        const dateFilter = {};

        if (fromDate) {
            const startDate = new Date(`${fromDate}T00:00:00.000Z`);

            if (Number.isNaN(startDate.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid fromDate."
                });
            }

            dateFilter.$gte = startDate;
        }

        if (toDate) {
            const endDate = new Date(`${toDate}T23:59:59.999Z`);

            if (Number.isNaN(endDate.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid toDate."
                });
            }

            dateFilter.$lte = endDate;
        }

        if (
            dateFilter.$gte &&
            dateFilter.$lte &&
            dateFilter.$gte > dateFilter.$lte
        ) {
            return res.status(400).json({
                success: false,
                message: "fromDate cannot be after toDate."
            });
        }

        conditions.push({
            createdAt: dateFilter
        });
    }

    // 6. Search filter
    const searchValue = String(search).trim();

    if (searchValue) {
        const escapedSearch = searchValue.replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
        );

        const searchConditions = [
            {
                accountNumber: {
                    $regex: escapedSearch,
                    $options: "i"
                }
            },
            {
                accountHolder: {
                    $regex: escapedSearch,
                    $options: "i"
                }
            }
        ];

        // Search using ledger entry ID or transaction ID
        if (mongoose.isValidObjectId(searchValue)) {
            searchConditions.push({
                _id: searchValue
            });

            searchConditions.push({
                transaction: searchValue
            });
        }

        conditions.push({
            $or: searchConditions
        });
    }

    const filter = conditions.length
        ? { $and: conditions }
        : {};

    // 7. Fetch entries, count and summary
    const [ledgerEntries, totalEntries, summaryResult] =
        await Promise.all([

            ledgerModel.find(filter)
                .populate(
                    "account",
                    "_id accountHolder accountNumber accountCategory systemAccountKey normalBalance currency"
                )
                .populate({
                    path: "transaction",
                    select: [
                        "_id",
                        "transactionType",
                        "senderAccount",
                        "senderAccountHolder",
                        "senderAccountNumber",
                        "receiverAccount",
                        "receiverAccountHolder",
                        "receiverAccountNumber",
                        "amount",
                        "status",
                        "description",
                        "performedBy",
                        "createdAt"
                    ].join(" "),
                    populate: [
                        {
                            path: "performedBy",
                            select: "_id name email"
                        }
                    ]
                })
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(safeLimit)
                .lean(),

            ledgerModel.countDocuments(filter),

            ledgerModel.aggregate([
                {
                    $match: filter
                },
                {
                    $group: {
                        _id: null,

                        totalEntries: {
                            $sum: 1
                        },

                        totalCredits: {
                            $sum: {
                                $cond: [
                                    { $eq: ["$type", "CREDIT"] },
                                    "$amount",
                                    0
                                ]
                            }
                        },

                        totalDebits: {
                            $sum: {
                                $cond: [
                                    { $eq: ["$type", "DEBIT"] },
                                    "$amount",
                                    0
                                ]
                            }
                        }
                    }
                },
                {
                    $project: {
                        _id: 0,
                        totalEntries: 1,
                        totalCredits: 1,
                        totalDebits: 1
                    }
                }
            ])
        ]);

    const summary = summaryResult[0] || {
        totalEntries: 0,
        totalCredits: 0,
        totalDebits: 0
    };

    // 8. Send response
    return res.status(200).json({
        success: true,
        message: "Ledger entries fetched successfully.",

        summary,

        pagination: {
            total: totalEntries,
            page: pageNumber,
            limit: safeLimit,
            totalPages: Math.ceil(totalEntries / safeLimit)
        },

        ledgerEntries
    });
});



// ==========================================
// CARD NUMBER GENERATION & ENCRYPTION
// ==========================================

// Demo card number generation.
// Production banking integration mein actual card issuer use hoga.

function generateDemoVisaCardNumber() {
    let cardNumber = "4";

    for (let i = 0; i < 14; i++) {
        cardNumber += crypto.randomInt(0, 10);
    }

    // Luhn check digit
    let sum = 0;
    let doubleDigit = true;

    for (let i = cardNumber.length - 1; i >= 0; i--) {
        let digit = Number(cardNumber[i]);

        if (doubleDigit) {
            digit *= 2;

            if (digit > 9) {
                digit -= 9;
            }
        }

        sum += digit;
        doubleDigit = !doubleDigit;
    }

    const checkDigit = (10 - (sum % 10)) % 10;

    return cardNumber + checkDigit;
}


function encryptCardNumber(cardNumber) {
    const encryptionKey = process.env.CARD_ENCRYPTION_KEY;

    if (
        !encryptionKey ||
        !/^[0-9a-fA-F]{64}$/.test(encryptionKey)
    ) {
        throw new Error(
            "CARD_ENCRYPTION_KEY must be a valid 32-byte hexadecimal key."
        );
    }

    const key = Buffer.from(encryptionKey, "hex");
    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv(
        "aes-256-gcm",
        key,
        iv
    );

    const encrypted = Buffer.concat([
        cipher.update(cardNumber, "utf8"),
        cipher.final()
    ]);

    const authTag = cipher.getAuthTag();

    return {
        cardNumberEncrypted: encrypted.toString("hex"),
        cardNumberIv: iv.toString("hex"),
        cardNumberAuthTag: authTag.toString("hex")
    };
}


// ==========================================
// ADMIN: FETCH CARD REQUESTS
// ==========================================

const getCardRequestsController = asyncHandler(async (req, res) => {
    const {
        status = "REQUESTED",
        page = 1,
        limit = 10
    } = req.query;

    // 1. Validate Status
    const validStatuses = [
        "REQUESTED",
        "APPROVED",
        "REJECTED",
        "ACTIVE",
        "FROZEN",
        "BLOCKED",
        "CLOSED"
    ];

    if (!validStatuses.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid card status."
        });
    }

    // 2. Validate Pagination
    const pageNumber = Math.max(
        parseInt(page, 10) || 1,
        1
    );

    const limitNumber = Math.min(
        Math.max(parseInt(limit, 10) || 10, 1),
        100
    );

    const filter = { status };

    // 3. Fetch Card Requests
    const [requests, total] = await Promise.all([

        cardModel.find(filter)

            // Only return safe card fields
            .select(`
                user
                account
                cardHolderName
                cardType
                cardNetwork
                status
                cardNumberLast4
                expiryMonth
                expiryYear
                settings
                reviewedBy
                reviewedAt
                adminRemark
                activatedAt
                closedAt
                previousStatus
                blockReason
                blockedBy
                blockedAt
                unblockedBy
                unblockedAt
                blockedByUser
                createdAt
                updatedAt
            `)

            .populate("user", "name email mobile")
            .populate("account", "accountNumber accountType")
            .populate("reviewedBy", "name email")

            .sort({ createdAt: -1 })

            .skip((pageNumber - 1) * limitNumber)
            .limit(limitNumber)
            .lean(),

        cardModel.countDocuments(filter)
    ]);

    // 4. Response
    return res.status(200).json({
        success: true,
        message: "Card requests fetched successfully.",

        pagination: {
            total,
            page: pageNumber,
            limit: limitNumber,
            totalPages: Math.ceil(total / limitNumber)
        },

        requests
    });
});


// ==========================================
// ADMIN: APPROVE / REJECT CARD REQUEST
// ==========================================

const reviewCardRequestController = asyncHandler(async (req, res) => {
    const { cardId } = req.params;
    const { action, adminRemark = "" } = req.body;

    // 1. Validate Card ID
    if (!mongoose.Types.ObjectId.isValid(cardId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid card ID."
        });
    }

    // 2. Validate Action
    if (!["APPROVE", "REJECT"].includes(action)) {
        return res.status(400).json({
            success: false,
            message: "Action must be APPROVE or REJECT."
        });
    }

    // 3. Validate Admin Remark
    if (typeof adminRemark !== "string") {
        return res.status(400).json({
            success: false,
            message: "Admin remark must be a string."
        });
    }

    const remark = adminRemark.trim().slice(0, 500);

    if (action === "REJECT" && !remark) {
        return res.status(400).json({
            success: false,
            message: "A rejection reason is required."
        });
    }

    const session = await mongoose.startSession();

    let responsePayload = null;

    try {
        await session.withTransaction(async () => {

            // 4. Find pending card request
            const card = await cardModel.findOne({
                _id: cardId,
                status: "REQUESTED"
            }).session(session);

            if (!card) {
                const existingCard = await cardModel.findById(cardId)
                    .select("_id status")
                    .session(session);

                responsePayload = existingCard
                    ? {
                        status: 409,
                        body: {
                            success: false,
                            message: "This card request has already been processed.",
                            cardStatus: existingCard.status
                        }
                    }
                    : {
                        status: 404,
                        body: {
                            success: false,
                            message: "Card request not found."
                        }
                    };

                return;
            }

            let cardDetails = {};

            // 5. Validate owner and account during approval
            if (action === "APPROVE") {

                const cardOwner = await userModel.findOne({
                    _id: card.user,
                    systemUser: { $ne: true }
                })
                    .select("_id status")
                    .session(session);

                if (!cardOwner) {
                    responsePayload = {
                        status: 404,
                        body: {
                            success: false,
                            message: "Card owner not found."
                        }
                    };

                    return;
                }

                if (cardOwner.status !== "ACTIVE") {
                    responsePayload = {
                        status: 409,
                        body: {
                            success: false,
                            message: "Card cannot be approved because the card owner is not ACTIVE."
                        }
                    };

                    return;
                }

                const linkedAccount = await accountModel.findOne({
                    _id: card.account,
                    user: card.user,
                    status: "ACTIVE"
                })
                    .select("_id accountNumber status")
                    .session(session);

                if (!linkedAccount) {
                    responsePayload = {
                        status: 409,
                        body: {
                            success: false,
                            message: "Card cannot be approved. The linked account is not ACTIVE or does not belong to this user."
                        }
                    };

                    return;
                }

                // Generate card details only after validation
                const cardNumber = generateDemoVisaCardNumber();
                const encryptedCard = encryptCardNumber(cardNumber);

                const currentDate = new Date();

                cardDetails = {
                    ...encryptedCard,
                    cardNumberLast4: cardNumber.slice(-4),
                    expiryMonth: currentDate.getMonth() + 1,
                    expiryYear: currentDate.getFullYear() + 5
                };
            }

            // 6. Approve or reject request
            const newStatus = action === "APPROVE"
                ? "APPROVED"
                : "REJECTED";

            const updatedCard = await cardModel.findOneAndUpdate(
                {
                    _id: cardId,
                    status: "REQUESTED"
                },
                {
                    $set: {
                        status: newStatus,
                        reviewedBy: req.user._id,
                        reviewedAt: new Date(),
                        adminRemark: remark,
                        ...cardDetails
                    }
                },
                {
                    new: true,
                    runValidators: true,
                    session
                }
            )
                .select("-cardNumberEncrypted -cardNumberIv -cardNumberAuthTag")
                .populate("user", "name email")
                .populate("account", "accountNumber accountType")
                .populate("reviewedBy", "name email");

            if (!updatedCard) {
                responsePayload = {
                    status: 409,
                    body: {
                        success: false,
                        message: "Card request status changed. Please refresh and try again."
                    }
                };

                return;
            }

            responsePayload = {
                status: 200,
                body: {
                    success: true,
                    message: action === "APPROVE"
                        ? "Card request approved and card number generated successfully."
                        : "Card request rejected successfully.",
                    card: updatedCard
                }
            };
        });

    } finally {
        await session.endSession();
    }

    return res.status(responsePayload.status).json(responsePayload.body);
});


// ==========================================
// ADMIN: BLOCK CARD
// ==========================================

const blockCardController = asyncHandler(async (req, res) => {
    const { cardId } = req.params;
    const { reason } = req.body;

    // 1. Validate Card ID
    if (!mongoose.Types.ObjectId.isValid(cardId || "")) {
        return res.status(400).json({
            success: false,
            message: "Invalid card ID."
        });
    }

    // 2. Validate Block Reason
    if (typeof reason !== "string" || !reason.trim()) {
        return res.status(400).json({
            success: false,
            message: "Block reason is required."
        });
    }

    const blockReason = reason.trim().slice(0, 500);

    // 3. Find Card
    const card = await cardModel.findById(cardId)
        .select("_id user status blockedByUser");

    if (!card) {
        return res.status(404).json({
            success: false,
            message: "Card not found."
        });
    }

    // 4. Validate Card Owner
    const cardOwner = await userModel.findOne({
        _id: card.user,
        systemUser: { $ne: true }
    }).select("_id status");

    if (!cardOwner) {
        return res.status(404).json({
            success: false,
            message: "Card owner not found."
        });
    }

    if (cardOwner.status !== "ACTIVE") {
        return res.status(409).json({
            success: false,
            message: "Card owner is not ACTIVE. Manage the user status first."
        });
    }

    // 5. Only ACTIVE and FROZEN cards can be individually blocked
    if (!["ACTIVE", "FROZEN"].includes(card.status)) {
        return res.status(409).json({
            success: false,
            message: "Only ACTIVE or FROZEN cards can be blocked."
        });
    }

    if (card.blockedByUser) {
        return res.status(409).json({
            success: false,
            message: "This card is already blocked by user-level blocking."
        });
    }

    // 6. Atomically block card
    const updatedCard = await cardModel.findOneAndUpdate(
        {
            _id: cardId,
            status: { $in: ["ACTIVE", "FROZEN"] },
            blockedByUser: { $ne: true }
        },
        {
            $set: {
                previousStatus: card.status,
                status: "BLOCKED",
                blockReason,
                blockedBy: req.user._id,
                blockedAt: new Date()
            }
        },
        {
            new: true,
            runValidators: true
        }
    ).select(
        "_id cardHolderName cardNumberLast4 status previousStatus blockReason blockedBy blockedAt"
    );

    if (!updatedCard) {
        return res.status(409).json({
            success: false,
            message: "Card status changed. Please refresh and try again."
        });
    }

    // 7. Success Response
    return res.status(200).json({
        success: true,
        message: "Card blocked successfully.",
        card: updatedCard
    });
});


// ==========================================
// ADMIN: UNBLOCK CARD
// ==========================================

const unblockCardController = asyncHandler(async (req, res) => {
    const { cardId } = req.params;

    if (!mongoose.isValidObjectId(cardId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid card ID."
        });
    }

    const card = await cardModel.findById(cardId);

    if (!card) {
        return res.status(404).json({
            success: false,
            message: "Card not found."
        });
    }

    const cardOwner = await userModel.findById(card.user)
        .select("status");

    if (!cardOwner || cardOwner.status === "BLOCKED") {
        return res.status(409).json({
            success: false,
            message: "The card owner is blocked. Unblock the user first."
        });
    }

    if (card.blockedByUser) {
        return res.status(409).json({
            success: false,
            message: "This card was blocked by user-level blocking. Unblock the user first."
        });
    }

    if (card.status !== "BLOCKED") {
        return res.status(400).json({
            success: false,
            message: "Only blocked cards can be unblocked."
        });
    }

    card.status = card.previousStatus || "ACTIVE";
    card.unblockedBy = req.user._id;
    card.unblockedAt = new Date();

    await card.save();

    return res.status(200).json({
        success: true,
        message: "Card unblocked successfully.",
        card: {
            _id: card._id,
            cardHolderName: card.cardHolderName,
            cardNumberLast4: card.cardNumberLast4,
            status: card.status,
            unblockedAt: card.unblockedAt
        }
    });
});



// ==========================================
// ADMIN: FETCH CARD CLOSURE REQUESTS
// GET /api/admin/cards/closure-requests
// ==========================================

const getCardClosureRequestsController = asyncHandler(async (req, res) => {
    const pageNumber = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limitNumber = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 10, 1),
        100
    );

    const filter = {
        closureRequestStatus: "PENDING"
    };

    const [requests, total] = await Promise.all([
        cardModel.find(filter)
            .select(`
                user account cardHolderName cardType cardNetwork
                status cardNumberLast4 expiryMonth expiryYear
                closureRequestStatus closureRequestedAt
                createdAt updatedAt
            `)
            .populate("user", "name email mobile")
            .populate("account", "accountNumber accountType")
            .sort({ closureRequestedAt: -1, _id: -1 })
            .skip((pageNumber - 1) * limitNumber)
            .limit(limitNumber)
            .lean(),

        cardModel.countDocuments(filter)
    ]);

    return res.status(200).json({
        success: true,
        message: "Card closure requests fetched successfully.",
        pagination: {
            total,
            page: pageNumber,
            limit: limitNumber,
            totalPages: Math.ceil(total / limitNumber)
        },
        requests
    });
});


// ==========================================
// ADMIN: APPROVE / REJECT CARD CLOSURE
// PATCH /api/admin/cards/closure-requests/:cardId
// ==========================================

const reviewCardClosureRequestController = asyncHandler(async (req, res) => {
    const { cardId } = req.params;
    const { action, adminRemark = "" } = req.body;

    if (!mongoose.isValidObjectId(cardId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid card ID."
        });
    }

    if (!["APPROVE", "REJECT"].includes(action)) {
        return res.status(400).json({
            success: false,
            message: "Action must be APPROVE or REJECT."
        });
    }

    if (typeof adminRemark !== "string") {
        return res.status(400).json({
            success: false,
            message: "Admin remark must be a string."
        });
    }

    const remark = adminRemark.trim().slice(0, 500);

    if (action === "REJECT" && !remark) {
        return res.status(400).json({
            success: false,
            message: "A rejection reason is required."
        });
    }

    const updateFields = {
        closureRequestStatus: action === "APPROVE" ? "APPROVED" : "REJECTED",
        closureReviewedBy: req.user._id,
        closureReviewedAt: new Date(),
        closureRequestRemark: remark
    };

    if (action === "APPROVE") {
        updateFields.status = "CLOSED";
        updateFields.closedAt = new Date();
    }

    const updatedCard = await cardModel.findOneAndUpdate(
        {
            _id: cardId,
            closureRequestStatus: "PENDING",
            status: { $in: ["ACTIVE", "FROZEN"] }
        },
        {
            $set: updateFields
        },
        {
            new: true,
            runValidators: true
        }
    )
        .select(`
            user account cardHolderName cardType cardNetwork
            status cardNumberLast4 closedAt
            closureRequestStatus closureRequestedAt
            closureReviewedBy closureReviewedAt closureRequestRemark
        `)
        .populate("user", "name email mobile")
        .populate("account", "accountNumber accountType")
        .populate("closureReviewedBy", "name email");

    if (!updatedCard) {
        const existingCard = await cardModel.findById(cardId)
            .select("_id status closureRequestStatus");

        if (!existingCard) {
            return res.status(404).json({
                success: false,
                message: "Card not found."
            });
        }

        return res.status(409).json({
            success: false,
            message: "No pending closure request found for this card.",
            cardStatus: existingCard.status,
            closureRequestStatus: existingCard.closureRequestStatus
        });
    }

    return res.status(200).json({
        success: true,
        message: action === "APPROVE"
            ? "Card closure request approved. Card closed permanently."
            : "Card closure request rejected successfully.",
        card: updatedCard
    });
});


// ==========================================
// ADMIN: FETCH ALL CARDS
// GET /api/admin/cards
// ==========================================

const getAllCardsController = asyncHandler(async (req, res) => {
    const {
        status,
        cardType,
        cardNetwork,
        search,
        page = 1,
        limit = 10
    } = req.query;

    const validStatuses = [
        "REQUESTED",
        "APPROVED",
        "REJECTED",
        "ACTIVE",
        "FROZEN",
        "BLOCKED",
        "CLOSED"
    ];

    if (status && status !== "ALL" && !validStatuses.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid card status."
        });
    }

    if (cardType && !["DEBIT", "CREDIT"].includes(cardType)) {
        return res.status(400).json({
            success: false,
            message: "Invalid card type."
        });
    }

    const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
    const limitNumber = Math.min(
        Math.max(parseInt(limit, 10) || 10, 1),
        100
    );

    const filter = {};

    if (status && status !== "ALL") {
        filter.status = status;
    }

    if (cardType) {
        filter.cardType = cardType;
    }

    if (cardNetwork) {
        filter.cardNetwork = cardNetwork;
    }

    // Search by card holder, last 4 digits, or customer details
    if (search && search.trim()) {
        const searchTerm = search.trim().slice(0, 100);
        const regex = new RegExp(
            searchTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            "i"
        );

        const matchingUsers = await userModel.find({
            $or: [
                { name: regex },
                { email: regex },
                { mobile: regex }
            ]
        }).select("_id").limit(500).lean();

        const userIds = matchingUsers.map(user => user._id);

        filter.$or = [
            { cardHolderName: regex },
            { cardNumberLast4: regex },
            { user: { $in: userIds } }
        ];
    }

    const [cards, total] = await Promise.all([
        cardModel.find(filter)
            .select(`
                user account cardHolderName cardType cardNetwork
                status cardNumberLast4 expiryMonth expiryYear
                settings reviewedBy reviewedAt adminRemark
                activatedAt closedAt previousStatus
                blockReason blockedBy blockedAt
                unblockedBy unblockedAt blockedByUser
                closureRequestStatus closureRequestedAt
                closureReviewedBy closureReviewedAt closureRequestRemark
                createdAt updatedAt
            `)
            .populate("user", "name email mobile")
            .populate("account", "accountNumber accountType")
            .populate("reviewedBy", "name email")
            .populate("closureReviewedBy", "name email")
            .sort({ createdAt: -1, _id: -1 })
            .skip((pageNumber - 1) * limitNumber)
            .limit(limitNumber)
            .lean(),

        cardModel.countDocuments(filter)
    ]);

    return res.status(200).json({
        success: true,
        message: "Cards fetched successfully.",
        pagination: {
            total,
            page: pageNumber,
            limit: limitNumber,
            totalPages: Math.ceil(total / limitNumber)
        },
        cards
    });
});


// ==========================================
// ADMIN: FETCH SINGLE CARD DETAILS
// GET /api/admin/cards/:cardId
// ==========================================

const getCardDetailsController = asyncHandler(async (req, res) => {
    const { cardId } = req.params;

    if (!mongoose.isValidObjectId(cardId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid card ID."
        });
    }

    const card = await cardModel.findById(cardId)
        .select(`
            user account cardHolderName cardType cardNetwork
            status cardNumberLast4 expiryMonth expiryYear
            settings reviewedBy reviewedAt adminRemark
            activatedAt closedAt previousStatus
            blockReason blockedBy blockedAt
            unblockedBy unblockedAt blockedByUser
            closureRequestStatus closureRequestedAt
            closureReviewedBy closureReviewedAt closureRequestRemark
            createdAt updatedAt
        `)
        .populate("user", "name email mobile status")
        .populate("account", "accountNumber accountType status currency")
        .populate("reviewedBy", "name email")
        .populate("blockedBy", "name email")
        .populate("unblockedBy", "name email")
        .populate("closureReviewedBy", "name email")
        .lean();

    if (!card) {
        return res.status(404).json({
            success: false,
            message: "Card not found."
        });
    }

    return res.status(200).json({
        success: true,
        message: "Card details fetched successfully.",
        card
    });
});


// ==========================================
// ADMIN: CARD STATISTICS
// GET /api/admin/cards/stats
// ==========================================

const getCardStatsController = asyncHandler(async (req, res) => {
    const [totalCards, statusStats, pendingClosureRequests] =
        await Promise.all([
            cardModel.countDocuments(),

            cardModel.aggregate([
                {
                    $group: {
                        _id: "$status",
                        count: { $sum: 1 }
                    }
                }
            ]),

            cardModel.countDocuments({
                closureRequestStatus: "PENDING"
            })
        ]);

    const stats = {
        totalCards,
        requested: 0,
        approved: 0,
        rejected: 0,
        active: 0,
        frozen: 0,
        blocked: 0,
        closed: 0,
        pendingClosureRequests
    };

    const statusKeyMap = {
        REQUESTED: "requested",
        APPROVED: "approved",
        REJECTED: "rejected",
        ACTIVE: "active",
        FROZEN: "frozen",
        BLOCKED: "blocked",
        CLOSED: "closed"
    };

    statusStats.forEach(item => {
        const key = statusKeyMap[item._id];

        if (key) {
            stats[key] = item.count;
        }
    });

    return res.status(200).json({
        success: true,
        message: "Card statistics fetched successfully.",
        stats
    });
});



// ==========================================
// ADMIN: INDIVIDUAL ACCOUNT BLOCK
// ==========================================

const blockAccountController = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    if (!mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Valid account ID is required."
        });
    }

    const account = await accountModel.findOne({
        _id: accountId,
        accountCategory: "CUSTOMER"
    });

    if (!account) {
        return res.status(404).json({
            success: false,
            message: "Customer account not found."
        });
    }

    const owner = await userModel.findById(account.user).select("status");

    if (!owner) {
        return res.status(404).json({
            success: false,
            message: "Account owner not found."
        });
    }

    if (owner.status === "BLOCKED") {
        return res.status(409).json({
            success: false,
            message: "This user is blocked. Unblock the user before managing this account."
        });
    }

    if (account.status === "BLOCKED") {
        return res.status(409).json({
            success: false,
            message: "Account is already blocked."
        });
    }

    if (!["ACTIVE", "DEBIT_RESTRICTED"].includes(account.status)) {
        return res.status(400).json({
            success: false,
            message: "Only ACTIVE or DEBIT_RESTRICTED accounts can be blocked."
        });
    }

    // Save the current status before blocking.
    account.previousStatus = account.status;
    account.status = "BLOCKED";

    await account.save();

    return res.status(200).json({
        success: true,
        message: "Account blocked successfully.",
        account
    });
});


// ==========================================
// ADMIN: INDIVIDUAL ACCOUNT UNBLOCK
// ==========================================

const unblockAccountController = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    if (!mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Valid account ID is required."
        });
    }

    const account = await accountModel.findOne({
        _id: accountId,
        accountCategory: "CUSTOMER"
    });

    if (!account) {
        return res.status(404).json({
            success: false,
            message: "Customer account not found."
        });
    }

    const owner = await userModel.findById(account.user).select("status");

    if (!owner) {
        return res.status(404).json({
            success: false,
            message: "Account owner not found."
        });
    }

    if (owner.status === "BLOCKED" || account.blockedByUser) {
        return res.status(409).json({
            success: false,
            message: "Unblock the user first before unblocking this account."
        });
    }

    if (account.status !== "BLOCKED") {
        return res.status(400).json({
            success: false,
            message: "Only BLOCKED accounts can be unblocked."
        });
    }

    // Restore the account's previous status.
    const restoredStatus = account.previousStatus;

    if (!["ACTIVE", "DEBIT_RESTRICTED"].includes(restoredStatus)) {
        return res.status(400).json({
            success: false,
            message: "Previous account status is invalid. Please review this account manually."
        });
    }

    account.status = restoredStatus;
    account.previousStatus = null;

    await account.save();

    return res.status(200).json({
        success: true,
        message: `Account unblocked successfully. Previous status ${restoredStatus} has been restored.`,
        account
    });
});

// ==========================================
// ADMIN: BLOCK USER
// PATCH /api/admin/users/:userId/block
// ==========================================

const blockUserController = asyncHandler(async (req, res) => {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        // System users/admins cannot be blocked as customers.
        const user = await userModel.findOne({
            _id: userId,
            systemUser: { $ne: true }
        }).session(session);

        if (!user) {
            await session.abortTransaction();

            return res.status(404).json({
                success: false,
                message: "Customer not found."
            });
        }

        if (user.status === "BLOCKED") {
            await session.abortTransaction();

            return res.status(409).json({
                success: false,
                message: "User is already blocked."
            });
        }

        const updatedUser = await userModel.findOneAndUpdate(
            {
                _id: userId,
                status: { $ne: "BLOCKED" },
                systemUser: { $ne: true }
            },
            {
                $set: {
                    status: "BLOCKED"
                }
            },
            {
                new: true,
                session,
                runValidators: true
            }
        );

        if (!updatedUser) {
            await session.abortTransaction();

            return res.status(409).json({
                success: false,
                message: "User status changed. Please refresh and try again."
            });
        }

        // Block only ACTIVE accounts.
        // Existing debit-restricted, closed or rejected accounts stay unchanged.
        const accountResult = await accountModel.updateMany(
            {
                user: userId,
                status: "ACTIVE",
                blockedByUser: { $ne: true }
            },
            {
                $set: {
                    status: "BLOCKED",
                    blockedByUser: true
                }
            },
            { session }
        );

        // Block only ACTIVE cards.
        // Existing manually blocked or frozen cards stay unchanged.
        const cardResult = await cardModel.updateMany(
            {
                user: userId,
                status: "ACTIVE",
                blockedByUser: { $ne: true }
            },
            {
                $set: {
                    status: "BLOCKED",
                    blockedByUser: true
                }
            },
            { session }
        );

        // Revoke all active refresh token sessions.
        await refreshTokenModel.updateMany(
            {
                user: userId,
                isRevoked: false
            },
            {
                $set: {
                    isRevoked: true
                }
            },
            { session }
        );

        await session.commitTransaction();

        return res.status(200).json({
            success: true,
            message: "User and associated active accounts/cards blocked successfully.",
            data: {
                userId: updatedUser._id,
                status: updatedUser.status,
                blockedAccounts: accountResult.modifiedCount,
                blockedCards: cardResult.modifiedCount,
                sessionsRevoked: true
            }
        });

    } catch (error) {
        if (session.inTransaction()) {
            await session.abortTransaction();
        }

        throw error;

    } finally {
        await session.endSession();
    }
});


// ==========================================
// ADMIN: UNBLOCK USER
// PATCH /api/admin/users/:userId/unblock
// ==========================================

const unblockUserController = asyncHandler(async (req, res) => {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        const user = await userModel.findOne({
            _id: userId,
            systemUser: { $ne: true }
        }).session(session);

        if (!user) {
            await session.abortTransaction();

            return res.status(404).json({
                success: false,
                message: "Customer not found."
            });
        }

        if (user.status !== "BLOCKED") {
            await session.abortTransaction();

            return res.status(409).json({
                success: false,
                message: "User is not currently blocked."
            });
        }

        const updatedUser = await userModel.findOneAndUpdate(
            {
                _id: userId,
                status: "BLOCKED",
                systemUser: { $ne: true }
            },
            {
                $set: {
                    status: "ACTIVE"
                }
            },
            {
                new: true,
                session,
                runValidators: true
            }
        );

        if (!updatedUser) {
            await session.abortTransaction();

            return res.status(409).json({
                success: false,
                message: "User status changed. Please refresh and try again."
            });
        }

        // Restore only accounts blocked by user-level blocking.
        const accountResult = await accountModel.updateMany(
            {
                user: userId,
                status: "BLOCKED",
                blockedByUser: true
            },
            {
                $set: {
                    status: "ACTIVE",
                    blockedByUser: false
                }
            },
            { session }
        );

        // Restore only cards blocked by user-level blocking.
        const cardResult = await cardModel.updateMany(
            {
                user: userId,
                status: "BLOCKED",
                blockedByUser: true
            },
            {
                $set: {
                    status: "ACTIVE",
                    blockedByUser: false
                }
            },
            { session }
        );

        await session.commitTransaction();

        return res.status(200).json({
            success: true,
            message: "User and eligible accounts/cards unblocked successfully. User must log in again.",
            data: {
                userId: updatedUser._id,
                status: updatedUser.status,
                restoredAccounts: accountResult.modifiedCount,
                restoredCards: cardResult.modifiedCount,
                sessionsRestored: false
            }
        });

    } catch (error) {
        if (session.inTransaction()) {
            await session.abortTransaction();
        }

        throw error;

    } finally {
        await session.endSession();
    }
});

// ==========================================
// GET ACCOUNT TRANSACTION HISTORY
// ==========================================

const getAccountTransactionHistoryController = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    const {
        type = "ALL",
        status = "ALL",
        page = 1,
        limit = 10,
    } = req.query;

    if (!mongoose.isValidObjectId(accountId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid account ID.",
        });
    }

    const account = await accountModel.findOne({
        _id: accountId,
        accountCategory: "CUSTOMER",
    }).select("_id accountHolder accountNumber accountType currency status");

    if (!account) {
        return res.status(404).json({
            success: false,
            message: "Customer account not found.",
        });
    }

    const normalizedType = String(type).toUpperCase();
    const normalizedStatus = String(status).toUpperCase();

    if (!["ALL", "DEBIT", "CREDIT"].includes(normalizedType)) {
        return res.status(400).json({
            success: false,
            message: "Invalid transaction type. Use ALL, DEBIT or CREDIT.",
        });
    }

    const validStatuses = [
        "ALL",
        "PENDING",
        "COMPLETED",
        "FAILED",
        "REVERSED",
    ];

    if (!validStatuses.includes(normalizedStatus)) {
        return res.status(400).json({
            success: false,
            message: "Invalid transaction status.",
        });
    }

    const pageNumber = Number(page);
    const limitNumber = Number(limit);

    if (
        !Number.isInteger(pageNumber) ||
        pageNumber < 1 ||
        !Number.isInteger(limitNumber) ||
        limitNumber < 1
    ) {
        return res.status(400).json({
            success: false,
            message: "Page and limit must be positive integers.",
        });
    }

    const pageLimit = Math.min(limitNumber, 100);

    const filter = {
        $or: [
            { senderAccount: account._id },
            { receiverAccount: account._id },
        ],
    };

    if (normalizedType === "DEBIT") {
        filter.$or = [{ senderAccount: account._id }];
    } else if (normalizedType === "CREDIT") {
        filter.$or = [{ receiverAccount: account._id }];
    }

    if (normalizedStatus !== "ALL") {
        filter.status = normalizedStatus;
    }

    const [transactions, total] = await Promise.all([
        transactionModel.find(filter)
            .select("-idempotencyKey -__v")
            .populate("senderAccount", "_id accountHolder accountNumber accountType")
            .populate("receiverAccount", "_id accountHolder accountNumber accountType")
            .populate("performedBy", "_id name email")
            .sort({ createdAt: -1, _id: -1 })
            .skip((pageNumber - 1) * pageLimit)
            .limit(pageLimit)
            .lean(),

        transactionModel.countDocuments(filter),
    ]);

    const formattedTransactions = transactions.map((transaction) => {
        const isDebit =
            transaction.senderAccount?._id?.toString() === accountId;

        return {
            ...transaction,
            direction: isDebit ? "DEBIT" : "CREDIT",
        };
    });

    return res.status(200).json({
        success: true,
        message: "Account transaction history fetched successfully.",

        account: {
            _id: account._id,
            accountHolder: account.accountHolder,
            accountNumber: account.accountNumber,
            accountType: account.accountType,
            currency: account.currency,
            status: account.status,
        },

        transactions: formattedTransactions,

        pagination: {
            total,
            page: pageNumber,
            limit: pageLimit,
            totalPages: Math.ceil(total / pageLimit),
        },
    });
});


// =====================================================
// GET ACTIVE SESSION
// =====================================================


// =====================================================
// ADMIN: GET ALL ACTIVE CUSTOMER SESSIONS
// GET /api/admin/users/sessions
// =====================================================

const getAllActiveUserSessionsController = asyncHandler(async (req, res) => {

    // Fetch all active, non-expired sessions
    const sessions = await refreshTokenModel.find({
        isRevoked: false,
        expiresAt: { $gt: new Date() }
    })
        .populate({
            path: "user",
            select: "name email systemUser"
        })
        .sort({ lastActiveAt: -1 })
        .lean();

    console.log("Session : ", sessions);

    // Remove system user/admin sessions
    const customerSessions = sessions
        .filter(session => session.user && session.user.systemUser !== true)
        .map(session => ({
            sessionId: session.sessionId,
            deviceInfo: session.deviceInfo,
            ipAddress: session.ipAddress,
            loginAt: session.createdAt,
            lastActiveAt: session.lastActiveAt,
            user: {
                _id: session.user._id,
                name: session.user.name,
                email: session.user.email
            },
            status: "ACTIVE"
        }));

    return res.status(200).json({
        success: true,
        message: "All active customer sessions fetched successfully.",
        totalSessions: customerSessions.length,
        sessions: customerSessions
    });

});

// =====================================================
// ADMIN: GET USER ACTIVE SESSIONS
// GET /api/admin/users/:userId/sessions
// =====================================================

const getUserActiveSessionsController = asyncHandler(async (req, res) => {
    const { userId } = req.params;

    // Validate user ID
    if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    // Find only customer users, not system users
    const user = await userModel.findOne({
        _id: userId,
        systemUser: { $ne: true }
    }).select("_id name email status");

    if (!user) {
        return res.status(404).json({
            success: false,
            message: "Customer not found."
        });
    }

    // Fetch active sessions
    const sessions = await refreshTokenModel.find({
        user: userId,
        isRevoked: false,
        expiresAt: { $gt: new Date() }
    })
        .select("sessionId deviceInfo ipAddress createdAt lastActiveAt")
        .sort({ lastActiveAt: -1 })
        .lean();

    return res.status(200).json({
        success: true,
        message: "User active sessions fetched successfully.",
        user,
        totalSessions: sessions.length,
        sessions: sessions.map(session => ({
            sessionId: session.sessionId,
            deviceInfo: session.deviceInfo,
            ipAddress: session.ipAddress,
            loginAt: session.createdAt,
            lastActiveAt: session.lastActiveAt,
            status: "ACTIVE"
        }))
    });
});


// =====================================================
// ADMIN: REVOKE USER SESSION
// DELETE /api/admin/users/:userId/sessions/:sessionId
// =====================================================

const revokeUserSessionController = asyncHandler(async (req, res) => {
    const { userId, sessionId } = req.params;

    // Validate user ID
    if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    if (
        typeof sessionId !== "string" ||
        !sessionId.trim()
    ) {
        return res.status(400).json({
            success: false,
            message: "Valid session ID is required."
        });
    }

    // Verify customer exists
    const user = await userModel.findOne({
        _id: userId,
        systemUser: { $ne: true }
    }).select("_id name email");

    if (!user) {
        return res.status(404).json({
            success: false,
            message: "Customer not found."
        });
    }

    // Revoke only the selected user's selected session
    const revokedSession = await refreshTokenModel.findOneAndUpdate(
        {
            user: userId,
            sessionId: sessionId.trim(),
            isRevoked: false,
            expiresAt: { $gt: new Date() }
        },
        {
            $set: {
                isRevoked: true
            }
        },
        {
            new: true
        }
    ).select("sessionId deviceInfo ipAddress");

    if (!revokedSession) {
        return res.status(404).json({
            success: false,
            message: "Active session not found. It may already be revoked or expired."
        });
    }

    return res.status(200).json({
        success: true,
        message: "User session revoked successfully.",
        user: {
            id: user._id,
            name: user.name,
            email: user.email
        },
        revokedSession
    });
});


// =====================================================
// ADMIN: REVOKE ALL CUSTOMER SESSIONS
// DELETE /api/admin/users/sessions
// =====================================================

const revokeAllUserSessionsController = asyncHandler(async (req, res) => {

    // Revoke all active customer sessions
    const result = await refreshTokenModel.updateMany(
        {
            isRevoked: false,
            expiresAt: { $gt: new Date() },
            user: {
                $in: await userModel.distinct("_id", {
                    systemUser: { $ne: true }
                })
            }
        },
        {
            $set: {
                isRevoked: true
            }
        }
    );

    return res.status(200).json({
        success: true,
        message: "All customer sessions revoked successfully.",
        revokedSessions: result.modifiedCount
    });
});


// ==========================================
// EXPORT ALL ADMIN CONTROLLERS
// ==========================================

module.exports = {
    // Accounts
    getUserAccounts,
    getOverviewAnalyticsController,
    getAccountRequestsController,
    reviewAccountRequestController,
    approvedAccountCloseRequestController,
    rejectedAccountCloseRequestController,
    blockAccountController,
    unblockAccountController,
    getAllCustomerAccountsController,
    getCustomerAccountController,
    getAccountDetailsController,
    adminRestrictDebitController,
    adminUnrestrictDebitController,
    getAccountTransactionHistoryController,

    // Manage Users
    getUsersController,
    getUserStatsController,
    userDetailsController,
    getUserAccountsByUserController,
    getUserCardsController,
    userTransactionsController,
    getCashDepositTransactionsController,
    getLedgerEntriesController,
    blockUserController,
    unblockUserController,

    // Contact Change Requests
    adminGetContactChangeRequestsController,
    adminReviewContactChangeRequestController,

    // Cards
    getCardRequestsController,
    reviewCardRequestController,
    blockCardController,
    unblockCardController,
    getCardRequestsController,
    getDashboardStatsController,
    reviewCardRequestController,
    blockCardController,
    unblockCardController,
    getCardClosureRequestsController,
    reviewCardClosureRequestController,
    getAllCardsController,
    getCardDetailsController,
    getCardStatsController,

    // Session Management
    getAllActiveUserSessionsController,
    getUserActiveSessionsController,
    revokeUserSessionController,
    revokeAllUserSessionsController

};