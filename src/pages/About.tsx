import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Button from "../components/Button";
import { useTranslation } from "../lib/LanguageContext";
import marrakech from "../assets/about/marrakech.jpg";
import kyoto from "../assets/about/kyoto.jpg";
import highlands from "../assets/about/highlands.jpg";
import maldives from "../assets/about/maldives.jpg";

const SECTIONS = [
  {
    title: "A trip that fits you",
    titleAr: "رحلة تناسبك",
    body: "Start with your destination, travel dates, interests, budget and pace. Choose the places yourself or let Battuta put an itinerary together for you. Keep your itinerary handy and share it with the people you're travelling with.",
    bodyAr: "ابدأ بتحديد وجهتك، ومواعيد السفر، واهتماماتك، وميزانيتك والوتيرة التي تفضّلها. اختر الأماكن بنفسك أو دع بطوطة يعدّ لك برنامج الرحلة. احتفظ به في مكان واحد وشاركه مع من يسافر معك.",
    image: marrakech,
  },
  {
    title: "Get to know the places you visit",
    titleAr: "تعرّف على الأماكن التي تزورها",
    body: "A historic market, a quiet neighbourhood or a building with an unexpected past can all be worth a detour. Use Explore to find places that interest you and learn about their cultural and historical significance. Battuta can also alert you when you're near an interesting cultural site.",
    bodyAr: "قد تقودك جولة قصيرة إلى سوق تاريخي، أو حي هادئ، أو مبنى يحمل حكاية لم تعرفها من قبل. استخدم خاصية الاستكشاف للعثور على الأماكن التي تهمك والتعرّف على أهميتها الثقافية والتاريخية. ويمكن لبطوطة تنبيهك عند الاقتراب من موقع ثقافي يستحق الزيارة.",
    image: kyoto,
  },
  {
    title: "Leave room for spontaneity",
    titleAr: "اترك مجالًا للعفوية",
    body: "Some days you want a schedule. Other days you'd rather decide over breakfast. Use Battuta with a full itinerary or simply open Explore to see what's nearby. If your day takes a different turn, ask Battuta for alternatives.",
    bodyAr: "في بعض الأيام، قد تفضّل الالتزام ببرنامج واضح، وفي أيام أخرى قد تترك القرار لوقت الإفطار. استخدم بطوطة مع برنامج رحلة متكامل أو افتح خاصية الاستكشاف لمعرفة ما حولك. وإذا تغيّرت خططك، اطلب من بطوطة اقتراح بدائل.",
    image: highlands,
  },
  {
    title: "Why the name Battuta?",
    titleAr: "لماذا اخترنا اسم بطوطة؟",
    body: "We named Battuta after Ibn Battuta, the traveller whose curiosity inspired us. Battuta Huna means \"Battuta is here\" in Arabic. It's a name that feels right for a travel companion you can take anywhere.",
    bodyAr: "استلهمنا اسم بطوطة من الرحّالة ابن بطوطة وفضوله في السفر. «بطوطة هنا» اسم يعكس فكرتنا: رفيق للسفر يمكنك الاستعانة به أينما كنت.",
    image: maldives,
  },
];

function SectionCard({ section, expanded }: { section: (typeof SECTIONS)[number]; expanded: boolean }) {
  const { language } = useTranslation();
  const title = language === "ar" ? section.titleAr : section.title;
  const body = language === "ar" ? section.bodyAr : section.body;
  return (
    <div className="absolute inset-0 p-5 flex flex-col justify-end overflow-hidden">
      <p className="font-heading font-semibold text-white text-xl leading-snug">{title}</p>
      <div
        className="overflow-hidden transition-[max-height,opacity] duration-300 ease-out"
        style={{ maxHeight: expanded ? 400 : 0, opacity: expanded ? 1 : 0 }}
      >
        <p className="mt-3 text-white/85 text-base leading-relaxed">{body}</p>
      </div>
    </div>
  );
}

function SectionsAccordion() {
  const [hovered, setHovered] = useState<number | null>(null);

  return (
    <div className="hidden md:flex gap-3 h-[520px]">
      {SECTIONS.map((section, i) => (
        <div
          key={section.title}
          className="relative overflow-hidden rounded-[20px] cursor-default bg-cover bg-center transition-[flex-grow] duration-500 ease-out"
          style={{ backgroundImage: `url(${section.image})`, flexGrow: hovered === i ? 2 : 1, flexBasis: 0 }}
          onMouseEnter={() => setHovered(i)}
          onMouseLeave={() => setHovered(null)}
        >
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
          <SectionCard section={section} expanded={hovered === i} />
        </div>
      ))}
    </div>
  );
}

function SectionsStack() {
  const { language } = useTranslation();
  return (
    <div className="md:hidden flex flex-col gap-3">
      {SECTIONS.map((section) => (
        <div key={section.title} className="relative rounded-[20px] overflow-hidden p-5 bg-cover bg-center" style={{ backgroundImage: `url(${section.image})` }}>
          <div className="absolute inset-0 bg-black/25" />
          <div className="relative">
            <p className="font-heading font-semibold text-white text-xl leading-snug">
              {language === "ar" ? section.titleAr : section.title}
            </p>
            <p className="mt-3 text-white/85 text-base leading-relaxed">
              {language === "ar" ? section.bodyAr : section.body}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function About() {
  const navigate = useNavigate();
  const { t } = useTranslation();

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-[1040px] px-6 pt-16 sm:pt-20">
        <h1 className="font-heading font-semibold text-3xl sm:text-4xl text-text-primary">{t("about.title")}</h1>

        <div className="mt-8 flex flex-col gap-5 text-[15px] sm:text-base leading-relaxed text-text-secondary">
          <p>{t("about.intro1")}</p>
          <p>{t("about.intro2")}</p>
          <p>{t("about.intro3")}</p>
        </div>
      </div>

      <div className="max-w-[1040px] px-6 mt-10">
        <SectionsAccordion />
        <SectionsStack />
      </div>

      <div className="max-w-[680px] px-6 pt-16 pb-16 sm:pb-20">
        <div className="flex justify-start">
          <Button variant="orange" onClick={() => navigate("/plan")}>
            {t("landing.startPlanning")}
          </Button>
        </div>
      </div>
    </div>
  );
}
