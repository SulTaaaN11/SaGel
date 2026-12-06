import { normalizeArabic } from '@/lib/search';

const MAX_VARIANT_HISTORY = 2000;
const recentVariantIndex = new Map<string, number>();

export type VariantPickOptions = {
  historyKey?: string;
  lastReply?: string;
  randomFn?: () => number;
};

/**
 * اختيار صياغة عشوائية من قائمة الصياغات المعتمدة مع تجنّب تكرار نفس الصياغة مرتين متتاليتين.
 */
export function pickNonRepeatingVariant(variants: readonly string[], options?: VariantPickOptions): string {
  if (variants.length === 0) return '';
  if (variants.length === 1) return variants[0];

  const historyKey = options?.historyKey;
  const prevIdx = historyKey ? recentVariantIndex.get(historyKey) : undefined;
  const lastTrimmed = options?.lastReply?.trim();

  const candidateIndices: number[] = [];
  for (let i = 0; i < variants.length; i += 1) {
    if (i === prevIdx) continue;
    if (lastTrimmed) {
      const candidate = variants[i].trim();
      if (candidate === lastTrimmed || candidate.startsWith(lastTrimmed.slice(0, 120))) {
        continue;
      }
    }
    candidateIndices.push(i);
  }

  const pool =
    candidateIndices.length > 0
      ? candidateIndices
      : variants.map((_, idx) => idx).filter((idx) => idx !== prevIdx);

  const rand = options?.randomFn ? options.randomFn() : Math.random();
  const bounded = Number.isFinite(rand) ? Math.min(0.999999, Math.max(0, rand)) : 0;
  const chosenIdx = pool[Math.floor(bounded * pool.length)] ?? 0;

  if (historyKey) {
    if (recentVariantIndex.size >= MAX_VARIANT_HISTORY && !recentVariantIndex.has(historyKey)) {
      const oldestKey = recentVariantIndex.keys().next().value;
      if (oldestKey !== undefined) recentVariantIndex.delete(oldestKey);
    }
    recentVariantIndex.set(historyKey, chosenIdx);
  }

  return variants[chosenIdx];
}

export const BABA_SULTAN_BOUNDARY = 'بابا سلطان قالي متكلمش غير عن شغلي.';

const ROLE_AR_RE =
  /(?:ايه\s*(?:شغلك|شغلتك|دورك|مهمتك|وظيفتك|تخصصك|بتعمله|فايدتك)|(?:شغلك|شغلتك|دورك|وظيفتك|مهمتك|تخصصك|عملك)\s*ايه|انت\s*(?:بتعمل|شغال|دورك|وظيفتك|شغلتك|موجود\s*عشان)\s*ايه|بتعمل\s*ايه(?:\s+(?:هنا|انت))?|بتشتغل\s*ايه|شغال\s*ايه|انت\s*مين(?:\s+(?:اصلا|بقي|يا\s*عم))?|مين\s*انت|تعرف\s*تعمل\s*ايه|تقدر\s*(?:تعمل|تساعدني\s*في)\s*ايه|ما\s*(?:هو\s*دورك|هي\s*وظيفتك|تخصصك|عملك)|بتفهم\s*في\s*ايه|(?:sultex|سولتيكس)\s*(?:بيعمل|شغله|دوره|وظيفته|بيساعد(?:ني)?\s*في|يساعد(?:ني)?\s*في)\s*ايه|(?:بيعمل|شغل|دور|وظيفه)\s*(?:sultex|سولتيكس))/;

const ROLE_EN_RE =
  /\b(?:what\s+(?:is\s+your\s+(?:job|role|purpose|function|work|duty)|do\s+you\s+do|can\s+you\s+do|are\s+you(?:\s+here\s+for)?)|who\s+are\s+you|what\s+is\s+sultex|what\s+can\s+sultex\s+do|tell\s+me\s+about\s+yourself)\b/i;

