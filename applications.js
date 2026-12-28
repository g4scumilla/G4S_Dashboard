/**
 * Officer Applications Module (applications.js)
 * Handles:
 * - Regular Resign, Advance Resign (2 months notice), Missing Guard Resign, RankDown Application,
 *   and Rejoin Application - Missing Guard:
 *   Formal Bangla Applications rendered on an A4 sheet with Clock No auto-fill,
 *   live A4 preview, single-page A4 Print, and A4 PDF download.
 */

const APP_REG_DRAFT_KEY = 'g4s_app_regular_resign_draft_v1';
const APP_ADV_DRAFT_KEY = 'g4s_app_advance_resign_draft_v1';
const APP_MISSING_DRAFT_KEY = 'g4s_app_missing_guard_resign_draft_v1';
const APP_RANKDOWN_DRAFT_KEY = 'g4s_app_rankdown_draft_v1';
const APP_REJOIN_DRAFT_KEY = 'g4s_app_rejoin_missing_guard_draft_v1';
const APP_REG_MAX_SUGGESTIONS = 8;

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const BN_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর'
];

const BN_RANK_MAP = {
  'security guard': 'সিকিউরিটি গার্ড',
  guard: 'সিকিউরিটি গার্ড',
  sg: 'সিকিউরিটি গার্ড',
  'senior security guard': 'সিনিয়র সিকিউরিটি গার্ড',
  'sr. security guard': 'সিনিয়র সিকিউরিটি গার্ড',
  supervisor: 'সুপারভাইজার',
  inspector: 'ইন্সপেক্টর',
  'lady security guard': 'লেডি সিকিউরিটি গার্ড',
  'lady guard': 'লেডি সিকিউরিটি গার্ড',
  lsg: 'লেডি সিকিউরিটি গার্ড',
  aao: 'এ এ ও',
  'a.a.o': 'এ এ ও',
  dao: 'ডি এ ও',
  'd.a.o': 'ডি এ ও'
};

const APP_RANK_OPTIONS = [
  { bn: 'সিকিউরিটি গার্ড', en: 'Security Guard', keys: ['sg', 'guard', 'security guard', 'সিকিউরিটি গার্ড'], tier: 1 },
  { bn: 'সিনিয়র সিকিউরিটি গার্ড', en: 'Sr. Security Guard', keys: ['ssg', 'sr', 'senior', 'senior security guard', 'সিনিয়র সিকিউরিটি গার্ড'], tier: 2 },
  { bn: 'লেডি সিকিউরিটি গার্ড', en: 'Lady Guard', keys: ['lsg', 'lady', 'lady guard', 'lady security guard', 'লেডি সিকিউরিটি গার্ড'], tier: 1 },
  { bn: 'সুপারভাইজার', en: 'Supervisor', keys: ['sup', 'supervisor', 'সুপারভাইজার'], tier: 3 },
  { bn: 'ইন্সপেক্টর', en: 'Inspector', keys: ['insp', 'inspector', 'ইন্সপেক্টর'], tier: 4 },
  { bn: 'এ এ ও', en: 'AAO', keys: ['aao', 'a.a.o', 'এ এ ও'], tier: 5 },
  { bn: 'ডি এ ও', en: 'DAO', keys: ['dao', 'd.a.o', 'ডি এ ও'], tier: 6 }
];

const BN_SINGLE_LETTER_MAP = {
  a: 'এ',
  b: 'বি',
  c: 'সি',
  d: 'ডি',
  e: 'ই',
  f: 'এফ',
  g: 'জি',
  h: 'এইচ',
  i: 'আই',
  j: 'জে',
  k: 'কে',
  l: 'এল',
  m: 'এম',
  n: 'এন',
  o: 'ও',
  p: 'পি',
  q: 'কিউ',
  r: 'আর',
  s: 'এস',
  t: 'টি',
  u: 'ইউ',
  v: 'ভি',
  w: 'ডব্লিউ',
  x: 'এক্স',
  y: 'ওয়াই',
  z: 'জেড'
};

