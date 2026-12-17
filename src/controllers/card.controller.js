
const mongoose = require("mongoose");

const cardModel = require("../models/card.model.js");
const userModel = require("../models/user.model.js");
const accountModel = require("../models/account.model.js");
const crypto = require("crypto");
const { sendCardPinResetOTP } = require("../services/email.service.js");


// ========== Helper Functions =========== //

// PIN Hashing -> helper function 
const hashCardPin = (pin) => {
     const salt = crypto.randomBytes(16).toString("hex");

     const hash = crypto.scryptSync(pin, salt, 64).toString("hex");

     return {
          pinHash: hash,
          pinSalt: salt
     };
};

// Change card PIN -> Helper Function
const verifyCardPin = (pin, salt, storedHash) => {
     const hash = crypto.scryptSync(pin, salt, 64);
     const originalHash = Buffer.from(storedHash, "hex");

     return (
          hash.length === originalHash.length &&
          crypto.timingSafeEqual(hash, originalHash)
     );
};


// Decrypt Card Number -> Helper Function
const decryptCardNumber = (card) => {
     const encryptionKey = process.env.CARD_ENCRYPTION_KEY;

     if (
          !encryptionKey ||
          !/^[0-9a-fA-F]{64}$/.test(encryptionKey)
     ) {
          throw new Error(
               "CARD_ENCRYPTION_KEY must be a valid 32-byte hexadecimal key."
          );
     }

     const key = Buffer.from(encryptionKey, "hex");

     const iv = Buffer.from(card.cardNumberIv, "hex");
     const authTag = Buffer.from(card.cardNumberAuthTag, "hex");
     const encrypted = Buffer.from(
          card.cardNumberEncrypted,
          "hex"
     );

     const decipher = crypto.createDecipheriv(
          "aes-256-gcm",
          key,
          iv
     );

     decipher.setAuthTag(authTag);

     const decrypted = Buffer.concat([
          decipher.update(encrypted),
          decipher.final()
     ]);

     return decrypted.toString("utf8");
};

// Generate OTP -> Helper Function
const hashCardPinOTP = (otp) => {
     const secret = process.env.CARD_PIN_OTP_SECRET;

     if (!secret) {
          throw new Error("CARD_PIN_OTP_SECRET is missing.");
     }

     return crypto
          .createHmac("sha256", secret)
          .update(otp)
          .digest("hex");
};

// Verify OTP -> Helper Function
const verifyCardPinOTP = (otp, storedHash) => {
     const hashedOTP = hashCardPinOTP(otp);

     const inputBuffer = Buffer.from(hashedOTP, "hex");
     const storedBuffer = Buffer.from(storedHash, "hex");

     return (
          inputBuffer.length === storedBuffer.length &&
          crypto.timingSafeEqual(inputBuffer, storedBuffer)
     );
};

// Generate Reset Token -> Helper Function
const hashCardPinResetToken = (token) => {
     const secret = process.env.CARD_PIN_OTP_SECRET;

     if (!secret) {
          throw new Error("CARD_PIN_OTP_SECRET is missing.");
     }

     return crypto
          .createHmac("sha256", secret)
          .update(`CARD_PIN_RESET:${token}`)
          .digest("hex");
};


// Verify PIN for sensitive card actions -> Hepler Function
const validateCardActionPin = async (card, pin) => {
     if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) {
          return {
               valid: false,
               status: 400,
               message: "Please enter a valid 4-digit Card PIN."
          };
     }

     if (!card.pinHash || !card.pinSalt) {
          return {
               valid: false,
               status: 400,
               message: "Please set your Card PIN first."
          };
     }

     const now = new Date();

     // Check whether PIN is locked
     if (card.pinLockedUntil && card.pinLockedUntil > now) {
          return {
               valid: false,
               status: 423,
               message: "Card PIN is temporarily locked. Try again later."
          };
     }

     // Reset expired lock
     if (card.pinLockedUntil && card.pinLockedUntil <= now) {
          card.pinFailedAttempts = 0;
          card.pinLockedUntil = null;
     }

     const isValid = verifyCardPin(
          pin,
          card.pinSalt,
          card.pinHash
     );

     if (!isValid) {
          card.pinFailedAttempts += 1;

          if (card.pinFailedAttempts >= 5) {
               card.pinLockedUntil = new Date(
                    Date.now() + 15 * 60 * 1000
               );
          }

          await card.save();

          return {
               valid: false,
               status: card.pinLockedUntil ? 423 : 400,
               message: card.pinLockedUntil
                    ? "Too many incorrect attempts. Card PIN locked for 15 minutes."
                    : `Incorrect Card PIN. ${5 - card.pinFailedAttempts} attempts remaining.`
          };
     }

     // Successful verification
     card.pinFailedAttempts = 0;
     card.pinLockedUntil = null;

     return { valid: true };
};