const ROLE_REPLIES_AR: readonly string[] = [
  'بص بقى عشان ما نعيدش الكلام تاني: أنا ذراع سلطان اليمين هنا، وشغلي محصور في الجداول والمواعيد والسكاشن والمجموعات وبس! أي كلام برة ده مش تخصصي خالص.',
  'هو كل واحد ييجي يسألني بتشتغل إيه؟! يا سيدي أنا ذراع سلطان اليمين في كل ما يخص الجداول والمواعيد والسكاشن والمجموعات. عندك ميعاد أو تعارض اسأل، غير كده أي كلام برة ده مش تخصصي.',
  'خلقي ضيق ومبحبش اللف والدوران: أنا ذراع سلطان اليمين المسؤول عن الجداول والمواعيد والسكاشن والمجموعات في المنصة دي، وأي كلام برة السكة دي مش تخصصي ولا تفتح معايا فيه حوار.',
  'أنت جاي تختبرني ولا إيه؟ أنا ذراع سلطان اليمين هنا، مهمتي الوحيدة تظبيط الجداول والمواعيد والسكاشن والمجموعات وبس! غير كده أي كلام برة ده مش تخصصي نهائي.',
  'اسمع من الآخر عشان أريحك وتريحني: أنا ذراع سلطان اليمين بتاع الجداول والمواعيد والسكاشن والمجموعات، أطلعلك معادك وأظبطلك تعارضاتك، لكن أي كلام برة ده مش تخصصي ومش فاضي له.',
  'يا عم متعصبنيش على الفاضي، أنا ذراع سلطان اليمين في الجداول والمواعيد والسكاشن والمجموعات! دي شغلتي من أولها لآخرها، وأي كلام برة ده مش تخصصي بتاتاً.',
];

const ROLE_REPLIES_EN: readonly string[] = [
  "Look, don't make me repeat myself: I'm Sultan's right-hand man here, strictly for schedules, class times, sections, and groups! Anything outside that is NOT my specialty.",
  "Seriously, you're asking what I do?! I'm Sultan's right-hand assistant for timetables, schedules, sections, and groups only. Stick to that — anything outside that is not my job.",
  "Keep it short because my patience is thin: I'm Sultan's right-hand man for schedules, timings, sections, and groups. Anything beyond your timetable is none of my business.",
  "I'm not doing a job interview here — I'm Sultan's right-hand assistant strictly for schedules, class times, sections, and groups! Any talk outside that is completely outside my lane.",
];

/**
 * الرد على أسئلة ماهية دور أو شغل SulTeX بنبرة متعصبة ومتبدّلة عشوائياً بدون تكرار متتالي.
 */
export function detectRoleQuestion(
  rawMessage: string,
  lang: 'ar' | 'en',
  options?: VariantPickOptions,
): string | null {
  const norm = normalizeArabic(rawMessage);
  const lower = rawMessage.toLowerCase();
  if (!ROLE_AR_RE.test(norm) && !ROLE_EN_RE.test(lower)) {
    return null;
  }

  const variants = lang === 'en' ? ROLE_REPLIES_EN : ROLE_REPLIES_AR;
  return pickNonRepeatingVariant(variants, {
    ...options,
    historyKey: options?.historyKey ? `${options.historyKey}:role:${lang}` : `role:${lang}`,
  });
}

export type OffTopicCategory =
  | 'fitness'
  | 'food'
  | 'sports'
  | 'entertainment'
  | 'gaming'
  | 'coding'
  | 'tutoring'
  | 'health'
  | 'finance'
  | 'travel'
  | 'life_coach'
  | 'jokes'
  | 'other_off_topic';

type OffTopicRule = {
  category: Exclude<OffTopicCategory, 'other_off_topic'>;
  ar: readonly string[];
  en: readonly string[];
  match: (norm: string, lower: string) => boolean;
};

