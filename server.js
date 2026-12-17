
require("dotenv").config();

// Imports
const app = require("./src/app.js");
const PORT = process.env.PORT || 3000;
const connectDB = require("./src/config/db.js");

// Start server only after database connection
async function startServer() {
    try {
        await connectDB();

        app.listen(PORT, () => {
            console.log(`Server is running on http://localhost:${PORT}`);
        });
    } catch (error) {
        console.error("Server startup failed:", error);
        process.exit(1);
    }
}

startServer();