// ==========================================
// USER: REQUEST NEW DEBIT CARD
// POST /api/cards/request
// ==========================================

const requestCardController = async (req, res) => {
     try {
          const { accountId } = req.body;
          const userId = req.user._id;

          if (!accountId) {
               return res.status(400).json({
                    success: false,
                    message: "Account ID is required."
               });
          }

          if (!mongoose.Types.ObjectId.isValid(accountId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid account ID."
               });
          }

          // Check whether account belongs to logged-in user
          const account = await accountModel.findOne({
               _id: accountId,
               user: userId,
               status: "ACTIVE"
          });

          if (!account) {
               return res.status(404).json({
                    success: false,
                    message: "Active bank account not found."
               });
          }

          // Check existing card request or active card
          const existingCard = await cardModel.findOne({
               user: userId,
               account: accountId,
               status: {
                    $in: ["REQUESTED", "APPROVED", "ACTIVE", "FROZEN"]
               }
          });

          if (existingCard) {
               return res.status(409).json({
                    success: false,
                    message: "A card request or card already exists for this account.",
                    cardStatus: existingCard.status
               });
          }

          const newCard = await cardModel.create({
               user: userId,
               account: accountId,
               cardHolderName: req.user.name,
               cardType: "DEBIT",
               cardNetwork: "VISA",
               status: "REQUESTED"
          });

          return res.status(201).json({
               success: true,
               message: "Debit card request submitted successfully. Waiting for admin approval.",
               card: newCard
          });

     } catch (error) {
          console.error("Card Request Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};


// ==========================================
// USER: FETCH MY CARDS
// GET /api/cards/myCards
// ==========================================

const getMyCardsController = async (req, res) => {
     try {
          const cards = await cardModel.find({
               user: req.user._id,
               status: {
                    $in: ["APPROVED", "ACTIVE", "FROZEN", "BLOCKED"]
               }
          })
               .select("-cardNumberEncrypted -cardNumberIv -cardNumberAuthTag")
               .populate("account", "accountType")
               .sort({ createdAt: -1 });

          return res.status(200).json({
               success: true,
               message: "Cards fetched successfully.",
               cards
          });

     } catch (error) {
          console.error("Fetch Cards Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};


// ==========================================
// USER: FETCH MY CARD REQUESTS
// GET /api/cards/myRequests
// ==========================================

const getMyCardRequestsController = async (req, res) => {
     try {
          const requests = await cardModel.find({
               user: req.user._id
          })
               .select("-cardNumberEncrypted -cardNumberIv -cardNumberAuthTag")
               .populate("account", "accountType")
               .populate("reviewedBy", "name")
               .sort({ createdAt: -1 });

          return res.status(200).json({
               success: true,
               message: "Card requests fetched successfully.",
               requests
          });

     } catch (error) {
          console.error("Fetch Card Requests Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};


// ==========================================
// USER: FREEZE CARD
// PATCH /api/cards/freeze/:cardId
// ==========================================


const freezeCardController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { pin } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          }).select("+pinHash +pinSalt");

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(409).json({
                    success: false,
                    message: "Only an active card can be frozen.",
                    cardStatus: card.status
               });
          }

          const pinCheck = await validateCardActionPin(card, pin);

          if (!pinCheck.valid) {
               return res.status(pinCheck.status).json({
                    success: false,
                    message: pinCheck.message
               });
          }

          card.status = "FROZEN";
          await card.save();

          return res.status(200).json({
               success: true,
               message: "Card frozen successfully.",
               cardStatus: card.status
          });

     } catch (error) {
          console.error("Freeze Card Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};



// ==========================================
// USER: UNFREEZE CARD
// PATCH /api/cards/unfreeze/:cardId
// ==========================================



const unfreezeCardController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { pin } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          }).select("+pinHash +pinSalt");

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "FROZEN") {
               return res.status(409).json({
                    success: false,
                    message: "Only frozen cards can be unfrozen."
               });
          }

          const pinCheck = await validateCardActionPin(card, pin);

          if (!pinCheck.valid) {
               return res.status(pinCheck.status).json({
                    success: false,
                    message: pinCheck.message
               });
          }

          card.status = "ACTIVE";
          await card.save();

          return res.status(200).json({
               success: true,
               message: "Card unfrozen successfully.",
               card: {
                    _id: card._id,
                    cardHolderName: card.cardHolderName,
                    cardNumberLast4: card.cardNumberLast4,
                    status: card.status
               }
          });

     } catch (error) {
          console.error("Unfreeze Card Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};




// ==========================================
// USER: REQUEST CARD CLOSURE
// PATCH /api/cards/close/:cardId
// ==========================================


const closeCardController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { pin } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          }).select("+pinHash +pinSalt");

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (!["ACTIVE", "FROZEN"].includes(card.status)) {
               return res.status(409).json({
                    success: false,
                    message: "Only active or frozen cards can be closed."
               });
          }

          const pinCheck = await validateCardActionPin(card, pin);

          if (!pinCheck.valid) {
               return res.status(pinCheck.status).json({
                    success: false,
                    message: pinCheck.message
               });
          }

          card.status = "CLOSED";
          card.closedAt = new Date();

          await card.save();

          return res.status(200).json({
               success: true,
               message: "Card closed permanently.",
               card: {
                    _id: card._id,
                    cardHolderName: card.cardHolderName,
                    cardNumberLast4: card.cardNumberLast4,
                    status: card.status,
                    closedAt: card.closedAt
               }
          });

     } catch (error) {
          console.error("Close Card Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};




// ==========================================
// USER: ACTIVATE APPROVED DEBIT CARD
// PATCH /api/cards/activate/:cardId
// ==========================================

const activateCardController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const userId = req.user._id;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          // Find card belonging to logged-in user
          const card = await cardModel.findOne({
               _id: cardId,
               user: userId
          });

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          // Only approved cards can be activated
          if (card.status !== "APPROVED") {
               return res.status(409).json({
                    success: false,
                    message: "Only approved cards can be activated.",
                    cardStatus: card.status
               });
          }

          card.status = "ACTIVE";
          card.activatedAt = new Date();

          await card.save();

          return res.status(200).json({
               success: true,
               message: "Debit card activated successfully.",
               card: {
                    _id: card._id,
                    cardHolderName: card.cardHolderName,
                    cardType: card.cardType,
                    cardNetwork: card.cardNetwork,
                    status: card.status,
                    activatedAt: card.activatedAt
               }
          });

     } catch (error) {
          console.error("Activate Card Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};



// ==========================================
// USER: UPDATE CARD DAILY LIMIT
// PATCH /api/cards/limit/:cardId
// ==========================================

const updateCardDailyLimitController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { dailyLimit } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          if (
               dailyLimit === undefined ||
               dailyLimit === null ||
               dailyLimit === ""
          ) {
               return res.status(400).json({
                    success: false,
                    message: "Daily limit is required."
               });
          }

          const limit = Number(dailyLimit);

          if (!Number.isFinite(limit) || limit < 0) {
               return res.status(400).json({
                    success: false,
                    message: "Daily limit must be a valid non-negative number."
               });
          }

          // Verify card ownership
          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          });

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          // Only active cards can have their limit changed
          if (card.status !== "ACTIVE") {
               return res.status(409).json({
                    success: false,
                    message: "Only active cards can update their daily limit.",
                    cardStatus: card.status
               });
          }

          card.settings.dailyLimit = limit;

          await card.save();

          return res.status(200).json({
               success: true,
               message: "Card daily limit updated successfully.",
               card: {
                    _id: card._id,
                    cardNumberLast4: card.cardNumberLast4,
                    dailyLimit: card.settings.dailyLimit
               }
          });

     } catch (error) {
          console.error("Update Card Daily Limit Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};



// ==========================================
// USER: TOGGLE ONLINE TRANSACTIONS
// PATCH /api/cards/online-transactions/:cardId
// ==========================================

const updateOnlineTransactionsController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { enabled } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          if (typeof enabled !== "boolean") {
               return res.status(400).json({
                    success: false,
                    message: "Enabled must be true or false."
               });
          }

          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          });

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(409).json({
                    success: false,
                    message: "Only active cards can change online transaction settings.",
                    cardStatus: card.status
               });
          }

          card.settings.onlineTransactions = enabled;

          await card.save();

          return res.status(200).json({
               success: true,
               message: `Online transactions ${enabled ? "enabled" : "disabled"} successfully.`,
               card: {
                    _id: card._id,
                    cardNumberLast4: card.cardNumberLast4,
                    onlineTransactions: card.settings.onlineTransactions
               }
          });

     } catch (error) {
          console.error("Online Transactions Update Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};



// ==========================================
// USER: TOGGLE INTERNATIONAL TRANSACTIONS
// PATCH /api/cards/international-transactions/:cardId
// ==========================================

const updateInternationalTransactionsController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { enabled } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          if (typeof enabled !== "boolean") {
               return res.status(400).json({
                    success: false,
                    message: "Enabled must be true or false."
               });
          }

          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          });

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(409).json({
                    success: false,
                    message: "Only active cards can change international transaction settings.",
                    cardStatus: card.status
               });
          }

          card.settings.internationalTransactions = enabled;

          await card.save();

          return res.status(200).json({
               success: true,
               message: `International transactions ${enabled ? "enabled" : "disabled"} successfully.`,
               card: {
                    _id: card._id,
                    cardNumberLast4: card.cardNumberLast4,
                    internationalTransactions: card.settings.internationalTransactions
               }
          });

     } catch (error) {
          console.error("International Transactions Update Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};



// ==========================================
// USER: TOGGLE CONTACTLESS PAYMENTS
// PATCH /api/cards/contactless/:cardId
// ==========================================

const updateContactlessPaymentsController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { enabled } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          if (typeof enabled !== "boolean") {
               return res.status(400).json({
                    success: false,
                    message: "Enabled must be true or false."
               });
          }

          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          });

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(409).json({
                    success: false,
                    message: "Only active cards can change contactless payment settings.",
                    cardStatus: card.status
               });
          }

          card.settings.contactlessPayments = enabled;

          await card.save();

          return res.status(200).json({
               success: true,
               message: `Contactless payments ${enabled ? "enabled" : "disabled"} successfully.`,
               card: {
                    _id: card._id,
                    cardNumberLast4: card.cardNumberLast4,
                    contactlessPayments: card.settings.contactlessPayments
               }
          });

     } catch (error) {
          console.error("Contactless Payments Update Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};



// ==========================================
// USER: SET CARD PIN
// PATCH /api/cards/set-pin/:cardId
// ==========================================

const setCardPinController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { pin, confirmPin } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          // PIN must be a 4-digit string
          if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) {
               return res.status(400).json({
                    success: false,
                    message: "PIN must contain exactly 4 digits."
               });
          }

          if (typeof confirmPin !== "string" || pin !== confirmPin) {
               return res.status(400).json({
                    success: false,
                    message: "PIN and confirm PIN do not match."
               });
          }

          // Find card belonging to logged-in user
          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          }).select("+pinHash +pinSalt");

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(409).json({
                    success: false,
                    message: "Only active cards can set a PIN.",
                    cardStatus: card.status
               });
          }

          // Prevent resetting an already configured PIN
          if (card.pinHash) {
               return res.status(409).json({
                    success: false,
                    message: "Card PIN is already set. Use the change PIN feature."
               });
          }

          const { pinHash, pinSalt } = hashCardPin(pin);

          card.pinHash = pinHash;
          card.pinSalt = pinSalt;
          card.pinSetAt = new Date();
          card.pinFailedAttempts = 0;
          card.pinLockedUntil = null;

          await card.save();

          return res.status(200).json({
               success: true,
               message: "Card PIN set successfully.",
               card: {
                    _id: card._id,
                    cardNumberLast4: card.cardNumberLast4,
                    pinSet: true,
                    pinSetAt: card.pinSetAt
               }
          });

     } catch (error) {
          console.error("Set Card PIN Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};


// CHANGE CARD PIN
const changeCardPinController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { oldPin, newPin, confirmPin } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          if (
               !/^\d{4}$/.test(oldPin || "") ||
               !/^\d{4}$/.test(newPin || "") ||
               !/^\d{4}$/.test(confirmPin || "")
          ) {
               return res.status(400).json({
                    success: false,
                    message: "All PINs must contain exactly 4 digits."
               });
          }

          if (newPin !== confirmPin) {
               return res.status(400).json({
                    success: false,
                    message: "New PIN and confirm PIN do not match."
               });
          }

          if (oldPin === newPin) {
               return res.status(400).json({
                    success: false,
                    message: "New PIN must be different from old PIN."
               });
          }

          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          }).select("+pinHash +pinSalt");

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(400).json({
                    success: false,
                    message: "Only active cards can change their PIN."
               });
          }

          if (!card.pinHash || !card.pinSalt) {
               return res.status(400).json({
                    success: false,
                    message: "Please set your card PIN first."
               });
          }

          // Check PIN lock
          if (
               card.pinLockedUntil &&
               card.pinLockedUntil > new Date()
          ) {
               return res.status(423).json({
                    success: false,
                    message: "PIN is temporarily locked. Try again later."
               });
          }

          // Reset expired lock
          if (
               card.pinLockedUntil &&
               card.pinLockedUntil <= new Date()
          ) {
               card.pinFailedAttempts = 0;
               card.pinLockedUntil = null;
          }

          // Verify old PIN
          const isPinValid = verifyCardPin(
               oldPin,
               card.pinSalt,
               card.pinHash
          );

          if (!isPinValid) {
               card.pinFailedAttempts += 1;

               if (card.pinFailedAttempts >= 5) {
                    card.pinLockedUntil = new Date(
                         Date.now() + 15 * 60 * 1000
                    );
               }

               await card.save();

               return res.status(400).json({
                    success: false,
                    message: card.pinLockedUntil
                         ? "Too many incorrect attempts. PIN locked for 15 minutes."
                         : "Incorrect current PIN."
               });
          }

          // Generate new PIN hash
          const { pinHash, pinSalt } = hashCardPin(newPin);

          card.pinHash = pinHash;
          card.pinSalt = pinSalt;
          card.pinSetAt = new Date();
          card.pinFailedAttempts = 0;
          card.pinLockedUntil = null;

          await card.save();

          return res.status(200).json({
               success: true,
               message: "Card PIN changed successfully."
          });

     } catch (error) {
          console.error("Change Card PIN Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};


// VIEW CARD DETAILS
const viewCardDetailsController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { pin } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          if (!/^\d{4}$/.test(pin || "")) {
               return res.status(400).json({
                    success: false,
                    message: "Please enter a valid 4-digit PIN."
               });
          }

          // Find card belonging to logged-in user
          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          }).select(
               "+cardNumberEncrypted " +
               "+cardNumberIv " +
               "+cardNumberAuthTag " +
               "+pinHash " +
               "+pinSalt"
          );

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(400).json({
                    success: false,
                    message: "Only active cards can view full details."
               });
          }

          if (!card.pinHash || !card.pinSalt) {
               return res.status(400).json({
                    success: false,
                    message: "Please set your card PIN first."
               });
          }

          // Check PIN lock
          if (
               card.pinLockedUntil &&
               card.pinLockedUntil > new Date()
          ) {
               return res.status(423).json({
                    success: false,
                    message: "PIN is temporarily locked. Try again later."
               });
          }

          // Reset expired lock
          if (
               card.pinLockedUntil &&
               card.pinLockedUntil <= new Date()
          ) {
               card.pinFailedAttempts = 0;
               card.pinLockedUntil = null;
          }

          // Verify PIN
          const isPinValid = verifyCardPin(
               pin,
               card.pinSalt,
               card.pinHash
          );

          if (!isPinValid) {
               card.pinFailedAttempts += 1;

               if (card.pinFailedAttempts >= 5) {
                    card.pinLockedUntil = new Date(
                         Date.now() + 15 * 60 * 1000
                    );
               }

               await card.save();

               return res.status(400).json({
                    success: false,
                    message: card.pinLockedUntil
                         ? "Too many incorrect attempts. PIN locked for 15 minutes."
                         : "Incorrect card PIN."
               });
          }

          // Decrypt card number
          const fullCardNumber = decryptCardNumber(card);

          // Reset failed attempts after successful verification
          card.pinFailedAttempts = 0;
          card.pinLockedUntil = null;

          await card.save();

          return res.status(200).json({
               success: true,
               message: "Card details fetched successfully.",
               card: {
                    cardHolderName: card.cardHolderName,
                    cardType: card.cardType,
                    cardNetwork: card.cardNetwork,
                    cardNumber: fullCardNumber,
                    cardNumberLast4: card.cardNumberLast4,
                    expiryMonth: card.expiryMonth,
                    expiryYear: card.expiryYear,
                    status: card.status
               }
          });

     } catch (error) {
          console.error("View Card Details Error:", error);

          return res.status(500).json({
               success: false,
               message: "Unable to fetch card details."
          });
     }
};



