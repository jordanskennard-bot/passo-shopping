import { beforeEach, describe, expect, it } from "vitest";
import { createPgliteDb, migrate, setDb, type Db } from "@/lib/db";
import { ingestRows, recordFailedRun, type FeedRow } from "@/lib/ingest";
import {
  bestLabel,
  getMerchantBySlug,
  getProduct,
  legacyCategoryTarget,
  listDepartments,
  listSubcategories,
  searchProducts,
} from "@/lib/catalogue";
import { brandKey, cleanDescription, ean13, fixMojibake, normaliseGtin, parseShipping } from "@/lib/normalise";
import { decode, mapRecord } from "@/lib/feeds/csv";
import { awinColumns, parseFeedListAll, withExtraColumns } from "@/lib/feeds/awin";
import { classify, DEPARTMENTS } from "@/lib/taxonomy";
import { exclusionReason } from "@/lib/brand-safety";
import { checkProductImages } from "@/lib/images";
import { feedHealth, recordFeedList, recordJoinedProgrammes } from "@/lib/feed-health";
import { isRelevant, qualityReport, QUERY_SET, runQuerySet } from "@/lib/quality";
import { sourcesInWords, unbackedNames, visibleText } from "@/lib/named-check";
import { checkedAt } from "@/lib/format";
import { runCompliance } from "@/lib/compliance";
import { COUNTRIES } from "@/lib/countries";

let db: Db;

beforeEach(async () => {
  db = await createPgliteDb();
  await migrate(db);
  setDb(db);
});

let sku = 0;
const row = (over: Partial<FeedRow>): FeedRow => ({
  merchantName: "Shop A",
  sku: `S${++sku}`,
  title: "Kestrel Safety Razor",
  pricePence: 3000,
  deliveryPence: 399,
  inStock: true,
  url: "https://www.shop-a.example/p",
  imageUrl: "https://img.example/a.jpg",
  ...over,
});
const shop = (n: string) => ({ merchantName: `Shop ${n}`, url: `https://shop-${n.toLowerCase()}.example/p` });

describe("matching normalisation", () => {
  it("treats GTIN-8, 12, 13 and 14 forms of the same barcode as one, ignoring spaces and lost leading zeros", () => {
    const ean = "5012345678900";
    expect(normaliseGtin(ean)).toBe("05012345678900");
    expect(normaliseGtin("05012345678900")).toBe("05012345678900");
    expect(normaliseGtin("5 012345 678900")).toBe("05012345678900");
    // UPC-A 012345678905 exported as a number loses its leading zero
    expect(normaliseGtin("012345678905")).toBe(normaliseGtin("12345678905"));
    expect(normaliseGtin("0012345678905")).toBe(normaliseGtin("012345678905"));
    // GTIN-8
    expect(normaliseGtin("96385074")).toBe("00000096385074");
    expect(normaliseGtin("5.01234E+12")).toBeNull();
    expect(normaliseGtin("5012345678901")).toBeNull(); // bad check digit
  });

  it("normalises brands: case, accents, punctuation, & versus and, aliases", () => {
    expect(brandKey("L'Oréal Paris")).toBe(brandKey("L'OREAL"));
    expect(brandKey("Marks & Spencer")).toBe(brandKey("Marks and Spencer"));
    expect(brandKey("The Body Shop")).toBe(brandKey("Body Shop"));
    expect(brandKey("Batiste Ltd")).toBe("batiste");
  });

  it("matches across shops once brands are normalised, and moves an existing single-shop offer onto the match", async () => {
    await ingestRows("test", "t", [row({ ...shop("A"), sku: "A1", brand: "L'Oreal", mpn: "LP-100" })]);
    await ingestRows("test", "t", [row({ ...shop("B"), sku: "B1", brand: "L'Oréal Paris", mpn: "lp 100" })]);
    const [n] = await db.query<{ n: number }>(
      "select count(distinct product_id)::int as n from offers",
    );
    expect(n.n).toBe(1);
  });

  it("gives a product the GTIN its offer gains later, instead of making a new product", async () => {
    await ingestRows("test", "t", [row({ ...shop("A"), sku: "A1" })]);
    const g = ean13("500000000777");
    await ingestRows("test", "t", [row({ ...shop("A"), sku: "A1", gtin: g })]);
    const products = await db.query<{ gtin: string | null }>("select gtin from products");
    expect(products).toHaveLength(1);
    expect(products[0].gtin).toBe(normaliseGtin(g));
  });
});

