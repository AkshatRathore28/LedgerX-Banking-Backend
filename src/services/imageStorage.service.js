
const { ImageKit } = require("@imagekit/nodejs");

const imageKitClient = new ImageKit({
    privateKey: process.env.IMAGEKIT_PRIVATE_KEY
});

// =====================================================
// UPLOAD FILE
// =====================================================

async function uploadFile(file) {
    const result = await imageKitClient.files.upload({
        file,
        fileName: "profileImage_" + Date.now(),
        folder: "BankingSystem/userProfileImage"
    });

    return result;
}

// =====================================================
// DELETE FILE
// =====================================================

async function deleteFile(fileId) {
    if (!fileId) {
        throw new Error("ImageKit file ID is required.");
    }

    const result = await imageKitClient.files.delete(fileId);

    return result;
}

module.exports = {
    uploadFile,
    deleteFile
};