const BN_NAME_DICT = {
  md: 'মোঃ',
  mohd: 'মোঃ',
  mohammad: 'মোহাম্মদ',
  mohammed: 'মোহাম্মদ',
  muhammad: 'মুহাম্মদ',
  muhammed: 'মুহাম্মদ',
  mst: 'মোছাঃ',
  most: 'মোছাঃ',
  musammat: 'মোসাম্মৎ',
  sk: 'শেখ',
  sheikh: 'শেখ',
  shaikh: 'শেখ',
  shek: 'শেখ',
  shri: 'শ্রী',
  sri: 'শ্রী',
  shree: 'শ্রী',
  sree: 'শ্রী',
  mir: 'মীর',
  syed: 'সৈয়দ',
  kazi: 'কাজী',
  qazi: 'কাজী',
  gazi: 'গাজী',
  gazy: 'গাজী',
  haji: 'হাজী',
  hazi: 'হাজী',
  dr: 'ডাঃ',
  abdul: 'আব্দুল',
  abdur: 'আব্দুর',
  abdus: 'আব্দুস',
  abdu: 'আব্দু',
  abdullah: 'আবদুল্লাহ',
  abbas: 'আব্বাস',
  abed: 'আবেদ',
  abedin: 'আবেদীন',
  abid: 'আবিদ',
  abir: 'আবীর',
  abu: 'আবু',
  abul: 'আবুল',
  adel: 'আদেল',
  adil: 'আদিল',
  adnan: 'আদনান',
  afjal: 'আফজাল',
  afzal: 'আফজাল',
  afsar: 'আফসার',
  ahad: 'আহাদ',
  ahmad: 'আহমদ',
  ahamed: 'আহমেদ',
  ahammed: 'আহমেদ',
  ahmed: 'আহমেদ',
  ahsan: 'আহসান',
  ajgar: 'আজগর',
  ajit: 'অজিত',
  ajmal: 'আজমল',
  akanda: 'আকন্দ',
  akbar: 'আকবর',
  akbor: 'আকবর',
  akhtar: 'আখতার',
  akhter: 'আক্তার',
  akond: 'আকন্দ',
  akonda: 'আকন্দ',
  akram: 'আকরাম',
  aktar: 'আক্তার',
  akter: 'আক্তার',
  akther: 'আক্তার',
  al: 'আল',
  alam: 'আলম',
  alamgir: 'আলমগীর',
  ali: 'আলী',
  alif: 'আলিফ',
  alim: 'আলিম',
  alom: 'আলম',
  alomgir: 'আলমগীর',
  altab: 'আলতাব',
  altaf: 'আলতাফ',
  amal: 'অমল',
  aman: 'আমান',
  amanullah: 'আমানুল্লাহ',
  amin: 'আমিন',
  aminul: 'আমিনুল',
  amir: 'আমির',
  amirul: 'আমিরুল',
  amjad: 'আমজাদ',
  amzad: 'আমজাদ',
  ananda: 'আনন্দ',
  anirban: 'অনির্বাণ',
  anis: 'আনিস',
  anisur: 'আনিসুর',
  anjuman: 'আঞ্জুমান',
  anowar: 'আনোয়ার',
  anwar: 'আনোয়ার',
  apu: 'অপু',
  arafat: 'আরাফাত',
  aref: 'আরেফ',
  arefin: 'আরেফিন',
  arif: 'আরিফ',
  ariful: 'আরিফুল',
  arman: 'আরমান',
  ashik: 'আশিক',
  ashiq: 'আশিক',
  ashiqur: 'আশিকুর',
  ashis: 'আশিষ',
  ashish: 'আশিষ',
  ashraf: 'আশরাফ',
  ashraful: 'আশরাফুল',
  asif: 'আসিফ',
  aslam: 'আসলাম',
  asraful: 'আশরাফুল',
  ataur: 'আতাউর',
  atiqu: 'আতিক',
  atique: 'আতিক',
  atiq: 'আতিক',
  atiqul: 'আতিকুল',
  atiqur: 'আতিকুর',
  aulad: 'আওলাদ',
  awal: 'আওয়াল',
  ayub: 'আইয়ুব',
  azad: 'আজাদ',
  azam: 'আজম',
  azhar: 'আজহার',
  azharul: 'আজহারুল',
  azim: 'আজিম',
  aziz: 'আজিজ',
  azizul: 'আজিজুল',
  azizur: 'আজিজুর',
  babul: 'বাবুল',
  bachchu: 'বাচ্চু',
  badal: 'বাদল',
  badol: 'বাদল',
  badsha: 'বাদশা',
  bahar: 'বাহার',
  bakul: 'বকুল',
  banerjee: 'ব্যানার্জী',
  bappi: 'বাপ্পি',
  barik: 'বারিক',
  barkat: 'বরকত',
  barman: 'বর্মণ',
  barua: 'বড়ুয়া',
  baset: 'বাসেত',
  bashar: 'বাশার',
  bashir: 'বশির',
  basir: 'বশির',
  baten: 'বাতেন',
  bazlu: 'বজলু',
  bazlur: 'বজলুর',
  begum: 'বেগম',
  belal: 'বেলাল',
  belayet: 'বেলায়েত',
  bepari: 'বেপারী',
  bepary: 'বেপারী',
  bhabesh: 'ভবেশ',
  bhajan: 'ভজন',
  bhattacharjee: 'ভট্টাচার্য',
  bhuiyan: 'ভূঁইয়া',
  bhuyan: 'ভূঁইয়া',
  bilal: 'বিলাল',
  billal: 'বিল্লাল',
  bimal: 'বিমল',
  biplab: 'বিপ্লব',
  biplob: 'বিপ্লব',
  bipul: 'বিপুল',
  bishnu: 'বিষ্ণু',
  bishwajit: 'বিশ্বজিৎ',
  biswajit: 'বিশ্বজিৎ',
  biswas: 'বিশ্বাস',
  borhan: 'বোরহান',
  bulbul: 'বুলবুল',
  burhan: 'বুরহান',
  chakraborty: 'চক্রবর্তী',
  chandan: 'চন্দন',
  chandra: 'চন্দ্র',
  chatterjee: 'চ্যাটার্জী',
  choton: 'ছোটন',
  chowdhury: 'চৌধুরী',
  chowdury: 'চৌধুরী',
  chunu: 'চুনু',
  dabir: 'দবির',
  dalim: 'ডালিম',
  danesh: 'দানেছ',
  das: 'দাস',
  debashis: 'দেবাশীষ',
  debashish: 'দেবাশীষ',
  debnath: 'দেবনাথ',
  delowar: 'দেলোয়ার',
  delwar: 'দেলোয়ার',
  dey: 'দে',
  didar: 'দিদার',
  didarul: 'দিদারুল',
  dipak: 'দীপক',
  dipankar: 'দীপঙ্কর',
  dipok: 'দীপক',
  dipu: 'দীপু',
  dulal: 'দুলাল',
  dulu: 'দুলু',
  ebrahim: 'ইব্রাহিম',
  ekram: 'একরাম',
  ekramul: 'একরামুল',
  elias: 'ইলিয়াস',
  eliyas: 'ইলিয়াস',
  emdad: 'এমদাদ',
  emdadul: 'এমদাদুল',
  emran: 'এমরান',
  enam: 'এনাম',
  enamul: 'এনামুল',
  erfan: 'এরফান',
  ershad: 'এরশাদ',
  eshak: 'ইসহাক',
  esrail: 'ইসরাইল',
  eyasin: 'ইয়াসিন',
  fahim: 'ফাহিম',
  faisal: 'ফয়সাল',
  fakhrul: 'ফখরুল',
  fakir: 'ফকির',
  farhad: 'ফরহাদ',
  farid: 'ফরিদ',
  faridul: 'ফরিদুল',
  faruk: 'ফারুক',
  faruque: 'ফারুক',
  fatema: 'ফাতেমা',
  fazal: 'ফজল',
  fazle: 'ফজলে',
  fazlu: 'ফজলু',
  fazlul: 'ফজলুল',
  fazlur: 'ফজলুর',
  ferdaus: 'ফেরদৌস',
  ferdous: 'ফেরদৌস',
  firoj: 'ফিরোজ',
  firoz: 'ফিরোজ',
  forhad: 'ফরহাদ',
  forid: 'ফরিদ',
  foysal: 'ফয়সাল',
  fozlor: 'ফজলুর',
  fozlur: 'ফজলুর',
  ful: 'ফুল',
  gaffar: 'গাফফার',
  gafur: 'গফুর',
  ganesh: 'গণেশ',
  ghosh: 'ঘোষ',
  ghulam: 'গোলাম',
  gias: 'গিয়াস',
  giasuddin: 'গিয়াসউদ্দিন',
  giyas: 'গিয়াস',
  gobinda: 'গোবিন্দ',
  golam: 'গোলাম',
  gopal: 'গোপাল',
  gouranga: 'গৌরাঙ্গ',
  habib: 'হাবিব',
  habibur: 'হাবিবুর',
  hadi: 'হাদী',
  hafez: 'হাফেজ',
  hafiz: 'হাফিজ',
  hafizur: 'হাফিজুর',
  haider: 'হায়দার',
  hakim: 'হাকিম',
  halim: 'হালিম',
  hamid: 'হামিদ',
  hamidul: 'হামিদুল',
  hamidur: 'হামিদুর',
  hanif: 'হানিফ',
  hannan: 'হান্নান',
  haque: 'হক',
  haradhan: 'হারাধন',
  harez: 'হারেজ',
  haris: 'হারিস',
  harun: 'হারুন',
  harunur: 'হারুনুর',
  hasan: 'হাসান',
  hasanul: 'হাসানুল',
  hashem: 'হাশেম',
  hasib: 'হাসিব',
  hasibul: 'হাসিবুল',
  hasina: 'হাসিনা',
  hasmat: 'হাসমত',
  hassan: 'হাসান',
  hayat: 'হায়াত',
  hazrat: 'হজরত',
  helal: 'হেলাল',
  hemanta: 'হেমন্ত',
  hira: 'হীরা',
  hoque: 'হক',
  hossain: 'হোসেন',
  hossein: 'হোসেন',
  hossen: 'হোসেন',
  howlader: 'হাওলাদার',
  humayun: 'হুমায়ুন',
  hussain: 'হোসেন',
  ibrahim: 'ইব্রাহিম',
  idris: 'ইদ্রিস',
  idrish: 'ইদ্রিস',
  ikbal: 'ইকবাল',
  ikram: 'ইকরাম',
  ilias: 'ইলিয়াস',
  ilious: 'ইলিয়াস',
  imam: 'ইমাম',
  imdadul: 'ইমদাদুল',
  imran: 'ইমরান',
  imtiaj: 'ইমতিয়াজ',
  imtiaz: 'ইমতিয়াজ',
  injamul: 'ইনজামুল',
  iqbal: 'ইকবাল',
  irfan: 'ইরফান',
  ishak: 'ইসহাক',
  ishaq: 'ইসহাক',
  islam: 'ইসলাম',
  ismail: 'ইসমাইল',
  israfil: 'ইসরাফিল',
  israil: 'ইসরাইল',
  jabbar: 'জব্বার',
  jafar: 'জাফর',
  jafor: 'জাফর',
  jagadish: 'জগদীশ',
  jahangir: 'জাহাঙ্গীর',
  jahid: 'জাহিদ',
  jahidul: 'জাহিদুল',
  jahir: 'জহির',
  jahirul: 'জহিরুল',
  jalal: 'জালাল',
  jalil: 'জলিল',
  jamal: 'জামাল',
  jamil: 'জামিল',
  jashim: 'জসিম',
  jasim: 'জসিম',
  jawad: 'জাওয়াদ',
  jewel: 'জুয়েল',
  jibon: 'জীবন',
  jillur: 'জিল্লুর',
  johir: 'জহির',
  johirul: 'জহিরুল',
  joynal: 'জয়নাল',
  jubayer: 'জুবায়ের',
  juel: 'জুয়েল',
  julfikar: 'জুলফিকার',
  junayed: 'জুনায়েদ',
  kabir: 'কবির',
  kader: 'কাদের',
  kafil: 'কফিল',
  kaiser: 'কায়সার',
  kalam: 'কালাম',
  kalim: 'কলিম',
  kalipada: 'কালিপদ',
  kallol: 'কল্লোল',
  kamal: 'কামাল',
  kamrul: 'কামরুল',
  kamruzzaman: 'কামরুজ্জামান',
  kanai: 'কানাই',
  karim: 'করিম',
  kartik: 'কার্তিক',
  kashem: 'কাশেম',
  kawsar: 'কাওসার',
  kawser: 'কাওসার',
  kayum: 'কাইয়ুম',
  khairul: 'খাইরুল',
  khaled: 'খালেদ',
  khalek: 'খালেক',
  khaleque: 'খালেক',
  khalid: 'খালিদ',
  khalil: 'খলিল',
  khalilur: 'খলিলুর',
  khan: 'খান',
  khandaker: 'খন্দকার',
  khandokar: 'খন্দকার',
  khatun: 'খাতুন',
  khayer: 'খায়ের',
  khokon: 'খোকন',
  khorshed: 'খোরশেদ',
  kibria: 'কিবরিয়া',
  kobir: 'কবির',
  koddus: 'কুদ্দুস',
  komol: 'কমল',
  korban: 'কোরবান',
  krishna: 'কৃষ্ণ',
  kuddus: 'কুদ্দুস',
  kumar: 'কুমার',
  lablu: 'লাবলু',
  latif: 'লতিফ',
  limon: 'লিমন',
  lipon: 'লিপন',
  liton: 'লিটন',
  lokman: 'লোকমান',
  lutfar: 'লুৎফর',
  lutfor: 'লুৎফর',
  lutfur: 'লুৎফর',
  madhu: 'মধু',
  mahabub: 'মাহবুব',
  mahabubur: 'মাহবুবুর',
  mahbub: 'মাহবুব',
  mahbubur: 'মাহবুবুর',
  mahfuz: 'মাহফুজ',
  mahfuzur: 'মাহফুজুর',
  mahmodul: 'মাহমুদুল',
  mahmud: 'মাহমুদ',
  mahmudul: 'মাহমুদুল',
  mainuddin: 'মাইনুদ্দিন',
  majed: 'মাজেদ',
  majedur: 'মাজেদুর',
  majharul: 'মাজহারুল',
  majibar: 'মজিবর',
  majibur: 'মজিবুর',
  majumder: 'মজুমদার',
  maksud: 'মাকসুদ',
  malek: 'মালেক',
  mamun: 'মামুন',
  mandal: 'মন্ডল',
  manik: 'মানিক',
  manjur: 'মঞ্জুর',
  manjurul: 'মঞ্জুরুল',
  mannan: 'মান্নান',
  manowar: 'মনোয়ার',
  mansur: 'মনসুর',
  maruf: 'মারুফ',
  masud: 'মাসুদ',
  masudul: 'মাসুদুল',
  masum: 'মাসুম',
  matiar: 'মতিয়ার',
  matin: 'মতিন',
  matiur: 'মতিউর',
  mazharul: 'মাজহারুল',
  mazumder: 'মজুমদার',
  mehedi: 'মেহেদী',
  meher: 'মেহের',
  mesbah: 'মেসবাহ',
  mia: 'মিয়া',
  miah: 'মিয়া',
  milan: 'মিলন',
  milon: 'মিলন',
  minhaz: 'মিনহাজ',
  mintu: 'মিন্টু',
  miraj: 'মিরাজ',
  mirdha: 'মৃধা',
  mizan: 'মিজান',
  mizanur: 'মিজানুর',
  moazzem: 'মোয়াজ্জেম',
  mofiz: 'মফিজ',
  mofizul: 'মফিজুল',
  mofizur: 'মফিজুর',
  mohiuddin: 'মহিউদ্দিন',
  mohsin: 'মহসিন',
  moin: 'মঈন',
  moinul: 'মঈনুল',
  mojib: 'মজিব',
  mojibur: 'মজিবুর',
  mojumder: 'মজুমদার',
  mokbul: 'মকবুল',
  mokhlesur: 'মোখলেছুর',
  moktar: 'মোক্তার',
  mokter: 'মোক্তার',
  molla: 'মোল্লা',
  mollah: 'মোল্লা',
  momin: 'মমিন',
  mominul: 'মমিনুল',
  mondal: 'মন্ডল',
  monir: 'মনির',
  monirul: 'মনিরুল',
  moniruzzaman: 'মনিরুজ্জামান',
  monjur: 'মঞ্জুর',
  monjurul: 'মঞ্জুরুল',
  monowar: 'মনোয়ার',
  monsur: 'মনসুর',
  monu: 'মনু',
  morshed: 'মোরশেদ',
  mosharaf: 'মোশারফ',
  mosharof: 'মোশারফ',
  mosharraf: 'মোশাররফ',
  moslem: 'মোসলেম',
  mostafa: 'মোস্তফা',
  mostafiz: 'মোস্তাফিজ',
  mostafizur: 'মোস্তাফিজুর',
  motaleb: 'মোতালেব',
  motiar: 'মতিয়ার',
  motiur: 'মতিউর',
  mozammel: 'মোজাম্মেল',
  mridha: 'মৃধা',
  mujib: 'মুজিব',
  mujibur: 'মুজিবুর',
  mukherjee: 'মুখার্জী',
  muktar: 'মুক্তার',
  mukul: 'মুকুল',
  munshi: 'মুন্সী',
  munsi: 'মুন্সী',
  murad: 'মুরাদ',
  murshed: 'মুরশেদ',
  musa: 'মুসা',
  muslem: 'মুসলেম',
  muslim: 'মুসলিম',
  mustafa: 'মুস্তাফা',
  mustafizur: 'মুস্তাফিজুর',
  nabab: 'নবাব',
  nahid: 'নাহিদ',
  naim: 'নাইম',
  najmul: 'নাজমুল',
  najrul: 'নজরুল',
  nannu: 'নান্নু',
  narayan: 'নারায়ণ',
  nasir: 'নাসির',
  nasiruddin: 'নাসিরউদ্দিন',
  nasrin: 'নাসরিন',
  nath: 'নাথ',
  nawab: 'নওয়াব',
  nayeem: 'নাঈম',
  nayem: 'নায়েম',
  nayon: 'নয়ন',
  nazim: 'নাজিম',
  nazmul: 'নাজমুল',
  nazrul: 'নজরুল',
  nejam: 'নিজাম',
  neyamat: 'নেয়ামত',
  nitai: 'নিতাই',
  nizam: 'নিজাম',
  nobab: 'নবাব',
  noor: 'নূর',
  noorul: 'নূরুল',
  noyon: 'নয়ন',
  nur: 'নূর',
  nurul: 'নূরুল',
  nuruzzaman: 'নুরুজ্জামান',
  obaidul: 'ওবায়দুল',
  obaydul: 'ওবায়দুল',
  ohab: 'ওহাব',
  ohid: 'ওহিদ',
  ohidul: 'অহিদুল',
  omar: 'ওমর',
  omor: 'ওমর',
  osman: 'ওসমান',
  palash: 'পলাশ',
  pankaj: 'পঙ্কজ',
  partha: 'পার্থ',
  parveen: 'পারভীন',
  parvej: 'পারভেজ',
  parvez: 'পারভেজ',
  parvin: 'পারভীন',
  patowary: 'পাটোয়ারী',
  patwary: 'পাটোয়ারী',
  paul: 'পাল',
  pavel: 'পাভেল',
  piyas: 'পিয়াস',
  polash: 'পলাশ',
  pradip: 'প্রদীপ',
  pranab: 'প্রণব',
  prashanta: 'প্রশান্ত',
  prodeep: 'প্রদীপ',
  prodhan: 'প্রধান',
  prodip: 'প্রদীপ',
  qamar: 'কামর',
  quddus: 'কুদ্দুস',
  rabbi: 'রাব্বি',
  rabi: 'রবি',
  rabiul: 'রবিউল',
  rafiq: 'রফিক',
  rafique: 'রফিক',
  rafiqul: 'রফিকুল',
  rahaman: 'রহমান',
  rahan: 'রায়হান',
  rahim: 'রহিম',
  rahman: 'রহমান',
  raihan: 'রায়হান',
  raisul: 'রাইসুল',
  rajab: 'রজব',
  rajib: 'রাজীব',
  rajjak: 'রাজ্জাক',
  raju: 'রাজু',
  rakib: 'রাকিব',
  rakibul: 'রাকিবুল',
  ramjan: 'রমজান',
  rana: 'রানা',
  ranjit: 'রঞ্জিত',
  rasel: 'রাসেল',
  rashed: 'রাশেদ',
  rashedul: 'রাশেদুল',
  rashid: 'রশিদ',
  rashidul: 'রশিদুল',
  ratan: 'রতন',
  raton: 'রতন',
  ray: 'রায়',
  rayhan: 'রায়হান',
  razzak: 'রাজ্জাক',
  razzaq: 'রাজ্জাক',
  rehan: 'রেহান',
  reza: 'রেজা',
  rezaul: 'রেজাউল',
  riaz: 'রিয়াজ',
  riazuddin: 'রিয়াজউদ্দিন',
  ripon: 'রিপন',
  riyad: 'রিয়াদ',
  rob: 'রব',
  robel: 'রুবেল',
  robi: 'রবি',
  robiul: 'রবিউল',
  rofiq: 'রফিক',
  rofiqul: 'রফিকুল',
  rohim: 'রহিম',
  rohman: 'রহমান',
  rois: 'রইস',
  rokib: 'রকিব',
  rokibul: 'রকিবুল',
  romjan: 'রমজান',
  roni: 'রনি',
  rony: 'রনি',
  roy: 'রায়',
  rubel: 'রুবেল',
  ruhul: 'রুহুল',
  rupom: 'রূপম',
  rustam: 'রুস্তম',
  saad: 'সাদ',
  sabbir: 'সাব্বির',
  sabuj: 'সবুজ',
  sadek: 'সাদেক',
  sadeq: 'সাদেক',
  sadik: 'সাদিক',
  sadiq: 'সাদিক',
  sagar: 'সাগর',
  sagor: 'সাগর',
  saha: 'সাহা',
  sahab: 'সাহাব',
  sahabuddin: 'শাহাবুদ্দিন',
  sahadat: 'শাহাদাত',
  sahid: 'শহীদ',
  sahidul: 'শহীদুল',
  sahin: 'শাহীন',
  saif: 'সাইফ',
  saifuddin: 'সাইফুদ্দিন',
  saiful: 'সাইফুল',
  sajib: 'সজীব',
  sajid: 'সাজিদ',
  sajjad: 'সাজ্জাদ',
  sakib: 'সাকিব',
  sakil: 'শাকিল',
  sakhawat: 'সাখাওয়াত',
  salah: 'সালাহ',
  salahuddin: 'সালাহউদ্দিন',
  salam: 'সালাম',
  saleh: 'সালেহ',
  salim: 'সেলিম',
  samad: 'সামাদ',
  samim: 'শামীম',
  samir: 'সমীর',
  samsul: 'শামসুল',
  sanjit: 'সঞ্জিত',
  sanowar: 'সানোয়ার',
  santu: 'সন্টু',
  sarkar: 'সরকার',
  sarker: 'সরকার',
  sarowar: 'সারোয়ার',
  sarwar: 'সারোয়ার',
  selim: 'সেলিম',
  sen: 'সেন',
  shabuddin: 'শাহাবুদ্দিন',
  shafiq: 'শফিক',
  shafique: 'শফিক',
  shafiqul: 'শফিকুল',
  shah: 'শাহ',
  shaha: 'সাহা',
  shahabuddin: 'শাহাবুদ্দিন',
  shahadat: 'শাহাদাত',
  shahalam: 'শাহ আলম',
  shahan: 'শাহান',
  shaheen: 'শাহীন',
  shahid: 'শহীদ',
  shahidul: 'শহীদুল',
  shahidullah: 'শহীদুল্লাহ',
  shahin: 'শাহীন',
  shahinur: 'শাহিনুর',
  shahjahan: 'শাহজাহান',
  shahjalal: 'শাহজালাল',
  shahriar: 'শাহরিয়ার',
  shajahan: 'শাজাহান',
  shakhawat: 'শাখাওয়াত',
  shakil: 'শাকিল',
  shamim: 'শামীম',
  shamsu: 'শামসু',
  shamsuddin: 'শামসুদ্দিন',
  shamsul: 'শামসুল',
  shankar: 'শংকর',
  shanto: 'শান্ত',
  sharif: 'শরিফ',
  shariful: 'শরিফুল',
  sharma: 'শর্মা',
  shibli: 'শিবলী',
  shibly: 'শিবলী',
  shikder: 'শিকদার',
  shil: 'শীল',
  shimul: 'শিমুল',
  shohag: 'সোহাগ',
  shohel: 'সোহেল',
  shohid: 'শহীদ',
  shohidul: 'শহীদুল',
  shorif: 'শরিফ',
  shoriful: 'শরিফুল',
  shuvo: 'শুভ',
  siddik: 'সিদ্দিক',
  siddiq: 'সিদ্দিক',
  siddique: 'সিদ্দিক',
  siddiqur: 'সিদ্দিকুর',
  sikdar: 'সিকদার',
  sikder: 'সিকদার',
  siraj: 'সিরাজ',
  sirajul: 'সিরাজুল',
  sofik: 'শফিক',
  sofiqul: 'শফিকুল',
  sohag: 'সোহাগ',
  sohel: 'সোহেল',
  sohid: 'শহীদ',
  sohidul: 'শহীদুল',
  solaiman: 'সোলাইমান',
  subhash: 'সুভাষ',
  subrata: 'সুব্রত',
  sudip: 'সুদীপ',
  sufian: 'সুফিয়ান',
  sujan: 'সুজন',
  sujon: 'সুজন',
  sukumar: 'সুকুমার',
  sultan: 'সুলতান',
  sultana: 'সুলতানা',
  suman: 'সুমন',
  sumon: 'সুমন',
  sunil: 'সুনীল',
  supriyo: 'সুপ্রিয়',
  swapan: 'স্বপন',
  tahir: 'তাহের',
  tajul: 'তাজুল',
  taleb: 'তালেব',
  talukdar: 'তালুকদার',
  talukder: 'তালুকদার',
  tanvir: 'তানভীর',
  tapan: 'তপন',
  tapon: 'তপন',
  taposh: 'তাপস',
  tarafdar: 'তরফদার',
  tarafder: 'তরফদার',
  tarek: 'তারেক',
  tareq: 'তারেক',
  tarik: 'তারিক',
  tarikul: 'তারিকুল',
  tariq: 'তারিক',
  tarique: 'তারিক',
  tariqul: 'তারিকুল',
  taslim: 'তাসলিম',
  tauhid: 'তৌহিদ',
  tipu: 'টিপু',
  tofazzal: 'তোফাজ্জল',
  tohid: 'তৌহিদ',
  torikul: 'তরিকুল',
  tota: 'তোতা',
  towhid: 'তৌহিদ',
  tuhin: 'তুহিন',
  tutul: 'টুটুল',
  ubaid: 'উবায়েদ',
  uddin: 'উদ্দিন',
  ujjal: 'উজ্জ্বল',
  ullah: 'উল্লাহ',
  usman: 'উসমান',
  uttam: 'উত্তম',
  wahid: 'ওয়াহিদ',
  wahidul: 'ওয়াহিদুল',
  wajed: 'ওয়াজেদ',
  wali: 'অলি',
  waliullah: 'অলিউল্লাহ',
  wasim: 'ওয়াসিম',
  yakub: 'ইয়াকুব',
  yasin: 'ইয়াসিন',
  yeasin: 'ইয়াসিন',
  younus: 'ইউনুস',
  yunus: 'ইউনুস',
  yusuf: 'ইউসুফ',
  zahid: 'জাহিদ',
  zahidul: 'জাহিদুল',
  zahir: 'জহির',
  zahirul: 'জহিরুল',
  zahurul: 'জহুরুল',
  zainal: 'জয়নাল',
  zakaria: 'জাকারিয়া',
  zakir: 'জাকির',
  zamal: 'জামাল',
  zaman: 'জামান',
  zia: 'জিয়া',
  ziaul: 'জিয়াউল',
  ziaur: 'জিয়াউর',
  zillur: 'জিল্লুর',
  zobayer: 'জুবায়ের',
  zubair: 'জুবায়ের'
};