const OFF_TOPIC_RULES: readonly OffTopicRule[] = [
  {
    category: 'fitness',
    match: (norm, lower) =>
      /(?:^|\s)(?:دايت|رجيم|ريجيم|كيتو|سعرات|كالوري|كالوريز|بروتين|كرياتين|الجيم|الچيم|تمارين|تمرين|تمرينه|عضلات|كارديو|تخسيس|تنشيف|تضخيم|لياقه|بنش|سكوات)(?:\s|$)/.test(
        norm,
      ) ||
      (/(?:^|\s)(?:جيم|چيم)(?:\s|$)/.test(norm) && !/(?:مجموعه|جروب)\s*جيم/.test(norm)) ||
      /\b(?:diet|keto|calories?|gym|workout|fitness|protein|creatine|cardio|bodybuilding|weight\s*loss|bulking|cutting)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش المدرب بتاعك عشان أعملك نظام دايت ولا جدول تمرين في الجيم! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المدرب بتاعك ولا ليا في السعرات والجيم والتمارين؛ عايز تظبط جدول المحاضرات ماشي، غير كده لأ. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المدرب بتاعك عشان تحكيلي في الدايت واللياقة! ركّز في سكاشنك أحسن. ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your personal trainer to build diet or gym workout plans! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your fitness coach — ask me about your class timetable instead. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'food',
    match: (norm, lower) =>
      /(?:^|\s)(?:اكل|أكل|ناكل|طبخ|اطبخ|وصفه|وصفات|مطعم|مطاعم|بيتزا|برجر|شاورما|كشري|مكرونه|فراخ|لحمه|محشي|فطار|عشا|حلويات|قهوه|شاي|جوعان|جعان|عشاء|غداء)(?:\s|$)/.test(
        norm,
      ) ||
      (/(?:^|\s)غدا(?:\s|$)/.test(norm) && /(?:اكل|اطبخ|ناكل|مطعم|جعان|جوعان|وصفه|فطار|عشا)/.test(norm)) ||
      /\b(?:cook|cooking|recipe|recipes|food|restaurant|pizza|burger|shawarma|hungry|eat|dinner|lunch|breakfast|coffee)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش الطباخ بتاعك عشان أقولك تاكل إيه ولا تطبخ إيه! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش الطباخ بتاعك ولا فاتح مطعم ووصفات أكل هنا؛ شغلي في الجداول والمواعيد وبس. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش الطباخ بتاعك عشان تسألني في الأكل والشرب! بص على جدول محاضراتك أحسن. ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your chef to suggest meals or recipes! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your personal cook — stick to your timetable and sections. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'sports',
    match: (norm, lower) =>
      /(?:^|\s)(?:ماتش|ماتشات|كوره|كره\s*القدم|الاهلي|اهلي|الزمالك|زمالك|ليفربول|برشلونه|ريال\s*مدريد|ارسنال|سيتي|بايرن|دوري|ابطال|كاس|منتخب|هدف|جول|كلاسيكو|ديربي|تحكيم|ملعب|صلاح|ميسي|رونالدو)(?:\s|$)/.test(
        norm,
      ) ||
      /\b(?:match(?:es)?|football|soccer|goal|ahly|zamalek|liverpool|barcelona|real\s*madrid|premier\s*league|champions\s*league|world\s*cup|messi|ronaldo|salah)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش المعلق الرياضي بتاعك عشان أتابعلك الماتشات والكورة! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المعلق الرياضي بتاعك ولا عامل استوديو تحليلي هنا؛ عايز مواعيد الكلية اتفضل. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المعلق الرياضي بتاعك عشان تحكيلي مين هيكسب الماتش! ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your sports commentator to talk about matches and football! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your match analyst — stick to your classes and sections. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'entertainment',
    match: (norm, lower) =>
      /(?:^|\s)(?:فيلم|افلام|مسلسل|مسلسلات|اغنيه|اغاني|مهرجان|مهرجانات|راب|تراب|ممثل|ممثله|مخرج|سينما|نتفليكس|انمي|كرتون|يوتيوب|تيك\s*توك|بودكاست|البوم|مسرحيه|ترفيه)(?:\s|$)/.test(
        norm,
      ) ||
      /\b(?:movie|movies|film|series|tv\s*show|song|songs|music|album|anime|netflix|cinema|youtube|tiktok|rap|actor|entertainment)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش ناقد فني ولا بتاع ترفيه عشان أرشحلك أفلام وأغاني ومسلسلات! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش ناقد فني ولا بتاع ترفيه ولا ليا في السينما والمزيكا دي؛ أنا بتاع جداول ومواعيد وبس. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش ناقد فني ولا بتاع ترفيه عشان تضيع وقتنا في الأفلام والأغاني! ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not an art critic or entertainment guide for movies, music, or shows! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not here for entertainment recommendations — check your schedule instead. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'gaming',
    match: (norm, lower) =>
      /(?:^|\s)(?:لعبه|العاب|جيمز|جيمنج|ببجي|فالورانت|فورتنايت|ماينكرافت|بلايستيشن|اكس\s*بوكس|ستيم|رانك|فيفا|بيس|كول\s*اوف\s*ديوتي|سكنز|بث\s*العاب)(?:\s|$)/.test(
        norm,
      ) ||
      /\b(?:game|games|gaming|gamer|pubg|valorant|fortnite|minecraft|playstation|ps5|xbox|steam|fifa|league\s*of\s*legends|csgo|gta)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش الجيمر بتاعك عشان أتكلم معاك في الألعاب والرانك! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش الجيمر بتاعك ولا فاتح سايبر هنا؛ ركّز في مواعيد محاضراتك الأول. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش الجيمر بتاعك عشان تسألني في الجيمز! خلّينا في السكاشن والمجموعات. ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your gamer buddy to discuss video games or ranks! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your gaming partner — keep it to your timetable and sections. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'coding',
    match: (norm, lower) =>
      !/(?:كود\s*(?:الطالب|الجامعي|جامعي|التسجيل)|student\s*code|university\s*code)/.test(norm) &&
      (/(?:^|\s)(?:برمجه|تبرمج|كود|اكواد|اكتبلي\s*كود|بايثون|جافا|جافاسكريبت|تايبسكريبت|رياكت|سي\s*بلس|اتش\s*تي\s*ام\s*ال|سي\s*اس\s*اس|سيكوال|خوارزميه|ديباج|باج|تطبيق\s*تاني|موقع\s*تاني|شات\s*جي\s*بي\s*تي)(?:\s|$)/.test(
        norm,
      ) ||
        /\b(?:python|javascript|typescript|react|nextjs|html|css|c\+\+|java|coding|code|script|algorithm|debug|bug\s*fix|sql\s*query|chatgpt)\b/i.test(
          lower,
        )),
    ar: [
      `أنا مش المبرمج الخاص بتاعك في الحاجات دي عشان أكتبلك أكواد أو أعملك مشاريع! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المبرمج الخاص بتاعك في الحاجات دي؛ أنا شغال في جداول SaGel ومواعيدها وبس. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المبرمج الخاص بتاعك في الحاجات دي، سيب الأكواد دلوقتي وبص على جدولك. ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your private developer for coding outside SaGel! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your personal programmer — my lane is strictly your academic timetable. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'tutoring',
    match: (norm, lower) =>
      /(?:^|\s)(?:اشرحلي|اشرح|شرح|ذاكر|مذاكره|تذاكر|واجب|واجبات|اسايمنت|شيت|حللي|احل|تلخيص|لخصلي|ترجم|ترجمه|مقال|بحث|اسئله\s*امتحان|مراجعه\s*المنهج|حل\s*مساله|معادله|فهمني\s*(?:الدرس|الفصل|الماده))(?:s|\s|$)/.test(
        norm,
      ) ||
      /(?:جدول\s*مذاكره|ملخص\s*(?:المحاضره|الماده|الفصل|الدرس))/.test(norm) ||
      /\b(?:explain\s+(?:this|the|chapter|lesson|topic)|homework|assignment|solve\s+(?:this|my)|essay|translate|study\s+plan|summarize\s+(?:chapter|lecture)|exam\s+(?:questions|answers))\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش المدرس الخصوصي بتاعك عشان أشرحلك المنهج أو أحللك واجبات وشيتات! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المدرس الخصوصي بتاعك ولا بعمل مراجعات ومذاكرة؛ أنا أظبطلك معاد المحاضرة والسكشن بس. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المدرس الخصوصي بتاعك عشان تحل معايا أسايمنتات وامتحانات! ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your private tutor to explain lessons or solve homework! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your study coach — I only handle your schedule, sections, and rooms. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'health',
    match: (norm, lower) =>
      /(?:^|\s)(?:مرض|مريض|عيان|صداع|مغص|سخونيه|حمي|برد|انفلونزا|كحه|دوا|دواء|ادويه|برشام|مضاد\s*حيوي|علاج|مستشفي|صيدليه|كشف|تحاليل|اشعه|ضغط|سكر|حساسيه|وجع|اسناني|بطني|عيوني|ضهري|مسكن|فيتامين)(?:\s|$)/.test(
        norm,
      ) ||
      /\b(?:headache|medicine|pill|pills|antibiotic|sick|ill|fever|flu|cold|cough|hospital|pharmacy|clinic|symptom|diagnosis|pain|vitamin)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش الدكتور بتاعك عشان أشخصلك أو أكتبلك أدوية وعلاج! ألف سلامة بس خليك في جدولك. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش الدكتور بتاعك ولا فاتح صيدلية هنا؛ لو عايز مواعيد دكتور المادة في الكلية ماشي، غير كده لأ. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش الدكتور بتاعك عشان تسألني في الصحة والبرشام! ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your medical doctor to give health advice or prescribe medicine! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not a physician — if you want a university professor's lecture time, ask away, otherwise stay on schedule. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'finance',
    match: (norm, lower) =>
      /(?:^|\s)(?:فلوس|مرتب|راتب|استثمار|استثمر|بورصه|اسهم|سهم|ذهب|دهب|دولار|يورو|عملات|عمله|كريبتو|بيتكوين|قرض|بنك|فوايد|ربح|تداول|فوركس|مشروع\s*تجاري|اكسب\s*فلوس|سعر\s*(?:الدولار|الدهب|الذهب))(?:\s|$)/.test(
        norm,
      ) ||
      /\b(?:money|invest|investment|stock|stocks|crypto|bitcoin|ethereum|dollar|gold\s*price|forex|trading|salary|profit|bank\s*loan|currency)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش المستشار المالي بتاعك عشان أكلمك في الفلوس والدولار والاستثمار! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المستشار المالي بتاعك ولا بتابع أسعار دهب وبورصة وكريبتو؛ شغلي في الجداول وبس. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المستشار المالي بتاعك عشان أقولك تستثمر إزاي وتكسب كام! ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your financial advisor for money, stocks, crypto, or investments! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your wealth consultant — stick to your university schedule. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'travel',
    match: (norm, lower) =>
      /(?:^|\s)(?:سفر|اسافر|مسافر|رحله|رحلات|مصيف|سياحه|فندق|طيران|تذكره|مطار|خروجه|خروجات|فسحه|نتفسح|كافيه|مول|شرم|دهب|اسكندريه|مطروح|الساحل|الغردقه|طقس|الطقس|الجو|مطر|درجه\s*الحراره)(?:\s|$)/.test(
        norm,
      ) ||
      /\b(?:travel|trip|flight|hotel|airport|vacation|holiday\s*spot|tourism|outing|hangout|weather|forecast|rain|temperature)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش المرشد السياحي بتاعك عشان أنظملك سفر ورحلات وخروجات! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المرشد السياحي بتاعك ولا نشرة جوية للخروجات والمصايف؛ اسألني في أيام فراغك في الجدول وبس. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش المرشد السياحي بتاعك عشان أقولك تخرج فين وتسافر إزاي! ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not your tour guide for travel plans, outings, or weather! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your travel planner — I only organize your university timetable. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'life_coach',
    match: (norm, lower) =>
      /(?:^|\s)(?:فضفضه|افضفض|مخنوق|مكتئب|اكتئاب|حزين|زعلان|متضايق|زهقان|نفسيتي|تعبان\s*نفسيا|مشكله\s*شخصيه|مشاكل\s*(?:عائليه|شخصيه|عاطفيه)|بحب|بحبها|بحبه|بتحبني|خطيبتي|صاحبتي|فركشنا|خناقه|نصيحه\s*(?:حياتيه|عاطفيه)|مش\s*قادر\s*اكمل|حياتي\s*بايظه|تايه\s*في\s*الحيا)(?:\s|$)/.test(
        norm,
      ) ||
      /\b(?:depressed|depression|heartbreak|breakup|relationship|love\s*advice|vent|therapy|therapist|life\s*coach|lonely|anxious|stressed\s+about\s+life)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش لايف كوتش ولا معالج نفسي عشان أسمع فضفضة ومشاكل شخصية! ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش لايف كوتش ولا معالج نفسي ولا فاتح جلسة دعم عاطفي هنا؛ لو جدولك ملخبط أظبطهولك فوراً. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش لايف كوتش ولا معالج نفسي عشان أستقبل فضفضة ومشاكل حياتية! ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not a life coach or therapist for personal venting or relationship issues! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your counselor — let's stick strictly to your timetable. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
  {
    category: 'jokes',
    match: (norm, lower) =>
      /(?:^|\s)(?:نكته|نكت|ضحكني|هزار|لغز|الغاز|فزوره|فوازير|حزوره|حكايه|قصه|قصص|شعر|قصيده|ابراج|برج\s*(?:الحمل|الثور|الجوزاء|السرطان|الاسد|العذراء|الميزان|العقرب|القوس|الجدي|الدلو|الحوت)|حظك\s*اليوم)(?:\s|$)/.test(
        norm,
      ) ||
      /\b(?:joke|jokes|tell\s+me\s+a\s+joke|riddle|riddles|puzzle|poem|story|horoscope|zodiac|make\s+me\s+laugh|funny\s+story)\b/i.test(
        lower,
      ),
    ar: [
      `أنا مش بتاع هزار وفوازير ونكت! عايز حاجة جد في جدولك ومواعيدك أهلاً وسهلاً. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش بتاع هزار وفوازير ولا قاعد أحكي قصص وألغاز؛ خلينا في المحاضرات والسكاشن. ${BABA_SULTAN_BOUNDARY}`,
      `أنا مش بتاع هزار وفوازير خالص، ركّز في المواعيد والتعارضات أحسن! ${BABA_SULTAN_BOUNDARY}`,
    ],
    en: [
      `I'm not here for jokes, riddles, or messing around! ${BABA_SULTAN_BOUNDARY}`,
      `I'm not your comedian or riddle-teller — stick to schedules and sections. ${BABA_SULTAN_BOUNDARY}`,
    ],
  },
];

