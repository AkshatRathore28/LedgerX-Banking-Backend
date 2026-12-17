
const mongoose = require("mongoose");

async function connectDB() {
    try {
        await mongoose.connect(process.env.MONGO_URI);
        console.log("Database Connected Successfully");
    } catch (error) {
        console.error("Error Connecting to Database:", error);
        throw error;
    }
}

module.exports = connectDB;