const appRegState = {
  initialized: false,
  mode: 'regular', // 'regular' | 'advance' | 'missing' | 'rankdown' | 'rejoin'
  lookupBusy: false,
  pdfBusy: false,
  endpointUnsupported: false,
  recruitmentCache: null,
  convertedFromEn: '',
  convertedViaAi: false,
  nameLookupSeq: 0,
  userEditedName: false,
  effectiveDateManual: false,
  wantedRankManual: false,
  draft: {
    clock: '',
    name: '',
    designation: 'সিকিউরিটি গার্ড',
    wantedRank: 'সিকিউরিটি গার্ড',
    mobile: '',
    applicationDate: '',
    effectiveDate: '',
    missingMonth: '',
    reason: 'ব্যক্তিগত ও পারিবারিক সমস্যার কারণে'
  },
  deps: {
    appState: null,
    getApiUrl: () => '',
    loadDirectory: async () => {},
    t: (k) => k,
    getLang: () => 'en',
    recordMasterlog: null
  },
  els: {}
};

function $(id) {
  return document.getElementById(id);
}

function cleanVal(v) {
  return String(v === null || v === undefined ? '' : v).trim();
}

function normalizeClock(raw) {
  return cleanVal(raw).replace(/\s+/g, '');
}

function stripLeadingZeros(raw) {
  const s = normalizeClock(raw);
  if (!/^\d+$/.test(s)) return '';
  return s.replace(/^0+/, '') || '0';
}

function sameClock(a, b) {
  const ca = normalizeClock(a).toLowerCase();
  const cb = normalizeClock(b).toLowerCase();
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const sa = stripLeadingZeros(ca);
  const sb = stripLeadingZeros(cb);
  return Boolean(sa && sb && sa === sb);
}

function toBanglaDigits(raw) {
  return String(raw === null || raw === undefined ? '' : raw).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)] || d);
}

function hasBanglaScript(raw) {
  return /[\u0980-\u09FF]/.test(String(raw || ''));
}

function hasLatinLetters(raw) {
  return /[a-zA-Z]/.test(String(raw || ''));
}

