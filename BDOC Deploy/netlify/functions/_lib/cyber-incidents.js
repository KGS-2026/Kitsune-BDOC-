// ============================================================
// _lib/cyber-incidents.js — cyber incidents from the news, placed where they happened (p182).
// Pure: no fetch, no clock. cyber-incidents.js does the fetching.
//
// Why: the Cyber layer drew made-up hotspots ("US East Coast", "US West Coast")
// with random attack counts whenever Cloudflare Radar and DShield failed, which on
// the live site was always. This replaces it with reported incidents only.
//
// Place lookup reads the headline and summary, never guesses, and says how exact it is:
//   county  "Bucks County", or "X County" + its state named in the text
//   city    an incorporated US place WITH its state named ("Aliquippa, Pa.", "City of
//           Arkansas City" + "Kansas"), or a listed world city
//   state   a US state named in the text
//   country a country named, or its adjective ("French blood bank"), but never an
//           attacker's ("Russian hackers", "China-linked") since that is not where it happened
// US data: Census 2024 Gazetteer (public domain), in cyber-gazetteer.json.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';
const GAZ = require('./cyber-gazetteer.json');

// ── text ─────────────────────────────────────────────────────
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', eacute: 'é',
  egrave: 'è', agrave: 'à', ccedil: 'ç', ecirc: 'ê', ocirc: 'ô', icirc: 'î', uuml: 'ü' };
