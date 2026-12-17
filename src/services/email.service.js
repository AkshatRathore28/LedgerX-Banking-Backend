const transporter = require("../config/email.config");

/**
 * Common function to send emails
 */
const sendEmail = async (to, subject, text, html) => {
    try {
        const info = await transporter.sendMail({
            from: `"LedgerX Banking" <${process.env.EMAIL_USER}>`,
            to,
            subject,
            text,
            html,
        });

        console.log("Message sent:", info.messageId);

        return info;
    } catch (error) {
        console.error("Error sending email:", error);
        throw error;
    }
};

/**
 * Registration Welcome Email
 */
async function sendRegistrationEmail(userEmail, name) {
    const subject = "Welcome to LedgerX Banking";

    const text = `Hello ${name},

Thank you for registering at LedgerX Banking. We're excited to have you on board!

Best regards,
LedgerX Banking Team`;

    const html = `
        <div style="font-family: Arial, sans-serif;">
            <h2>Welcome to LedgerX Banking!</h2>
            <p>Hello ${name},</p>
            <p>Thank you for registering at LedgerX Banking. We're excited to have you on board!</p>
            <p>Best regards,<br/>LedgerX Banking Team</p>
        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}

/**
 * Successful Transaction Email
 */
async function sendTransactionEmail(userEmail, name, amount, toAccount) {
    const subject = "Transaction Notification";

    const text = `Hello ${name},

A transaction of amount ${amount} has been made to account ${toAccount}.

Best regards,
LedgerX Banking Team`;

    const html = `
        <div style="font-family: Arial, sans-serif;">
            <h2>Transaction Notification</h2>
            <p>Hello ${name},</p>
            <p>A transaction of amount ${amount} has been made to account ${toAccount}.</p>
            <p>Best regards,<br/>LedgerX Banking Team</p>
        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}

/**
 * Failed Transaction Email
 */
async function sendTransactionFailedEmail(userEmail, name, amount, toAccount) {
    const subject = "Transaction Failed";

    const text = `Hello ${name},

A transaction of amount ${amount} to account ${toAccount} has failed.

Best regards,
LedgerX Banking Team`;

    const html = `
        <div style="font-family: Arial, sans-serif;">
            <h2>Transaction Failed</h2>
            <p>Hello ${name},</p>
            <p>A transaction of amount ${amount} to account ${toAccount} has failed.</p>
            <p>Best regards,<br/>LedgerX Banking Team</p>
        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}

/**
 * Transaction PIN OTP Email
 */
async function sendTransactionPinOTP(userEmail, name, otp) {
    const subject = "LedgerX Banking - Transaction PIN Verification";

    const text = `
Hello ${name},

Your OTP for Transaction PIN Verification is: ${otp}

This OTP is valid for 5 minutes.

Please do not share this OTP with anyone.

Regards,
LedgerX Banking Team.
`;

    const html = `
        <div style="font-family: Arial, sans-serif;">
            <h2>Transaction PIN Verification</h2>

            <p>Hello ${name},</p>

            <p>Your OTP for Transaction PIN verification is:</p>

            <h1 style="letter-spacing: 8px;">${otp}</h1>

            <p>This OTP is valid for <b>5 minutes</b>.</p>

            <p>Please do not share this OTP with anyone.</p>

            <br />

            <p>Regards,<br/>LedgerX Banking Team</p>
        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}

/**
 * Contact Change Email Verification
 */
async function sendContactChangeVerificationEmail(
    userEmail,
    name,
    verificationUrl,
) {
    const subject = "LedgerX Banking - Verify Your New Email";

    const text = `
Hello ${name},

Your email change request has been approved by our admin team.

Please verify your new email address using the link below:

${verificationUrl}

This verification link is valid for 15 minutes.

If you did not request this change, please contact LedgerX Banking support.

Regards,
LedgerX Banking Team
`;

    const html = `
        <div style="font-family: Arial, sans-serif;">
            <h2>Email Change Verification</h2>

            <p>Hello ${name},</p>

            <p>Your email change request has been approved.</p>

            <p>Please verify your new email address:</p>

            <a href="${verificationUrl}"
               style="display:inline-block;padding:12px 20px;background:#2563eb;color:white;text-decoration:none;border-radius:6px;">
               Verify New Email
            </a>

            <p>This link is valid for 15 minutes.</p>

            <p>Regards,<br/>LedgerX Banking Team</p>
        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}

/**
 * Forgot Card PIN OTP Email
 */
async function sendCardPinResetOTP(userEmail, name, otp) {
    const subject = "LedgerX Banking - Card PIN Reset Verification";

    const text = `
        Hello ${name},

        We received a request to reset your LedgerX Debit Card PIN.

        Your OTP for Card PIN Reset is: ${otp}

        This OTP is valid for 5 minutes.

        Please do not share this OTP with anyone.

        If you did not request this reset, please ignore this email.

        Regards,
        LedgerX Banking Team.
    `;

    const html = `
        <div style="font-family: Arial, sans-serif;">
            <h2>Card PIN Reset Verification</h2>

            <p>Hello ${name},</p>

            <p>We received a request to reset your LedgerX Debit Card PIN.</p>

            <p>Your OTP is:</p>

            <h1 style="letter-spacing: 8px;">${otp}</h1>

            <p>This OTP is valid for <b>5 minutes</b>.</p>

            <p>Please do not share this OTP with anyone.</p>

            <p>If you did not request this reset, please ignore this email.</p>

            <br />

            <p>Regards,<br/>LedgerX Banking Team</p>
        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}

