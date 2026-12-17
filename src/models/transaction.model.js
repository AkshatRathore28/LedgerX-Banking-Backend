
const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema(
    {
        transactionType: {
            type: String,
            enum: ["FUND_TRANSFER", "CASH_DEPOSIT"],
            default: "FUND_TRANSFER",
            required: true,
            immutable: true,
        },

        senderAccount: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "account",
            required: [true, "Transaction must be associated with a from account."],
            index: true,
        },

        senderAccountNumber: {
            type: String,
            required: [true, "Sender account number is required"],
        },

        senderAccountHolder: {
            type: String,
            required: [true, "Sender account holder name is required"],
        },

        receiverAccount: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "account",
            required: [true, "Transaction must be associated with a to account"],
            index: true,
        },

        receiverAccountNumber: {
            type: String,
            required: [true, "Receiver account number is required"],
        },

        receiverAccountHolder: {
            type: String,
            required: [true, "Receiver account holder name is required"],
        },

        performedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "user",
            required: function () {
                return this.transactionType === "CASH_DEPOSIT";
            },
            default: null,
            immutable: true,
        },

        description: {
            type: String,
            trim: true,
            default: "",
        },

        status: {
            type: String,
            enum: {
                values: ["PENDING", "COMPLETED", "FAILED", "REVERSED"],
                message: "Status can be either PENDING, COMPLETED, FAILED or REVERSED",
            },
            default: "PENDING",
        },

        amount: {
            type: Number,
            required: [true, "Amount is required for creating a transaction"],
            min: [0.01, "Transaction amount must be greater than zero"],
        },

        /*
         * Same payment ko dobara process hone se rokta hai.
         * Client side par generate hoti hai.
         * Har transaction ki unique idempotency key honi chahiye.
         */
        idempotencyKey: {
            type: String,
            required: [true, "Idempotency Key is required"],
            index: true,
            unique: true,
        },
    },
    {
        timestamps: true,
    }
);

const transactionModel = mongoose.model("transaction", transactionSchema);

module.exports = transactionModel;
