import taxonomy from "@/data/taxonomy.json";
import { fixMojibake, slugify } from "./normalise";

/**
 * Google's product taxonomy (data/taxonomy.json, built by
 * scripts/build-taxonomy.mjs) and the departments the site shows.
 *
 * Every product is mapped to a Google category where possible. Feed
 * categories stay in the database for search only; shoppers browse by
 * department and the Google categories under it.
 */

/** Bump when the mapping rules change, so the next feed run re-maps every product. */
export const TAXONOMY_VERSION = 1;

const PATHS = (taxonomy as { paths: Record<string, string> }).paths;
const ALIASES = (taxonomy as { aliases: Record<string, number> }).aliases;

const byPath = new Map<string, number>();
const byLeaf = new Map<string, number[]>();
for (const [id, path] of Object.entries(PATHS)) {
  byPath.set(path.toLowerCase(), Number(id));
  const leaf = path.split(" > ").pop()!.toLowerCase();
  byLeaf.set(leaf, [...(byLeaf.get(leaf) ?? []), Number(id)]);
}
for (const [path, id] of Object.entries(ALIASES)) {
  byPath.set(path.toLowerCase(), id);
  const leaf = path.split(" > ").pop()!.toLowerCase();
  if (!byLeaf.has(leaf)) byLeaf.set(leaf, [id]);
}

export function pathOf(id: number | null | undefined): string | null {
  return id ? (PATHS[String(id)] ?? null) : null;
}

export interface Department {
  slug: string;
  name: string;
  /** Google category paths this department covers. The longest match wins. */
  roots: string[];
}

/** Fifteen departments, in the order the site lists them. */
export const DEPARTMENTS: Department[] = [
  { slug: "health-beauty", name: "Health & beauty", roots: ["Health & Beauty"] },
  {
    slug: "clothing-shoes-bags",
    name: "Clothing, shoes & bags",
    roots: ["Clothing & Accessories", "Luggage & Bags"],
  },
  {
    slug: "home-furniture",
    name: "Home & furniture",
    roots: ["Home & Garden", "Furniture", "Religious & Ceremonial"],
  },
  {
    slug: "kitchen-appliances",
    name: "Kitchen & appliances",
    roots: [
      "Home & Garden > Kitchen & Dining",
      "Home & Garden > Household Appliances",
      "Home & Garden > Household Appliance Accessories",
    ],
  },
  {
    slug: "garden-outdoor",
    name: "Garden & outdoor",
    roots: [
      "Home & Garden > Lawn & Garden",
      "Home & Garden > Plants",
      "Home & Garden > Pool & Spa",
      "Home & Garden > Parasols & Rain Umbrellas",
      "Furniture > Outdoor Furniture",
      "Home & Garden > Lighting > Landscape Pathway Lighting",
    ],
  },
  { slug: "lighting", name: "Lighting", roots: ["Home & Garden > Lighting", "Home & Garden > Lighting Accessories"] },
  { slug: "baby-toddler", name: "Baby & toddler", roots: ["Baby & Toddler"] },
  { slug: "toys-games", name: "Toys & games", roots: ["Toys & Games"] },
  {
    slug: "crafts-party",
    name: "Crafts, art & party",
    roots: ["Arts & Entertainment > Hobbies & Creative Arts", "Arts & Entertainment > Party & Celebration"],
  },
  { slug: "electronics", name: "Electronics", roots: ["Electronics", "Cameras & Optics", "Software"] },
  { slug: "sports-leisure", name: "Sports & leisure", roots: ["Sporting Goods"] },
  { slug: "pets", name: "Pets", roots: ["Animals & Pet Supplies"] },
  {
    slug: "diy-motoring",
    name: "DIY, tools & motoring",
    roots: ["Hardware", "Business & Industrial", "Vehicles & Parts"],
  },
  { slug: "food-drink", name: "Food & drink", roots: ["Food, Beverages & Tobacco"] },
  {
    slug: "books-music-stationery",
    name: "Books, music & stationery",
    roots: [
      "Media",
      "Office Supplies",
      "Arts & Entertainment",
      "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments",
      "Arts & Entertainment > Hobbies & Creative Arts > Musical Instrument & Orchestra Accessories",
    ],
  },
];