describe("encoding", () => {
  it("repairs mojibake and decodes Windows-1252 feeds", () => {
    const broken = Buffer.from("Women’s shoes & café", "utf8").toString("latin1");
    expect(fixMojibake(broken)).toBe("Women’s shoes & café");
    expect(fixMojibake("Womenâ\u0080\u0099s shoes")).toBe("Women’s shoes");
    expect(fixMojibake("Womenâ€™s")).toBe("Women’s");
    expect(fixMojibake("Crème brûlée")).toBe("Crème brûlée");
    const cp1252 = Buffer.from([0x57, 0x6f, 0x6d, 0x65, 0x6e, 0x92, 0x73, 0x20, 0x63, 0x61, 0x66, 0xe9]);
    expect(decode(cp1252)).toBe("Women’s café");
  });

  it("has a database repair function for text already stored (conversion itself needs full Postgres, not PGlite)", async () => {
    const [r] = await db.query<{ t: string }>("select passo_fix_mojibake($1::text) as t", ["Plain text"]);
    expect(r.t).toBe("Plain text");
  });
});

describe("feed fields", () => {
  it("cleans HTML descriptions", () => {
    expect(cleanDescription("<p>Gentle <b>daily</b> shampoo &amp; conditioner.</p><ul><li>250ml</li><li>Vegan</li></ul>")).toBe(
      "Gentle daily shampoo & conditioner.\n250ml\nVegan",
    );
    expect(cleanDescription("<p>Short</p>")).toBeNull();
  });

  it("reads delivery from Google shipping strings for the right country, and 'Free'", () => {
    expect(parseShipping("GB:::4.99 GBP")).toBe(499);
    expect(parseShipping("IE:::9.99 EUR,GB:::3.50 GBP", "GB")).toBe(350);
    expect(parseShipping("IE:::9.99 EUR,GB:::3.50 GBP", "IE")).toBe(999);
    expect(parseShipping("Free")).toBe(0);
    expect(parseShipping("2.95")).toBe(295);
    expect(parseShipping("")).toBeNull();
  });

  it("maps classic Awin description, colour, size, category path and further images", () => {
    const r = mapRecord(
      {
        merchant_name: "Shop",
        merchant_product_id: "1",
        product_name: "Tee",
        merchant_deep_link: "https://shop.example/1",
        search_price: "10",
        description: "<p>A soft cotton tee for everyday wear.</p>",
        colour: "Navy",
        "Fashion:size": "M",
        merchant_product_category_path: "Clothing > T-Shirts",
        large_image: "https://img.example/1.jpg",
        alternate_image: "https://img.example/2.jpg",
        delivery_cost: "Free",
      },
      awinColumns,
    );
    expect(r.description).toBe("A soft cotton tee for everyday wear.");
    expect(r.attrs).toEqual({ colour: "Navy", size: "M" });
    expect(r.categoryHints).toContain("Clothing > T-Shirts");
    expect(r.imageUrl).toBe("https://img.example/1.jpg");
    expect(r.extraImageUrls).toContain("https://img.example/2.jpg");
    expect(r.deliveryPence).toBe(0);
  });

  it("asks Awin for the quality columns without duplicating", () => {
    const url = "https://productdata.awin.com/datafeed/download/apikey/K/language/en/fid/1/columns/aw_deep_link,product_name,description/format/csv/";
    const out = decodeURIComponent(withExtraColumns(url, ["description", "colour"]));
    expect(out.match(/description/g)).toHaveLength(1);
    expect(out).toContain("colour");
  });

  it("keeps the longest description and records which shop it came from", async () => {
    const g = ean13("500000000321");
    await ingestRows("test", "t", [
      row({ ...shop("A"), gtin: g, description: "Short but valid description here." }),
      row({ ...shop("B"), gtin: g, description: "A much longer description of the same product, with details on size and use." }),
    ]);
    const res = await searchProducts({});
    const p = await getProduct(res.items[0].id);
    expect(p!.description).toContain("much longer");
    expect(p!.description_merchant).toBe("Shop B");
  });
});

