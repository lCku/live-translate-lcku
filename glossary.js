// Glosario base de Lost Ark: [Coreano, Español/Global, Inglés]
export const LOST_ARK_GLOSSARY = [
  ['로아온', 'LOA ON', 'LOA ON'],
  ['로스트아크', 'Lost Ark', 'Lost Ark'],
  ['스마일게이트', 'Smilegate', 'Smilegate'],
  ['전재학', 'Jeon Jae-hak (Director)', 'Director Jeon Jae-hak'],
  ['카제로스', 'Kazeros', 'Kazeros'],
  ['카멘', 'Thaemine', 'Thaemine'],
  ['에키드나', 'Echidna', 'Echidna'],
  ['베히모스', 'Behemoth', 'Behemoth'],
  ['에기르', 'Aegir', 'Aegir'],
  ['아브렐슈드', 'Brelshaza', 'Brelshaza'],
  ['모르둠', 'Mordum', 'Mordum'],
  ['일리아칸', 'Akkan', 'Akkan'],
  ['발탄', 'Valtan', 'Valtan'],
  ['비아키스', 'Vykas', 'Vykas'],
  ['쿠크세이튼', 'Kakul-Saydon', 'Kakul-Saydon'],
  ['상아탑', 'Torre de Marfil (Ivory Tower)', 'Ivory Tower'],
  ['쿠르잔', 'Kurzan', 'Kurzan'],
  ['티어 4', 'Tier 4', 'Tier 4'],
  ['아크 패시브', 'Ark Passive', 'Ark Passive'],
  ['초각성', 'Hiperdespertar (Hyper Awakening)', 'Hyper Awakening'],
  ['초각성 스킬', 'Habilidad de Hiperdespertar', 'Hyper Awakening Skill'],
  ['초월', 'Trascendencia (Transcendence)', 'Transcendence'],
  ['엘릭서', 'Elixir', 'Elixir'],
  ['상급 재련', 'Refinado Avanzado (Advanced Honing)', 'Advanced Honing'],
  ['카르마', 'Karma', 'Karma'],
  ['카오스 던전', 'Mazmorra del Caos', 'Chaos Dungeon'],
  ['쿠르잔 전선', 'Frente de Kurzan', 'Kurzan Front'],
  ['가디언 토벌', 'Asalto de Guardián', 'Guardian Raid'],
  ['어비스 던전', 'Mazmorra Abisal', 'Abyssal Dungeon'],
  ['군단장 레이드', 'Incursión de Legión', 'Legion Raid'],
  ['카제로스 레이드', 'Incursión de Kazeros', 'Kazeros Raid'],
  ['싱글 모드', 'Modo Solitario (Solo Mode)', 'Solo Mode'],
  ['각인', 'Grabado (Engraving)', 'Engraving'],
  ['보석', 'Gema (Gem)', 'Gem'],
  ['팔찌', 'Brazalete (Bracelet)', 'Bracelet'],
  ['어빌리티 스톤', 'Piedra de Habilidad', 'Ability Stone'],
  ['에스더 무기', 'Arma Sidereal (Esther)', 'Sidereal Weapon'],
  ['에스더', 'Sidereal (Esther)', 'Sidereal'],
  ['모코코', 'Mokoko', 'Mokoko'],
  ['슈퍼 모코코 익스프레스', 'Super Mokoko Express', 'Super Mokoko Express'],
  ['밸런스 패치', 'Parche de Balance', 'Balance Patch'],
  ['로드맵', 'Hoja de Ruta (Roadmap)', 'Roadmap'],
  ['낙원', 'Paraíso (Paradise)', 'Paradise']
];

