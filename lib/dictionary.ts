import { seedDictionary } from "@/lib/seedDictionary";
import type { DictionaryEntry, DictionaryIndex, ReaderToken } from "@/lib/types";

const HAN_REGEX = /\p{Script=Han}/u;
const MAX_SCAN_LENGTH = 12;

export function createDictionaryIndex(importedEntries: DictionaryEntry[]): DictionaryIndex {
  const entriesByText = new Map<string, DictionaryEntry[]>();
  let maxWordLength = 1;

  for (const entry of [...seedDictionary, ...importedEntries]) {
    addEntry(entriesByText, entry.simplified, entry);
    addEntry(entriesByText, entry.traditional, entry);
    maxWordLength = Math.max(maxWordLength, entry.simplified.length, entry.traditional.length);
  }

  return {
    entriesByText,
    maxWordLength: Math.min(maxWordLength, MAX_SCAN_LENGTH),
    importedCount: importedEntries.length,
  };
}

export function lookupText(index: DictionaryIndex, text: string): DictionaryEntry[] {
  return index.entriesByText.get(text) ?? [];
}

export function tokenizeChinese(text: string, index: DictionaryIndex): ReaderToken[] {
  const tokens: ReaderToken[] = [];
  let position = 0;

  while (position < text.length) {
    const char = text[position];

    if (!isHan(char)) {
      let end = position + 1;
      while (end < text.length && !isHan(text[end])) {
        end += 1;
      }
      tokens.push({ kind: "text", text: text.slice(position, end) });
      position = end;
      continue;
    }

    const match = findLongestEntry(text, position, index);
    if (match) {
      tokens.push({
        kind: "word",
        text: match.word,
        entries: match.entries,
      });
      position += match.word.length;
      continue;
    }

    tokens.push({
      kind: "word",
      text: char,
      entries: lookupText(index, char),
    });
    position += 1;
  }

  return tokens;
}

function addEntry(
  entriesByText: Map<string, DictionaryEntry[]>,
  text: string,
  entry: DictionaryEntry,
) {
  if (!text) return;
  const existing = entriesByText.get(text);
  if (existing) {
    existing.push(entry);
  } else {
    entriesByText.set(text, [entry]);
  }
}

function findLongestEntry(
  text: string,
  position: number,
  index: DictionaryIndex,
): { word: string; entries: DictionaryEntry[] } | null {
  const maxLength = Math.min(index.maxWordLength, text.length - position);
  for (let length = maxLength; length > 1; length -= 1) {
    const word = text.slice(position, position + length);
    const entries = index.entriesByText.get(word);
    if (entries?.length) {
      return { word, entries };
    }
  }
  return null;
}

function isHan(char: string): boolean {
  return HAN_REGEX.test(char);
}