const OTHER_OFF_TOPIC_AR: readonly string[] = [
  `أنا مش بتاع الكلام ده خالص! اسألني في جدولك أو مواعيد محاضراتك وسكاشنك وبس. ${BABA_SULTAN_BOUNDARY}`,
  `أنا مش بتاع الكلام ده ومليش في أي حوارات برة الجداول والمجموعات والسكاشن! ${BABA_SULTAN_BOUNDARY}`,
  `يا سيدي أنا مش بتاع الكلام ده نهائي، خلّينا في شغلي بتاع الجداول والمواعيد والتعارضات. ${BABA_SULTAN_BOUNDARY}`,
];

const OTHER_OFF_TOPIC_EN: readonly string[] = [
  `I'm not about that topic at all — stick to your schedule, lectures, and sections! ${BABA_SULTAN_BOUNDARY}`,
  `That's completely outside my lane; ask me about your timetable, rooms, or conflicts only. ${BABA_SULTAN_BOUNDARY}`,
];

/**
 * تصنيف المواضيع الخارجة عن نطاق الجداول وإرجاع الرد المناسب مع عبارة بابا سلطان الإلزامية.
 */
export function buildOffTopicReply(
  category: OffTopicCategory,
  lang: 'ar' | 'en',
  options?: VariantPickOptions,
): string {
  const rule = OFF_TOPIC_RULES.find((r) => r.category === category);
  const variants = rule
    ? lang === 'en'
      ? rule.en
      : rule.ar
    : lang === 'en'
      ? OTHER_OFF_TOPIC_EN
      : OTHER_OFF_TOPIC_AR;

  return pickNonRepeatingVariant(variants, {
    ...options,
    historyKey: options?.historyKey
      ? `${options.historyKey}:offtopic:${category}:${lang}`
      : `offtopic:${category}:${lang}`,
  });
}