function phoneticWordToBangla(rawWord) {
  let w = cleanVal(rawWord).toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';

  // Handle common English-spelled endings like "-que" -> "k" (Siddique, Rafique)
  w = w.replace(/que$/, 'k');

  const initVowels = [
    ['aa', 'আ'],
    ['ai', 'আই'],
    ['ay', 'আই'],
    ['au', 'আউ'],
    ['aw', 'আও'],
    ['ei', 'এই'],
    ['ey', 'এই'],
    ['ee', 'ই'],
    ['ea', 'ই'],
    ['oo', 'উ'],
    ['ou', 'ও'],
    ['ow', 'ও'],
    ['a', 'আ'],
    ['e', 'এ'],
    ['i', 'ই'],
    ['o', 'ও'],
    ['u', 'উ'],
    ['y', 'ই']
  ];

  const medVowels = [
    ['aa', 'া'],
    ['ah', 'া'],
    ['ai', 'াই'],
    ['ay', 'ায়'],
    ['au', 'াউ'],
    ['aw', 'াও'],
    ['ee', 'ী'],
    ['ea', 'ী'],
    ['ei', 'েই'],
    ['ey', 'েয়'],
    ['oi', 'ৈ'],
    ['oy', 'য়'],
    ['oo', 'ু'],
    ['ou', 'ৌ'],
    ['ow', 'োয়'],
    ['a', 'া'],
    ['e', 'ে'],
    ['i', 'ি'],
    ['o', 'ো'],
    ['u', 'ু'],
    ['y', 'ি']
  ];

  const consRules = [
    ['shch', 'শ্চ'],
    ['chh', 'ছ'],
    ['sh', 'শ'],
    ['ch', 'চ'],
    ['kh', 'খ'],
    ['gh', 'ঘ'],
    ['bh', 'ভ'],
    ['ph', 'ফ'],
    ['th', 'থ'],
    ['dh', 'ধ'],
    ['jh', 'ঝ'],
    ['bb', 'ব্ব'],
    ['dd', 'দ্দ'],
    ['kk', 'ক্ক'],
    ['ll', 'ল্ল'],
    ['mm', 'ম্ম'],
    ['nn', 'ন্ন'],
    ['pp', 'প্প'],
    ['rr', 'র্র'],
    ['ss', 'স'],
    ['tt', 'ত্ত'],
    ['zz', 'জ্জ'],
    ['tr', 'ত্র'],
    ['pr', 'প্র'],
    ['kr', 'ক্র'],
    ['br', 'ব্র'],
    ['dr', 'দ্র'],
    ['gr', 'গ্র'],
    ['sr', 'স্র'],
    ['qu', 'ক'],
    ['b', 'ব'],
    ['d', 'দ'],
    ['f', 'ফ'],
    ['g', 'গ'],
    ['h', 'হ'],
    ['j', 'জ'],
    ['k', 'ক'],
    ['l', 'ল'],
    ['m', 'ম'],
    ['n', 'ন'],
    ['p', 'প'],
    ['q', 'ক'],
    ['r', 'র'],
    ['s', 'স'],
    ['t', 'ত'],
    ['v', 'ভ'],
    ['w', 'ওয়'],
    ['x', 'ক্স'],
    ['z', 'জ']
  ];

  let out = '';
  let i = 0;
  let afterConsonant = false;

  while (i < w.length) {
    // Pass through non-ASCII chars if any
    if (w.charCodeAt(i) > 127) {
      out += w[i];
      i += 1;
      afterConsonant = false;
      continue;
    }

    // Special handling for 'ng': 'ঙ্গ' before vowel, 'ং' before consonant/end
    if (w.startsWith('ng', i)) {
      const nextCh = w[i + 2] || '';
      if (nextCh && /[aeiouy]/.test(nextCh)) {
        out += 'ঙ্গ';
        afterConsonant = true;
      } else {
        out += 'ং';
        afterConsonant = false;
      }
      i += 2;
      continue;
    }

    // Special handling for 'y' at word start before vowel
    if (i === 0 && w[i] === 'y' && w[i + 1] && /[aeiou]/.test(w[i + 1])) {
      out += 'ইয়';
      i += 1;
      afterConsonant = true;
      continue;
    }

    // Vowel check
    if (/[aeiou]/.test(w[i]) || (w[i] === 'y' && afterConsonant)) {
      const table = afterConsonant ? medVowels : initVowels;
      let matchedV = null;
      for (const [pat, rep] of table) {
        if (!w.startsWith(pat, i)) continue;
        // Do not swallow trailing 'w' or 'y' of a vowel digraph when followed by another vowel (e.g., Shakhawat, Rayan)
        if ((pat.endsWith('w') || pat.endsWith('y')) && /[aeiou]/.test(w[i + pat.length] || '')) {
          continue;
        }
        matchedV = [pat, rep];
        break;
      }
      if (matchedV) {
        out += matchedV[1];
        i += matchedV[0].length;
        afterConsonant = matchedV[1].endsWith('য়');
        continue;
      }
    }

    // Soft/hard 'c'
    if (w[i] === 'c' && !w.startsWith('ch', i)) {
      const nextCh = w[i + 1] || '';
      out += /[eiy]/.test(nextCh) ? 'স' : 'ক';
      i += 1;
      afterConsonant = true;
      continue;
    }

    if (w[i] === 'y') {
      out += 'য়';
      i += 1;
      afterConsonant = true;
      continue;
    }

    let matchedC = null;
    for (const [pat, rep] of consRules) {
      if (w.startsWith(pat, i)) {
        matchedC = [pat, rep];
        break;
      }
    }
    if (matchedC) {
      out += matchedC[1];
      i += matchedC[0].length;
      afterConsonant = true;
      continue;
    }

    i += 1;
    afterConsonant = false;
  }

  return out;
}

function convertTokenToBangla(token) {
  const raw = cleanVal(token);
  if (!raw || !hasLatinLetters(raw)) return raw;

  if (raw.includes('-')) {
    const cleanWhole = raw.toLowerCase().replace(/\.+$/g, '');
    if (Object.prototype.hasOwnProperty.call(BN_NAME_DICT, cleanWhole)) {
      return BN_NAME_DICT[cleanWhole];
    }
    return raw
      .split('-')
      .map((part) => convertTokenToBangla(part))
      .join('-');
  }

  const hadDot = /\.$/.test(raw);
  const key = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (!key) return raw;

  if (Object.prototype.hasOwnProperty.call(BN_NAME_DICT, key)) {
    return BN_NAME_DICT[key];
  }

  if (key.length === 1 && Object.prototype.hasOwnProperty.call(BN_SINGLE_LETTER_MAP, key)) {
    return BN_SINGLE_LETTER_MAP[key] + (hadDot ? '.' : '');
  }

  return phoneticWordToBangla(key);
}

function convertEnglishNameToBangla(rawName) {
  const src = cleanVal(rawName);
  if (!src) return '';
  return src
    .split(/\s+/)
    .map((part) => convertTokenToBangla(part))
    .filter(Boolean)
    .join(' ');
}

function formatBanglaRank(rawRank) {
  const raw = cleanVal(rawRank);
  if (!raw) return 'সিকিউরিটি গার্ড';
  const key = raw.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  if (Object.prototype.hasOwnProperty.call(BN_RANK_MAP, key)) {
    return BN_RANK_MAP[key];
  }
  const noDots = key.replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (Object.prototype.hasOwnProperty.call(BN_RANK_MAP, noDots)) {
    return BN_RANK_MAP[noDots];
  }
  return raw;
}