describe("taxonomy", () => {
  it("has about fifteen departments", () => {
    expect(DEPARTMENTS.length).toBeGreaterThanOrEqual(12);
    expect(DEPARTMENTS.length).toBeLessThanOrEqual(15);
  });

  it("maps Google ids, paths, category names and shop categories to departments", () => {
    expect(classify(["2441"], "x")?.department).toBe("health-beauty");
    expect(classify(["Home & Garden > Lighting > Light Bulbs"], "x")?.department).toBe("lighting");
    expect(classify(["Apparel & Accessories > Shoes"], "x")?.department).toBe("clothing-shoes-bags");
    expect(classify(["Personal Care"], "x")?.department).toBe("health-beauty");
    expect(classify(["Wall Light Fixtures"], "x")?.department).toBe("lighting");
    expect(classify(["Foam Magnet Kits"], "x")?.department).toBe("crafts-party");
    expect(classify(["Sunloungers"], "x")?.department).toBe("garden-outdoor");
    expect(classify([], "Crompton Lamps 5W LED Downlight")?.department).toBe("lighting");
    expect(classify([], "Batiste Dry Shampoo 200ml")?.department).toBe("health-beauty");
    expect(classify([], "Mystery object")).toBeNull();
  });
});

describe("brand safety", () => {
  it("excludes restricted products and keeps ordinary ones", () => {
    expect(exclusionReason({ title: "Super Soaker", categories: ["Toy weapons"] })).toBe("weapons");
    expect(exclusionReason({ title: "Foam Dart Blaster" })).toBe("weapons");
    expect(exclusionReason({ title: "Disposable Vape 600 puffs" })).toBe("tobacco");
    expect(exclusionReason({ title: "CBD Oil 10%" })).toBe("cannabis");
    expect(exclusionReason({ title: "£50 Gift Card" })).toBe("gift cards and subscriptions");
    expect(exclusionReason({ title: "Anything", gpcPath: "Mature > Erotic" })).toBe("adult");
    expect(exclusionReason({ title: "Mini Hot Glue Gun" })).toBeNull();
    expect(exclusionReason({ title: "Massage Gun with 6 heads" })).toBeNull();
    expect(exclusionReason({ title: "Chef's Kitchen Knife 20cm" })).toBeNull();
    expect(exclusionReason({ title: "Hemp Seed Hand Cream" })).toBeNull();
    // Google's food root names tobacco; only the Tobacco Products branch is excluded.
    expect(exclusionReason({ title: "House Blend Beans 1kg", categories: ["Food, Beverages & Tobacco > Beverages > Coffee"] })).toBeNull();
    expect(exclusionReason({ title: "Pipe", gpcPath: "Food, Beverages & Tobacco > Tobacco Products > Smoking Pipes" })).toBe("tobacco");
    expect(exclusionReason({ title: "Pricing Gun with 2 rolls" })).toBeNull();
    expect(exclusionReason({ title: "MIG Welding Gun" })).toBeNull();
    expect(exclusionReason({ title: "Pom Pom Making Kit" })).toBeNull();
  });

  it("counts excluded rows on the run and hides an offer that was already live", async () => {
    await ingestRows("test", "t", [row({ sku: "W1", title: "Kids Water Pistol" })], { label: "Shop A" });
    // first run: excluded before storing
    let live = await searchProducts({});
    expect(live.total).toBe(0);
    const [run] = await db.query<{ excluded: number; excluded_sample: string }>(
      "select excluded, excluded_sample from feed_runs order by id desc limit 1",
    );
    expect(run.excluded).toBe(1);
    expect(run.excluded_sample).toContain("weapons");
    // an offer stored before the rule existed is hidden on the next run
    await ingestRows("test", "t", [row({ sku: "W2", title: "Plain item" })]);
    await ingestRows("test", "t", [row({ sku: "W2", title: "Plain item", categoryHints: ["Toy Weapons"] })]);
    live = await searchProducts({});
    expect(live.total).toBe(0);
  });
});