// SEND FORGOT CARD PIN OTP
const sendCardPinResetOTPController = async (req, res) => {
     try {
          const { cardId } = req.params;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          // Find card belonging to logged-in user
          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          });

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(400).json({
                    success: false,
                    message: "Only active cards can reset their PIN."
               });
          }

          // Check resend cooldown (60 seconds)
          if (card.cardPinOtpLastSent) {
               const elapsed =
                    Date.now() - card.cardPinOtpLastSent.getTime();

               if (elapsed < 60 * 1000) {
                    const remaining = Math.ceil(
                         (60 * 1000 - elapsed) / 1000
                    );

                    return res.status(429).json({
                         success: false,
                         message: `Please wait ${remaining} seconds before requesting another OTP.`
                    });
               }
          }

          // Fetch registered user's email and name
          const user = await userModel.findById(req.user._id)
               .select("email name");

          if (!user) {
               return res.status(404).json({
                    success: false,
                    message: "User not found."
               });
          }

          // Generate 6-digit OTP
          const otp = crypto.randomInt(100000, 1000000).toString();

          // Store hashed OTP
          card.cardPinOtpHash = hashCardPinOTP(otp);
          card.cardPinOtpExpires = new Date(
               Date.now() + 5 * 60 * 1000
          );
          card.cardPinOtpAttempts = 0;
          card.cardPinOtpLastSent = new Date();

          await card.save();

          // Send OTP to registered email
          try {
               await sendCardPinResetOTP(
                    user.email,
                    user.name,
                    otp
               );
          } catch (emailError) {
               // Clear OTP if email delivery fails
               card.cardPinOtpHash = undefined;
               card.cardPinOtpExpires = null;
               card.cardPinOtpAttempts = 0;
               card.cardPinOtpLastSent = null;

               await card.save();

               throw emailError;
          }

          return res.status(200).json({
               success: true,
               message: "Card PIN reset OTP sent successfully.",
               expiresIn: 300,
               resendAfter: 60
          });

     } catch (error) {
          console.error("Send Card PIN Reset OTP Error:", error);

          return res.status(500).json({
               success: false,
               message: "Unable to send card PIN reset OTP."
          });
     }
};


