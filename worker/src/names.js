// Checks the name a person gives their account. Admins see it, so it must look like a real name:
// letters (any language), spaces, hyphens, apostrophes and periods; 2 to 60 characters; no links,
// numbers, symbols, slurs, swearing or names that pretend to be staff.
// Returns { ok: true, name } with the tidied name, or { ok: false, error: "name_invalid" | "name_not_allowed" }.

// Matched anywhere in the name, even with the spaces taken out ("f u c k" still counts).
// Kept to words that don't occur inside ordinary names.
const ANYWHERE = ["fuck", "shit", "nigger", "nigga", "faggot", "motherf", "bitch", "whore", "asshole", "dildo", "porn", "hitler", "retard", "jizz", "pussy", "bastard", "cocksuck", "wanker", "nazis"];
// Matched only as whole words, because they hide inside real names (Dickinson, Hancock, Draper, Spicer).
const WHOLE = ["ass", "arse", "cunt", "dick", "cock", "tit", "tits", "cum", "fag", "slut", "rape", "rapist", "nazi", "kike", "spic", "chink", "penis", "vagina", "twat", "wank", "boob", "boobs", "sex", "sexy", "kkk", "isis", "dumb", "stupid", "idiot", "loser", "poop", "fart", "pee",
  // names that pretend to be someone official
  "admin", "administrator", "moderator", "mod", "staff", "support", "anthropic", "claude", "official", "root", "system", "null", "undefined", "test", "anonymous", "nobody"];

const plain = s => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function cleanName(raw) {
  if (typeof raw !== "string") return { ok: false, error: "name_invalid" };
  const name = raw.normalize("NFKC").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 60) return { ok: false, error: "name_invalid" };
  if (!/^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u.test(name)) return { ok: false, error: "name_invalid" };
  if ((name.match(/\p{L}/gu) || []).length < 2) return { ok: false, error: "name_invalid" };
  if (name.split(" ").length > 6) return { ok: false, error: "name_invalid" };
  if (/(.)\1{3,}/u.test(plain(name))) return { ok: false, error: "name_invalid" };         // "aaaa"
  if (/['.-]{2,}/.test(name)) return { ok: false, error: "name_invalid" };                 // "--", "..", "'."
  if (/^www\.|\.(com|net|org|io|co|gg|xyz|ly|me|tv|app|dev|info|biz|us|uk|ru|ai|edu|gov)\b/i.test(name)) return { ok: false, error: "name_invalid" }; // web addresses
  const words = plain(name).split(/[ .'-]+/).filter(Boolean);
  const squashed = words.join("");
  if (ANYWHERE.some(w => squashed.includes(w))) return { ok: false, error: "name_not_allowed" };
  if (words.some(w => WHOLE.includes(w))) return { ok: false, error: "name_not_allowed" };
  return { ok: true, name };
}

// A friendly random name for an anonymous account, AdjectiveAnimal: "SwiftOtter". 48 x 48 = 2,304 names;
// every one passes cleanName (a unit test checks them all).
const ADJECTIVES = ["Amber", "Bold", "Brave", "Bright", "Calm", "Clever", "Cosmic", "Crisp", "Curious", "Daring", "Eager", "Fearless", "Gentle", "Golden", "Happy", "Honest", "Jolly", "Keen", "Kind", "Lively", "Lucky", "Mellow", "Merry", "Mighty", "Misty", "Nimble", "Noble", "Plucky", "Polite", "Proud", "Quick", "Quiet", "Rapid", "Rustic", "Sharp", "Shiny", "Silver", "Sly", "Snowy", "Steady", "Sunny", "Swift", "Tidy", "Trusty", "Velvet", "Vivid", "Witty", "Zesty"];
const ANIMALS = ["Badger", "Beaver", "Bison", "Cheetah", "Condor", "Coyote", "Crane", "Dolphin", "Eagle", "Falcon", "Ferret", "Finch", "Fox", "Gazelle", "Gecko", "Heron", "Ibis", "Jaguar", "Koala", "Lemur", "Lynx", "Magpie", "Marten", "Meerkat", "Moose", "Narwhal", "Ocelot", "Orca", "Osprey", "Otter", "Owl", "Panda", "Panther", "Pelican", "Penguin", "Puffin", "Quail", "Raven", "Robin", "Salmon", "Seal", "Sparrow", "Stork", "Tiger", "Toucan", "Walrus", "Wombat", "Wren"];
export const ANON_WORDS = { ADJECTIVES, ANIMALS };
export function anonName() {
  const [a, b] = crypto.getRandomValues(new Uint32Array(2));
  return ADJECTIVES[a % ADJECTIVES.length] + ANIMALS[b % ANIMALS.length];
}
