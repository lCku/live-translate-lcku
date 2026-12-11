// Glosario de 43 términos clave de Lost Ark (Coreano -> Español / Comunidad Global)
export const LOST_ARK_GLOSSARY = [
  ['로아온', 'LOA ON'],
  ['로스트아크', 'Lost Ark'],
  ['스마일게이트', 'Smilegate'],
  ['전재학', 'Jeon Jae-hak (Director)'],
  ['카제로스', 'Kazeros'],
  ['카멘', 'Thaemine'],
  ['에키드나', 'Echidna'],
  ['베히모스', 'Behemoth'],
  ['에기르', 'Aegir'],
  ['아브렐슈드', 'Brelshaza'],
  ['모르둠', 'Mordum'],
  ['일리아칸', 'Akkan'],
  ['발탄', 'Valtan'],
  ['비아키스', 'Vykas'],
  ['쿠크세이튼', 'Kakul-Saydon'],
  ['상아탑', 'Torre de Marfil (Ivory Tower)'],
  ['쿠르잔', 'Kurzan'],
  ['티어 4', 'Tier 4'],
  ['아크 패시브', 'Ark Passive'],
  ['초각성', 'Hiperdespertar (Hyper Awakening)'],
  ['초각성 스킬', 'Habilidad de Hiperdespertar (Hyper Skill)'],
  ['초월', 'Trascendencia (Transcendence)'],
  ['엘릭서', 'Elixir'],
  ['상급 재련', 'Refinado Avanzado (Advanced Honing)'],
  ['카르마', 'Karma'],
  ['카오스 던전', 'Mazmorra del Caos (Chaos Dungeon)'],
  ['쿠르잔 전선', 'Frente de Kurzan (Kurzan Front)'],
  ['가디언 토벌', 'Asalto de Guardián (Guardian Raid)'],
  ['어비스 던전', 'Mazmorra Abisal (Abyssal Dungeon)'],
  ['군단장 레이드', 'Incursión de Comandante de Legión (Legion Raid)'],
  ['카제로스 레이드', 'Incursión de Kazeros (Kazeros Raid)'],
  ['싱글 모드', 'Modo Solitario (Solo Mode)'],
  ['각인', 'Grabado (Engraving)'],
  ['보석', 'Gema (Gem)'],
  ['팔찌', 'Brazalete (Bracelet)'],
  ['어빌리티 스톤', 'Piedra de Habilidad (Ability Stone)'],
  ['에스더 무기', 'Arma Sidereal (Esther Weapon)'],
  ['에스더', 'Sidereal (Esther)'],
  ['모코코', 'Mokoko'],
  ['슈퍼 모코코 익스프레스', 'Super Mokoko Express'],
  ['밸런스 패치', 'Parche de Balance'],
  ['로드맵', 'Hoja de Ruta (Roadmap)'],
  ['낙원', 'Paraíso (Paradise)']
];

export const LOST_ARK_VOCABULARY = LOST_ARK_GLOSSARY.map(([ko]) => ko);

export function formatGlossaryForPrompt() {
  return LOST_ARK_GLOSSARY.map(([ko, es]) => `- ${ko} => ${es}`).join('\n');
}