// VERIFY OTP AND RESET CARD PIN
const resetCardPinController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { resetToken, newPin, confirmPin } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          if (!resetToken || typeof resetToken !== "string") {
               return res.status(400).json({
                    success: false,
                    message: "Reset token is required."
               });
          }

          if (!/^\d{4}$/.test(newPin || "")) {
               return res.status(400).json({
                    success: false,
                    message: "PIN must contain exactly 4 digits."
               });
          }

          if (newPin !== confirmPin) {
               return res.status(400).json({
                    success: false,
                    message: "PIN and confirm PIN do not match."
               });
          }

          const resetTokenHash = hashCardPinResetToken(resetToken);

          // Generate a fresh salted PIN hash
          const { pinHash, pinSalt } = hashCardPin(newPin);

          // Atomically update PIN and consume the reset token.
          // This prevents the same token from being used twice.
          const updatedCard = await cardModel.findOneAndUpdate(
               {
                    _id: cardId,
                    user: req.user._id,
                    status: "ACTIVE",
                    pinResetTokenHash: resetTokenHash,
                    pinResetTokenExpires: { $gt: new Date() }
               },
               {
                    $set: {
                         pinHash,
                         pinSalt,
                         pinSetAt: new Date(),
                         pinFailedAttempts: 0,
                         pinLockedUntil: null
                    },
                    $unset: {
                         pinResetTokenHash: 1,
                         pinResetTokenExpires: 1
                    }
               },
               {
                    new: true,
                    runValidators: true
               }
          );

          if (!updatedCard) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid, expired, or already used reset token."
               });
          }

          return res.status(200).json({
               success: true,
               message: "Card PIN has been reset successfully."
          });

     } catch (error) {
          console.error("Reset Card PIN Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};

const verifyCardPinOTPController = async (req, res) => {
     try {
          const { cardId } = req.params;
          const { otp } = req.body;

          if (!mongoose.Types.ObjectId.isValid(cardId)) {
               return res.status(400).json({
                    success: false,
                    message: "Invalid card ID."
               });
          }

          if (!/^\d{6}$/.test(otp || "")) {
               return res.status(400).json({
                    success: false,
                    message: "Please enter a valid 6-digit OTP."
               });
          }

          const card = await cardModel.findOne({
               _id: cardId,
               user: req.user._id
          }).select("+cardPinOtpHash");

          if (!card) {
               return res.status(404).json({
                    success: false,
                    message: "Card not found."
               });
          }

          if (card.status !== "ACTIVE") {
               return res.status(400).json({
                    success: false,
                    message: "Only active cards can reset their PIN."
               });
          }

          if (!card.cardPinOtpHash || !card.cardPinOtpExpires) {
               return res.status(400).json({
                    success: false,
                    message: "Please request a new OTP."
               });
          }

          if (card.cardPinOtpExpires <= new Date()) {
               card.cardPinOtpHash = null;
               card.cardPinOtpExpires = null;
               card.cardPinOtpAttempts = 0;
               card.cardPinOtpLastSent = null;

               await card.save();

               return res.status(400).json({
                    success: false,
                    message: "OTP has expired. Please request a new OTP."
               });
          }

          const otpHash = hashCardPinOTP(otp);

          const storedHash = Buffer.from(card.cardPinOtpHash, "hex");
          const receivedHash = Buffer.from(otpHash, "hex");

          const isOTPValid =
               storedHash.length === receivedHash.length &&
               crypto.timingSafeEqual(storedHash, receivedHash);

          if (!isOTPValid) {
               card.cardPinOtpAttempts += 1;

               if (card.cardPinOtpAttempts >= 5) {
                    card.cardPinOtpHash = null;
                    card.cardPinOtpExpires = null;
                    card.cardPinOtpAttempts = 0;
                    card.cardPinOtpLastSent = null;
               }

               await card.save();

               return res.status(400).json({
                    success: false,
                    message: card.cardPinOtpHash
                         ? "Incorrect OTP."
                         : "Maximum OTP attempts reached. Please request a new OTP."
               });
          }

          // Generate a cryptographically secure reset token
          const resetToken = crypto.randomBytes(32).toString("hex");

          // Store only its HMAC hash in the database
          card.pinResetTokenHash = hashCardPinResetToken(resetToken);
          card.pinResetTokenExpires = new Date(Date.now() + 5 * 60 * 1000);

          // Invalidate OTP after successful verification
          card.cardPinOtpHash = null;
          card.cardPinOtpExpires = null;
          card.cardPinOtpAttempts = 0;
          card.cardPinOtpLastSent = null;

          await card.save();

          return res.status(200).json({
               success: true,
               message: "OTP verified successfully.",
               resetToken,
               expiresIn: 300
          });

     } catch (error) {
          console.error("Verify Card PIN OTP Error:", error);

          return res.status(500).json({
               success: false,
               message: "Internal server error."
          });
     }
};




module.exports = {
     requestCardController,
     getMyCardsController,
     getMyCardRequestsController,
     freezeCardController,
     unfreezeCardController,
     closeCardController,
     activateCardController,
     updateCardDailyLimitController,
     updateOnlineTransactionsController,
     updateInternationalTransactionsController,
     updateContactlessPaymentsController,
     setCardPinController,
     changeCardPinController,
     viewCardDetailsController,
     sendCardPinResetOTPController,
     resetCardPinController,
     verifyCardPinOTPController,
};
