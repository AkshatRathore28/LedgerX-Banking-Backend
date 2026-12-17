
const mongoose = require("mongoose");
const ledgerModel = require("./ledger.model.js");

const accountSchema = new mongoose.Schema(
    {
        // CUSTOMER = Individual customer account
        // BANK = Central LedgerX Banking account
        // CASH_IN_HAND = Bank's physical cash account
        accountCategory: {
            type: String,
            enum: ["CUSTOMER", "BANK", "CASH_IN_HAND"],
            default: "CUSTOMER",
            required: true,
            index: true,
        },

        // Identifies unique bank-owned accounts.
        // Example: LEDGERX_BANKING, CASH_IN_HAND

        systemAccountKey: {
            type: String,
            enum: ["LEDGERX_BANKING", "CASH_IN_HAND"],
            default: undefined,
        },

        // Customer accounts belong to a user.
        // Bank-owned accounts do not belong to an individual admin.
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "user",
            required: function () {
                return this.accountCategory === "CUSTOMER";
            },
            index: true,
            default: null,
        },

        accountHolder: {
            type: String,
            required: [true, "Account holder name is required"],
            trim: true,
        },

        // CREDIT = Customer deposit liability
        // DEBIT = Asset account such as Cash-in-Hand
        normalBalance: {
            type: String,
            enum: ["DEBIT", "CREDIT"],
            default: function () {
                return this.accountCategory === "CASH_IN_HAND"
                    ? "DEBIT"
                    : "CREDIT";
            },
            required: true,
        },

        status: {
            type: String,
            enum: [
                "PENDING",
                "ACTIVE",
                "REJECTED",
                "DEBIT_RESTRICTED",
                "CLOSED",
                "BLOCKED",
            ],
            default: function () {
                return this.accountCategory === "CUSTOMER"
                    ? "PENDING"
                    : "ACTIVE";
            },
        },

        previousStatus: {
            type: String,
            enum: [
                "ACTIVE",
                "DEBIT_RESTRICTED",
            ],
            default: null,
        },
        debitRestrictionSource: {
            type: String,
            enum: ["CUSTOMER", "ADMIN"],
            default: null,
        },
        // Temporary OTP verification data for debit restriction.
        debitRestrictionOTPHash: {
            type: String,
            default: null,
            select: false,
        },

        debitRestrictionOTPExpiresAt: {
            type: Date,
            default: null,
            select: false,
        },

        debitRestrictionOTPPurpose: {
            type: String,
            enum: ["RESTRICT", "UNRESTRICT"],
            default: null,
            select: false,
        },

        debitRestrictionOTPAttempts: {
            type: Number,
            default: 0,
            select: false,
        },

        // OTP resend tracking
        debitRestrictionOTPResendCount: {
            type: Number,
            default: 0,
            select: false,
        },

        debitRestrictionOTPLastSentAt: {
            type: Date,
            default: null,
            select: false,
        },

        reviewedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "user",
            default: null,
        },

        reviewedAt: {
            type: Date,
            default: null,
        },

        adminRemark: {
            type: String,
            trim: true,
            default: "",
        },

        balanceVersion: {
            type: Number,
            default: 0,
        },

        currency: {
            type: String,
            required: true,
            default: "INR",
        },

        // Only customer accounts use SAVING or CURRENT.
        accountType: {
            type: String,
            enum: ["SAVING", "CURRENT"],
            required: function () {
                return this.accountCategory === "CUSTOMER";
            },
            default: function () {
                return this.accountCategory === "CUSTOMER"
                    ? "SAVING"
                    : undefined;
            },
        },

        accountNumber: {
            type: String,
            unique: true,
            sparse: true,
        },

        ifscCode: {
            type: String,
            required: true,
            default: "LGRX0000001",
        },

        blockedByUser: {
            type: Boolean,
            default: false,
        },
    },
    {
        timestamps: true,
    }
);

// Existing customer account lookup
accountSchema.index(
    { systemAccountKey: 1 },
    {
        unique: true,
        partialFilterExpression: {
            systemAccountKey: { $type: "string" }
        }
    }
);
// Calculate balance according to account's normal balance.
accountSchema.methods.getBalance = async function (session = null) {
    const aggregate = ledgerModel.aggregate([
        {
            $match: {
                account: this._id,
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
                balance:
                    this.normalBalance === "DEBIT"
                        ? { $subtract: ["$totalDebit", "$totalCredit"] }
                        : { $subtract: ["$totalCredit", "$totalDebit"] },
            },
        },
    ]);

    if (session) {
        aggregate.session(session);
    }

    const balanceData = await aggregate;

    if (balanceData.length === 0) {
        return 0;
    }

    return balanceData[0].balance;
};

const accountModel = mongoose.model("account", accountSchema);

module.exports = accountModel;
