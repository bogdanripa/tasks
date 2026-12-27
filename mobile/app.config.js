const { existsSync } = require('node:fs');
const { join } = require('node:path');

// Firebase's settings for Android push. Git-ignored: download it from the Firebase console, see the README.
const googleServices = './google-services.json';

module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    ...(existsSync(join(__dirname, googleServices)) ? { googleServicesFile: googleServices } : {}),
  },
});