function tr(key, fallback, vars) {
  const fn = appRegState.deps && appRegState.deps.t;
  let text = fallback;
  if (typeof fn === 'function') {
    const val = fn(key);
    if (val && val !== key) text = val;
  }
  if (vars && typeof text === 'string') {
    Object.keys(vars).forEach((k) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(vars[k]));
    });
  }
  return text;
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addTwoMonthsIso(iso) {
  const s = cleanVal(iso) || getTodayIso();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return getTodayIso();
  let year = Number(m[1]);
  let month = Number(m[2]) + 2; // 1..12 + 2 -> 3..14
  if (month > 12) {
    year += Math.floor((month - 1) / 12);
    month = ((month - 1) % 12) + 1;
  }
  const maxDay = new Date(year, month, 0).getDate();
  const day = Math.min(Number(m[3]), maxDay);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getPrevMonthYm() {
  const now = new Date();
  let y = now.getFullYear();
  let m = now.getMonth(); // 0-indexed current month = 1-indexed previous month
  if (m === 0) {
    y -= 1;
    m = 12;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function formatMonthBangla(ym) {
  const s = cleanVal(ym);
  if (!s) return '..................';
  const m = s.match(/^(\d{4})-(\d{2})$/);
  if (!m) return toBanglaDigits(s);
  const mon = BN_MONTHS[Number(m[2]) - 1] || toBanglaDigits(m[2]);
  const year = toBanglaDigits(m[1]);
  return `${mon}, ${year}`;
}

function formatDateBanglaLong(iso) {
  const s = cleanVal(iso);
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return toBanglaDigits(s);
  const day = toBanglaDigits(String(Number(m[3])));
  const mon = BN_MONTHS[Number(m[2]) - 1] || toBanglaDigits(m[2]);
  const year = toBanglaDigits(m[1]);
  return `${day} ${mon}, ${year}`;
}

function formatDateBanglaNumeric(iso) {
  const s = cleanVal(iso);
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return toBanglaDigits(s);
  return toBanglaDigits(`${m[3]}/${m[2]}/${m[1]} ইং`);
}

function showBanner(kind, message, { autoMs = 0 } = {}) {
  const banner = appRegState.els.banner;
  const textEl = appRegState.els.bannerText;
  if (!banner || !textEl) return;
  if (appRegState._bannerTimer) {
    clearTimeout(appRegState._bannerTimer);
    appRegState._bannerTimer = null;
  }
  if (!message) {
    banner.classList.add('hidden');
    textEl.textContent = '';
    return;
  }
  banner.classList.remove('hidden', 'is-error', 'is-success', 'is-info');
  if (kind === 'error') banner.classList.add('is-error');
  else if (kind === 'success') banner.classList.add('is-success');
  else banner.classList.add('is-info');
  textEl.textContent = message;
  if (autoMs > 0) {
    appRegState._bannerTimer = setTimeout(() => {
      if (banner) banner.classList.add('hidden');
    }, autoMs);
  }
}

function getActiveDraftKey() {
  if (appRegState.mode === 'advance') return APP_ADV_DRAFT_KEY;
  if (appRegState.mode === 'missing') return APP_MISSING_DRAFT_KEY;
  if (appRegState.mode === 'rankdown') return APP_RANKDOWN_DRAFT_KEY;
  if (appRegState.mode === 'rejoin') return APP_REJOIN_DRAFT_KEY;
  return APP_REG_DRAFT_KEY;
}

function createEmptyDraft() {
  const today = getTodayIso();
  const isRankDown = appRegState.mode === 'rankdown';
  const isRejoin = appRegState.mode === 'rejoin';
  return {
    clock: '',
    name: '',
    designation: isRankDown ? 'সিনিয়র সিকিউরিটি গার্ড' : 'সিকিউরিটি গার্ড',
    wantedRank: 'সিকিউরিটি গার্ড',
    mobile: '',
    applicationDate: today,
    effectiveDate: addTwoMonthsIso(today),
    missingMonth: getPrevMonthYm(),
    reason: isRankDown
      ? 'অতিরিক্ত দায়িত্ব পালনে অসুবিধার কারণে'
      : isRejoin
        ? 'পারিবারিক সমস্যার কারণে'
        : 'ব্যক্তিগত ও পারিবারিক সমস্যার কারণে'
  };
}

function loadDraft() {
  appRegState.draft = createEmptyDraft();
  appRegState.effectiveDateManual = false;
  appRegState.wantedRankManual = false;
  try {
    const raw = localStorage.getItem(getActiveDraftKey());
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    Object.keys(appRegState.draft).forEach((k) => {
      if (typeof parsed[k] === 'string') {
        appRegState.draft[k] = parsed[k];
      }
    });
    if (!cleanVal(appRegState.draft.applicationDate)) {
      appRegState.draft.applicationDate = getTodayIso();
    }
    if (!cleanVal(appRegState.draft.missingMonth)) {
      appRegState.draft.missingMonth = getPrevMonthYm();
    }
    const autoEff = addTwoMonthsIso(appRegState.draft.applicationDate);
    if (!cleanVal(appRegState.draft.effectiveDate)) {
      appRegState.draft.effectiveDate = autoEff;
    } else if (cleanVal(appRegState.draft.effectiveDate) !== autoEff) {
      appRegState.effectiveDateManual = true;
    }
    const autoWanted = suggestLowerRankBangla(appRegState.draft.designation);
    if (cleanVal(appRegState.draft.wantedRank) && cleanVal(appRegState.draft.wantedRank) !== autoWanted) {
      appRegState.wantedRankManual = true;
    }
  } catch (_) {}
}

function saveDraft() {
  try {
    localStorage.setItem(getActiveDraftKey(), JSON.stringify(appRegState.draft));
  } catch (_) {}
}

function syncNameControls() {
  const e = appRegState.els;
  const val = cleanVal(appRegState.draft.name);
  if (e.convertNameBtn) {
    e.convertNameBtn.classList.toggle('hidden', !hasLatinLetters(val));
  }
  if (e.nameHint) {
    const srcEn = cleanVal(appRegState.convertedFromEn);
    if (srcEn) {
      e.nameHint.textContent = appRegState.convertedViaAi
        ? tr('apps.reg.convertedAiHint', 'EN: {name} · Converted via Workers AI (editable)', {
            name: srcEn
          })
        : tr('apps.reg.convertedHint', 'EN: {name} · Auto-converted to Bangla (editable)', {
            name: srcEn
          });
      e.nameHint.classList.remove('hidden');
    } else {
      e.nameHint.textContent = '';
      e.nameHint.classList.add('hidden');
    }
  }
}

async function refineEnglishNameWithWorkersAi(englishName, requestSeq) {
  const src = cleanVal(englishName);
  if (!src || !hasLatinLetters(src)) return;

  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 7000) : null;
  try {
    const resp = await fetch('/api/transliterate-name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: src }),
      ...(ctrl ? { signal: ctrl.signal } : {})
    });
    if (!resp.ok) return;
    const json = await resp.json().catch(() => null);
    const aiName = cleanVal(json && json.ok ? json.banglaName : '');
    if (!aiName || !hasBanglaScript(aiName) || hasLatinLetters(aiName)) return;

    if (requestSeq !== appRegState.nameLookupSeq || appRegState.userEditedName) return;

    appRegState.convertedFromEn = src;
    appRegState.convertedViaAi = true;
    appRegState.draft.name = aiName;
    saveDraft();
    syncFormFromDraft();
    renderSheet();
  } catch (_) {
    // Silent fallback: local Bangladeshi name converter already populated the editable input
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function syncModeChrome() {
  const e = appRegState.els;
  const mode = appRegState.mode;
  const isAdv = mode === 'advance';
  const isMissing = mode === 'missing';
  const isRankDown = mode === 'rankdown';
  const isRejoin = mode === 'rejoin';
  if (e.formTitle) {
    e.formTitle.textContent = isAdv
      ? tr('apps.adv.formTitle', 'Advance Resign — 2 Months Notice (Bangla A4)')
      : isMissing
        ? tr('apps.missing.formTitle', 'Missing Guard Resign (Bangla A4)')
        : isRankDown
          ? tr('apps.rankdown.formTitle', 'RankDown Application (Bangla A4)')
          : isRejoin
            ? tr('apps.rejoin.formTitle', 'Rejoin Application — Missing Guard (Bangla A4)')
            : tr('apps.reg.formTitle', 'Regular Resign (Bangla A4)');
  }
  if (e.formSub) {
    e.formSub.textContent = isAdv
      ? tr('apps.adv.formSub', 'Two months advance resignation notice. Auto-fill by Clock No & auto-calculates +2 months date.')
      : isMissing
        ? tr('apps.missing.formSub', 'Resignation & dues settlement application for an absent/missing guard.')
        : isRankDown
          ? tr('apps.rankdown.formSub', 'Voluntary rank-down application with Present Rank & Wanted Rank.')
          : isRejoin
            ? tr('apps.rejoin.formSub', 'Rejoin & last salary request for a guard included in the missing list.')
            : tr('apps.reg.formSub', 'Auto-fill by Clock No or type in Bangla/English. Generates an A4 Bangla PDF.');
  }
  if (e.designationLabel) {
    e.designationLabel.textContent = isRankDown
      ? tr('apps.rankdown.lbl.presentRank', 'Present Rank')
      : tr('apps.reg.lbl.designation', 'Designation');
  }
  if (e.wantedRankWrap) {
    e.wantedRankWrap.classList.toggle('hidden', !isRankDown);
  }
  if (e.effectiveDateWrap) {
    e.effectiveDateWrap.classList.toggle('hidden', !isAdv);
  }
  if (e.missingMonthWrap) {
    e.missingMonthWrap.classList.toggle('hidden', !isRejoin);
  }
  if (e.applicationDateWrap) {
    e.applicationDateWrap.classList.toggle('cc-field-full', !isAdv && !isRankDown && !isRejoin);
  }
  if (e.reasonPresetsWrap) {
    e.reasonPresetsWrap.classList.toggle('hidden', isRankDown || isRejoin);
  }
  if (e.rejoinReasonPresetsWrap) {
    e.rejoinReasonPresetsWrap.classList.toggle('hidden', !isRejoin);
  }
  if (e.reasonWrap) {
    e.reasonWrap.classList.toggle('hidden', isRankDown);
  }
  if (e.reasonLabel) {
    e.reasonLabel.textContent = isRejoin
      ? tr('apps.rejoin.lbl.reason', 'Reason for Absence / Missing (in Bangla)')
      : tr('apps.reg.lbl.reason', 'Reason (in Bangla)');
  }
  if (e.reason) {
    e.reason.placeholder = isRejoin
      ? tr('apps.rejoin.ph.reason', 'যেমন: শারীরিক অসুস্থতার কারণে')
      : tr('apps.reg.ph.reason', 'চাকরি ছাড়ার কারণ বাংলায় লিখুন');
  }
  if (e.rankDownOfficialBtn) {
    e.rankDownOfficialBtn.classList.toggle('hidden', !isRankDown);
  }
}

function syncFormFromDraft() {
  const d = appRegState.draft;
  const e = appRegState.els;
  if (e.clock) e.clock.value = d.clock;
  if (e.name) e.name.value = d.name;
  if (e.designation) e.designation.value = d.designation;
  if (e.wantedRank) e.wantedRank.value = d.wantedRank || 'সিকিউরিটি গার্ড';
  if (e.mobile) e.mobile.value = d.mobile;
  if (e.applicationDate) e.applicationDate.value = d.applicationDate;
  if (e.effectiveDate) e.effectiveDate.value = d.effectiveDate || addTwoMonthsIso(d.applicationDate);
  if (e.missingMonth) e.missingMonth.value = d.missingMonth || getPrevMonthYm();
  if (e.reason) e.reason.value = d.reason;

  syncNameControls();

  const curReason = cleanVal(d.reason);
  if (Array.isArray(e.reasonPresets)) {
    e.reasonPresets.forEach((btn) => {
      const val = cleanVal(btn.getAttribute('data-reg-reason-preset'));
      const active = Boolean(val && val === curReason);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  if (Array.isArray(e.rejoinReasonPresets)) {
    e.rejoinReasonPresets.forEach((btn) => {
      const val = cleanVal(btn.getAttribute('data-rejoin-reason-preset'));
      const active = Boolean(val && val === curReason);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
}

function normalizeBanglaReasonPhrase(rawReason, mode) {
  const r = cleanVal(rawReason);
  if (!r) {
    if (mode === 'rankdown') return 'অতিরিক্ত দায়িত্ব পালনে অসুবিধার কারণে';
    if (mode === 'rejoin') return 'পারিবারিক সমস্যার কারণে';
    return 'ব্যক্তিগত ও পারিবারিক সমস্যার কারণে';
  }
  return r.replace(/[।.]+$/g, '');
}

function renderSheet() {
  const d = appRegState.draft;
  const e = appRegState.els;
  const mode = appRegState.mode;
  const isAdv = mode === 'advance';
  const isMissing = mode === 'missing';
  const isRankDown = mode === 'rankdown';
  const isRejoin = mode === 'rejoin';

  const appIso = cleanVal(d.applicationDate) || getTodayIso();
  const effIso = cleanVal(d.effectiveDate) || addTwoMonthsIso(appIso);
  const appDateText = formatDateBanglaLong(appIso);
  const effDateText = formatDateBanglaLong(effIso);
  const missingMonthText = formatMonthBangla(d.missingMonth || getPrevMonthYm());
  const guardName = cleanVal(d.name) || '................................................';
  const guardClock = cleanVal(d.clock) ? toBanglaDigits(cleanVal(d.clock)) : '..................';
  const guardDesig = cleanVal(d.designation) || (isRankDown ? 'সিনিয়র সিকিউরিটি গার্ড' : 'সিকিউরিটি গার্ড');
  const wantedRank = cleanVal(d.wantedRank) || 'সিকিউরিটি গার্ড';
  const guardMobile = cleanVal(d.mobile) ? toBanglaDigits(cleanVal(d.mobile)) : '.................................';
  const reasonPhrase = normalizeBanglaReasonPhrase(d.reason, mode);

  if (e.pDate) e.pDate.textContent = appDateText;

  if (e.pSubject) {
    e.pSubject.textContent = isAdv
      ? 'বিষয়ঃ চাকরি হতে অব্যাহতি চেয়ে অগ্রিম আবেদন।'
      : isRankDown
        ? 'বিষয়ঃ পদাবনতির জন্য আবেদন।'
        : isRejoin
          ? 'বিষয়ঃ পুনরায় চাকরিতে যোগদান ও সর্বশেষ বেতন প্রদানের আবেদন।'
          : 'বিষয়ঃ চাকরি হতে অব্যাহতি প্রদানের আবেদন।';
  }

  if (e.pBody1) {
    if (isAdv) {
      e.pBody1.textContent =
        `বিনীত নিবেদন এই যে, আমি ${guardName}, ক্লক নং- ${guardClock}, পদবি- ${guardDesig}, ` +
        'জি৪এস সিকিউর সলিউশনস বাংলাদেশ (প্রাঃ) লিঃ-এর কুমিল্লা ব্রাঞ্চ-এর অধীনে নিষ্ঠার সাথে দায়িত্ব পালন করে আসছি। ' +
        `বর্তমানে ${reasonPhrase} আগামী ${effDateText} তারিখ হতে আমি স্বেচ্ছায় চাকরি হতে অব্যাহতি গ্রহণ করতে ইচ্ছুক। ` +
        `কোম্পানির নিয়ম অনুযায়ী অদ্য ${appDateText} তারিখে ২ মাস পূর্বে অগ্রিম অব্যাহতির আবেদন করছি।`;
    } else if (isMissing) {
      e.pBody1.textContent =
        `বিনীত নিবেদন এই যে, আমি ${guardName}, ক্লক নং- ${guardClock}, পদবি- ${guardDesig}, ` +
        'জি৪এস সিকিউর সলিউশনস বাংলাদেশ (প্রাঃ) লিঃ-এর কুমিল্লা ব্রাঞ্চ-এর অধীনে দায়িত্ব পালন করে আসছিলাম। ' +
        `বর্তমানে ${reasonPhrase} আমি কর্মস্থলে অনুপস্থিত থাকায় উক্ত চাকরিতে দায়িত্ব পালন করা আমার পক্ষে সম্ভব হচ্ছে না। ` +
        'তাই আমি উক্ত পদ হতে স্বেচ্ছায় অব্যাহতি গ্রহণ করতে ইচ্ছুক এবং কোম্পানির সাথে আমার কোনো দেনা-পাওনা থাকলে তা বিধি মোতাবেক নিষ্পত্তি করার জন্য অনুরোধ করছি।';
    } else if (isRankDown) {
      e.pBody1.textContent =
        `বিনীত নিবেদন এই যে, আমি ${guardName}, ক্লক নং- ${guardClock}, বর্তমান পদবি- ${guardDesig}, ` +
        'জি৪এস সিকিউর সলিউশনস বাংলাদেশ (প্রাঃ) লিঃ-এর কুমিল্লা ব্রাঞ্চ-এর অধীনে নিষ্ঠার সাথে দায়িত্ব পালন করে আসছি। ' +
        `আমি স্বেচ্ছায় আমার বর্তমান ${guardDesig} পদ হতে ${wantedRank} পদে পদাবনতির জন্য আবেদন করছি।`;
    } else if (isRejoin) {
      e.pBody1.textContent =
        `বিনীত নিবেদন এই যে, আমি ${guardName}, ক্লক নং- ${guardClock}, পদবি- ${guardDesig}, ` +
        'জি৪এস সিকিউর সলিউশনস বাংলাদেশ (প্রাঃ) লিঃ-এর কুমিল্লা ব্রাঞ্চ-এর অধীনে দায়িত্ব পালন করে আসছিলাম। ' +
        `আমি ${reasonPhrase} আমার লাইন সুপারভাইজারের সাথে যোগাযোগ রাখতে ব্যর্থ হই এবং আমাকে ${missingMonthText} মাসের মিসিং লিস্টে অন্তর্ভুক্ত করা হয়। ` +
        'আমি পুনরায় চাকরি করতে ইচ্ছুক এবং আমার সর্বশেষ বেতন প্রদান করার জন্য বিনীত অনুরোধ করছি।';
    } else {
      e.pBody1.textContent =
        `বিনীত নিবেদন এই যে, আমি ${guardName}, ক্লক নং- ${guardClock}, পদবি- ${guardDesig}, ` +
        'জি৪এস সিকিউর সলিউশনস বাংলাদেশ (প্রাঃ) লিঃ-এর কুমিল্লা ব্রাঞ্চ-এর অধীনে নিষ্ঠার সাথে দায়িত্ব পালন করে আসছি। ' +
        `বর্তমানে ${reasonPhrase} আমার পক্ষে উক্ত চাকরিতে দায়িত্ব পালন করা সম্ভব হচ্ছে না। ` +
        'তাই আমি উক্ত পদ হতে স্বেচ্ছায় অব্যাহতি গ্রহণ করতে ইচ্ছুক।';
    }
  }

  if (e.pClosing) {
    e.pClosing.textContent = isAdv
      ? `অতএব, উপরোক্ত বিষয়টি সদয় বিবেচনা করে আমার আবেদনটি গ্রহণ পূর্বক আগামী ${effDateText} তারিখ হতে রিজাইন প্রদানে জনাবের মর্জি হয়।`
      : isMissing
        ? 'অতএব, উপরোক্ত বিষয়টি সদয় বিবেচনা করে দেনা-পাওনা হিসাব নিষ্পত্তি সহ আমার আবেদনটি গ্রহণ পূর্বক রিজাইন প্রদানে জনাবের মর্জি হয়।'
        : isRankDown
          ? `অতএব, উপরোক্ত বিষয়টি সদয় বিবেচনা করে আমার আবেদনটি গ্রহণ পূর্বক ${wantedRank} পদে পদাবনতি প্রদানে জনাবের মর্জি হয়।`
          : isRejoin
            ? 'অতএব, উপরোক্ত বিষয়টি সদয় বিবেচনা করে আমাকে পুনরায় চাকরিতে যোগদানের সুযোগ প্রদান সহ আমার সর্বশেষ বেতন প্রদানে জনাবের মর্জি হয়।'
            : 'অতএব, উপরোক্ত বিষয়টি সদয় বিবেচনা করে আমার আবেদনটি গ্রহণ পূর্বক রিজাইন প্রদানে জনাবের মর্জি হয়।';
  }

  if (e.pSigName) e.pSigName.textContent = cleanVal(d.name) || '........................................';
  if (e.pSigDesignation) e.pSigDesignation.textContent = guardDesig;
  if (e.pSigClock) e.pSigClock.textContent = guardClock;
  if (e.pSigMobile) e.pSigMobile.textContent = guardMobile;
}

function suggestLowerRankBangla(presentRankRaw) {
  const formatted = formatBanglaRank(presentRankRaw);
  const found = APP_RANK_OPTIONS.find((item) => item.bn === formatted);
  if (!found || found.tier <= 2) return 'সিকিউরিটি গার্ড';
  if (found.tier === 3) return 'সিনিয়র সিকিউরিটি গার্ড';
  if (found.tier === 4) return 'সুপারভাইজার';
  if (found.tier === 5) return 'ইন্সপেক্টর';
  return 'এ এ ও';
}

function readFieldChange(key, value) {
  const nextVal = String(value ?? '');
  appRegState.draft[key] = nextVal;
  if (key === 'applicationDate' && !appRegState.effectiveDateManual) {
    appRegState.draft.effectiveDate = addTwoMonthsIso(nextVal);
    if (appRegState.els.effectiveDate) {
      appRegState.els.effectiveDate.value = appRegState.draft.effectiveDate;
    }
  }
  if (key === 'designation' && appRegState.mode === 'rankdown' && !appRegState.wantedRankManual) {
    appRegState.draft.wantedRank = suggestLowerRankBangla(nextVal);
    if (appRegState.els.wantedRank) {
      appRegState.els.wantedRank.value = appRegState.draft.wantedRank;
    }
  }
  saveDraft();
  renderSheet();
}

function getLocalDirectoryEntries() {
  const appState = appRegState.deps.appState;
  return appState && Array.isArray(appState.directory) ? appState.directory : [];
}

function hideSuggestions() {
  if (appRegState.els.suggestions) {
    appRegState.els.suggestions.classList.add('hidden');
    appRegState.els.suggestions.replaceChildren();
  }
}

function hideRankMenu(target) {
  const e = appRegState.els;
  const targets = target ? [target] : ['designation', 'wantedRank'];
  targets.forEach((kind) => {
    const menu = kind === 'wantedRank' ? e.wantedRankMenu : e.designationMenu;
    const toggle = kind === 'wantedRank' ? e.wantedRankToggle : e.designationToggle;
    if (menu) {
      menu.classList.add('hidden');
      menu.replaceChildren();
    }
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  });
}

function showRankMenu(kind, { showAll = false } = {}) {
  const e = appRegState.els;
  const input = kind === 'wantedRank' ? e.wantedRank : e.designation;
  const menu = kind === 'wantedRank' ? e.wantedRankMenu : e.designationMenu;
  const toggle = kind === 'wantedRank' ? e.wantedRankToggle : e.designationToggle;
  if (!input || !menu) return;

  hideRankMenu(kind === 'wantedRank' ? 'designation' : 'wantedRank');

  const currentVal = cleanVal(input.value);
  const q = showAll ? '' : currentVal.toLowerCase();
  const isExactCurrent = APP_RANK_OPTIONS.some((opt) => opt.bn === currentVal);
  const matches =
    !q || isExactCurrent
      ? APP_RANK_OPTIONS
      : APP_RANK_OPTIONS.filter(
          (opt) =>
            opt.bn.toLowerCase().includes(q) ||
            opt.en.toLowerCase().includes(q) ||
            opt.keys.some((k) => k.includes(q))
        );

  const listToRender = matches.length ? matches : APP_RANK_OPTIONS;
  menu.replaceChildren();
  listToRender.forEach((opt) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'cc-suggestion-item cc-rank-item' + (opt.bn === currentVal ? ' is-selected' : '');
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', opt.bn === currentVal ? 'true' : 'false');

    const bnEl = document.createElement('span');
    bnEl.className = 'cc-rank-item-bn';
    bnEl.textContent = opt.bn;

    const enEl = document.createElement('span');
    enEl.className = 'cc-rank-item-en';
    enEl.textContent = opt.en;

    item.append(bnEl, enEl);
    item.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      if (kind === 'wantedRank') {
        appRegState.wantedRankManual = true;
      }
      input.value = opt.bn;
      readFieldChange(kind, opt.bn);
      hideRankMenu(kind);
    });
    item.addEventListener('click', () => {
      if (kind === 'wantedRank') {
        appRegState.wantedRankManual = true;
      }
      input.value = opt.bn;
      readFieldChange(kind, opt.bn);
      hideRankMenu(kind);
    });
    menu.appendChild(item);
  });

  menu.classList.remove('hidden');
  if (toggle) toggle.setAttribute('aria-expanded', 'true');
}

function isResignLetterMode(mode) {
  return mode === 'regular' || mode === 'advance' || mode === 'missing';
}

function updateSuggestions() {
  const input = appRegState.els.clock;
  const listEl = appRegState.els.suggestions;
  if (!input || !listEl) return;

  const q = cleanVal(input.value).toLowerCase();
  const dir = getLocalDirectoryEntries();
  if (!q || !dir.length) {
    hideSuggestions();
    return;
  }

  const allowInactive = isResignLetterMode(appRegState.mode);
  const stripped = stripLeadingZeros(q);
  const matches = [];
  for (const item of dir) {
    if (!allowInactive && item && item.isInactive) continue;
    const c = cleanVal(item.clock).toLowerCase();
    const n = cleanVal(item.name).toLowerCase();
    if (c.startsWith(q) || (stripped && stripLeadingZeros(c).startsWith(stripped)) || n.includes(q)) {
      matches.push(item);
      if (matches.length >= APP_REG_MAX_SUGGESTIONS) break;
    }
  }

  listEl.replaceChildren();
  if (!matches.length) {
    listEl.classList.add('hidden');
    return;
  }

  matches.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cc-suggestion-item';
    btn.setAttribute('role', 'option');

    const clockSpan = document.createElement('span');
    clockSpan.className = 'cc-sug-clock';
    clockSpan.textContent = item.clock;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'cc-sug-name';
    nameSpan.textContent = [item.name, item.rank].filter(Boolean).join(' · ') || item.clock;

    btn.append(clockSpan, nameSpan);
    if (item && item.isInactive) {
      const inactiveTag = document.createElement('span');
      inactiveTag.className = 'cc-sug-inactive-tag';
      inactiveTag.textContent = tr('apps.inactiveTag', 'Inactive');
      btn.appendChild(inactiveTag);
    }
    btn.addEventListener('mousedown', (ev) => ev.preventDefault());
    btn.addEventListener('click', () => {
      appRegState.draft.clock = cleanVal(item.clock);
      if (input) input.value = appRegState.draft.clock;
      hideSuggestions();
      runAutoFill(appRegState.draft.clock);
    });
    listEl.appendChild(btn);
  });

  listEl.classList.remove('hidden');
}

async function fetchJsonGet(apiUrl, paramsObj) {
  if (!apiUrl) return null;
  const sep = apiUrl.indexOf('?') === -1 ? '?' : '&';
  const qs = Object.keys(paramsObj)
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(paramsObj[k] ?? ''))}`)
    .join('&');
  const resp = await fetch(`${apiUrl}${sep}${qs}&_=${Date.now()}`, {
    method: 'GET',
    redirect: 'follow'
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

function findFieldValue(fields, candidateKeys) {
  if (!Array.isArray(fields)) return '';
  for (const k of candidateKeys) {
    const hit = fields.find((f) => cleanVal(f.key).toLowerCase() === k && cleanVal(f.value));
    if (hit) return cleanVal(hit.value);
  }
  return '';
}

async function runAutoFill(rawClock) {
  const clock = normalizeClock(rawClock !== undefined ? rawClock : appRegState.els.clock?.value);
  if (!clock) {
    showBanner('error', tr('cc.enterClock', 'Please enter a Clock Number first.'), { autoMs: 2800 });
    if (appRegState.els.clock) appRegState.els.clock.focus();
    return;
  }

  hideSuggestions();
  if (appRegState.lookupBusy) return;
  appRegState.lookupBusy = true;
  if (appRegState.els.lookupBtn) appRegState.els.lookupBtn.disabled = true;
  showBanner('info', tr('cc.loadingGuard', 'Looking up guard details for CL# {clock}...', { clock }));

  const apiUrl = (appRegState.deps.getApiUrl && appRegState.deps.getApiUrl()) || '';
  let found = false;
  const fill = { clock, name: '', bnName: '', enName: '', designation: '', mobile: '' };

  try {
    // 1. Unified guardinfo endpoint (if redeployed)
    if (apiUrl && !appRegState.endpointUnsupported) {
      try {
        const res = await fetchJsonGet(apiUrl, { action: 'guardinfo', clock });
        if (res && res.ok && res.found && Array.isArray(res.fields)) {
          found = true;
          fill.clock = cleanVal(res.clock) || clock;
          const rawBn = findFieldValue(res.fields, ['নাম', 'ui_name']);
          const rawEn = findFieldValue(res.fields, ['employee name']);
          if (rawBn && hasBanglaScript(rawBn)) {
            fill.bnName = rawBn;
          } else {
            fill.enName = rawEn || rawBn;
          }
          const rawRank = findFieldValue(res.fields, ['designation / rank', 'ui_rank']);
          fill.designation = rawRank ? formatBanglaRank(rawRank) : '';
          fill.mobile = findFieldValue(res.fields, ['mobile no', 'phone', 'ui_phone']);
        } else if (res && res.code === 'UNKNOWN_ACTION') {
          appRegState.endpointUnsupported = true;
        }
      } catch (_) {}
    }

    // 2. Parallel fallback using existing endpoints (prefers Bangla name from idcardlookup when present)
    if (!found) {
      const dirItem = getLocalDirectoryEntries().find((d) => sameClock(d.clock, clock)) || null;
      const [idCardRes, pfRes, recRes] = await Promise.allSettled([
        apiUrl ? fetchJsonGet(apiUrl, { action: 'idcardlookup', clock }) : Promise.resolve(null),
        apiUrl ? fetchJsonGet(apiUrl, { action: 'lookup', clock }) : Promise.resolve(null),
        appRegState.recruitmentCache
          ? Promise.resolve(appRegState.recruitmentCache)
          : apiUrl
            ? fetchJsonGet(apiUrl, { action: 'recruitmentguardslist' })
            : Promise.resolve(null)
      ]);

      const idCard = idCardRes.status === 'fulfilled' ? idCardRes.value : null;
      const pf = pfRes.status === 'fulfilled' ? pfRes.value : null;
      const recVal = recRes.status === 'fulfilled' ? recRes.value : null;
      if (recVal && recVal.ok && Array.isArray(recVal.entries)) {
        appRegState.recruitmentCache = recVal;
      }
      const recMatch = (appRegState.recruitmentCache?.entries || []).find((e) => sameClock(e.clock, clock)) || null;
      const off = (idCard && idCard.ok && idCard.found && idCard.official) || {};
      const ui = (idCard && idCard.ok && idCard.found && idCard.userInput) || {};
      const pfRec = (pf && pf.ok && pf.found && pf.record) || {};

      if ((idCard && idCard.found) || (pf && pf.found) || recMatch || dirItem) {
        found = true;
        fill.clock = cleanVal(idCard?.clock || pfRec?.clock || recMatch?.clock || dirItem?.clock || clock);
        const candidates = [ui.name, off.bnName, off.name, pfRec.name, recMatch?.name, dirItem?.name]
          .map(cleanVal)
          .filter(Boolean);
        fill.bnName = candidates.find((c) => hasBanglaScript(c)) || '';
        fill.enName = candidates.find((c) => hasLatinLetters(c)) || candidates[0] || '';
        const rawRank = cleanVal(ui.rank || off.rank || pfRec.rank || recMatch?.rank || dirItem?.rank);
        fill.designation = rawRank ? formatBanglaRank(rawRank) : '';
        fill.mobile = cleanVal(ui.phone || off.phone || recMatch?.phone);
      }
    }

    if (found) {
      let wasConverted = false;
      appRegState.nameLookupSeq += 1;
      const reqSeq = appRegState.nameLookupSeq;
      appRegState.userEditedName = false;
      appRegState.convertedViaAi = false;

      if (fill.bnName) {
        fill.name = fill.bnName;
        appRegState.convertedFromEn = '';
      } else if (fill.enName) {
        fill.name = convertEnglishNameToBangla(fill.enName);
        wasConverted = hasLatinLetters(fill.enName) && Boolean(fill.name);
        appRegState.convertedFromEn = wasConverted ? fill.enName : '';
      } else {
        appRegState.convertedFromEn = '';
      }

      const switchingGuard = !sameClock(appRegState.draft.clock, fill.clock);
      appRegState.draft.clock = fill.clock;
      if (switchingGuard || fill.name) appRegState.draft.name = fill.name || '';
      if (switchingGuard) {
        const defaultDesig = appRegState.mode === 'rankdown' ? 'সিনিয়র সিকিউরিটি গার্ড' : 'সিকিউরিটি গার্ড';
        appRegState.draft.designation = fill.designation || defaultDesig;
        if (appRegState.mode === 'rankdown') {
          appRegState.wantedRankManual = false;
          appRegState.draft.wantedRank = suggestLowerRankBangla(appRegState.draft.designation);
        }
      } else if (fill.designation) {
        appRegState.draft.designation = fill.designation;
        if (appRegState.mode === 'rankdown' && !appRegState.wantedRankManual) {
          appRegState.draft.wantedRank = suggestLowerRankBangla(fill.designation);
        }
      }
      if (switchingGuard || fill.mobile) appRegState.draft.mobile = fill.mobile || '';
      saveDraft();
      syncFormFromDraft();
      renderSheet();
      showBanner(
        'success',
        wasConverted
          ? tr(
              'apps.reg.convertedBanner',
              'Filled CL# {clock} (English name converted to Bangla — check/edit if needed).',
              { clock: fill.clock }
            )
          : tr('cc.autoFilled', 'Filled guard details for CL# {clock}.', { clock: fill.clock }),
        { autoMs: 3600 }
      );

      if (wasConverted && fill.enName) {
        void refineEnglishNameWithWorkersAi(fill.enName, reqSeq);
      }
    } else {
      showBanner('error', tr('cc.notFound', 'No guard found for CL# {clock}. You can still type details manually.', { clock }), {
        autoMs: 4000
      });
    }
  } catch (_) {
    showBanner('error', tr('cc.lookupFailed', 'Could not look up guard right now. Please type details manually.'), {
      autoMs: 3800
    });
  } finally {
    appRegState.lookupBusy = false;
    if (appRegState.els.lookupBtn) appRegState.els.lookupBtn.disabled = false;
  }
}

function resetForm() {
  appRegState.nameLookupSeq += 1;
  appRegState.userEditedName = false;
  appRegState.effectiveDateManual = false;
  appRegState.wantedRankManual = false;
  appRegState.convertedFromEn = '';
  appRegState.convertedViaAi = false;
  appRegState.draft = createEmptyDraft();
  hideRankMenu();
  saveDraft();
  syncFormFromDraft();
  renderSheet();
  showBanner('info', tr('apps.reg.cleared', 'Application cleared. Ready for a new entry.'), { autoMs: 2200 });
}

function triggerPrint() {
  showBanner('', '');
  document.body.classList.add('print-regular-resign');
  const cleanup = () => {
    document.body.classList.remove('print-regular-resign');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 60);

  if (typeof appRegState.deps.recordMasterlog === 'function') {
    const mode = appRegState.mode;
    appRegState.deps.recordMasterlog({
      category: 'operations',
      module:
        mode === 'advance'
          ? 'Applications · Advance Resign'
          : mode === 'missing'
            ? 'Applications · Missing Guard Resign'
            : mode === 'rankdown'
              ? 'Applications · RankDown'
              : mode === 'rejoin'
                ? 'Applications · Rejoin Missing Guard'
                : 'Applications · Regular Resign',
      action: 'Print A4',
      status: 'info',
      target: appRegState.draft.clock ? `CL# ${appRegState.draft.clock}` : appRegState.draft.name || 'Direct Staff',
      details:
        mode === 'advance'
          ? 'Printed Bangla Advance Resign Application (A4)'
          : mode === 'missing'
            ? 'Printed Bangla Missing Guard Resign Application (A4)'
            : mode === 'rankdown'
              ? 'Printed Bangla RankDown Application (A4)'
              : mode === 'rejoin'
                ? 'Printed Bangla Rejoin Application - Missing Guard (A4)'
                : 'Printed Bangla Regular Resign Application (A4)'
    });
  }
}

