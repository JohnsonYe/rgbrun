const { defineConfig } = require("@playwright/test");

const baseURL = "http://127.0.0.1:3198";
module.exports = defineConfig({
  outputDir: "../node_modules/.cache/playwright",
  use: { baseURL, timezoneId: "America/Los_Angeles", screenshot: "only-on-failure" },
  webServer: {
    command: "npm start",
    cwd: "..",
    url: baseURL,
    env: {
      HOST: "127.0.0.1",
      PORT: "3198",
      BROWSER: "none",
      REACT_APP_API_URL: baseURL + "/api",
    },
  },
});
