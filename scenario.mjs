const english = [
  { name:"Navigators", theme:"Guidance", situation:"I need to make a difficult decision.", tasks:[
    ["A light for the road","Psalm 119:105","What guides the writer's feet?","text",["god's word","your word","word","scripture"],"Read the first words of the verse.","Light"],
    ["A better foundation","Matthew 7:24–27","What did the wise builder build his house on?","text",["rock","the rock"],"Compare where each builder put his house.","Foundation"],
    ["A decision this week","Matthew 7:24","Give one example of hearing Jesus' words and putting them into practice.","review",[],"Think of a real choice at school, home, or with friends.","Direction"]
  ]},
  { name:"Scholars", theme:"Instruction", situation:"I want to learn how to live well.", tasks:[
    ["Good for teaching","2 Timothy 3:16","Which source does this verse say is useful for teaching?","text",["scripture","all scripture","the scriptures","the bible"],"Look at the subject of the sentence.","Teaching"],
    ["Listen and act","James 1:22","What should you be in addition to a hearer?","text",["a doer","doer","a doer of the word","doers","doers of the word"],"Look for the opposite of merely listening.","Action"],
    ["Look inside","Hebrews 4:12","What can God's word discern about the heart? Explain in your own words.","review",[],"Read the end of the verse.","Correction"]
  ]},
  { name:"Guardians", theme:"Protection", situation:"I feel pressure to do something I know is wrong.", tasks:[
    ["What stays with you","Psalm 119:11","What does the writer store in his heart?","text",["your word","god's word","word","the word"],"Look for something kept inside rather than carried outside.","Heart"],
    ["An answer to temptation","Matthew 4:1–11","Find the Bible reference where Jesus first replies with 'It is written'.","reference",["matthew4:4","matt4:4","mt4:4"],"The first temptation is about bread.","Truth"],
    ["The armour","Ephesians 6:17","What image is used for the Word of God?","text",["sword","the sword","sword of the spirit","the sword of the spirit"],"Read the phrase after the helmet.","Protection"]
  ]},
  { name:"Seekers", theme:"Hope", situation:"I am going through a hard time and need encouragement.", tasks:[
    ["A reason to keep going","Romans 15:4","What does Paul say we may have through endurance and encouragement?","text",["hope"],"Read the final phrase of the verse.","Hope"],
    ["Truth and freedom","John 8:31–32","What does Jesus say will set you free?","text",["the truth","truth"],"Read the second half of verse 32.","Freedom"],
    ["On the road","Luke 24:27","Who was Jesus explaining that these Scriptures were about?","text",["jesus","himself","christ","jesus christ"],"Look for the phrase that says who is described.","Christ"]
  ]}
];

const reflectionEn = [
  "What did your group discover that changed how you read a passage?",
  "Where could a passage from today guide a real decision this week?",
  "Why did listening to other teams matter in the final mission?"
];