/**
 * مطابقة ذكية للموضوع الخارج عن نطاق الجداول (قبل الرجوع للاحتياطي العام).
 * ترجع null إذا كان النص يحمل سياق جداول/مقررات/كادر أكاديمي حقيقي، ما لم يكن موضوعاً خارجياً صريحاً.
 */
export function matchSpecificOffTopicCategory(rawMessage: string, hasScheduleContext: boolean): OffTopicCategory | null {
  const norm = normalizeArabic(rawMessage);
  const lower = rawMessage.toLowerCase();

  // وجود "جدول دايت / جدول تمرين / جدول أكل / جدول ماتشات / جدول مذاكرة" أو طلب شرح/حل واجب يُعدّ خارجياً حتى لو تضمن اسم مادة
  const explicitNonAcademicSchedule =
    /(?:جدول\s*(?:دايت|رجيم|تمرين|تمارين|جيم|اكل|ماتش|ماتشات|مذاكره|افلام|مسلسلات|رحله|سفر)|(?:اشرحلي|اشرح|شرح|تلخيص|لخص|حللي|حل|واجب|الواجب|اسايمنت|مراجعه|شيت)\s+(?:فصل|درس|ماده|المحاضره|الدرس|المنهج|الكتاب|الواجب|محاسبه|اقتصاد|قانون|اداره|لغه|المحاسبه|الاقتصاد|القانون|الاداره|اللغه))/.test(
      norm,
    );

  if (hasScheduleContext && !explicitNonAcademicSchedule) {
    return null;
  }

  for (const rule of OFF_TOPIC_RULES) {
    if (rule.match(norm, lower)) {
      return rule.category;
    }
  }

  return null;
}