describe("honest totals", () => {
  it("never shows a total or 'Lowest total' when delivery is unknown, and ranks unknown delivery after known at the same price", async () => {
    const g = ean13("500000000555");
    await ingestRows("test", "t", [
      row({ ...shop("A"), gtin: g, pricePence: 469, deliveryPence: null }),
      row({ ...shop("B"), gtin: g, pricePence: 469, deliveryPence: 0 }),
      row({ ...shop("C"), gtin: g, pricePence: 600, deliveryPence: 0 }),
    ]);
    const res = await searchProducts({});
    expect(res.items[0].delivery_known).toBe(false);
    const p = await getProduct(res.items[0].id);
    expect(p!.offers.map((o) => o.merchant_name)).toEqual(["Shop B", "Shop A", "Shop C"]);
    const unknown = p!.offers.find((o) => o.merchant_name === "Shop A")!;
    expect(unknown.total_pence).toBeNull();
    expect(bestLabel(p!.offers)).toBe("Lowest price");
  });

  it("says 'Lowest total' only when every in-stock offer states delivery", () => {
    expect(bestLabel([{ in_stock: true, delivery_pence: 0 }, { in_stock: true, delivery_pence: 399 }])).toBe("Lowest total");
    expect(bestLabel([{ in_stock: true, delivery_pence: 0 }, { in_stock: true, delivery_pence: null }])).toBe("Lowest price");
    expect(bestLabel([{ in_stock: true, delivery_pence: 0 }])).toBeNull();
  });

  it("uses a shop's hand-set delivery rule when its feed has none, with free delivery over the threshold", async () => {
    await ingestRows("test", "t", [
      row({ ...shop("A"), sku: "cheap", title: "Cheap thing", pricePence: 1000, deliveryPence: null }),
      row({ ...shop("A"), sku: "dear", title: "Dear thing", pricePence: 6000, deliveryPence: null }),
    ]);
    await db.query(`update merchants set delivery_rule = '{"GB": {"flat": 399, "freeOver": 5000}}'`);
    const cheap = await getProduct((await searchProducts({ q: "cheap" })).items[0].id);
    expect(cheap!.offers[0].delivery_pence).toBe(399);
    expect(cheap!.offers[0].total_pence).toBe(1399);
    expect(cheap!.offers[0].delivery_from_rule).toBe(true);
    const dear = await getProduct((await searchProducts({ q: "dear" })).items[0].id);
    expect(dear!.offers[0].delivery_pence).toBe(0);
    const q = await qualityReport(db, "GB");
    expect(q.overall.deliveryRule).toBe(2);
  });
});

describe("search relevance and comparison first", () => {
  beforeEach(async () => {
    const g = ean13("500000000888");
    await ingestRows("test", "t", [
      row({ ...shop("A"), title: "Crompton Lamps 5W LED Downlight", brand: "Crompton Lamps" }),
      row({ ...shop("A"), title: "Crompton Lamps 7W GU10 Spotlight", brand: "Crompton Lamps" }),
      row({ ...shop("A"), title: "Brass Table Lamp", brand: "Lumo" }),
      row({ ...shop("A"), title: "Batiste Dry Shampoo Original 200ml", brand: "Batiste", gtin: g }),
      row({ ...shop("B"), title: "Batiste Dry Shampoo Original 200ml", brand: "Batiste", gtin: g }),
      row({ ...shop("A"), title: "Batiste Dry Shampoo Tropical 200ml", brand: "Batiste" }),
      row({ ...shop("A"), title: "Herbal Shampoo with Batiste-style fragrance", brand: "Herbal Co" }),
    ]);
  });

  it("ranks a title match above a brand match", async () => {
    const res = await searchProducts({ q: "lamp" });
    expect(res.items[0].title).toBe("Brass Table Lamp");
  });

  it("filters to the brand when the query is exactly a brand name", async () => {
    const res = await searchProducts({ q: "batiste" });
    expect(res.brandFromQuery).toBe("batiste");
    expect(res.items.every((i) => i.brand === "Batiste")).toBe(true);
    const all = await searchProducts({ q: "batiste", brandFromQuery: false });
    expect(all.total).toBeGreaterThan(res.total);
  });

  it("puts products sold by two or more shops above single-shop products of similar relevance", async () => {
    const res = await searchProducts({ q: "dry shampoo" });
    expect(res.items[0].merchant_count).toBe(2);
    const multi = await searchProducts({ q: "shampoo", minMerchants: 2 });
    expect(multi.total).toBe(1);
  });

  it("finds a product by barcode", async () => {
    const res = await searchProducts({ q: "5000000008881".slice(0, 0) + ean13("500000000888") });
    expect(res.total).toBe(1);
  });

  it("checks relevance words loosely", () => {
    expect(isRelevant("solar lights", "Solar Light Stake Set")).toBe(true);
    expect(isRelevant("lamp", "Crompton 5W Downlight")).toBe(false);
  });
});

