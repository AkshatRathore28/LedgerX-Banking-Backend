
require("dotenv").config();

const mongoose = require("mongoose");
const crypto = require("crypto");

const connectDB = require("../src/config/db.js");
const accountModel = require("../src/models/account.model.js");

// Generate a unique 12-digit account number.
async function generateAccountNumber() {
     for (let attempt = 0; attempt < 10; attempt++) {
          const accountNumber = crypto.randomInt(
               100000000000,
               1000000000000
          ).toString();

          const existingAccount = await accountModel.findOne({
               accountNumber,
          });

          if (!existingAccount) {
               return accountNumber;
          }
     }

     throw new Error("Unable to generate a unique account number.");
}

// Create an account only if it does not already exist.
async function ensureSystemAccount(accountData) {
     const existingAccount = await accountModel.findOne({
          systemAccountKey: accountData.systemAccountKey,
     });

     if (existingAccount) {
          console.log(
               `${accountData.accountHolder} already exists.`
          );
          return existingAccount;
     }

     for (let attempt = 0; attempt < 3; attempt++) {
          try {
               const accountNumber = await generateAccountNumber();

               const account = await accountModel.create({
                    ...accountData,
                    accountNumber,
               });

               console.log(
                    `${accountData.accountHolder} created successfully.`
               );

               return account;
          } catch (error) {
               // Another process may have created this system account.
               if (error.code === 11000) {
                    const existingAccount = await accountModel.findOne({
                         systemAccountKey: accountData.systemAccountKey,
                    });

                    if (existingAccount) {
                         console.log(
                              `${accountData.accountHolder} already exists.`
                         );
                         return existingAccount;
                    }

                    // Retry if the account number collided.
                    if (attempt < 2) {
                         continue;
                    }
               }

               throw error;
          }
     }
}

async function initializeSystemAccounts() {
     try {
          await connectDB();

          // Shared LedgerX Banking account
          await ensureSystemAccount({
               accountCategory: "BANK",
               systemAccountKey: "LEDGERX_BANKING",
               accountHolder: "LedgerX Banking",
               normalBalance: "CREDIT",
               status: "ACTIVE",
               currency: "INR",
               ifscCode: "LGRX0000001",
          });

          // Shared Cash-in-Hand account
          await ensureSystemAccount({
               accountCategory: "CASH_IN_HAND",
               systemAccountKey: "CASH_IN_HAND",
               accountHolder: "LedgerX Cash-in-Hand",
               normalBalance: "DEBIT",
               status: "ACTIVE",
               currency: "INR",
               ifscCode: "LGRX0000001",
          });

          console.log("\nSystem accounts initialization completed.");
     } catch (error) {
          console.error("System account initialization failed:", error);
          process.exitCode = 1;
     } finally {
          await mongoose.disconnect();
     }
}

initializeSystemAccounts();
