const mongoose = require("mongoose");

const contactChangeRequestSchema = new mongoose.Schema(
     {
          user: {
               type: mongoose.Schema.Types.ObjectId,
               ref: "user",
               required: true,
               index: true
          },

          requestType: {
               type: String,
               enum: ["EMAIL", "MOBILE"],
               required: true
          },

          oldValue: {
               type: String,
               required: true,
               trim: true
          },

          newValue: {
               type: String,
               required: true,
               trim: true
          },

          status: {
               type: String,
               enum: [
                    "PENDING",
                    "APPROVED",
                    "REJECTED",
                    "COMPLETED"
               ],
               default: "PENDING",
               index: true
          },

          reviewedBy: {
               type: mongoose.Schema.Types.ObjectId,
               ref: "user",
               default: null
          },

          reviewedAt: {
               type: Date,
               default: null
          },

          adminRemark: {
               type: String,
               default: "",
               maxlength: 500
          },

          verificationTokenHash: {
               type: String,
               default: null,
               select: false
          },

          verificationExpiresAt: {
               type: Date,
               default: null
          },

          verifiedAt: {
               type: Date,
               default: null
          }
     },
     {
          timestamps: true
     }
);

contactChangeRequestSchema.index({
     user: 1,
     requestType: 1,
     status: 1
});

module.exports = mongoose.model(
     "ContactChangeRequest",
     contactChangeRequestSchema
);