/**
 * Debit Restriction / Unrestriction OTP Email
 */
async function sendDebitRestrictionOTP(userEmail, name, otp, purpose) {
    const isRestrict = purpose === "RESTRICT";

    const action = isRestrict
        ? "Debit Restriction"
        : "Debit Unrestriction";

    const subject = `LedgerX Banking - ${action} Verification`;

    const text = `
Hello ${name},

We received a request for ${action} on your LedgerX Banking account.

Your OTP for ${action} verification is: ${otp}

This OTP is valid for 5 minutes.

Please do not share this OTP with anyone.

If you did not request this action, please ignore this email and contact LedgerX Banking support.

Regards,
LedgerX Banking Team
`;

    const html = `
        <div style="font-family: Arial, sans-serif;">
            <h2>${action} Verification</h2>

            <p>Hello ${name},</p>

            <p>
                We received a request for
                <b>${action}</b> on your LedgerX Banking account.
            </p>

            <p>Your OTP for verification is:</p>

            <h1 style="letter-spacing: 8px;">${otp}</h1>

            <p>This OTP is valid for <b>5 minutes</b>.</p>

            <p>Please do not share this OTP with anyone.</p>

            <p>
                If you did not request this action, please ignore this
                email and contact LedgerX Banking support.
            </p>

            <br />

            <p>Regards,<br/>LedgerX Banking Team</p>
        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}

// =====================================================
// ADMIN CONTACT CHANGE OTP EMAIL
// =====================================================

async function sendAdminContactChangeOTP(userEmail, name, otp) {
    const subject = "LedgerX Banking - Admin Contact Verification";

    const text = `
Hello ${name},

You requested to change your admin contact information.

Your verification OTP is: ${otp}

This OTP is valid for 5 minutes.

If you did not request this change, please ignore this email.

Regards,
LedgerX Banking Security Team
    `;

    const html = `
        <div style="font-family: Arial, sans-serif; padding: 20px;">
            <h2>LedgerX Banking</h2>

            <p>Hello ${name},</p>

            <p>
                You requested to change your admin contact information.
                Please use the OTP below to verify your new contact.
            </p>

            <h1 style="letter-spacing: 6px; color: #2563eb;">
                ${otp}
            </h1>

            <p>This OTP is valid for <b>5 minutes</b>.</p>

            <p>
                If you did not request this change, please ignore this email.
            </p>

            <br />

            <p>Regards,<br />LedgerX Banking Security Team</p>
        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}


/**
 * Password Reset OTP Email
 */
async function sendPasswordResetOtpEmail(userEmail, name, otp) {
    const subject = "LedgerX Banking - Password Reset OTP";

    const text = `
Hello ${name},

We received a request to reset your LedgerX Banking password.

Your password reset OTP is:

${otp}

This OTP is valid for 5 minutes and can only be used once.

Do not share this OTP with anyone. LedgerX Banking will never ask you to share it.

If you did not request this, please ignore this email.

Regards,
LedgerX Banking Team
`;

    const html = `
        <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 20px; color: #333;">

            <h2 style="color: #2563eb;">Password Reset Request</h2>

            <p>Hello ${name},</p>

            <p>
                We received a request to reset your LedgerX Banking password.
                Use the OTP below to continue:
            </p>

            <div style="
                background: #f1f5f9;
                padding: 18px;
                text-align: center;
                border-radius: 8px;
                margin: 20px 0;
            ">
                <h1 style="
                    letter-spacing: 8px;
                    color: #2563eb;
                    margin: 0;
                    font-size: 32px;
                ">
                    ${otp}
                </h1>
            </div>

            <p>
                This OTP is valid for <b>5 minutes</b> and can only be used once.
            </p>

            <p style="color: #dc2626;">
                <b>Security Warning:</b> Never share this OTP with anyone.
            </p>

            <p>If you did not request this, please ignore this email.</p>

            <p>Regards,<br/>LedgerX Banking Team</p>

        </div>
    `;

    await sendEmail(userEmail, subject, text, html);
}



module.exports = {
    sendRegistrationEmail,
    sendTransactionEmail,
    sendTransactionFailedEmail,
    sendTransactionPinOTP,
    sendContactChangeVerificationEmail,
    sendCardPinResetOTP,
    sendDebitRestrictionOTP,
    sendAdminContactChangeOTP,
    sendPasswordResetOtpEmail,
};
