/*
 * TShare runtime configuration.
 * These values are public. Never put a service-role key in this file.
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://YOUR-PROJECT-REF.supabase.co";
  var SUPABASE_ANON_KEY = "YOUR_SUPABASE_ANON_KEY";

  function trimSlash(value) {
    return String(value || "").replace(/\/+$/, "");
  }

  var functionsBase = trimSlash(SUPABASE_URL) + "/functions/v1";

  window.TSHARE_CONFIG = Object.freeze({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    functionsBase: functionsBase,
    functions: Object.freeze({
      createShare: functionsBase + "/create-share",
      claimShare: functionsBase + "/claim-share",
      premiumCode: functionsBase + "/premium-code",
      account: functionsBase + "/account"
    }),
    storageBucket: "share-files",
    siteName: "TShare",
    supportEmail: "hello@tshare.app",
    playStoreUrl: "",
    premiumPriceLabel: "$2.99 / 30 days",
    maxTextLength: 25000,
    maxImageBytes: 5 * 1024 * 1024,
    maxFileBytes: 50 * 1024 * 1024,
    maxPasswordLength: 128,
    minPasswordLength: 4,
    maxMessages: 200,
    maxRoomMessageLength: 1000,
    signedDownloadSeconds: 300
  });

  window.TSHARE_IS_CONFIGURED = (function () {
    return Boolean(
      SUPABASE_URL &&
        SUPABASE_ANON_KEY &&
        !/YOUR[-_]|YOUR_PROJECT/i.test(SUPABASE_URL) &&
        !/YOUR[-_]|YOUR_SUPABASE/i.test(SUPABASE_ANON_KEY)
    );
  })();
})();
