import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getMission, scenario } from "../scenario.mjs";
import { qrPng } from "../qr.mjs";
import { renderScreen } from "../public/views.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(process.argv[2] ?? join(root, "previews"));
mkdirSync(output, { recursive: true });
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
const modules = ["i18n.mjs", "views.mjs"]
  .map(name => readFileSync(join(root, "public", name), "utf8").replace(/^import .*;\n/gm, "").replace(/^export /gm, "")).join("\n");

const pin = "482913";
const joinUrl = "http://the-lost-key.test:8080/join?pin=" + pin;
const qrUrl = "data:image/png;base64," + qrPng(joinUrl).toString("base64");
const names = ["Світло", "Орієнтир", "Варта", "Надія"];
const trackNames = scenario.tracks.uk.map(track => track.name);
const { hint, criteria, clue, ...currentMission } = getMission("uk", 3, 1);
const { question, scriptureReference, criteria: reviewCriteria } = getMission("uk", 0, 2);
const stages = {
  LOBBY: "Лобі", RESEARCH: "Дослідження", FINAL_MISSION: "Фінал", REFLECTION: "Обговорення"
};
const screens = [
  { role: "host", file: "The-Lost-Key-Host.html", title: "Екран ведучого", stage: "RESEARCH" },
  { role: "team", file: "The-Lost-Key-Team.html", title: "Екран учасника", stage: "RESEARCH" },
  { role: "display", file: "The-Lost-Key-Dashboard.html", title: "Дашборд проєктора", stage: "LOBBY" }
];

function sample(role, status) {
  const lobby = status === "LOBBY";
  const research = status === "RESEARCH";
  const finalStage = status === "FINAL_MISSION";
  const end = status === "REFLECTION";
  const keys = ["24", "56", "91", "73"];
  const teams = names.map((name, index) => {
    const progress = lobby ? 0 : research ? [2, 3, 0, 1][index] : 3;
    return {
      id: "team-" + index, name, active: true, online: lobby || index !== 2,
      track: lobby ? null : trackNames[index], progress, hintsUsed: index === 0 ? 1 : 0,
      key: role === "host" && progress === 3 ? keys[index] : null, hasKey: progress === 3
    };
  });
  const order = [3, 0, 2, 1];
  const final = finalStage || end ? {
    prompt: scenario.prompt.uk, situations: order.map(index => scenario.tracks.uk[index].situation),
    canSubmit: finalStage && role !== "display", attempts: 0,
    solution: end ? order.map(index => ({ theme: scenario.tracks.uk[index].theme, key: keys[index] })) : null
  } : null;
  const timer = research ? { remainingMs: 742_000 } : finalStage ? { remainingMs: 278_000 } : null;
  return {
    role, lang: "uk", pin, loading: false, connected: true,
    data: {
      role, room: { pin, status, language: "uk", locked: !lobby, activeTeams: 4, maxTeams: 4, scenarioTitle: scenario.title.uk },
      timer, links: { joinUrl, qrUrl }, teams, final,
      team: {
        ...teams[3], key: finalStage || end ? "73" : null, theme: "Надія",
        clues: lobby ? [] : research ? ["Надія"] : ["Надія", "Свобода", "Христос"]
      },
      mission: research ? { ...currentMission, hint: null, last: null } : null,
      pendingReviews: research ? [{
        id: "sample-review", teamName: names[0], question, reference: scriptureReference, criteria: reviewCriteria,
        answer: "Якщо бачу, що хтось у школі залишився сам, можу підійти й запросити його до нашої компанії."
      }] : [],
      reflection: end ? scenario.reflection.uk : null
    }
  };
}

for (const screen of screens) {
  const chapters = Object.fromEntries(Object.keys(stages).map(status => [status, sample(screen.role, status)]));
  const options = Object.entries(stages).map(([value, label]) => '<option value="' + value + '"'
    + (screen.stage === value ? " selected" : "") + ">" + label + "</option>").join("");
  const strip = '<div class="preview-strip"><div class="topbar-inner">'
    + '<strong>Перегляд дизайну</strong><label>Етап гри <select class="inline" id="preview-stage">'
    + options + '</select></label><small>Для живої гри запустіть проєкт із ZIP.</small></div></div>';
  const script = modules + "\n"
    + "const screens = " + JSON.stringify(chapters) + ";\n"
    + "const stage = document.getElementById('preview-stage');\n"
    + "const frame = document.getElementById('preview-app');\n"
    + "function show() { frame.innerHTML = renderScreen(screens[stage.value]); }\n"
    + "stage.addEventListener('change', show);\n"
    + "frame.addEventListener('submit', event => { event.preventDefault(); document.getElementById('preview-info').hidden = false; });\n"
    + "frame.addEventListener('click', event => { if (event.target.closest('button, a')) { event.preventDefault(); document.getElementById('preview-info').hidden = false; } });\n";
  const markup = '<!doctype html>\n<html lang="uk">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + screen.title
    + ' — Загублений ключ</title>\n<style>\n' + css + '\n</style>\n</head>\n<body>\n' + strip
    + '<p id="preview-info" class="band" role="status" hidden>Це приклад інтерфейсу. Дії доступні в робочій грі з ZIP.</p>'
    + '<div id="preview-app">' + renderScreen(chapters[screen.stage]) + "</div>\n<script>\n"
    + script + "</script>\n</body>\n</html>\n";
  writeFileSync(join(output, screen.file), markup);
  console.log(screen.file);
}
