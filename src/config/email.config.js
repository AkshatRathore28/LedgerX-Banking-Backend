
const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
     service: "gmail",
     auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
     },
});

transporter.verify((error) => {
     if (error) {
          console.error("Error connecting to email server:", error);
     } else {
          console.log("LedgerX email server is ready to send messages.");
     }
});

module.exports = transporter;