const ROOTS = DEPARTMENTS.flatMap((d) => d.roots.map((r) => ({ root: r, dept: d }))).sort(
  (a, b) => b.root.length - a.root.length,
);

export function departmentBySlug(slug: string): Department | null {
  return DEPARTMENTS.find((d) => d.slug === slug) ?? null;
}

/** The department a Google category belongs to, and the path below the department's root. */
export function departmentOf(path: string | null): { dept: Department; rel: string | null } | null {
  if (!path) return null;
  for (const { root, dept } of ROOTS) {
    if (path === root) return { dept, rel: null };
    if (path.startsWith(`${root} > `)) return { dept, rel: path.slice(root.length + 3) };
  }
  return null;
}

/**
 * Keyword rules for feed categories that are not Google categories (many
 * Awin classic feeds use the shop's own names, such as "Foam Magnet Kits").
 * Tried on the feed category first, then on the product title. First match wins.
 */
const RULES: [RegExp, string][] = [
  [/\b(bean ?bags?)\b/i, "Furniture > Chairs > Bean Bag Chairs"],
  [/\b(sun ?loungers?|garden furniture|patio (set|table|chair)s?|outdoor (table|chair|sofa|furniture)s?)\b/i, "Furniture > Outdoor Furniture"],
  [/\b(planters?|plant pots?|pots & planters|bird ?(feeder|bath)s?|garden|lawn|watering|hose|compost|greenhouse|bbq|barbecues?)\b/i, "Home & Garden > Lawn & Garden"],
  [/\b(solar lights?|path(way)? lights?|in-ground lights?|garden lights?)\b/i, "Home & Garden > Lighting > Landscape Pathway Lighting"],
  [/\b(light bulbs?|led bulbs?|gu10|e27|e14|b22)\b/i, "Home & Garden > Lighting > Light Bulbs"],
  [/\b(down ?lights?|spot ?lights?|ceiling lights?|wall lights?|pendants?|chandeliers?|lamps?|lanterns?|light fixtures?|led strips?|light ropes?|fairy lights?|lighting)\b/i, "Home & Garden > Lighting"],
  [/\b(nail polish(es)?|nail varnish|lipsticks?|mascaras?|eyeliners?|foundation|concealers?|make-?up|cosmetics?)\b/i, "Health & Beauty > Personal Care > Cosmetics"],
  [/\b(shampoos?|conditioners?|dry shampoo|hair (care|oil|spray|mask|serum|dye|colour)|hairspray)\b/i, "Health & Beauty > Personal Care > Haircare"],
  [/\b(skin ?care|serums?|moisturi[sz]ers?|cleansers?|face (cream|mask|wash)|toners?|sun ?cream|spf)\b/i, "Health & Beauty > Personal Care > Cosmetics > Skincare"],
  [/\b(body wash|shower gel|bath (bomb|soak|salts)|soap|deodorants?|anti-?perspirant)\b/i, "Health & Beauty > Personal Care"],
  [/\b(perfumes?|fragrances?|eau de (parfum|toilette)|aftershave)\b/i, "Health & Beauty > Personal Care > Cosmetics > Perfume & Cologne"],
  [/\b(vitamins?|supplements?)\b/i, "Health & Beauty > Healthcare > Fitness & Nutrition > Vitamins & Supplements"],
  [/\b(personal care|beauty)\b/i, "Health & Beauty > Personal Care"],
  [/\b(duvets?|pillows?|bedding|bed linen|sheets?|mattress(es)?|mattress toppers?)\b/i, "Home & Garden > Linens & Bedding"],
  [/\b(beds?|headboards?|divan)\b/i, "Furniture > Beds & Accessories"],
  [/\b(suitcases?|luggage|holdalls?|carry-?on)\b/i, "Luggage & Bags > Suitcases"],
  [/\b(stained glass|sun ?catchers?|pom ?poms?|glitter|foam (sticker|shape|magnet|decoration|kit)s?|stickers?|craft|crafts|woodcraft|puppet making|mask making|colouring|stencils?|scrapbook\w*|card making|paper and card|card packs?|felt|beads?|sequins?|pipe cleaners?|activity kits?|art (set|supplies|materials)|paints?|paint ?brushes?|crayons?|chalks?)\b/i, "Arts & Entertainment > Hobbies & Creative Arts > Arts & Crafts"],
  [/\b(seasonal|christmas|halloween|easter|holiday) (decorations?|crafts?)\b/i, "Arts & Entertainment > Party & Celebration"],
  [/\b(party (supplies|decorations?|bags?)|balloons?|bunting)\b/i, "Arts & Entertainment > Party & Celebration > Party Supplies"],
  [/\b(storage (caddies|caddy|boxes?|baskets?)|household storage)\b/i, "Home & Garden > Household Supplies > Storage & Organisation"],
  [/\b(stationery|notebooks?|pens?|pencils?|activity books?)\b/i, "Office Supplies"],
  [/\b(jigsaws?|puzzles?|board games?|toys?|dolls?|teddy|soft toys?|building blocks?)\b/i, "Toys & Games"],
  [/\b(kitchen|cookware|bakeware|saucepans?|frying pans?|mugs?|cutlery|dinner ?ware)\b/i, "Home & Garden > Kitchen & Dining"],
  [/\b(rugs?|cushions?|curtains?|mirrors?|vases?|candles?|wall art|home decor|decorations?)\b/i, "Home & Garden > Decor"],
  [/\b(dog|cat|pet|puppy|kitten)s?\b/i, "Animals & Pet Supplies > Pet Supplies"],
  [/\b(baby|toddler|nappy|nappies)\b/i, "Baby & Toddler"],
  [/\b(dresses|t-?shirts?|jeans|jackets?|coats?|trainers|shoes|boots|sandals|socks|leggings|hoodies?|jumpers?)\b/i, "Clothing & Accessories"],
];

