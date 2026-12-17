
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const refreshTokenSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "user",
            required: true,
            index: true,
        },

        refreshToken: {
            type: String,
            required: true,
        },

        expiresAt: {
            type: Date,
            required: true,
        },

        isRevoked: {
            type: Boolean,
            default: false,
        },

        sessionId: {
            type: String,
            required: true,
        },

        // Browser / device information
        deviceInfo: {
            type: String,
            default: "Unknown Device",
        },

        // IP address from which user logged in
        ipAddress: {
            type: String,
            default: null,
        },

        // Last recorded session activity
        lastActiveAt: {
            type: Date,
            default: Date.now,
        },
    },
    {
        timestamps: true,
    }
);

// One session ID should be unique per user.
refreshTokenSchema.index(
    { user: 1, sessionId: 1 },
    { unique: true }
);

// Find active sessions efficiently.
refreshTokenSchema.index({
    user: 1,
    isRevoked: 1,
    expiresAt: 1,
});

// Automatically delete expired refresh-token records.
refreshTokenSchema.index(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
);

// Compare refresh token with stored hash.
refreshTokenSchema.methods.compareRefreshToken = async function (
    refreshToken
) {
    return await bcrypt.compare(refreshToken, this.refreshToken);
};

const refreshTokenModel = mongoose.model(
    "refreshToken",
    refreshTokenSchema
);

module.exports = refreshTokenModel;
