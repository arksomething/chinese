export type ParagraphRole = "paragraph" | "heading";

export type ReaderParagraph = {
  id: string;
  text: string;
  role: ParagraphRole;
};

export type ReaderChapter = {
  id: string;
  title: string;
  paragraphs: ReaderParagraph[];
};

export type ImportedBookDraft = {
  title: string;
  author?: string;
  fileName: string;
  chapters: ReaderChapter[];
};

export type StoredBook = ImportedBookDraft & {
  id: string;
  createdAt: number;
  updatedAt: number;
  currentChapterIndex: number;
};

export type DictionaryEntry = {
  id?: number;
  traditional: string;
  simplified: string;
  pinyin: string;
  definitions: string[];
  source: "seed" | "cedict";
};

export type DictionaryIndex = {
  entriesByText: Map<string, DictionaryEntry[]>;
  maxWordLength: number;
  importedCount: number;
};

export type ReaderToken =
  | {
      kind: "word";
      text: string;
      entries: DictionaryEntry[];
    }
  | {
      kind: "text";
      text: string;
    };