const RULE_PATHS = new Map<string, number>();
for (const [, path] of RULES) {
  const id = byPath.get(path.toLowerCase());
  if (!id) throw new Error(`taxonomy rule points at an unknown Google category: ${path}`);
  RULE_PATHS.set(path, id);
}

function cleanHint(h: string): string {
  return fixMojibake(h)
    .replace(/\s*(\||\/|›|»|>)\s*/g, " > ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A Google category id from one feed value: an id, a full path, or a category name. */
function fromHint(raw: string): number | null {
  const hint = cleanHint(raw);
  if (!hint) return null;
  if (/^\d+$/.test(hint)) return PATHS[hint] ? Number(hint) : null;
  const lower = hint.toLowerCase();
  const exact = byPath.get(lower);
  if (exact) return exact;
  // Walk up the feed's own path: "Home > Lighting > Wall Light Fixtures" tries
  // the leaf "Wall Light Fixtures", then "Lighting", then "Home".
  const parts = lower.split(" > ").filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const ids = byLeaf.get(parts[i]);
    if (ids?.length) {
      // Prefer the shallowest Google category with that name.
      return ids.slice().sort((a, b) => PATHS[String(a)].length - PATHS[String(b)].length)[0];
    }
  }
  return null;
}

function fromRules(text: string): number | null {
  for (const [re, path] of RULES) if (re.test(text)) return RULE_PATHS.get(path)!;
  return null;
}

export interface Classified {
  gpcId: number;
  gpcPath: string;
  department: string | null;
  deptRel: string | null;
}

/**
 * Maps a product to a Google category. Order: any feed value that is a Google
 * category id, path or name (google_product_category first, then the shop's
 * own categories), then keyword rules on those categories, then keyword rules
 * on the title. Returns null when nothing fits.
 */
export function classify(hints: (string | null | undefined)[], title: string): Classified | null {
  const clean = hints.filter((h): h is string => !!h && !!h.trim());
  let id: number | null = null;
  for (const h of clean) {
    id = fromHint(h);
    if (id) break;
  }
  if (!id) for (const h of clean) {
    id = fromRules(cleanHint(h));
    if (id) break;
  }
  if (!id) id = fromRules(title);
  if (!id) return null;
  const path = PATHS[String(id)];
  const d = departmentOf(path);
  return { gpcId: id, gpcPath: path, department: d?.dept.slug ?? null, deptRel: d?.rel ?? null };
}

/** Slug for a category name inside a department: "Hair Care" is "hair-care". */
export function subSlug(name: string): string {
  return slugify(name);
}