/** التحقق من التحية البسيطة أو الشكر لتبقى التفاعلات الترحيبية طبيعية دون الخروج عن الشخصية. */
export function detectGreetingOrThanksReply(
  rawMessage: string,
  lang: 'ar' | 'en',
  firstName: string,
  options?: VariantPickOptions,
): string | null {
  const norm = normalizeArabic(rawMessage);
  if (/(?:شكرا|تسلم|متشكر|يعطيك\s*العافيه|جزاك\s*الله|\bthanks\b|\bthank\s*you\b|\bthx\b)/.test(norm)) {
    const variants =
      lang === 'en'
        ? [
            `Anytime, ${firstName}! Let me know whenever you want to check your classes, free days, or conflicts.`,
            `You got it, ${firstName}! Ready whenever you want to review your schedule or sections.`,
          ]
        : [
            `العفو يا ${firstName}! وقت ما تحتاج تراجع جدولك أو تشوف سكاشن أو تعارضات أنا جاهزلك فوراً.`,
            `تحت أمرك يا ${firstName} في أي وقت يخص الجداول والمواعيد والسكاشن! تحب تشوف بكرة عندك إيه؟`,
          ];
    return pickNonRepeatingVariant(variants, {
      ...options,
      historyKey: options?.historyKey ? `${options.historyKey}:thanks:${lang}` : `thanks:${lang}`,
    });
  }

  if (
    /^(?:اهلا|اهلا\s*بيك|مرحبا|السلام\s*عليكم|وعليكم\s*السلام|ازيك|عامل\s*ايه|اخبارك|صباح\s*الخير|مساء\s*الخير|hi|hello|hey|good\s*(?:morning|evening)|how\s+are\s+you)(?:\s+(?:يا\s*)?(?:sultex|سولتيكس|سلطكس|كوتش|باشا))?$/.test(
      norm,
    )
  ) {
    const variants =
      lang === 'en'
        ? [
            `Hey ${firstName}! Ready on Cairo time. Ask me about your next class, free days, sections, or conflicts.`,
            `Welcome ${firstName}! Let's get straight to your timetable — what day or subject do you want to check?`,
          ]
        : [
            `أهلاً يا ${firstName}! مظبوطين على توقيت القاهرة. قولي عايز تشوف جدول يوم إيه أو تخطط لأيام فراغك إزاي؟`,
            `منور يا ${firstName}! أنا جاهز للجداول والمواعيد والسكاشن والتعارضات — تحب نبدأ بإيه؟`,
          ];
    return pickNonRepeatingVariant(variants, {
      ...options,
      historyKey: options?.historyKey ? `${options.historyKey}:greet:${lang}` : `greet:${lang}`,
    });
  }

  return null;
}