// Términos adicionales para transmisiones LOA ON / Winter Showcase
export const LOA_ON_EXTRA_GLOSSARY = [
  ['로아온 윈터', 'LOA ON Winter', 'LOA ON Winter'],
  ['윈터 쇼케이스', 'Winter Showcase', 'Winter Showcase'],
  ['신들의 전쟁', 'Guerra de los Dioses (The Gods Collide)', 'The Gods Collide'],
  ['모험가님들', 'Aventureros', 'Adventurers'],
  ['질의응답', 'Preguntas y Respuestas (Q&A)', 'Q&A'],
  ['그림자 레이드', 'Incursión de Sombras (Shadow Raid)', 'Shadow Raid'],
  ['세르카', 'Serca', 'Serca'],
  ['종막', 'Acto Final (Finale)', 'Finale'],
  ['아크 그리드', 'Ark Grid', 'Ark Grid'],
  ['유물 코어', 'Núcleo Reliquia (Relic Core)', 'Relic Core'],
  ['고대 코어', 'Núcleo Ancestral (Ancient Core)', 'Ancient Core'],
  ['아크 패스', 'Ark Pass', 'Ark Pass'],
  ['파워패스', 'Powerpass', 'Powerpass'],
  ['모코코 베이스캠프', 'Campamento Base Mokoko', 'Mokoko Base Camp'],
  ['가디언나이트', 'Guardian Knight', 'Guardian Knight'],
  ['나이트메어', 'Pesadilla (Nightmare)', 'Nightmare'],
  ['편의성 개선', 'Mejoras de Calidad de Vida (QoL)', 'Quality of Life improvements'],
  ['신규 클래스', 'Nueva Clase', 'New Class'],
  ['신규 레이드', 'Nueva Incursión', 'New Raid'],
  ['디렉터', 'Director', 'Director'],
  ['업데이트', 'Actualización', 'Update'],
  ['보상', 'Recompensa', 'Reward'],
  ['일정', 'Calendario / Fechas', 'Schedule'],
  ['1막', 'Acto 1', 'Act 1'],
  ['2막', 'Acto 2', 'Act 2'],
  ['3막', 'Acto 3', 'Act 3'],
  ['에스더 엘라', 'Sidereal Ella', 'Sidereal Ella'],
  ['골드', 'Oro', 'Gold'],
  ['카드', 'Cartas', 'Cards'],
  ['각성', 'Despertar (Awakening)', 'Awakening'],
  ['시네마틱', 'Cinemática', 'Cinematic'],
  ['킨텍스', 'KINTEX', 'KINTEX'],
  ['보스', 'Jefe', 'Boss'],
  ['콘서트', 'Concierto', 'Concert']
];

export const VALID_VOCAB_PRESETS = new Set(['none', 'lostark', 'loaon']);

export function normalizeVocabPreset(preset) {
  const normalized = String(preset || 'none').trim().toLowerCase();
  return VALID_VOCAB_PRESETS.has(normalized) ? normalized : 'none';
}

export const LOST_ARK_VOCABULARY = LOST_ARK_GLOSSARY.map(([ko]) => ko);

export function getVocabularyForPreset(preset = 'lostark') {
  const normalized = normalizeVocabPreset(preset);
  if (normalized === 'none') return [];
  if (normalized === 'loaon') {
    return [
      ...LOST_ARK_GLOSSARY.map(([ko]) => ko),
      ...LOA_ON_EXTRA_GLOSSARY.map(([ko]) => ko)
    ];
  }
  return LOST_ARK_VOCABULARY;
}

export function formatGlossaryForPrompt(preset = 'lostark', targetLangName = 'español') {
  const normalized = normalizeVocabPreset(preset);
  if (normalized === 'none') return '';

  const isEnglish = /english|ingl[eé]s/i.test(String(targetLangName || ''));
  const entries =
    normalized === 'loaon'
      ? [...LOST_ARK_GLOSSARY, ...LOA_ON_EXTRA_GLOSSARY]
      : LOST_ARK_GLOSSARY;

  return entries
    .map(([ko, es, en]) => `- ${ko} => ${isEnglish ? en || es : es}`)
    .join('\n');
}