function buildPdfFileName() {
  const slug =
    cleanVal(appRegState.draft.clock || appRegState.draft.name || 'guard')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'guard';
  const prefix =
    appRegState.mode === 'advance'
      ? 'G4S_Advance_Resign'
      : appRegState.mode === 'missing'
        ? 'G4S_Missing_Guard_Resign'
        : appRegState.mode === 'rankdown'
          ? 'G4S_RankDown_Application'
          : appRegState.mode === 'rejoin'
            ? 'G4S_Rejoin_Missing_Guard'
            : 'G4S_Regular_Resign';
  return `${prefix}_${slug}.pdf`;
}

async function downloadPdf(mode = 'download') {
  const sheet = appRegState.els.sheet;
  if (!sheet || appRegState.pdfBusy) return;

  if (typeof window.html2canvas !== 'function' || !window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    showBanner('info', tr('cc.pdfFallbackPrint', 'PDF library still loading — opening Print dialog instead.'), { autoMs: 3000 });
    triggerPrint();
    return;
  }

  appRegState.pdfBusy = true;
  if (appRegState.els.shareBtn) appRegState.els.shareBtn.disabled = true;
  if (appRegState.els.pdfBtn) appRegState.els.pdfBtn.disabled = true;
  showBanner('info', tr('cc.generatingPdf', 'Generating A4 PDF...'));

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({
        title: 'Application Letter A4',
        detail: mode === 'share' ? 'Preparing A4 letter to share...' : 'Preparing A4 layout...',
        initialPct: 14
      })
    : null;

  let stage = null;
  try {
    if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    if (pdfTask) pdfTask.throwIfCancelled();

    stage = document.createElement('div');
    stage.className = 'cc-pdf-stage';
    const clone = sheet.cloneNode(true);
    clone.removeAttribute('id');
    clone.classList.add('app-reg-a4-capture');
    stage.appendChild(clone);
    document.body.appendChild(stage);

    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 150))]);
    }
    await new Promise((r) => requestAnimationFrame(r));
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(34, 'Rendering A4 letter...');
    }

    const canvas = await window.html2canvas(clone, {
      scale: 1.65,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      removeContainer: true,
      imageTimeout: 3000
    });
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(82, 'Creating A4 PDF...');
    }

    const imgData = canvas.toDataURL('image/jpeg', 0.92);
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 14;
    const marginY = 14;
    const maxW = pageW - marginX * 2;
    const maxH = pageH - marginY * 2;
    let imgW = maxW;
    let imgH = (canvas.height * imgW) / canvas.width;
    if (imgH > maxH) {
      imgH = maxH;
      imgW = (canvas.width * imgH) / canvas.height;
    }
    const x = (pageW - imgW) / 2;
    const y = marginY;
    pdf.addImage(imgData, 'JPEG', x, y, imgW, imgH, undefined, 'FAST');

    const fileName = buildPdfFileName();
    if (pdfTask) pdfTask.finish(mode === 'share' ? 'Ready to Share!' : 'PDF Ready!');

    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      await pdfProg.deliverFile({
        mode,
        pdf,
        fileName,
        mimeType: 'application/pdf',
        title: 'G4S Application Letter',
        text: fileName
      });
    } else {
      pdf.save(fileName);
    }

    showBanner('success', tr('cc.pdfSaved', 'PDF ready: {file}', { file: fileName }), { autoMs: 3200 });

    if (typeof appRegState.deps.recordMasterlog === 'function') {
      const appMode = appRegState.mode;
      appRegState.deps.recordMasterlog({
        category: 'operations',
        module:
          appMode === 'advance'
            ? 'Applications · Advance Resign'
            : appMode === 'missing'
              ? 'Applications · Missing Guard Resign'
              : appMode === 'rankdown'
                ? 'Applications · RankDown'
                : appMode === 'rejoin'
                  ? 'Applications · Rejoin Missing Guard'
                  : 'Applications · Regular Resign',
        action: mode === 'share' ? 'Share A4 PDF' : 'Download A4 PDF',
        status: 'success',
        target: appRegState.draft.clock ? `CL# ${appRegState.draft.clock}` : appRegState.draft.name || 'Direct Staff',
        details: `${mode === 'share' ? 'Shared' : 'Downloaded'} ${fileName}`
      });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showBanner('', '');
      return;
    }
    showBanner('error', tr('cc.pdfFailed', 'Could not generate PDF. Try the Print button to save as PDF.'), { autoMs: 4000 });
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    if (stage && stage.parentNode) stage.parentNode.removeChild(stage);
    appRegState.pdfBusy = false;
    if (appRegState.els.shareBtn) appRegState.els.shareBtn.disabled = false;
    if (appRegState.els.pdfBtn) appRegState.els.pdfBtn.disabled = false;
  }
}

