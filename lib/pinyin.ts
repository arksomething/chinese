const TONE_MARKS: Record<string, string[]> = {
  a: ["a", "ā", "á", "ǎ", "à"],
  e: ["e", "ē", "é", "ě", "è"],
  i: ["i", "ī", "í", "ǐ", "ì"],
  o: ["o", "ō", "ó", "ǒ", "ò"],
  u: ["u", "ū", "ú", "ǔ", "ù"],
  ü: ["ü", "ǖ", "ǘ", "ǚ", "ǜ"],
  A: ["A", "Ā", "Á", "Ǎ", "À"],
  E: ["E", "Ē", "É", "Ě", "È"],
  I: ["I", "Ī", "Í", "Ǐ", "Ì"],
  O: ["O", "Ō", "Ó", "Ǒ", "Ò"],
  U: ["U", "Ū", "Ú", "Ǔ", "Ù"],
  Ü: ["Ü", "Ǖ", "Ǘ", "Ǚ", "Ǜ"],
};

const VOWELS = ["a", "A", "e", "E", "o", "O", "i", "I", "u", "U", "ü", "Ü"];

export function numberedPinyinToMarks(input: string): string {
  return input
    .replaceAll("u:", "ü")
    .replaceAll("U:", "Ü")
    .replace(/([A-Za-züÜ:]+)([1-5])/g, (_match, rawSyllable: string, rawTone: string) => {
      const tone = Number(rawTone);
      const syllable = rawSyllable.replaceAll("u:", "ü").replaceAll("U:", "Ü");

      if (tone < 1 || tone > 4) {
        return syllable;
      }

      const markIndex = getToneMarkIndex(syllable);
      if (markIndex < 0) {
        return syllable;
      }

      const letter = syllable[markIndex];
      const marked = TONE_MARKS[letter]?.[tone];
      if (!marked) {
        return syllable;
      }

      return `${syllable.slice(0, markIndex)}${marked}${syllable.slice(markIndex + 1)}`;
    });
}

function getToneMarkIndex(syllable: string): number {
  const aIndex = findAny(syllable, ["a", "A"]);
  if (aIndex >= 0) return aIndex;

  const eIndex = findAny(syllable, ["e", "E"]);
  if (eIndex >= 0) return eIndex;

  const ouIndex = findSequence(syllable, ["ou", "Ou", "OU", "oU"]);
  if (ouIndex >= 0) return ouIndex;

  let last = -1;
  for (const vowel of VOWELS) {
    const index = syllable.lastIndexOf(vowel);
    if (index > last) {
      last = index;
    }
  }
  return last;
}

function findAny(value: string, needles: string[]): number {
  for (const needle of needles) {
    const index = value.indexOf(needle);
    if (index >= 0) return index;
  }
  return -1;
}

function findSequence(value: string, needles: string[]): number {
  for (const needle of needles) {
    const index = value.indexOf(needle);
    if (index >= 0) return index;
  }
  return -1;
}
