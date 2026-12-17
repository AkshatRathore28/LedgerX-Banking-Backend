
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema({
    email: {
        type: String,
        required: [true, "Email is required"],
        unique: true,
        trim: true,
        lowercase: true,
        match: [
            /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,
            "Invalid email address"
        ]
    },

    mobile: {
        type: String,
        required: [true, "Mobile number is required"],
        unique: true,
        trim: true,
        match: [/^[6-9]\d{9}$/, "Invalid mobile number"]
    },

    // pendingEmail: {
    //     type: String,
    //     default: null,
    //     trim: true,
    //     lowercase: true,
    //     sparse: true
    // },

    // pendingMobile: {
    //     type: String,
    //     default: null,
    //     trim: true,
    //     sparse: true,
    //     match: [/^[6-9]\d{9}$/, "Invalid mobile number"]
    // },

    name: {
        type: String,
        required: [true, "Name is required"],
        trim: true,
        minlength: 2,
        maxlength: 100
    },

    dateOfBirth: {
        type: Date,
        default: null
    },

    address: {
        type: String,
        default: "",
        trim: true,
        maxlength: 300
    },

    password: {
        type: String,
        required: true,
        minlength: 8,
        select: false
    },
    status: {
        type: String,
        enum: ["ACTIVE", "BLOCKED"],
        default: "ACTIVE",
        index: true
    },
    systemUser: {
        type: Boolean,
        default: false,
        immutable: true,
        select: false
    },

    passwordResetToken: {
        type: String,
        default: null
    },

    passwordResetExpires: {
        type: Date,
        default: null
    },

    // =====================================================
    // FORGOT PASSWORD OTP SECURITY
    // =====================================================

    passwordResetOtpAttempts: {
        type: Number,
        default: 0,
        select: false
    },

    passwordResetOtpLastSentAt: {
        type: Date,
        default: null,
        select: false
    },

    passwordResetOtpLockedUntil: {
        type: Date,
        default: null,
        select: false
    },

    isEmailVerified: {
        type: Boolean,
        default: false
    },

    emailVerificationToken: {
        type: String,
        default: null
    },

    emailVerificationExpires: {
        type: Date,
        default: null
    },

    emailChangeToken: {
        type: String,
        default: null
    },

    emailChangeTokenExpires: {
        type: Date,
        default: null
    },
    // =====================================================
    // ADMIN EMAIL CHANGE VERIFICATION
    // =====================================================

    adminPendingEmail: {
        type: String,
        lowercase: true,
        trim: true,
        default: null
    },

    adminEmailChangeOTPHash: {
        type: String,
        select: false,
        default: null
    },

    adminEmailChangeOTPExpiresAt: {
        type: Date,
        select: false,
        default: null
    },

    adminEmailChangeOTPAttempts: {
        type: Number,
        select: false,
        default: 0
    },

    adminEmailChangeOTPLastSentAt: {
        type: Date,
        select: false,
        default: null
    },
    transactionPinHash: {
        type: String,
        default: null,
        select: false
    },

    transactionPinLength: {
        type: Number,
        default: null
    },

    transactionPinVerified: {
        type: Boolean,
        default: false
    },

    transactionPinOtpHash: {
        type: String,
        default: null,
        select: false
    },

    transactionPinOtpExpires: {
        type: Date,
        default: null,
        select: false
    },

    transactionPinOtpAttempts: {
        type: Number,
        default: 0,
        select: false
    },

    transactionPinOptLastSent: {
        type: Date,
        default: null,
        select: false
    },

    // Profile & Settings
    settings: {
        notifications: {
            email: { type: Boolean, default: true },
            sms: { type: Boolean, default: true },
            transactions: { type: Boolean, default: true },
            promotional: { type: Boolean, default: false }
        },

        privacy: {
            loginAlerts: { type: Boolean, default: true },
            trustedDevice: { type: Boolean, default: false },
            profileVisibility: { type: Boolean, default: false }
        },

        language: {
            type: String,
            enum: ["en", "hi", "mr"],
            default: "en"
        }
    }

}, {
    timestamps: true
});

userSchema.pre("save", async function () {
    if (!this.isModified("password")) return;

    this.password = await bcrypt.hash(this.password, 10);
});

userSchema.methods.comparePassword = async function (password) {
    return bcrypt.compare(password, this.password);
};

module.exports = mongoose.model("user", userSchema);