const ukrainian = [
  {name: "Навігатори", theme: "Провід", situation: "Мені потрібно ухвалити складне рішення.", tasks: [
    ["Світло в дорозі", "Псалом 119:105 (118:105 у деяких виданнях)", "Що освітлює шлях псалмоспівця?", "text", ["слово твоє", "твоє слово", "боже слово", "слово боже", "слово", "писання", "святе письмо", "біблія", "господнє слово"], "Прочитайте перші слова вірша.", "Світло"],
    ["Міцний фундамент", "Матвія 7:24–27", "На чому мудрий будівничий збудував свій дім?", "text", ["скеля", "на скелі", "на камені", "камінь", "на камені міцному", "на камені скелі"], "Порівняйте, де кожен із будівничих поставив дім.", "Основа"],
    ["Рішення цього тижня", "Матвія 7:24", "Наведіть один приклад того, як почути слова Ісуса й виконати їх на практиці.", "review", [], "Подумайте про реальний вибір удома, у школі чи серед друзів.", "Рішення"]
  ]},
  {name: "Дослідники", theme: "Навчання", situation: "Я хочу навчитися жити мудро.", tasks: [
    ["Корисне для навчання", "2 Тимофія 3:16", "Що, за словами Павла, корисне для навчання?", "text", ["писання", "усе писання", "все писання", "кожне писання", "святе письмо", "біблія", "святе писання"], "Знайдіть, про що йдеться на початку вірша.", "Наука"],
    ["Слухай і роби", "Якова 1:22", "Ким треба бути, крім слухача?", "text", ["виконавець", "виконавцем", "виконавцем слова", "виконавцем слова божого", "виконавці", "виконавці слова", "виконавцями", "виконавцями слова", "виконавцями слова божого"], "Знайдіть слово, протилежне до «лише слухати».", "Дія"],
    ["Погляд усередину", "Євреїв 4:12", "Що Боже Слово може розпізнавати в серці? Поясніть своїми словами.", "review", [], "Прочитайте кінець вірша.", "Виправлення"]
  ]},
  {name: "Охоронці", theme: "Захист", situation: "На мене тиснуть, щоб я вчинив те, що вважаю неправильним.", tasks: [
    ["Те, що зберігаємо", "Псалом 119:11 (118:11 у деяких виданнях)", "Що псалмоспівець зберігає у своєму серці?", "text", ["боже слово", "слово твоє", "твоє слово", "слово боже", "слово", "твої слова", "слова твої", "слова божі", "твоє веління"], "Знайдіть те, що можна берегти в серці.", "Серце"],
    ["Відповідь на спокусу", "Матвія 4:1–11", "Запишіть біблійне посилання на вірш, де Ісус уперше відповідає «Написано».", "reference", ["матвія4:4", "матвій4:4", "мт4:4", "мат4:4", "матв4:4", "відматвія4:4"], "У першій спокусі йдеться про хліб.", "Істина"],
    ["Божа зброя", "Ефесян 6:17", "З чим порівнюється Боже Слово?", "text", ["меч", "меч духа", "духовний меч", "меч духовний", "мечем", "мечем духа", "духовним мечем"], "Прочитайте слова після згадки про шолом.", "Захист"]
  ]},
  {name: "Шукачі", theme: "Надія", situation: "Мені важко, і я потребую підбадьорення.", tasks: [
    ["Причина йти далі", "Римлян 15:4", "Що, за словами Павла, ми можемо мати завдяки терпінню й підбадьоренню?", "text", ["надія", "надію"], "Прочитайте останні слова вірша.", "Надія"],
    ["Істина і свобода", "Івана 8:31–32", "Що, за словами Ісуса, зробить нас вільними?", "text", ["правда", "істина", "правда божа", "божа правда", "божа істина"], "Прочитайте другу половину 32-го вірша.", "Свобода"],
    ["Дорогою", "Луки 24:27", "Про кого, за поясненням Ісуса, йшлося в Писанні?", "text", ["ісус", "ісуса", "про ісуса", "про себе", "себе", "христос", "христа", "про христа", "ісус христос", "ісуса христа", "про ісуса христа"], "Знайдіть слова про того, кого описує Писання.", "Христос"]
  ]}
];

const criteria = {
  en: [
    "Look for a specific action that puts one of Jesus’ teachings into practice.",
    "Look for a reference to the thoughts and intentions of the heart."
  ],
  uk: [
    "Шукайте конкретну дію, яка втілює на практиці одне з учень Ісуса.",
    "Шукайте згадку про думки та наміри серця."
  ]
};

export const scenario = {
  slug: "why-bible-matters",
  title: {
    en: "Why is the Bible important in a Christian’s life?",
    uk: "Чому Біблія важлива в житті християнина?"
  },
  prompt: {
    en: "Share your themes and keys aloud. Match each situation to a theme and enter the keys in that order.",
    uk: "Озвучте свої теми й ключі. Доберіть тему до кожної ситуації та введіть ключі в цьому порядку."
  },
  reflection: {
    en: reflectionEn,
    uk: [
      "Що з того, що відкрила ваша команда, змінило ваш погляд на біблійний уривок?",
      "У якому рішенні цього тижня вам може допомогти один із сьогоднішніх уривків?",
      "Чому, щоб пройти фінал, потрібно було почути інші команди?"
    ]
  },
  tracks: {en: english, uk: ukrainian}
};

export function getTrack(language, index) {
  return scenario.tracks[language][index];
}

export function getMission(language, trackIndex, missionIndex) {
  const track = getTrack(language, trackIndex);
  const [title, scriptureReference, question, format, , hint, clue] = track.tasks[missionIndex];
  return {
    id: String(trackIndex + 1) + "." + String(missionIndex + 1),
    title, scriptureReference, question, format, hint, clue,
    criteria: format === "review" ? criteria[language][trackIndex] : null
  };
}

function normalize(answer, format) {
  const text = answer.normalize("NFKC").trim().toLowerCase()
    .replace(/[’ʼ‘]/gu, "'").replace(/[.!?]+$/u, "").trim();
  return format === "reference"
    ? text.replace(/[\s.]/gu, "").replace(/[,;]/gu, ":")
    : text.replace(/\s+/gu, " ");
}

export function matchesMission(trackIndex, missionIndex, answer) {
  const [,,,format, englishAnswers] = english[trackIndex].tasks[missionIndex];
  const ukrainianAnswers = ukrainian[trackIndex].tasks[missionIndex][4];
  const normalized = normalize(answer, format);
  return [...englishAnswers, ...ukrainianAnswers].some(candidate => normalize(candidate, format) === normalized);
}

