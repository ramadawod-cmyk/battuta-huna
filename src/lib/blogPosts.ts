export type BlogPost = {
  slug: string;
  title: string;
  titleAr: string;
  excerpt: string;
  excerptAr: string;
  date: string;
  readMinutes: number;
  tag: string;
  tagAr: string;
  image: string;
  paragraphs: string[];
  paragraphsAr: string[];
};

import marrakech from "../assets/about/marrakech.jpg";
import kyoto from "../assets/about/kyoto.jpg";
import highlands from "../assets/about/highlands.jpg";

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "who-was-ibn-battuta",
    title: "Ibn Battuta: A pilgrimage that led to three decades of travel",
    titleAr: "ابن بطوطة: رحلة حج وبداية ثلاثة عقود من السفر",
    excerpt:
      "He left Tangier for Mecca in 1325 and spent much of the next three decades travelling. Here's how his story inspired Battuta Huna.",
    excerptAr:
      "غادر طنجة إلى مكة عام 1325، وقضى نحو ثلاثة عقود في الترحال. فما علاقة رحلته باسم بطوطة هنا؟",
    date: "2026-06-02",
    readMinutes: 5,
    tag: "History",
    tagAr: "تاريخ",
    image: marrakech,
    paragraphs: [
      "In 1325, a young Moroccan scholar named Ibn Battuta left Tangier to perform Hajj in Mecca. He returned to Morocco in 1349, then set off on further journeys. Over nearly three decades of travel, he covered an estimated 120,000 kilometres. His account describes journeys through parts of Africa, Europe and Asia, including China.",
      "His travels gave him opportunities to study and work. Along the way, he sought out scholars and spent several years in Delhi, where he served as a judge. His recollections offer glimpses of religious traditions, court life and the people he met. They help us understand how travel and daily life worked in a world long before modern transport.",
      "When he returned to Morocco in 1354, its ruler asked him to recount his travels. He dictated his memories to the scholar Ibn Juzayy, who helped turn them into the book now known as the Rihla. Although historians question some details, it remains an important account of the medieval world and the remarkable distances people could travel at the time.",
      "That curiosity inspired the name Battuta Huna, which means \"Battuta is here\" in Arabic. Our travel planner helps you organise the places you want to visit while leaving room to discover others along the way. A little curiosity can change the course of a trip.",
    ],
    paragraphsAr: [
      "غادر ابن بطوطة، وهو شاب مغربي درس الفقه، مدينة طنجة عام 1325 قاصدًا مكة لأداء فريضة الحج. عاد إلى المغرب عام 1349، ثم انطلق في رحلات أخرى. وعلى مدى نحو ثلاثة عقود من السفر، قطع مسافة تُقدّر بنحو 120 ألف كيلومتر. ويروي في كتابه أسفاره عبر أجزاء من أفريقيا وأوروبا وآسيا، وصولًا إلى الصين.",
      "أتاحت له أسفاره فرصًا للتعلّم والعمل. فسعى إلى لقاء العلماء، وأقام سنوات في دلهي حيث عمل قاضيًا. وتقدّم لنا رواياته لمحات عن التقاليد الدينية والحياة في بلاط الحكّام والشخصيات التي التقاها، وتساعدنا على فهم السفر والحياة اليومية قبل ظهور وسائل النقل الحديثة.",
      "عند عودته إلى المغرب عام 1354، طلب منه السلطان أن يروي ما شهده خلال أسفاره. فأملى ذكرياته على الأديب ابن جزي، الذي تولّى تدوينها في الكتاب المعروف اليوم بـ«الرحلة». ورغم أن المؤرخين يناقشون دقة بعض تفاصيله، فإنه لا يزال مصدرًا مهمًا للتعرّف على العالم في العصور الوسطى ومدى المسافات التي كان المسافرون يقطعونها آنذاك.",
      "استلهمنا اسم «بطوطة هنا» من ذلك الفضول. ومن خلال مساعدنا لتخطيط السفر، يمكنك تنظيم زياراتك للأماكن التي ترغب في رؤيتها وترك مجال لاكتشاف أماكن أخرى في الطريق. فأحيانًا يغيّر الفضول مسار الرحلة بالكامل.",
    ],
  },
  {
    slug: "plan-trips-around-culture-not-just-landmarks",
    title: "How to plan a trip around local culture",
    titleAr: "كيف تخطّط لرحلة تستكشف فيها ثقافة المكان؟",
    excerpt:
      "A good itinerary can take you from familiar landmarks into the neighbourhoods, markets and everyday places that give a city its character.",
    excerptAr:
      "يمكن لبرنامج رحلة مدروس أن يقودك من المعالم الشهيرة إلى الأحياء والأسواق والأماكن اليومية التي تمنح المدينة طابعها الخاص.",
    date: "2026-06-18",
    readMinutes: 4,
    tag: "Travel tips",
    tagAr: "نصائح سفر",
    image: kyoto,
    paragraphs: [
      "Start with the places you already know you want to visit. Perhaps there's a famous monument, a museum or a particular neighbourhood on your list. Before you fill the rest of your day, look at what's nearby. Some of the places that tell you the most about a city may be a short walk from its busiest attractions.",
      "Try clustering your visits by neighbourhood rather than crossing the city for every stop. A morning at a historic market could lead naturally to a nearby craft workshop or café. Reading a little about the area's history beforehand gives the places you visit more context and can help you decide what to see next.",
      "Leave some flexibility in your itinerary. Check opening hours and travel times for your key visits, then leave a stretch of time for wandering. If you come across something interesting, you won't have to rush past it to make your next appointment.",
      "You can use Battuta to build a day-by-day itinerary around your interests and explore beyond it whenever you like. The nearby discovery alerts can help you spot cultural places you might otherwise pass. Choose the places you care about most, and give yourself time to enjoy them.",
    ],
    paragraphsAr: [
      "ابدأ بالأماكن التي تعرف أنك ترغب في زيارتها، كمعلم شهير أو متحف أو حي معين. وقبل أن تملأ بقية يومك بالزيارات، تعرّف على ما حول هذه الأماكن. فقد تجد ما يعرّفك على المدينة عن قرب على مسافة قصيرة من أشهر معالمها السياحية.",
      "حاول تنظيم زياراتك بحسب الأحياء بدلًا من التنقل بين أطراف المدينة طوال اليوم. يمكنك مثلًا قضاء الصباح في سوق تاريخي، ثم زيارة ورشة حرفية أو مقهى قريب. واقرأ قليلًا عن تاريخ المنطقة قبل زيارتها، لتفهم ما تراه وتختار وجهتك التالية عن معرفة.",
      "اترك بعض المرونة في برنامجك. تحقّق من ساعات العمل وأوقات التنقل للأماكن التي لا تريد تفويتها، ثم خصّص وقتًا للتجول دون جدول محدد. وهكذا، إذا صادفت مكانًا أثار اهتمامك، لن تضطر إلى تجاوزه مسرعًا للحاق بموعدك التالي.",
      "مع بطوطة، يمكنك إعداد برنامج يومي يتوافق مع اهتماماتك واستكشاف أماكن أخرى خارج البرنامج متى شئت. وتساعدك تنبيهات الأماكن القريبة على ملاحظة مواقع ثقافية قد تمرّ بها دون انتباه. اختر الأماكن التي تهمك واترك لنفسك وقتًا للاستمتاع بها.",
    ],
  },
  {
    slug: "five-cultural-sites-you-might-walk-past",
    title: "Five types of cultural places you might walk past",
    titleAr: "خمسة أنواع من الأماكن الثقافية قد تمرّ بها دون أن تنتبه",
    excerpt:
      "Look beyond famous landmarks for old markets, craft workshops, courtyards, house museums and historic places of worship. Here's how to spot places worth a closer look.",
    excerptAr:
      "بعيدًا عن المعالم الشهيرة، ابحث عن الأسواق القديمة، وورش الحرف التقليدية، والأفنية التاريخية، والمنازل التي تحوّلت إلى متاحف، ودور العبادة التاريخية. إليك كيف تلاحظ هذه الأماكن التي تستحق الزيارة.",
    date: "2026-07-05",
    readMinutes: 6,
    tag: "Discovery",
    tagAr: "استكشاف",
    image: highlands,
    paragraphs: [
      "Sometimes the entrance to an interesting place is an ordinary-looking door or an unassuming sign. The next time you're exploring a city, look out for these five types of places. They can reveal aspects of its local history that a quick visit to the main attractions might not.",
      "First, look for old covered markets, where traditional architecture and local commerce often meet. Second, seek out craft workshops open to visitors and watch how traditional skills are practised. Third, look for historic courtyards inside public museums, galleries or cultural centres; they may be invisible from the street.",
      "Fourth, consider a house museum, where rooms and furnishings can show how people once lived. Fifth, look for historic places of worship, which can offer insight into local religious traditions and architecture. Check visiting hours and access rules first, especially where people still use these spaces for worship.",
      "Explore a neighbourhood at your own pace, read visitor information signs and check which places are open to the public. Battuta's Explore feature can help you find cultural places nearby and notify you when you're close to one. You may discover something you would otherwise never have thought to look for.",
    ],
    paragraphsAr: [
      "أحيانًا يكون مدخل مكان مثير للاهتمام مجرد باب عادي أو لافتة بسيطة. في المرة القادمة التي تتجول فيها بمدينة جديدة، انتبه إلى هذه الأنواع الخمسة من الأماكن. فقد تكشف لك جوانب من تاريخ المدينة لا تراها خلال زيارة سريعة لمعالمها الرئيسية.",
      "أولًا، ابحث عن الأسواق القديمة المسقوفة، حيث تلتقي العمارة التقليدية بالحياة التجارية. ثانيًا، توجّه إلى ورش الحرف التقليدية المفتوحة للزوار وشاهد كيف يمارس الحرفيون أعمالهم. وثالثًا، انتبه إلى الأفنية التاريخية داخل المتاحف والمعارض والمراكز الثقافية، فقد لا تستطيع رؤيتها من الشارع.",
      "رابعًا، يمكنك زيارة المنازل التاريخية التي تحوّلت إلى متاحف، والتعرّف من خلال غرفها وأثاثها على حياة الناس في الماضي. أما النوع الخامس فهو دور العبادة التاريخية، التي تساعدك على فهم التقاليد الدينية المحلية وفن العمارة. تحقّق من مواعيد الزيارة والتعليمات قبل الدخول، خاصةً إذا كان المكان لا يزال يُستخدم للعبادة.",
      "تجوّل في الحي على مهل، واقرأ اللوحات التعريفية وتحقّق من الأماكن المفتوحة للزوار. ويمكن لخاصية الاستكشاف في بطوطة مساعدتك على العثور على المواقع الثقافية القريبة وتنبيهك عند الاقتراب منها. قد تكتشف بهذه الطريقة مكانًا لم يخطر ببالك البحث عنه.",
    ],
  },
];

export function getBlogPost(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((post) => post.slug === slug);
}
