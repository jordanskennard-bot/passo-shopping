/**
 * Offers the site never shows, whatever a feed sends: adult products, weapons
 * (toy weapons and replicas included), tobacco and vapes, CBD and cannabis,
 * gambling, prescription medicines, services, gift cards and subscriptions.
 * Applied at ingest; excluded offers are counted on the feed run and shown on
 * the self-check page, never listed.
 */

export type ExclusionReason =
  | "adult"
  | "weapons"
  | "tobacco"
  | "cannabis"
  | "gambling"
  | "prescription"
  | "services"
  | "gift cards and subscriptions";

/** Google categories excluded with everything below them. */
const EXCLUDED_CATEGORIES: [string, ExclusionReason][] = [
  ["Mature", "adult"],
  ["Toys & Games > Toys > Toy Weapons & Gadgets", "weapons"],
  ["Toys & Games > Toys > Toy Weapon & Gadget Accessories", "weapons"],
  ["Arts & Entertainment > Hobbies & Creative Arts > Collectables > Collectable Weapons", "weapons"],
  ["Sporting Goods > Outdoor Recreation > Hunting & Shooting", "weapons"],
  ["Cameras & Optics > Optics > Scopes > Weapon Scopes & Sights", "weapons"],
  ["Cameras & Optics > Camera & Optic Accessories > Optic Accessories > Weapon Scope & Sight Accessories", "weapons"],
  ["Business & Industrial > Law Enforcement", "weapons"],
  ["Food, Beverages & Tobacco > Tobacco Products", "tobacco"],
  ["Home & Garden > Smoking Accessories", "tobacco"],
  ["Clothing & Accessories > Costumes & Accessories > Costume Accessories > Costume Tobacco Products", "tobacco"],
  ["Arts & Entertainment > Party & Celebration > Gift Giving > Gift Cards & Certificates", "gift cards and subscriptions"],
];

/** Words in a title or feed category. Kept narrow to avoid hiding ordinary products (kitchen knives, hemp seed oil). */
const KEYWORDS: [RegExp, ExclusionReason][] = [
  [/\b(sex toys?|(?<!(industrial|concrete) )vibrators?|dildos?|butt plugs?|bondage|fetish|erotic|adult toys?|strap-?on|cock rings?|masturbat\w*|porn\w*|xxx)\b/i, "adult"],
  [/\b(toy weapons?|toy guns?|cap guns?|water guns?|water pistols?|nerf|toy swords?|toy (knife|knives)|toy bows?)\b/i, "weapons"],
  // Tools called guns (glue, heat, massage, staple, nail, spray, grease, caulking, bubble) are not weapons.
  [/(?<!\b(glue|heat|massage|caulk|caulking|staple|nail|spray|grease|paint|bubble|soldering|welding|rivet|jerky|cable-tie|tie|label|tagging|price|pricing|temperature|thermometer|hot melt|foam)[ -])\bguns?\b/i, "weapons"],
  [/\b(rifles?|pistols?(?! grip)|revolvers?|shotguns?|air ?soft|replica (firearms?|weapons?)|firearms?|ammunition|ammo|crossbows?|slingshots?|knuckle ?dusters?|machetes?|flick knives|butterfly knives|combat knives|hunting knives|swords?|tasers?|pepper spray|tactical knives?|foam blasters?|dart blasters?|weapons?)\b/i, "weapons"],
  [/\b(vapes?|vaping|vape pens?|e-?liquids?|e-?cig(arette)?s?|cigarettes?|cigars?|tobacco|shisha|hookah|nicotine|rolling papers|pod kits?|disposable vapes?)\b/i, "tobacco"],
  [/\b(cbd|cannabidiol|cannabis|thc|marijuana|delta-?8)\b/i, "cannabis"],
  [/\b(casino|betting|gambling|lottery|scratch ?cards?|poker chips?)\b/i, "gambling"],
  [/\b(prescription[- ]only|prescription (medicine|drug)s?|pom medicine|viagra|sildenafil|tadalafil|finasteride|antibiotics?|weight loss injections?|semaglutide|tirzepatide)\b/i, "prescription"],
  [/\b(gift cards?|gift vouchers?|e-?gift|gift certificates?|subscriptions?|subscription box(es)?|membership|monthly box)\b/i, "gift cards and subscriptions"],
  [/\b(installation service|fitting service|service plan|extended warranty|insurance|delivery charge|gift wrap(ping)? service|engraving service)\b/i, "services"],
];

/** Feed categories that are whole sections to drop. */
const CATEGORY_WORDS: [RegExp, ExclusionReason][] = [
  [/^(services?|gift ?cards?|vouchers?|subscriptions?|adult|adult toys|sexual wellness|e-?cigarettes?|vaping)$/i, "services"],
];

export function exclusionReason(input: {
  title: string;
  gpcPath?: string | null;
  categories?: (string | null | undefined)[];
}): ExclusionReason | null {
  const path = input.gpcPath ?? "";
  for (const [root, reason] of EXCLUDED_CATEGORIES) {
    if (path === root || path.startsWith(`${root} > `)) return reason;
  }
  const cats = (input.categories ?? []).filter((c): c is string => !!c);
  for (const cat of cats) {
    for (const part of cat.split(/\s*(?:>|\||\/)\s*/)) {
      for (const [re, reason] of CATEGORY_WORDS) if (re.test(part.trim())) return reasonFor(part, reason);
    }
  }
  // Google's root "Food, Beverages & Tobacco" names tobacco for every food product; tobacco itself is caught by path above.
  const text = [input.title, ...cats].join(" • ").replace(/\bbeverages (&|and) tobacco\b/gi, "beverages");
  for (const [re, reason] of KEYWORDS) if (re.test(text)) return reason;
  return null;
}

function reasonFor(part: string, fallback: ExclusionReason): ExclusionReason {
  if (/adult|sexual/i.test(part)) return "adult";
  if (/cig|vap/i.test(part)) return "tobacco";
  if (/gift|voucher|subscription/i.test(part)) return "gift cards and subscriptions";
  return fallback;
}
