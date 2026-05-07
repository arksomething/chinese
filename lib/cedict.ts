import type { DictionaryEntry } from "@/lib/types";
import { numberedPinyinToMarks } from "@/lib/pinyin";

export function parseCedict(text: string): DictionaryEntry[] {
  const entries: DictionaryEntry[] = [];
  const seen = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const entry = parseCedictLine(line);
    if (!entry) continue;

    const key = `${entry.traditional}\u0000${entry.simplified}\u0000${entry.pinyin}\u0000${entry.definitions.join("|")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
  }

  return entries;
}

export function parseCedictLine(line: string): DictionaryEntry | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  const match =
    trimmed.match(/^(\S+)\s+(\S+)\s+\[\[([^\]]+)]]\s+\/(.+)\/$/) ??
    trimmed.match(/^(\S+)\s+(\S+)\s+\[([^\]]+)]\s+\/(.+)\/$/);

  if (!match) {
    return null;
  }

  const [, traditional, simplified, numberedPinyin, rawDefinitions] = match;
  const definitions = rawDefinitions
    .split("/")
    .map((definition) => definition.trim())
    .filter(Boolean);

  if (!definitions.length) {
    return null;
  }

  return {
    traditional,
    simplified,
    pinyin: numberedPinyinToMarks(numberedPinyin),
    definitions,
    source: "cedict",
  };
}