export function refreshApplicationsLanguage() {
  if (!appRegState.initialized) return;
  syncModeChrome();
  syncNameControls();
  renderSheet();
}

function normalizeResignMode(rawMode) {
  if (rawMode === 'advance' || rawMode === 'missing' || rawMode === 'rankdown' || rawMode === 'rejoin') return rawMode;
  return 'regular';
}

function openResignMode(nextMode) {
  const mode = normalizeResignMode(nextMode);
  const modeChanged = appRegState.mode !== mode;
  appRegState.mode = mode;

  if (modeChanged) {
    appRegState.nameLookupSeq += 1;
    appRegState.userEditedName = false;
    appRegState.convertedFromEn = '';
    appRegState.convertedViaAi = false;
    loadDraft();
  } else {
    if (!cleanVal(appRegState.draft.applicationDate)) {
      appRegState.draft.applicationDate = getTodayIso();
    }
    if (!cleanVal(appRegState.draft.effectiveDate)) {
      appRegState.draft.effectiveDate = addTwoMonthsIso(appRegState.draft.applicationDate);
    }
    if (!cleanVal(appRegState.draft.missingMonth)) {
      appRegState.draft.missingMonth = getPrevMonthYm();
    }
  }

  showBanner('', '');
  hideRankMenu();
  syncModeChrome();
  syncFormFromDraft();
  renderSheet();
  if (!getLocalDirectoryEntries().length && typeof appRegState.deps.loadDirectory === 'function') {
    appRegState.deps.loadDirectory().catch(() => {});
  }
}

