const { getDefaultConfig } = require("expo/metro-config");
const config = getDefaultConfig(__dirname);
// Keep native builds usable on the Intel MacBook Air and in small CI runners.
config.maxWorkers = 2;
module.exports = config;
