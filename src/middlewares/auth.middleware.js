
const userModel = require("../models/user.model.js");
const jwt = require("jsonwebtoken");
const tokenBlackListModel = require("../models/blackList.models.js");
const refreshTokenModel = require("../models/refreshToken.model.js");


// Check whether user's session is still active
async function isSessionActive(decoded) {
    const activeSession = await refreshTokenModel.findOne({
        user: decoded.userId,
        sessionId: decoded.sessionId,
        isRevoked: false,
        expiresAt: { $gt: new Date() },
    });

    return !!activeSession;
}


// Customer Authentication Middleware
async function authMiddleware(req, res, next) {
    try {
        const token =
            req.cookies?.token ||
            req.headers.authorization?.split(" ")[1];

        if (!token) {
            return res.status(401).json({
                message: "Unauthorized access - No token available."
            });
        }

        const isBlackListed = await tokenBlackListModel.findOne({ token });

        if (isBlackListed) {
            return res.status(401).json({
                message: "Unauthorized Access! Token is invalid."
            });
        }

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET_KEY
        );

        const activeSession = await isSessionActive(decoded);

        if (!activeSession) {
            return res.status(401).json({
                message: "Session expired or logged in from another device."
            });
        }

        req.sessionId = decoded.sessionId;

        const user = await userModel.findById(decoded.userId);

        if (!user) {
            return res.status(401).json({
                message: "User not found."
            });
        }

        // Blocked users cannot access customer APIs
        if (user.status === "BLOCKED") {
            return res.status(403).json({
                message: "Your account has been blocked. Please contact support."
            });
        }

        req.user = user;

        return next();

    } catch (error) {
        return res.status(401).json({
            message: "Unauthorized Access - Invalid token."
        });
    }
}


// System User / Admin Authentication Middleware
async function authMiddlewareForSystemUser(req, res, next) {
    try {
        const token =
            req.cookies?.token ||
            req.headers.authorization?.split(" ")[1];

        if (!token) {
            return res.status(401).json({
                message: "Unauthorized Access! No token available."
            });
        }

        const isBlackListed = await tokenBlackListModel.findOne({ token });

        if (isBlackListed) {
            return res.status(401).json({
                message: "Unauthorized Access! Token is invalid."
            });
        }

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET_KEY
        );

        const activeSession = await isSessionActive(decoded);

        if (!activeSession) {
            return res.status(401).json({
                message: "Session expired or logged in from another device."
            });
        }

        req.sessionId = decoded.sessionId;

        const user = await userModel
            .findById(decoded.userId)
            .select("+systemUser");

        if (!user) {
            return res.status(401).json({
                message: "User not found."
            });
        }

        if (!user.systemUser) {
            return res.status(403).json({
                message: "Access Denied! Not a system user."
            });
        }

        req.user = user;

        return next();

    } catch (error) {
        return res.status(401).json({
            message: "Unauthorized Access! Invalid token."
        });
    }
}


module.exports = {
    authMiddleware,
    authMiddlewareForSystemUser
};