function decode(s) {
  return String(s == null ? '' : s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return NAMED[e.toLowerCase()] != null ? NAMED[e.toLowerCase()] : m;
  });
}
function cdata(s) { const m = String(s || '').match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/); return m ? m[1] : s; }
// Decode twice: feeds often escape their HTML (&lt;p&gt;), so tags only appear after one pass.
function plain(s) { return decode(decode(cdata(s)).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim(); }
function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function tag(block, name) {
  const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  return m ? m[1] : '';
}

// RSS 2.0 items and Atom entries.
function parseFeed(xml, feed) {
  const src = String(xml || '');
  const out = [];
  const re = /<(item|entry)\b[\s\S]*?<\/\1>/gi;
  let m;
  while ((m = re.exec(src))) {
    const b = m[0];
    let link = plain(tag(b, 'link'));
    if (!link) { const h = b.match(/<link\b[^>]*href="([^"]+)"/i); link = h ? decode(h[1]) : ''; }
    if (!/^https?:\/\//i.test(link)) continue;
    let title = plain(tag(b, 'title'));
    const outlet = plain(tag(b, 'source'));
    if (outlet && title.endsWith(' - ' + outlet)) title = title.slice(0, -(outlet.length + 3));
    const when = Date.parse(plain(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')));
    const summary = feed.google ? '' : clip(plain(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded')), 600);
    if (!title || !Number.isFinite(when)) continue;
    out.push({ title: clip(title, 240), link, summary, published: when, source: outlet || feed.name, feed: feed.id, lang: feed.lang || 'en', official: !!feed.official });
  }
  return out;
}

// ── is it an incident, and in which sector ───────────────────
// p213: espionage and takeover verbs count too ("APT28 targets shipbuilders" was missed).
const ATTACK = /\b(?:cyber[- ]?attack\w*|cyber[- ]?incident\w*|cybersecurity incident|ransomware|hack(?:ed|ers?|ing)?|breach(?:ed|es)?|data (?:leak|theft)|leak(?:ed|s)? data|ddos|intrusion|compromised|extortion|wiper|malware attack|hijack\w*|cyber[- ]?espionage|infiltrat\w+|backdoor\w*|(?:spear-?)?phishing campaign|cyberattaque\w*|cyber-?attaque\w*|piratage|pirat[ée]e?s?|rançongiciel|fuite de données|attaque informatique|cyber-?espionnage|espionnage informatique|compromission|campagne d'hameçonnage)\b/i;
// p213: the old single list split in two. HARD words always mean "not an incident" (a
// court case, a webinar, a weekly digest). SOFT words usually do ("warns", "at risk",
// "researchers", "what we know"), but give way when the headline also says plainly that
// something was hit ("Hackers breach US Air Force cloud, data at risk") or names a state
// actor at work ("Researchers say APT28 targets shipbuilders").
const HARD_NOT = /\b(?:webinar|podcast|how to|tips|funding|raises \$|acquir\w+|acquisition|award|conference|forum|panel|survey|study finds|report finds|predictions?|arrest\w*|sentenc\w+|charged|indict\w+|pleads?|extradit\w+|guilty|lawsuit|settle\w*|class action|opinion|explainer|week in review|this week|weekly|recap|roundup|round-up|digest|newsletter|wrap-?up|in brief|drills?|simulation|tabletop|exercise|boost\w* (?:cyber )?defen[cs]es|lessons|unaffected|plan ahead|everything you need|corrective action|media monitor|could cost)\b|,\s*and more\b|\?\s*$/i;
// "warning system", "warning sirens" and "alert messages" are what got hacked, not a warning.
const SOFT_NOT = /\b(?:patch(?:es|ed)?|vulnerabilit\w+|CVE-\d|zero-day flaw|defend\w*|protecting|defen[cs]e for|what to know|what we know|here's (?:how|what)|how (?:did|do|are|to|hackers)|are hackers|could (?:they|hackers)|warn(?:s|ed|ing)?\b(?!\s+(?:system|sirens?|alerts?|messages?|broadcasts?))|risks?|researchers?|exploit\w* (?:flaw|bug|vulnerab)|authentication bypass|flaw|bug|threats? grow|should|not (?:been )?(?:affected|impacted|hit|breached|compromised))\b/i;
const STRONG = /\b(?:breached|hacked|hit by|struck by|crippled|knocked offline|taken offline|compromised|suffer\w* (?:an? )?(?:cyber|data|ransomware|security)|confirms? (?:an? )?(?:cyber|data|breach|ransomware|hack|security incident)|(?:cyber ?|ransomware )attack (?:on|at|against|hits?|disrupts?|cripples?|forces?|shuts?)|hackers? (?:breach\w*|hit|hits|steal\w*|stole|access\w*|gain\w*|infiltrat\w*|took|take|leak\w*|compromis\w*|deploy\w*|hijack\w*|broke|break|got|get|gotten|have gotten)|(?:data )?breach (?:at|of|hits?)|cyberattaque (?:contre|vise|frappe|touche)|victime d'une cyberattaque|piraté\w*)\b/i;
const REPORTED = /\b(?:notif\w+|disclos\w+|reports?|confirms?|investigat\w+|outage|disrupt\w+|offline|systems? down|incident)\b/i;

// A state actor at work: a named group, "state-sponsored"/"nation-state", or "<Russian> hackers",
// together with an operation verb. Built on first use (DEMONYM is declared further down).
const STATE_RE = /\b(?:state[- ](?:sponsored|backed|linked|aligned)|nation[- ]state|government[- ]backed)\b/i;
const OP = /\b(?:target\w*|spy|spies|spying|spied|espionage|campaign\w*|breach\w*|hack\w*|compromis\w*|infiltrat\w+|phish\w*|backdoor\w*|hijack\w*|exploit\w*|attack\w*|steal\w*|stole|stolen|deploy\w*|malware|wiper|intrusion\w*|implant\w*|surveil\w*|snoop\w*|cible\w*|espionn\w+|attaqu\w+)\b/i;
let ACTOR_WORDS = null;
function actorWords() {
  if (ACTOR_WORDS) return ACTOR_WORDS;
  const names = new Set(Object.keys(DEMONYM).filter(k => /^[A-Z]/.test(k)));
  for (const k of ['Russia', 'China', 'Iran', 'North Korea', 'Belarus', 'Pakistan', 'India', 'Vietnam', 'Israel', 'Turkey']) names.add(k);
  const alt = [...names].sort((a, b) => b.length - a.length).map(esc).join('|');
  ACTOR_WORDS = new RegExp(String.raw`\b(?:pro-)?(?:` + alt + String.raw`)(?:[- ](?:linked|backed|nexus|aligned|based|sponsored))?\s+(?:state[- ]sponsored\s+|state\s+|military\s+|government\s+)?(?:hackers?|hacking (?:groups?|units?|teams?|crews?)|hacktivists?|APTs?|spies|cyber ?spies|threat actors?|cyber ?actors?|operatives|hackeurs?)\b`, 'i');
  return ACTOR_WORDS;
}
function groupsIn(text) {
  const out = [];
  for (const [re, cc] of GROUPS) { const m = String(text || '').match(re); if (m) out.push({ key: 'g:' + m[0].toLowerCase().replace(/[\s-]+/g, ''), cc, name: m[0] }); }
  return out;
}
function stateOp(text) {
  const t = String(text || '');
  if (!OP.test(t)) return false;
  return groupsIn(t).length > 0 || STATE_RE.test(t) || actorWords().test(t);
}
// "breach" and a bare "hack" have other meanings ("breach of rules", "a holiday hack"). When
// they are the only attack word, the headline also has to be about computers or data.
const LOOSE = /\b(?:breach(?:ed|es)?|hacks?)\b/gi;
const CYBER_CONTEXT = /\b(?:data|cyber\w*|security|hack(?:ed|ers?|ing)|systems?|networks?|servers?|records|customers?|patients?|users?|passengers?|members?|employees?|information|personal|IT|e-?mails?|accounts?|database|cloud|platform|portal|website|app|software|computers?|digital|online|ransomware|malware|GB|TB|leak\w*|stolen|exposed|données|informatique)\b/i;
function looseOnly(text) {
  if (!ATTACK.test(text.replace(LOOSE, ' '))) return !CYBER_CONTEXT.test(text.replace(LOOSE, ' '));
  return false;
}
function notIncident(text) {
  if (HARD_NOT.test(text)) return true;
  if (looseOnly(text) && !stateOp(text)) return true;
  if (!SOFT_NOT.test(text)) return false;
  return !(STRONG.test(text) || stateOp(text));
}
// Kept for callers that read it: true when either list rules the headline out on its own.
const NOT_INCIDENT = { test: (t) => notIncident(String(t || '')) };

const SECTORS = [
  ['water', /\b(?:water (?:utilit\w+|system|systems|treatment|authority|district|department|plant|works|company|supply|infrastructure|facilit\w+|sector|tower|provider)|wastewater|drinking water|municipal water|american water|eau potable|réseau d'eau|traitement des eaux)\b/i],
  ['health', /\b(?:hospital\w*|health ?care|health system|healthcare|clinic\w*|medical|patients?|blood|plasma|pharmac\w+|nursing home|h[ôo]pita\w+|sang|clinique|sant[ée])\b/i],
  ['food', /\b(?:supermarket\w*|grocer\w*|food|foods|restaurant\w*|meat|dairy|farm\w*|agricultur\w+|supermarch[ée]\w*|alimentaire|grande distribution)\b/i],
  ['energy', /\b(?:power grid|electric\w*|utility|utilities|pipeline|oil|natural gas|gas company|nuclear|energy|solar|wind farm|[ée]nergie|[ée]lectricit[ée])\b/i],
  ['government', /\b(?:county|city of|town of|municipal\w*|city hall|city council|government|ministry|state agency|department of|police|sheriff|court|council|mairie|ministère|collectivit[ée]\w*|pr[ée]fecture|commune)\b/i],
  ['education', /\b(?:school\w*|universit\w+|college|district schools|students?|[ée]cole|lyc[ée]e|universit[ée])\b/i],
  ['transport', /\b(?:airport|airline|port of|shipping|rail\w*|transit|transport\w*|logistics|a[ée]roport)\b/i],
  ['finance', /\b(?:bank\w*|credit union|payments?|financial|insurer|insurance|banque)\b/i],
  ['telecom', /\b(?:telecom\w*|carrier|isp|internet provider|mobile operator|op[ée]rateur)\b/i],
  ['retail', /\b(?:retail\w*|store\w*|shop\w*|e-commerce|magasin\w*)\b/i]
];
function isIncident(text) { return (ATTACK.test(text) || stateOp(text)) && !notIncident(String(text || '')); }
function sectorOf(title, summary) {
  for (const [k, re] of SECTORS) if (re.test(title)) return k;
  for (const [k, re] of SECTORS) if (re.test(summary)) return k;
  return 'other';
}

// ── places ───────────────────────────────────────────────────
const STATES = [
  ['AL', 'Alabama', 'Ala.'], ['AK', 'Alaska', ''], ['AZ', 'Arizona', 'Ariz.'], ['AR', 'Arkansas', 'Ark.'],
  ['CA', 'California', 'Calif.'], ['CO', 'Colorado', 'Colo.'], ['CT', 'Connecticut', 'Conn.'], ['DE', 'Delaware', 'Del.'],
  ['DC', 'District of Columbia', 'D.C.'], ['FL', 'Florida', 'Fla.'], ['GA', 'Georgia', 'Ga.'], ['HI', 'Hawaii', ''],
  ['ID', 'Idaho', ''], ['IL', 'Illinois', 'Ill.'], ['IN', 'Indiana', 'Ind.'], ['IA', 'Iowa', ''], ['KS', 'Kansas', 'Kan.'],
  ['KY', 'Kentucky', 'Ky.'], ['LA', 'Louisiana', 'La.'], ['ME', 'Maine', ''], ['MD', 'Maryland', 'Md.'],
  ['MA', 'Massachusetts', 'Mass.'], ['MI', 'Michigan', 'Mich.'], ['MN', 'Minnesota', 'Minn.'], ['MS', 'Mississippi', 'Miss.'],
  ['MO', 'Missouri', 'Mo.'], ['MT', 'Montana', 'Mont.'], ['NE', 'Nebraska', 'Neb.'], ['NV', 'Nevada', 'Nev.'],
  ['NH', 'New Hampshire', 'N.H.'], ['NJ', 'New Jersey', 'N.J.'], ['NM', 'New Mexico', 'N.M.'], ['NY', 'New York', 'N.Y.'],
  ['NC', 'North Carolina', 'N.C.'], ['ND', 'North Dakota', 'N.D.'], ['OH', 'Ohio', ''], ['OK', 'Oklahoma', 'Okla.'],
  ['OR', 'Oregon', 'Ore.'], ['PA', 'Pennsylvania', 'Pa.'], ['RI', 'Rhode Island', 'R.I.'], ['SC', 'South Carolina', 'S.C.'],
  ['SD', 'South Dakota', 'S.D.'], ['TN', 'Tennessee', 'Tenn.'], ['TX', 'Texas', ''], ['UT', 'Utah', ''], ['VT', 'Vermont', 'Vt.'],
  ['VA', 'Virginia', 'Va.'], ['WA', 'Washington', 'Wash.'], ['WV', 'West Virginia', 'W.Va.'], ['WI', 'Wisconsin', 'Wis.'],
  ['WY', 'Wyoming', 'Wyo.'], ['PR', 'Puerto Rico', '']
];
const STATE_NAME = Object.fromEntries(STATES.map(s => [s[0], s[1]]));

// Major world cities BDOC can place with confidence (US places come from the Census file).
// Words that are also ordinary English (Nice, Tours, Nancy) are left out on purpose.
const WORLD_CITIES = [
  ['Paris', 'FR', 48.857, 2.352], ['Lyon', 'FR', 45.764, 4.836], ['Marseille', 'FR', 43.296, 5.370], ['Toulouse', 'FR', 43.605, 1.444],
  ['Nantes', 'FR', 47.218, -1.554], ['Strasbourg', 'FR', 48.573, 7.752], ['Montpellier', 'FR', 43.611, 3.877], ['Bordeaux', 'FR', 44.838, -0.579],
  ['Lille', 'FR', 50.629, 3.057], ['Rennes', 'FR', 48.117, -1.678], ['Grenoble', 'FR', 45.188, 5.724], ['Rouen', 'FR', 49.443, 1.100],
  ['Toulon', 'FR', 43.124, 5.928], ['Dijon', 'FR', 47.322, 5.041], ['Brest', 'FR', 48.390, -4.486], ['Caen', 'FR', 49.183, -0.371],
  ['Limoges', 'FR', 45.833, 1.262], ['Metz', 'FR', 49.120, 6.176], ['Amiens', 'FR', 49.895, 2.302], ['Reims', 'FR', 49.258, 4.032],
  ['Orléans', 'FR', 47.903, 1.909], ['Le Havre', 'FR', 49.494, 0.108], ['London', 'GB', 51.507, -0.128], ['Manchester', 'GB', 53.481, -2.243],
  ['Berlin', 'DE', 52.520, 13.405], ['Munich', 'DE', 48.135, 11.582], ['Madrid', 'ES', 40.417, -3.704], ['Barcelona', 'ES', 41.385, 2.173],
  ['Rome', 'IT', 41.903, 12.496], ['Milan', 'IT', 45.464, 9.190], ['Brussels', 'BE', 50.850, 4.352], ['Amsterdam', 'NL', 52.368, 4.904],
  ['Tokyo', 'JP', 35.676, 139.650], ['Sydney', 'AU', -33.869, 151.209], ['Melbourne', 'AU', -37.814, 144.963], ['Toronto', 'CA', 43.653, -79.383],
  ['Montreal', 'CA', 45.502, -73.567], ['Vancouver', 'CA', 49.283, -123.121]
];

const COUNTRY_ALIAS = {
  US: ['United States', 'U.S.', 'USA', 'États-Unis', 'Etats-Unis'], GB: ['United Kingdom', 'U.K.', 'UK', 'Britain', 'England', 'Scotland', 'Wales', 'Royaume-Uni'],
  FR: ['France'], DE: ['Germany', 'Allemagne'], ES: ['Spain', 'Espagne'], IT: ['Italy', 'Italie'], BE: ['Belgium', 'Belgique'], CH: ['Switzerland', 'Suisse'],
  NL: ['Netherlands', 'Holland', 'Pays-Bas'], CZ: ['Czechia', 'Czech Republic'], KR: ['South Korea'], AE: ['UAE', 'United Arab Emirates'],
  TR: ['Turkey', 'Türkiye', 'Turquie'], CI: ['Ivory Coast', "Côte d'Ivoire"], MA: ['Morocco', 'Maroc'], DZ: ['Algeria', 'Algérie'],
  TN: ['Tunisia', 'Tunisie'], SN: ['Senegal', 'Sénégal'], CA: ['Canada', 'Québec', 'Quebec', 'Ontario', 'British Columbia', 'Alberta'], RU: ['Russia', 'Russie'], CN: ['China', 'Chine'], JP: ['Japan', 'Japon']
};
const DEMONYM = {
  French: 'FR', français: 'FR', française: 'FR', françaises: 'FR', British: 'GB', German: 'DE', Italian: 'IT', Spanish: 'ES', Dutch: 'NL',
  Belgian: 'BE', Swiss: 'CH', Austrian: 'AT', Swedish: 'SE', Norwegian: 'NO', Danish: 'DK', Finnish: 'FI', Polish: 'PL', Czech: 'CZ',
  Irish: 'IE', Portuguese: 'PT', Greek: 'GR', Romanian: 'RO', Ukrainian: 'UA', Russian: 'RU', Israeli: 'IL', Iranian: 'IR', Turkish: 'TR',
  Saudi: 'SA', Emirati: 'AE', Indian: 'IN', Pakistani: 'PK', Chinese: 'CN', Japanese: 'JP', 'South Korean': 'KR', 'North Korean': 'KP',
  Taiwanese: 'TW', Australian: 'AU', Canadian: 'CA', Mexican: 'MX', Brazilian: 'BR', Argentine: 'AR', Colombian: 'CO', Chilean: 'CL',
  'South African': 'ZA', Nigerian: 'NG', Kenyan: 'KE', Egyptian: 'EG', Singaporean: 'SG', Malaysian: 'MY', Indonesian: 'ID', Thai: 'TH',
  Vietnamese: 'VN', Filipino: 'PH', American: 'US', Belarusian: 'BY', Lithuanian: 'LT', Latvian: 'LV', Estonian: 'EE',
  Palestinian: 'PS', Syrian: 'SY', Lebanese: 'LB', Iraqi: 'IQ', Qatari: 'QA', Hungarian: 'HU', Serbian: 'RS'
};
// Shared tails: "Ukrainian and Belarusian hackers" (both are actors), "North Korea's army of hackers".
const AND_ACTOR = String.raw`\s+(?:and|&)\s+(?:pro-)?[A-Z][\w-]*(?:\s+[A-Z][\w-]*)?\s+(?:hackers?|hacktivists?|groups?|gangs?|actors?)\b`;
// Case-sensitive on purpose (the ACTOR_* regexes are not): only lower-case words may sit between
// "'s" and the noun, so "Italy's Meloni blames pro-Russian hackers" does not make Italy an actor.
const POSS_ACTOR = /^['’]s\s+(?:[a-z][\w-]*\s+){0,3}?(?:[Hh]ackers?|[Hh]acking|army|spies|cyber ?attacks?|cyber-attacks?)\b/;
// "Russian hackers", "China-linked", "pro-Iranian group": who attacked, not where.
const ACTOR_AFTER = new RegExp(String.raw`^(?:-?\s*(?:linked|backed|nexus|aligned|sponsored|based|affiliated|style)\b|\s+(?:state[- ]sponsored\s+|state[- ]backed\s+|government\s+)?(?:hackers?|hacking|hacktivists?|group|groups|gang|gangs|apt|threat actors?|actors?|spies|spy|intelligence|military|cyber ?criminals?|cybercriminals?|operatives|ransomware gang|pirates?|hackeurs?|cyber ?attacks?|attacks?)\b|\s+(?:hacks?|hacked|attacked|targets?|targeted|launch\w*|behind|blamed|denies|struck|strikes?)\b|\s+(?:was|were|is|are)\s+behind\b|` + AND_ACTOR + ')', 'i');
// "blamed on Iran", "attributed to Russia", "backed by China".
const ACTOR_BEFORE = /\b(?:by|blames?|blamed on|accuse[sd]?|attributed to|tied to|ties to|linked to|backed by|suspects?|pro)[\s-]+$/i;

// Where an attack came from, as the report says. Stricter than ACTOR_*: "France targeted" or
// "US-based firm" must not draw a line out of France or the US.
const ORIGIN_AFTER = new RegExp(String.raw`^(?:-?\s*(?:linked|backed|nexus|aligned|sponsored|affiliated)\b|\s+(?:state[- ]sponsored\s+|state[- ]backed\s+|government\s+|military\s+)?(?:hackers?|hacking (?:groups?|units?|teams?|campaigns?)|hacktivists?|group|groups|gang|gangs|apt|threat actors?|actors?|spies|spy agency|intelligence|military intelligence|cyber ?criminals?|cybercriminals?|operatives|hackeurs?|cyber ?attacks?|cyber-attacks?)\b|\s+(?:was\s+|were\s+|is\s+|are\s+)?behind\b|\s+hacks\b|` + AND_ACTOR + ')', 'i');
const ORIGIN_BEFORE = /\b(?:blames?|blamed on|blaming|accuse[sd]?|accusing|attributed to|attributes? (?:it |the attacks? )?to|tied to|ties to|linked to|backed by|suspects?|suspected|(?:attack(?:ed|s)?|hack(?:ed|s)?|targeted|hit|claimed|carried out|launched|conducted|orchestrated|staged)\s+by)\s+(?:the\s+)?$/i;
// Named state-linked groups. Microsoft's weather names: Typhoon = China, Sandstorm = Iran,
// Blizzard = Russia, Sleet = North Korea. Ransomware gangs are left out: a gang is not a country.
const GROUPS = [
  [/\b(?:APT ?28|APT ?29|Sandworm|Fancy Bear|Cozy Bear|Gamaredon|Turla|Killnet|NoName ?057(?:\(16\))?|Cyber Army of Russia(?: Reborn)?|XakNet|Z-Pentest|(?:Midnight|Forest|Seashell|Star|Aqua|Cadet|Secret|Ghost) Blizzard)\b/i, 'RU'],
  [/\b(?:APT ?(?:3|10|15|31|40|41)|Mustang Panda|(?:Volt|Salt|Flax|Silk|Linen|Violet|Brass|Granite|Charcoal|Aquatic|Storm) Typhoon)\b/i, 'CN'],
  [/\b(?:APT ?(?:33|34|35|39|42)|Charming Kitten|MuddyWater|OilRig|CyberAv3ngers|Cyber Av3ngers|Handala|Cyber Toufan|(?:Mint|Peach|Cotton|Mango|Crimson|Phosphorus|Hazel|Void|Lemon) Sandstorm)\b/i, 'IR'],
  [/\b(?:Lazarus(?: Group)?|Kimsuky|Andariel|APT ?(?:37|38|43)|BlueNoroff|TraderTraitor|(?:Jade|Diamond|Onyx|Moonstone|Emerald|Sapphire|Citrine) Sleet)\b/i, 'KP']
];

// p213: named targets that have one fixed seat. "Hackers breach US Air Force cloud" used to land
// on the US as a whole, which the map leaves off; it now lands on the Pentagon. A target only
// counts when it is the one hit, not the one speaking ("FBI warns of...", "Treasury sanctions...").
// [id, pattern, place name, cc, state, lat, lon, check foreign prefix]
const ANCHORS = [
  ['us-dod', /\b(?:U\.?S\.?|US|American|United States)\s+(?:military(?:['’]s)?\s+)?(?:Air Force|Army|Navy|Space Force|Marine Corps|Marines|military|armed forces|Defen[cs]e Department)\b|\b(?:USAF|Pentagon|DoD|Department of (?:Defen[cs]e|War)|Defen[cs]e Department|War Department|Cloud One)\b/, 'Pentagon, Arlington, VA', 'US', 'VA', 38.8719, -77.0563, false],
  ['us-dod', /\b(?:Air Force|Space Force|Marine Corps)\b/, 'Pentagon, Arlington, VA', 'US', 'VA', 38.8719, -77.0563, true],
  ['us-cia', /\b(?:CIA|Central Intelligence Agency)\b/, 'CIA, Langley, VA', 'US', 'VA', 38.9517, -77.1467, false],
  ['us-odni', /\b(?:ODNI|Director of National Intelligence|DNI)\b/, 'ODNI, McLean, VA', 'US', 'VA', 38.9332, -77.1903, false],
  ['us-nsa', /\b(?:NSA|National Security Agency|Cyber Command|CYBERCOM)\b/, 'NSA, Fort Meade, MD', 'US', 'MD', 39.1086, -76.7714, false],
  ['us-fbi', /\bFBI\b/, 'FBI, Washington, DC', 'US', 'DC', 38.8951, -77.0250, false],
  ['us-treasury', /\b(?:U\.?S\.? Treasury|US Treasury|Treasury Department|Department of the Treasury|OFAC)\b/, 'Treasury, Washington, DC', 'US', 'DC', 38.8981, -77.0343, false],
  ['us-treasury', /\bTreasury\b/, 'Treasury, Washington, DC', 'US', 'DC', 38.8981, -77.0343, true],
  ['us-state', /\b(?:State Department|Department of State|State Dept\.?)\b/, 'State Department, Washington, DC', 'US', 'DC', 38.8945, -77.0484, false],
  ['us-wh', /\bWhite House\b/, 'White House, Washington, DC', 'US', 'DC', 38.8977, -77.0365, false],
  ['us-dhs', /\b(?:DHS|Department of Homeland Security|Homeland Security Department|CISA)\b/, 'DHS, Washington, DC', 'US', 'DC', 38.8545, -76.9955, false],
  ['us-congress', /\b(?:U\.?S\.? Congress|Congress(?:ional)?|Capitol Hill|U\.?S\.? Senate|House of Representatives)\b/, 'US Capitol, Washington, DC', 'US', 'DC', 38.8899, -77.0091, false],
  ['us-nasa', /\bNASA\b/, 'NASA, Washington, DC', 'US', 'DC', 38.8830, -77.0163, false],
  ['us-fed', /\b(?:Federal Reserve|the Fed)\b/, 'Federal Reserve, Washington, DC', 'US', 'DC', 38.8928, -77.0458, false],
  ['us-doe', /\b(?:Department of Energy|Energy Department|DOE|NNSA)\b/, 'DOE, Washington, DC', 'US', 'DC', 38.8869, -77.0262, false],
  ['gb-mod', /\b(?:Ministry of Defence|MoD|UK defen[cs]e ministry|British defen[cs]e ministry)\b/, 'Ministry of Defence, London', 'GB', '', 51.5034, -0.1260, false],
  ['gb-dwp', /\b(?:Department for Work and Pensions|DWP|UK pensions department|British pensions department)\b/, 'DWP, London', 'GB', '', 51.4995, -0.1335, false],
  ['gb-gchq', /\bGCHQ\b/, 'GCHQ, Cheltenham', 'GB', '', 51.8994, -2.1244, false],
  ['gb-parl', /\b(?:UK Parliament|British Parliament|House of Commons|House of Lords|Westminster Parliament)\b/, 'Parliament, Westminster', 'GB', '', 51.4995, -0.1248, false],
  ['fr-armees', /\b(?:minist[eè]re des Arm[ée]es|French (?:defen[cs]e|armed forces) ministry)\b/i, 'Ministère des Armées, Paris', 'FR', '', 48.8355, 2.2786, false],
  ['de-bundestag', /\bBundestag\b/, 'Bundestag, Berlin', 'DE', '', 52.5186, 13.3762, false],
  ['int-nato', /\bNATO(?:['’]s)?\s+(?:HQ|headquarters|networks?|systems?|servers?|e-?mail|data|documents|files|portal|website|platform|classified)\b/, 'NATO HQ, Brussels', 'BE', '', 50.8794, 4.4258, false],
  ['eu-commission', /\b(?:European Commission|EU Commission|Commission europ[ée]enne)\b/, 'European Commission, Brussels', 'BE', '', 50.8436, 4.3826, false]
];
// A target named right before one of these is the one speaking or acting, not the one hit.
const SPEAKER = /^(?:['’]s\s+)?\s*(?:\(\w+\)\s*)?(?:warns?|warned|warning|urges?|urged|issues?|issued|alerts?|advis\w+|attribut\w+|blames?|blamed|accuses?|accused|charges?|charged|indicts?|indicted|sanctions?|sanctioned|seizes?|seized|disrupts?|disrupted|dismantles?|takes down|took down|publishes?|releases?|announces?|offers?|names?|named|tells|told|asks|calls|joins?|agents?|director|chief|head|official|officials|spokes\w+|and (?:\w+ ){0,3}(?:warn|say|urge|issue)\w*)\b/i;
const SAYS = /^(?:['’]s\s+)?\s*(?:says?|said|reports?|reported|confirms?)\b/i;
const OWN = /\b(?:its|their|our)\b/i;
let FOREIGN = null;
function foreignBefore(before) {
  if (!FOREIGN) {
    const names = new Set(['Royal', 'HM', 'PLA', 'Israeli', 'Indian', 'Pakistani', 'Russian', 'Chinese', 'Ukrainian', 'Iranian']);
    for (const k of Object.keys(DEMONYM)) if (/^[A-Z]/.test(k) && k !== 'American') names.add(k);
    for (const row of Object.values(GAZ.countries)) if (row && row[1] && row[1] !== 'United States') names.add(row[1]);
    for (const [cc, list] of Object.entries(COUNTRY_ALIAS)) if (cc !== 'US') for (const n of list) names.add(n);
    FOREIGN = new RegExp(String.raw`\b(?:` + [...names].sort((a, b) => b.length - a.length).map(esc).join('|') + String.raw`)(?:['’]s)?\s+(?:[A-Za-z]+\s+)?$`);
  }
  return FOREIGN.test(before);
}
function targetAnchor(text) {
  const t = String(text || '');
  if (!t) return null;
  for (const [id, re, name, cc, st, lat, lon, check] of ANCHORS) {
    const g = new RegExp(re.source, re.flags + 'g');
    let m;
    while ((m = g.exec(t))) {
      const after = t.slice(m.index + m[0].length, m.index + m[0].length + 60);
      const before = t.slice(Math.max(0, m.index - 30), m.index);
      if (check && foreignBefore(before)) continue;
      if (SPEAKER.test(after)) continue;
      if (SAYS.test(after) && !OWN.test(after)) continue;
      if (/\b(?:according to|said the|says the|per)\s+$/i.test(before)) continue;
      return { id, level: 'city', name, state: st, cc, lat, lon, via: 'target' };
    }
  }
  return null;
}

// Ordinary words that are also US town names. Without a strong pattern they never place a story.
const COMMON = new Set(('media industry energy security commerce ransom protection normal liberty independence union center centre data cloud ' +
  'patch alert power water city town village mobile hope enterprise progress justice victory freedom unity paradise reading ' +
  'phoenix aurora orange marion jackson lincoln madison franklin clinton washington springfield salem georgetown fairview ' +
  'riverside greenville bristol dover chester ' +
  'police county state national federal american general national university college hospital school health').split(/\s+/));

let IDX = null;
function index() {
  if (IDX) return IDX;
  const countyByName = new Map();          // "bucks county" -> [{name, st, lat, lon}]
  const statePts = {};
  for (const [name, st, lat, lon] of GAZ.counties) {
    const k = name.toLowerCase();
    if (!countyByName.has(k)) countyByName.set(k, []);
    countyByName.get(k).push({ name, st, lat, lon });
    (statePts[st] = statePts[st] || []).push([lat, lon]);
  }
  const stateCenter = {};
  for (const [st, pts] of Object.entries(statePts)) {
    const lat = pts.reduce((a, p) => a + p[0], 0) / pts.length, lon = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    stateCenter[st] = [Math.round(lat * 100) / 100, Math.round(lon * 100) / 100];
  }
  stateCenter.AK = [64.0, -150.0];            // the Aleutians cross 180°, so the mean is useless
  const placesByState = {};
  const placeCount = new Map();
  for (const [name, st, lat, lon] of GAZ.places) {
    if (name.length < 4) continue;
    (placesByState[st] = placesByState[st] || []).push({ name, st, lat, lon });
    placeCount.set(name, (placeCount.get(name) || 0) + 1);
  }
  const country = {};
  for (const [cc, name, lat, lon] of GAZ.countries) country[cc] = { cc, name, lat, lon };
  const countryNames = [];
  for (const [cc, , ,] of GAZ.countries) countryNames.push([country[cc].name, cc]);
  for (const [cc, names] of Object.entries(COUNTRY_ALIAS)) for (const n of names) countryNames.push([n, cc]);
  countryNames.sort((a, b) => b[0].length - a[0].length);
  IDX = { countyByName, stateCenter, placesByState, placeCount, country, countryNames, stateRe: {} };
  return IDX;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// US states named in the text. "Kansas City", "Delaware County" and a plain "Washington"
// (the government) do not count. Longest names first, and each match is blanked out, so
// "West Virginia" is not also "Virginia" and "New Mexico" is not also Mexico.
// Returns a Map of state -> position of its first mention, in reading order.
function statesIn(text) {
  let t = ' ' + text + ' ';
  const pos = new Map();
  const add = (st, off) => { if (!pos.has(st) || off < pos.get(st)) pos.set(st, off); };
  const blank = (m) => ' '.repeat(m.length);
  t = t.replace(/\bWashington,? D\.?C\.?\b|\bD\.C\.\b/g, (m, off) => { add('DC', off); return blank(m); });
  t = t.replace(/\bWashington (?:state|State)\b|\bWashington's\b(?= [A-Z])|,\s*Wash\.(?!\w)/g, (m, off) => { add('WA', off); return blank(m); });
  const byLen = STATES.filter(s => s[0] !== 'DC').sort((a, b) => b[1].length - a[1].length);
  for (const [st, name, ap] of byLen) {
    if (st === 'WA') continue;
    // Not "Maine-et-Loire", not "Kansas City", not "Delaware County".
    t = t.replace(new RegExp('(?<![-\\w])' + esc(name) + '(?![-\\w])(?!\\s+(?:City|County|Parish|Street|Avenue|Ave\\.|Road|Blvd))', 'g'), (m, off) => { add(st, off); return blank(m); });
    if (ap) t = t.replace(new RegExp(',\\s*' + esc(ap) + '(?!\\w)', 'g'), (m, off) => { add(st, off); return blank(m); });
  }
  // Postal code right after "Town, " (e.g. "Aliquippa, PA"), or before what it describes
  // ("hacked CA water utility"). Codes that are also words (IN, OR, ME, OK, HI) only the first way.
  t.replace(/[A-Za-z][a-z]+,\s+([A-Z]{2})(?![A-Za-z])/g, (m, st, off) => { if (STATE_NAME[st]) add(st, off); return m; });
  t.replace(/(?<![\w.])([A-Z]{2})\s+(?:water|county|city|town|hospital|hospitals|school|schools|state|utility|utilities|officials?|agency|agencies)\b/g,
    (m, st, off) => { if (STATE_NAME[st] && !/^(?:IN|OR|ME|OK|HI|US)$/.test(st)) add(st, off); return m; });
  return new Map([...pos.entries()].sort((a, b) => a[1] - b[1]));
}

function countyIn(text, states) {
  const I = index();
  const re = /((?:[A-Z][A-Za-z'’.-]*\s+){1,4})(County|Parish|Borough|Census Area)\b/g;
  let m, best = null;
  while ((m = re.exec(text))) {
    const words = m[1].trim().split(/\s+/);
    for (let i = 0; i < words.length; i++) {
      const name = (words.slice(i).join(' ') + ' ' + m[2]).replace(/’/g, "'");
      const hits = I.countyByName.get(name.toLowerCase());
      if (!hits) continue;
      const inState = hits.filter(h => states.has(h.st));
      const pick = inState.length === 1 ? inState[0] : (!states.size && hits.length === 1 ? hits[0] : null);
      if (pick) { best = pick; break; }
    }
    if (best) break;
  }
  return best;
}

function placeIn(text, states) {
  const I = index();
  for (const st of states.keys()) {
    const list = I.placesByState[st];
    if (!list) continue;
    if (!I.stateRe[st]) {
      const names = [...new Set(list.map(p => p.name))].sort((a, b) => b.length - a.length);
      I.stateRe[st] = new RegExp('\\b(' + names.map(esc).join('|') + ')\\b', 'g');
    }
    const re = I.stateRe[st];
    re.lastIndex = 0;
    let m;
    const ap = (STATES.find(s => s[0] === st) || [])[2];
    while ((m = re.exec(text))) {
      const name = m[1];
      const after = text.slice(m.index + name.length, m.index + name.length + 24);
      const before = text.slice(Math.max(0, m.index - 12), m.index);
      // Strong: "Aliquippa, Pennsylvania" / "Aliquippa, Pa." / "City of Arkansas City".
      const strong = new RegExp('^,\\s*(?:' + esc(STATE_NAME[st]) + (ap ? '|' + esc(ap) : '') + '|' + st + ')(?![a-z])').test(after) ||
        /\b(?:City|Town|Village|Borough|Township) of\s*$/i.test(before);
      // Medium: "in Muleshoe" with Texas named elsewhere, and not an ordinary word. Not when a
      // capitalised word follows: "Perry Johnson" is a company, not Perry, N.Y.
      const medium = /\b(?:in|of|at|near|from)\s+$/i.test(before) && !COMMON.has(name.toLowerCase()) && name.length >= 5 &&
        !/^\s+[A-Z]/.test(after);
      if (strong || medium) {
        const hit = list.find(p => p.name === name);
        if (hit && name !== STATE_NAME[st]) return hit;
      }
    }
  }
  return null;
}

function worldCityIn(text) {
  for (const [name, cc, lat, lon] of WORLD_CITIES) {
    if (new RegExp('\\b' + esc(name) + '\\b').test(text)) return { name, cc, lat, lon };
  }
  return null;
}

// Countries and demonyms in the text, in reading order, split into places (where it happened)
// and actors (who did it). `origin` marks the actors the strict rules accept, with the words
// that say so.
function scanCountries(text) {
  const I = index();
  const orig = ' ' + text + ' ';      // context is read from the untouched text...
  let t = orig;                       // ...matches are blanked here, so "West Virginia" is not also "Virginia"
  const places = [], actors = [];
  const blank = (s) => ' '.repeat(s.length);
  const judge = (off, cc, word, pro, rest, before) => {
    const poss = rest.match(POSS_ACTOR);
    const actor = !!pro || !!poss || ACTOR_AFTER.test(rest) || ACTOR_BEFORE.test(before);
    if (!actor) return false;
    const a = rest.match(ORIGIN_AFTER) || poss, b = before.match(ORIGIN_BEFORE);
    const origin = !!pro || !!a || !!b;
    const why = (b ? b[0].trim() + ' ' : '') + (pro || '') + word + (a ? a[0] : '');
    actors.push({ off, cc, origin, why: why.replace(/\s+/g, ' ').trim().slice(0, 60) });
    return true;
  };
  for (const [name, cc] of I.countryNames) {
    if (name.length < 4 && !/^(?:UK|USA|UAE|U\.S\.|U\.K\.)$/.test(name)) continue;
    const re = new RegExp('(^|[^\\w-])' + esc(name) + '(?![\\w])', 'g');
    t = t.replace(re, (m, pre, off) => {
      const rest = orig.slice(off + m.length, off + m.length + 48);
      const before = orig.slice(Math.max(0, off - 30), off + pre.length);
      if (!judge(off, cc, m.slice(pre.length), '', rest, before)) places.push([off, cc]);
      return pre + blank(m.slice(pre.length));
    });
  }
  for (const [word, cc] of Object.entries(DEMONYM).sort((a, b) => b[0].length - a[0].length)) {
    const re = new RegExp('(^|[^\\w-])(pro-)?' + esc(word) + '(?![\\w])', 'gi');
    t = t.replace(re, (m, pre, pro, off) => {
      const rest = orig.slice(off + m.length, off + m.length + 48);
      const before = orig.slice(Math.max(0, off - 30), off + pre.length);
      const said = m.slice(pre.length + (pro ? pro.length : 0));
      const cased = /^[A-ZÉ]/.test(said) || /^fran[çc]ais/i.test(word);
      if (cased && !judge(off, cc, said, pro, rest, before)) places.push([off, cc]);
      return pre + blank(m.slice(pre.length));
    });
  }
  places.sort((a, b) => a[0] - b[0]);
  actors.sort((a, b) => a.off - b.off);
  return { places, actors };
}
// In reading order, so the first country named is the one used.
function countriesIn(text) { return scanCountries(text).places.map(x => x[1]); }

// The country the report says the attack came from, or null. Headline first, then the opening
// of the summary. A named state-linked group counts ("Volt Typhoon" = China).
function originOf(title, summary) {
  const I = index();
  for (const text of [title, String(summary || '').slice(0, 400)]) {
    if (!text) continue;
    const hits = [];
    for (const a of scanCountries(text).actors) if (a.origin) hits.push({ off: a.off, cc: a.cc, why: a.why });
    for (const [re, cc] of GROUPS) { const m = text.match(re); if (m) hits.push({ off: m.index, cc, why: m[0] }); }
    hits.sort((a, b) => a.off - b.off);
    const h = hits.find(x => I.country[x.cc]);
    if (h) { const c = I.country[h.cc]; return { cc: h.cc, name: c.name, lat: c.lat, lon: c.lon, why: h.why }; }
  }
  return null;
}

// The most exact place the text supports, or null.
// p213: a named target with a fixed seat (Pentagon, CIA, DWP...) beats "the US" or no place.
// One named in the headline also beats a country named elsewhere ("UK warns after US Air Force
// breach"); one only in the summary is used when the place is missing or the same country.
function locate(title, summary) {
  const base = locateText(title, summary);
  if (base && base.level !== 'country') return base;
  const inTitle = targetAnchor(title);
  if (inTitle) return inTitle;
  const inSummary = targetAnchor(String(summary || '').slice(0, 400));
  if (inSummary && (!base || base.cc === inSummary.cc)) return inSummary;
  return base;
}
function locateText(title, summary) {
  const I = index();
  const text = (title + ' . ' + (summary || '')).slice(0, 900);
  const states = statesIn(text);
  const county = countyIn(text, states);
  if (county) return { level: 'county', name: county.name, state: county.st, cc: 'US', lat: county.lat, lon: county.lon };
  const town = placeIn(text, states);
  if (town) return { level: 'city', name: town.name, state: town.st, cc: 'US', lat: town.lat, lon: town.lon };
  if (states.size) {
    // The first state the headline names wins; then the first in the summary.
    const first = [...statesIn(title).keys()][0] || [...states.keys()][0];
    const c = I.stateCenter[first];
    if (c) return { level: 'state', name: STATE_NAME[first], state: first, cc: 'US', lat: c[0], lon: c[1] };
  }
  const city = worldCityIn(text);
  if (city) return { level: 'city', name: city.name, state: '', cc: city.cc, lat: city.lat, lon: city.lon };
  const cs = countriesIn(title);
  const cc = cs[0] || countriesIn(text)[0];
  if (cc && I.country[cc]) {
    const c = I.country[cc];
    return { level: 'country', name: c.name, state: '', cc, lat: c.lat, lon: c.lon };
  }
  return null;
}

// ── dedupe across outlets ────────────────────────────────────
const STOP = new Set('the a an of in on at to for and or as by from with after over into amid says say said is are was were be has have new its it this that'.split(' '));
function shingle(title) {
  return new Set(title.toLowerCase().replace(/[^a-z0-9à-ÿ\s]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)));
}
function similar(a, b) {
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / Math.max(1, Math.min(a.size, b.size));
}

const MAX_AGE = { water: 400, default: 31 };   // days

function build(items, now) {
  const kept = [];
  for (const it of items) {
    const age = (now - it.published) / 86400e3;
    if (age < -1) continue;
    // The headline must be about an attack. A breach notice ("Hospital notifies patients")
    // counts when its first lines name the attack.
    const attackish = ATTACK.test(it.title) || stateOp(it.title) ||
      (ATTACK.test(it.summary.slice(0, 300)) && REPORTED.test(it.title));
    if (!attackish || notIncident(it.title)) continue;
    const sector = sectorOf(it.title, it.summary);
    if (age > (MAX_AGE[sector] || MAX_AGE.default)) continue;
    const place = locate(it.title, it.summary);
    let origin = originOf(it.title, it.summary);
    if (origin && place && origin.cc === place.cc) origin = null;     // no line from a country to itself
    // p213: what the story is about beyond its words, so outlets and languages can meet:
    // the target's seat and any named state group.
    const ents = new Set();
    if (place && place.via === 'target') ents.add('a:' + place.id);
    for (const g of groupsIn(it.title + ' ' + String(it.summary || '').slice(0, 300))) ents.add(g.key);
    kept.push({ ...it, sector, place, origin, ents, words: shingle(it.title) });
  }
  kept.sort((a, b) => a.published - b.published);
  const groups = [];
  const key = (p) => p ? [p.level, p.name, p.state, p.cc].join('|') : '';
  // One event, many headlines: same place, same sector, within 4 days, a few words in common
  // ("French blood bank hit…" / "Hackers set French blood bank to boiling point").
  // Unplaced headlines merge only when they are nearly the same words.
  // Two places that cannot both be true (other country, other state, another town at the same
  // level) never merge, however alike the words: "Ransomware hits Seminole County, Florida" and
  // "..., Georgia" are two incidents. A state and a town inside it can.
  const clash = (a, b) => !!(a && b && (a.cc !== b.cc || (a.state && b.state && a.state !== b.state) || (a.level === b.level && a.name !== b.name)));
  const same = (x, it) => {
    if (Math.abs(x.published - it.published) >= 4 * 86400e3) return false;
    if (clash(x.place, it.place)) return false;
    const s = similar(x.words, it.words);
    const sectorOk = x.sector === it.sector || x.sector === 'other' || it.sector === 'other';
    // Same target seat or same named group: a word or two in common is enough, in any language
    // ("CIA" / "la CIA"). Two shared entities need none.
    let shared = 0;
    for (const e of it.ents) if (x.ents.has(e)) shared++;
    if (shared >= 2) return true;
    if (shared && sectorOk && s >= 0.1) return true;
    if (x.place && it.place && key(x.place) === key(it.place) && sectorOk) return s >= 0.25;
    return s >= 0.6;
  };
  for (const it of kept) {
    const g = groups.find(x => same(x, it));
    if (g) {
      g.reports = (g.reports || 1) + 1;
      g.latest = Math.max(g.latest || g.published, it.published);
      for (const w of it.words) g.words.add(w);
      for (const e of it.ents) g.ents.add(e);
      if (it.official) g.official = true;
      if (!g.sources.some(s => s.name === it.source)) g.sources.push({ name: it.source, link: it.link });
      if (!g.place && it.place) g.place = it.place;
      else if (g.place && it.place && RANK[it.place.level] < RANK[g.place.level]) g.place = it.place;
      if (g.sector === 'other' && it.sector !== 'other') g.sector = it.sector;
      if (!g.origin && it.origin && !(g.place && g.place.cc === it.origin.cc)) g.origin = it.origin;
      continue;
    }
    groups.push({ ...it, words: new Set(it.words), ents: new Set(it.ents), official: !!it.official, reports: 1, sources: [{ name: it.source, link: it.link }] });
  }
  return groups
    .sort((a, b) => b.published - a.published)
    .slice(0, 400)
    .map((g, i) => ({
      id: 'c' + i + '-' + g.published.toString(36),
      title: g.title, link: g.link, source: g.source, sources: g.sources.slice(0, 8), reports: g.reports,
      published: new Date(g.published).toISOString(), latest: new Date(g.latest || g.published).toISOString(),
      sector: g.sector, lang: g.lang, place: g.place,
      // p213: how far to trust it. official = a government CERT or agency said it;
      // multi = two or more outlets; single = one outlet so far, unconfirmed.
      confidence: g.official ? 'official' : (g.sources.length >= 2 ? 'multi' : 'single'),
      origin: g.origin && !(g.place && g.place.cc === g.origin.cc) ? g.origin : null
    }));
}
const RANK = { county: 0, city: 1, state: 2, country: 3 };

// CISA advisories: national, so listed, not mapped.
function advisories(xml, max = 8) {
  return parseFeed(xml, { id: 'cisa', name: 'CISA', google: true })
    .sort((a, b) => b.published - a.published).slice(0, max)
    .map(a => ({ title: a.title, link: a.link, published: new Date(a.published).toISOString() }));
}

// ── p250: curated seed incidents ─────────────────────────────
// Waves our crawlers can genericize (or pin vaguely at country level) start here.
// Seeds run the SAME pipeline as crawled items — attackish → sectorOf → locate →
// dedupe → confidence — so they blend with organic coverage, never override it.
// Facts limited to what officials said on record (DOL OIG via AP / SecurityWeek /
// CBS, 2026-12-10): AI-assisted attacks hit unemployment systems in at least 17
// states over six days; nine took claim portals offline; spikes in claims filed
// for deceased people; unusually many claimant email/banking-detail changes.
// No actor is named publicly, so originOf finds nothing → no arcs (honesty rule).
const SEED_UIWAVE_STATES = [
  ['KS', 'Kansas'], ['MD', 'Maryland'], ['MO', 'Missouri'], ['NJ', 'New Jersey'],
  ['PA', 'Pennsylvania'], ['SC', 'South Carolina'], ['SD', 'South Dakota'],
  ['TX', 'Texas'], ['WI', 'Wisconsin']
];
function curatedSeeds(now = Date.now()) {
  const P = Date.parse('2026-12-10T14:55:00Z');
  if (!(now - P >= -86400e3) || now - P > 45 * 86400e3) return [];   // seeded news retires after 45 days
  const ap = 'https://apnews.com/article/unemployment-systems-offline-cyberattacks-ai-states-b545275efc95e5df6670ea1ea192e53c';
  const sw = 'https://www.securityweek.com/ai-attacks-hit-at-least-17-states-unemployment-systems-and-7-take-portals-offline-ap-source-says/';
  const items = [];
  for (const [, name] of SEED_UIWAVE_STATES) {
    const title = 'Cyberattacks hit ' + name + "'s unemployment insurance portal; state Department of Labor takes site offline";
    const summary = 'AI-assisted cyberattacks struck unemployment systems in at least 17 states over six days, a Labor Department official said. Officials cite spikes in claims filed for deceased people and unusually many changes to claimant email and banking details; '
      + name + ' was among the states that pulled its claim portal offline.';
    for (const [src, link] of [['Associated Press', ap], ['SecurityWeek', sw]]) {
      items.push({ title, link, summary, published: P, source: src, lang: 'en', official: false });
    }
  }
  return items;
}

module.exports = { decode, plain, parseFeed, isIncident, notIncident, stateOp, groupsIn, targetAnchor, sectorOf, statesIn, countyIn, placeIn, countriesIn, scanCountries, originOf, locate, build, advisories, STATE_NAME, curatedSeeds };