describe("departments, images and shop pages", () => {
  beforeEach(async () => {
    const g = ean13("500000000999");
    await ingestRows("test", "t", [
      row({ ...shop("A"), title: "Gentle Shampoo", categoryHints: ["Health & Beauty > Personal Care > Haircare > Shampoo & Conditioner > Shampoo"], gtin: g }),
      row({ ...shop("B"), title: "Gentle Shampoo", categoryHints: ["Shampoo"], gtin: g }),
      row({ ...shop("A"), title: "Foam Magnet Kit", category: "Foam Magnet Kits", imageUrl: "https://img.example/broken.jpg", extraImageUrls: ["https://img.example/ok.jpg"] }),
      row({ ...shop("A"), title: "Glitter Stickers", category: "Glitter Stickers", imageUrl: "https://img.example/dead.jpg" }),
    ]);
  });

  it("lists departments with counts and a representative image, and the categories below", async () => {
    const depts = await listDepartments("GB");
    expect(depts.map((d) => d.slug).sort()).toEqual(["crafts-party", "health-beauty"]);
    expect(depts.find((d) => d.slug === "health-beauty")!.compared).toBe(1);
    const subs = await listSubcategories("health-beauty", null, "GB");
    expect(subs[0].name).toBe("Personal Care");
    const deeper = await listSubcategories("health-beauty", "Personal Care", "GB");
    expect(deeper[0].path).toBe("Personal Care > Haircare");
    const inDept = await searchProducts({ department: "health-beauty", sub: "Personal Care > Haircare" });
    expect(inDept.total).toBe(1);
  });

  it("checks images once, falls back to another image, and hides products with none from listings", async () => {
    const fetched: string[] = [];
    const fetcher = async (u: string) => {
      fetched.push(u);
      return { ok: !/broken|dead/.test(u), status: /broken|dead/.test(u) ? 404 : 200 };
    };
    const r = await checkProductImages(db, { fetcher });
    expect(r.products).toBe(3);
    expect(r.failed).toBe(1);
    const res = await searchProducts({ department: "crafts-party" });
    expect(res.items.map((i) => i.title)).toEqual(["Foam Magnet Kit"]);
    expect(res.items[0].image_url).toBe("https://img.example/ok.jpg");
    // cached: a second pass fetches nothing
    await db.query("update products set image_ok = null");
    fetched.length = 0;
    await checkProductImages(db, { fetcher });
    expect(fetched).toHaveLength(0);
  });

  it("redirects an old raw category to its department", async () => {
    const t = await legacyCategoryTarget("foam-magnet-kits", "GB");
    expect(t?.department).toBe("crafts-party");
  });

  it("builds a shop page summary", async () => {
    const m = await getMerchantBySlug("shop-a", "GB");
    expect(m).not.toBeNull();
    expect(m!.compared).toBe(1);
    expect(m!.deliveryKnownShare).toBe(1);
    expect(m!.departments.map((d) => d.slug)).toContain("crafts-party");
  });
});

