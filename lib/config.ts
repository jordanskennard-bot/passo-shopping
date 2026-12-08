// Site and company details. Google requires the business address shown on the
// site to match the company registration, and contact details to be present.

export const site = {
  name: process.env.SITE_NAME ?? "Passo Shopping",
  domain: process.env.SITE_DOMAIN ?? "shopping.passoagency.com",
  url: process.env.SITE_URL ?? "https://shopping.passoagency.com",
  country: "GB",
  currency: "GBP",
};

export const company = {
  legalName: "Passo Agency Ltd",
  number: "17208051",
  registeredIn: "England and Wales",
  address: ["5 Croftway", "York", "YO26 5LU", "United Kingdom"],
  contactEmail: process.env.CONTACT_EMAIL ?? "shopping@passoagency.com",
  // Never the founder's personal mobile. Leave unset unless a business line exists.
  contactPhone: process.env.CONTACT_PHONE ?? "",
  /** Company LinkedIn page, shown on Contact and in the footer when set. */
  linkedIn: process.env.LINKEDIN_URL ?? "",
  parentSite: "https://passoagency.com",
  awinPublisherId: process.env.AWIN_PUBLISHER_ID ?? "3151486",
};

/**
 * Where Passo Shopping stands in Google's CSS programme. Copy must not claim
 * membership before sign-up (that would be misleading). Set CSS_STATUS=member
 * once Google has accepted the CSS in CSS Center.
 */
export const cssStatus: "preparing" | "member" = process.env.CSS_STATUS === "member" ? "member" : "preparing";

export const rules = {
  // Google's minimum is 50 distinct merchant domains per country. We aim higher.
  merchantsRequired: 50,
  merchantsTarget: Number(process.env.MERCHANTS_TARGET ?? 60),
  // An offer not seen in a feed for this long is hidden.
  offerMaxAgeHours: 48,
  // Products that must show two or more merchants for the comparison check to pass.
  comparableProductsTarget: Number(process.env.COMPARABLE_TARGET ?? 50),
  pageSize: 24,
  // The home page shows "Most compared" only with at least this many products sold by two or more shops.
  homeComparedMin: 4,
};