export function initApplicationsModule(deps = {}) {
  appRegState.deps = { ...appRegState.deps, ...deps };
  appRegState.els = {
    panel: $('apps-regular-resign-panel'),
    formTitle: $('app-reg-form-title'),
    formSub: $('app-reg-form-sub'),
    banner: $('app-reg-banner'),
    bannerText: $('app-reg-banner-text'),
    clock: $('app-reg-clock-input'),
    lookupBtn: $('app-reg-lookup-btn'),
    suggestions: $('app-reg-suggestions'),
    name: $('app-reg-name-input'),
    convertNameBtn: $('app-reg-convert-name-btn'),
    nameHint: $('app-reg-name-hint'),
    designationLabel: $('app-reg-designation-label'),
    designation: $('app-reg-designation-input'),
    designationToggle: $('app-reg-designation-toggle'),
    designationMenu: $('app-reg-designation-menu'),
    wantedRankWrap: $('app-reg-wanted-rank-wrap'),
    wantedRank: $('app-reg-wanted-rank-input'),
    wantedRankToggle: $('app-reg-wanted-rank-toggle'),
    wantedRankMenu: $('app-reg-wanted-rank-menu'),
    mobile: $('app-reg-mobile-input'),
    applicationDateWrap: $('app-reg-date-wrap'),
    applicationDate: $('app-reg-date-input'),
    effectiveDateWrap: $('app-reg-effective-date-wrap'),
    effectiveDate: $('app-reg-effective-date-input'),
    missingMonthWrap: $('app-reg-missing-month-wrap'),
    missingMonth: $('app-reg-missing-month-input'),
    reasonPresetsWrap: $('app-reg-reason-presets-wrap'),
    rejoinReasonPresetsWrap: $('app-reg-rejoin-reason-presets-wrap'),
    reasonWrap: $('app-reg-reason-wrap'),
    reasonLabel: $('app-reg-reason-label'),
    reason: $('app-reg-reason-input'),
    reasonPresets: Array.from(document.querySelectorAll('[data-reg-reason-preset]')),
    rejoinReasonPresets: Array.from(document.querySelectorAll('[data-rejoin-reason-preset]')),
    clearBtn: $('app-reg-clear-btn'),
    shareBtn: $('app-reg-share-btn'),
    pdfBtn: $('app-reg-pdf-btn'),
    printBtn: $('app-reg-print-btn'),
    rankDownOfficialBtn: $('app-reg-rankdown-official-btn'),
    sheet: $('app-reg-a4-sheet'),
    // Preview slots
    pDate: $('app-reg-p-date'),
    pSubject: $('app-reg-p-subject'),
    pBody1: $('app-reg-p-body-1'),
    pClosing: $('app-reg-p-closing'),
    pSigName: $('app-reg-p-sig-name'),
    pSigDesignation: $('app-reg-p-sig-desig'),
    pSigClock: $('app-reg-p-sig-clock'),
    pSigMobile: $('app-reg-p-sig-mobile')
  };

  if (!appRegState.els.panel) return;
  appRegState.initialized = true;
  const initHash = String(window.location.hash || '').toLowerCase();
  if (initHash === '#tools-applications-advance-resign') {
    appRegState.mode = 'advance';
  } else if (initHash === '#tools-applications-missing-guard-resign') {
    appRegState.mode = 'missing';
  } else if (initHash === '#tools-applications-rankdown') {
    appRegState.mode = 'rankdown';
  } else if (initHash === '#tools-applications-rejoin-missing-guard') {
    appRegState.mode = 'rejoin';
  }

  loadDraft();
  syncModeChrome();
  syncFormFromDraft();
  renderSheet();

  const bindings = [
    ['clock', appRegState.els.clock],
    ['name', appRegState.els.name],
    ['designation', appRegState.els.designation],
    ['wantedRank', appRegState.els.wantedRank],
    ['mobile', appRegState.els.mobile],
    ['applicationDate', appRegState.els.applicationDate],
    ['effectiveDate', appRegState.els.effectiveDate],
    ['missingMonth', appRegState.els.missingMonth],
    ['reason', appRegState.els.reason]
  ];
  bindings.forEach(([key, input]) => {
    if (!input) return;
    const onUpdate = (ev) => {
      if (key === 'effectiveDate') {
        appRegState.effectiveDateManual = Boolean(cleanVal(input.value));
      }
      if (key === 'wantedRank') {
        appRegState.wantedRankManual = Boolean(cleanVal(input.value));
      }
      readFieldChange(key, input.value);
      if (key === 'clock') updateSuggestions();
      if ((key === 'designation' || key === 'wantedRank') && ev && ev.type === 'input') {
        showRankMenu(key);
      }
      if (key === 'name') {
        appRegState.userEditedName = true;
        appRegState.convertedViaAi = false;
        if (!cleanVal(input.value)) appRegState.convertedFromEn = '';
        syncNameControls();
      }
      if (key === 'reason') syncFormFromDraft();
    };
    input.addEventListener('input', onUpdate);
    input.addEventListener('change', onUpdate);
  });

  [
    ['designation', appRegState.els.designation, appRegState.els.designationToggle, appRegState.els.designationMenu],
    ['wantedRank', appRegState.els.wantedRank, appRegState.els.wantedRankToggle, appRegState.els.wantedRankMenu]
  ].forEach(([kind, input, toggle, menu]) => {
    if (!input) return;
    input.addEventListener('focus', () => showRankMenu(kind, { showAll: true }));
    input.addEventListener('blur', () => setTimeout(() => hideRankMenu(kind), 180));
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        hideRankMenu(kind);
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        showRankMenu(kind, { showAll: true });
      }
    });
    if (toggle) {
      toggle.addEventListener('mousedown', (ev) => ev.preventDefault());
      toggle.addEventListener('click', () => {
        const isOpen = menu && !menu.classList.contains('hidden');
        if (isOpen) {
          hideRankMenu(kind);
        } else {
          input.focus();
          showRankMenu(kind, { showAll: true });
        }
      });
    }
  });

  if (appRegState.els.convertNameBtn) {
    appRegState.els.convertNameBtn.addEventListener('click', () => {
      const current = cleanVal(appRegState.draft.name || appRegState.els.name?.value);
      if (!current || !hasLatinLetters(current)) return;
      appRegState.nameLookupSeq += 1;
      const reqSeq = appRegState.nameLookupSeq;
      appRegState.userEditedName = false;
      appRegState.convertedViaAi = false;

      const converted = convertEnglishNameToBangla(current);
      if (converted) {
        appRegState.convertedFromEn = current;
        appRegState.draft.name = converted;
        saveDraft();
        syncFormFromDraft();
        renderSheet();
      }
      void refineEnglishNameWithWorkersAi(current, reqSeq);
    });
  }

  if (appRegState.els.clock) {
    appRegState.els.clock.addEventListener('focus', () => {
      if (appRegState.els.clock.value.trim()) updateSuggestions();
    });
    appRegState.els.clock.addEventListener('blur', () => {
      setTimeout(hideSuggestions, 160);
    });
    appRegState.els.clock.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        runAutoFill(appRegState.els.clock.value);
      }
    });
  }

  if (appRegState.els.lookupBtn) {
    appRegState.els.lookupBtn.addEventListener('click', () => runAutoFill());
  }

  appRegState.els.reasonPresets.forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = cleanVal(btn.getAttribute('data-reg-reason-preset'));
      if (!val) return;
      appRegState.draft.reason = val;
      saveDraft();
      syncFormFromDraft();
      renderSheet();
    });
  });

  appRegState.els.rejoinReasonPresets.forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = cleanVal(btn.getAttribute('data-rejoin-reason-preset'));
      if (!val) return;
      appRegState.draft.reason = val;
      saveDraft();
      syncFormFromDraft();
      renderSheet();
    });
  });

  if (appRegState.els.clearBtn) appRegState.els.clearBtn.addEventListener('click', resetForm);
  if (appRegState.els.shareBtn) appRegState.els.shareBtn.addEventListener('click', () => downloadPdf('share'));
  if (appRegState.els.printBtn) appRegState.els.printBtn.addEventListener('click', triggerPrint);
  if (appRegState.els.pdfBtn) appRegState.els.pdfBtn.addEventListener('click', () => downloadPdf('download'));

  window.addEventListener('g4s:open-resign-app', (ev) => {
    const rawMode = ev && ev.detail ? ev.detail.mode : 'regular';
    openResignMode(normalizeResignMode(rawMode));
  });

  window.addEventListener('g4s:open-regular-resign', () => {
    openResignMode('regular');
  });
}