describe("feed health", () => {
  const list = [
    "Advertiser ID,Advertiser Name,Primary Region,Membership Status,Feed ID,Feed Name,Language,Datafeed Format,No of products,URL",
    "101,Live Shop,GB,active,1,f,English,Awin,10,https://x/1",
    "102,CharGrilled,GB,active,2,f,English,Awin,10,https://x/2",
    "103,Euro Shop,DE,active,3,f,German,Awin,10,https://x/3",
    "104,Pending Shop,GB,pending,4,f,English,Awin,10,https://x/4",
  ].join("\n");

  it("gives every approved programme a status and reason", async () => {
    await recordFeedList(db, parseFeedListAll(list, ["GB"]));
    await recordJoinedProgrammes(db, [{ id: "105", name: "Flower Station", region: "GB", displayUrl: null }]);
    await ingestRows("awin", "awin:1", [row({ merchantName: "Live Shop", networkMerchantId: "101" })], { programmeId: "101" });
    await recordFailedRun(db, "awin", "awin:2", "Awin feed download failed: HTTP 500", { programmeId: "102", country: "GB" });
    const h = await feedHealth(db, ["GB"]);
    const by = Object.fromEntries(h.map((x) => [x.name, x]));
    expect(by["Live Shop"].status).toBe("live");
    expect(by["CharGrilled"].status).toBe("download or parse error");
    expect(by["Euro Shop"].status).toBe("wrong region");
    expect(by["Flower Station"].status).toBe("feed missing");
    expect(by["Pending Shop"]).toBeUndefined();
  });

  it("flags approvals three days old with nothing live", async () => {
    await recordJoinedProgrammes(db, [{ id: "105", name: "Flower Station", region: "GB", displayUrl: null }]);
    await db.query("update network_programmes set approved_seen = now() - interval '4 days'");
    const h = await feedHealth(db, ["GB"]);
    expect(h[0].overdue).toBe(true);
  });

  it("reports an all-excluded feed", async () => {
    await recordJoinedProgrammes(db, [{ id: "106", name: "Toy Shop", region: "GB", displayUrl: null }]);
    await db.query("update network_programmes set in_feed_list = true");
    await ingestRows("awin", "awin:6", [row({ title: "Nerf Blaster" })], { programmeId: "106" });
    const h = await feedHealth(db, ["GB"]);
    expect(h[0].status).toBe("all offers excluded");
  });
});

describe("page copy names only what we list", () => {
  it("flags networks and shops without live offers", () => {
    const text = visibleText(
      "<head><meta name='impact-site-verification' content='x'></head><p>Shops reach us through Awin, impact.com and Sovrn, for example John Lewis.</p>",
    );
    const problems = unbackedNames(text, new Set(["awin"]), ["Baker Ross"]);
    expect(problems.map((p) => p.name).sort()).toEqual(["John Lewis", "Sovrn", "impact.com"]);
    expect(unbackedNames("Through the Awin affiliate network.", new Set(["awin"]), [])).toEqual([]);
  });

  it("describes sources from live networks only", () => {
    expect(sourcesInWords(new Set(["awin"]))).toBe("the Awin affiliate network");
    expect(sourcesInWords(new Set(["awin", "webgains", "direct"]))).toBe(
      "the Awin and Webgains affiliate networks, or directly from the shop",
    );
  });

  it("runs as a compliance check against fetched pages", async () => {
    await ingestRows("awin", "t", [row({})]);
    const report = await runCompliance({
      db,
      country: COUNTRIES.GB,
      copyCheck: true,
      pageFetcher: async (u) => (u.endsWith("/about") ? "<p>Partners include Rakuten.</p>" : "<p>Awin</p>"),
    });
    const named = report.checks.find((c) => c.id === "named")!;
    expect(named.status).toBe("fail");
    expect(named.detail).toContain("Rakuten");
  });
});

describe("query set", () => {
  it("has 30 terms, and passes on a catalogue that stocks them", async () => {
    expect(QUERY_SET).toHaveLength(30);
    const rows: FeedRow[] = [];
    for (const term of QUERY_SET) {
      const title = term.replace(/\b\w/g, (m) => m.toUpperCase());
      rows.push(row({ title: `${title} Classic`, brand: "Acme" }));
      rows.push(row({ title: `Deluxe ${title}`, brand: "Brightside" }));
    }
    // A brand that contains a search word must not push its unrelated products into the top results.
    rows.push(row({ title: "Crompton 5W Downlight Fitting", brand: "Crompton Lamps" }));
    await ingestRows("test", "t", rows);
    const res = await runQuerySet(db, "GB");
    const failing = res.filter((r) => !r.pass);
    expect(failing).toEqual([]);
    expect(res.every((r) => r.results > 0)).toBe(true);
  });
});

describe("format", () => {
  it("says when a price was checked", () => {
    const now = new Date("2026-12-07T12:00:00Z");
    expect(checkedAt("2026-12-07T03:10:00Z", COUNTRIES.GB, now)).toBe("today at 03:10");
    expect(checkedAt("2026-12-06T03:10:00Z", COUNTRIES.GB, now)).toBe("yesterday at 03:10");
  });
});
