
const mongoose = require("mongoose");

const cardSchema = new mongoose.Schema(
     {
          user: {
               type: mongoose.Schema.Types.ObjectId,
               ref: "user",
               required: true,
               index: true
          },

          account: {
               type: mongoose.Schema.Types.ObjectId,
               ref: "account",
               required: true
          },

          cardHolderName: {
               type: String,
               required: true,
               trim: true
          },

          cardType: {
               type: String,
               enum: ["DEBIT"],
               default: "DEBIT"
          },

          cardNetwork: {
               type: String,
               enum: ["VISA"],
               default: "VISA"
          },

          status: {
               type: String,
               enum: [
                    "REQUESTED",
                    "APPROVED",
                    "REJECTED",
                    "ACTIVE",
                    "FROZEN",
                    "BLOCKED",
                    "CLOSED"
               ],
               default: "REQUESTED",
               index: true
          },

          // Encrypted card number fields
          cardNumberEncrypted: {
               type: String,
               select: false
          },

          cardNumberIv: {
               type: String,
               select: false
          },

          cardNumberAuthTag: {
               type: String,
               select: false
          },

          cardNumberLast4: {
               type: String,
               match: /^\d{4}$/
          },

          expiryMonth: {
               type: Number,
               min: 1,
               max: 12
          },

          expiryYear: {
               type: Number
          },

          // Card settings
          settings: {
               dailyLimit: {
                    type: Number,
                    default: 25000,
                    min: 0
               },

               onlineTransactions: {
                    type: Boolean,
                    default: true
               },

               internationalTransactions: {
                    type: Boolean,
                    default: false
               },

               contactlessPayments: {
                    type: Boolean,
                    default: true
               }
          },

          // Card PIN Security
          pinHash: {
               type: String,
               select: false
          },

          pinSalt: {
               type: String,
               select: false
          },

          pinSetAt: {
               type: Date
          },

          pinFailedAttempts: {
               type: Number,
               default: 0,
               min: 0
          },

          pinLockedUntil: {
               type: Date,
               default: null
          },

          cardPinOtpHash: {
               type: String,
               select: false
          },

          cardPinOtpExpires: {
               type: Date
          },

          cardPinOtpAttempts: {
               type: Number,
               default: 0
          },

          cardPinOtpLastSent: {
               type: Date
          },

          pinResetTokenHash: {
               type: String,
               select: false,
               default: null
          },

          pinResetTokenExpires: {
               type: Date,
               default: null
          },

          // Card opening request review
          reviewedBy: {
               type: mongoose.Schema.Types.ObjectId,
               ref: "user"
          },

          reviewedAt: {
               type: Date
          },

          adminRemark: {
               type: String,
               trim: true,
               maxlength: 500
          },

          activatedAt: {
               type: Date
          },

          // Card closure request
          closureRequestStatus: {
               type: String,
               enum: ["PENDING", "APPROVED", "REJECTED"],
               default: null,
               index: true
          },

          closureRequestedAt: {
               type: Date
          },

          closureReviewedBy: {
               type: mongoose.Schema.Types.ObjectId,
               ref: "user"
          },

          closureReviewedAt: {
               type: Date
          },

          closureRequestRemark: {
               type: String,
               trim: true,
               maxlength: 500
          },

          closedAt: {
               type: Date
          },

          // Admin block/unblock
          previousStatus: {
               type: String,
               enum: ["ACTIVE", "FROZEN"]
          },

          blockReason: {
               type: String,
               trim: true,
               maxlength: 500
          },

          blockedBy: {
               type: mongoose.Schema.Types.ObjectId,
               ref: "user"
          },

          blockedAt: {
               type: Date
          },

          unblockedBy: {
               type: mongoose.Schema.Types.ObjectId,
               ref: "user"
          },

          unblockedAt: {
               type: Date
          },

          blockedByUser: {
               type: Boolean,
               default: false
          }
     },
     {
          timestamps: true
     }
);

const cardModel = mongoose.model("card", cardSchema);

module.exports = cardModel;
