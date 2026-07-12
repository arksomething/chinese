"use client";

import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileUp,
  Library,
  Menu,
  Trash2,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { parseCedict } from "@/lib/cedict";
import { createDictionaryIndex, lookupText, tokenizeChinese } from "@/lib/dictionary";
import { parseEpubFile } from "@/lib/epub";
import {
  clearImportedDictionaryEntries,
  deleteBook,
  getBooks,
  getImportedDictionaryEntries,
  replaceImportedDictionaryEntries,
  saveBook,
} from "@/lib/storage";
import type { DictionaryEntry, DictionaryIndex, ReaderToken, StoredBook } from "@/lib/types";

type LookupState = {
  token: Extract<ReaderToken, { kind: "word" }>;
  paragraphId: string;
  paragraphText: string;
  tokenKey: string;
} | null;

const STATIC_CEDICT_PATH = "/cedict_ts.u8";
const TOKEN_SELECTOR = '[data-reader-token="word"]';
const emptyIndex = createDictionaryIndex([]);
const INITIAL_PARAGRAPH_BATCH = 120;
const PARAGRAPH_BATCH_SIZE = 120;

export function ReaderApp() {
  const epubInputRef = useRef<HTMLInputElement | null>(null);
  const dictionaryInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const paginationSentinelRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef({
    pointerId: null as number | null,
    startX: 0,
    startY: 0,
    lastTokenKey: null as string | null,
  });

  const [books, setBooks] = useState<StoredBook[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [dictionaryIndex, setDictionaryIndex] = useState<DictionaryIndex>(emptyIndex);
  const [lookup, setLookup] = useState<LookupState>(null);
  const [lookupPeeking, setLookupPeeking] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [dictionaryOpen, setDictionaryOpen] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [renderedParagraphCount, setRenderedParagraphCount] = useState(INITIAL_PARAGRAPH_BATCH);

  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      const [storedBooks, importedEntries] = await Promise.all([
        getBooks(),
        getImportedDictionaryEntries(),
      ]);

      if (cancelled) return;
      setBooks(storedBooks);
      setActiveBookId(storedBooks[0]?.id ?? null);
      setDictionaryIndex(createDictionaryIndex(importedEntries));
    }

    hydrate().catch((error) => {
      console.error(error);
      showToast("Could not load local library.");
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const activeBook = useMemo(
    () => books.find((book) => book.id === activeBookId) ?? null,
    [activeBookId, books],
  );
  const chapterIndex = activeBook?.currentChapterIndex ?? 0;
  const activeChapter = activeBook?.chapters[chapterIndex] ?? null;
  const chapterParagraphCount = activeChapter?.paragraphs.length ?? 0;
  const paragraphTextById = useMemo(() => {
    return new Map(activeChapter?.paragraphs.map((paragraph) => [paragraph.id, paragraph.text]) ?? []);
  }, [activeChapter]);
  const renderWindowEnd = Math.min(renderedParagraphCount, chapterParagraphCount);
  const renderedChapterParagraphs = useMemo(
    () => activeChapter?.paragraphs.slice(0, renderWindowEnd) ?? [],
    [activeChapter, renderWindowEnd],
  );

  const tokenizedParagraphs = useMemo(() => {
    if (!activeChapter) {
      return [] as Array<{ id: string; role: "paragraph" | "heading"; tokens: ReaderToken[] }>;
    }

    return renderedChapterParagraphs.map((paragraph) => ({
      id: paragraph.id,
      role: paragraph.role,
      tokens: tokenizeChinese(paragraph.text, dictionaryIndex),
    }));
  }, [dictionaryIndex, renderedChapterParagraphs]);

  useEffect(() => {
    setRenderedParagraphCount(
      Math.min(INITIAL_PARAGRAPH_BATCH, activeChapter?.paragraphs.length ?? 0),
    );
  }, [activeChapter?.id, chapterParagraphCount]);

  useEffect(() => {
    if (!scrollRef.current || !paginationSentinelRef.current) {
      return;
    }

    if (renderedParagraphCount >= chapterParagraphCount || !("IntersectionObserver" in window)) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting) return;

        setRenderedParagraphCount((current) =>
          Math.min(current + PARAGRAPH_BATCH_SIZE, chapterParagraphCount),
        );
      },
      { root: scrollRef.current, rootMargin: "700px 0px" },
    );

    observer.observe(paginationSentinelRef.current);
    return () => observer.disconnect();
  }, [renderedParagraphCount, chapterParagraphCount]);

  const updateActiveBook = useCallback(
    async (nextBook: StoredBook) => {
      setBooks((current) =>
        current.map((book) => (book.id === nextBook.id ? nextBook : book)).sort(sortByUpdatedAt),
      );
      await saveBook(nextBook);
    },
    [],
  );

  const handleEpubImport = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setBusyLabel("Importing EPUB");

      try {
        const draft = await parseEpubFile(file);
        const now = Date.now();
        const book: StoredBook = {
          ...draft,
          id: crypto.randomUUID(),
          createdAt: now,
          updatedAt: now,
          currentChapterIndex: 0,
        };

        await saveBook(book);
        setBooks((current) => [book, ...current]);
        setActiveBookId(book.id);
        setLibraryOpen(false);
        showToast(`Imported ${book.title}.`);
      } catch (error) {
        console.error(error);
        showToast(error instanceof Error ? error.message : "Could not import this EPUB.");
      } finally {
        setBusyLabel(null);
        if (epubInputRef.current) {
          epubInputRef.current.value = "";
        }
      }
    },
    [],
  );

  const handleDictionaryImport = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setBusyLabel("Importing dictionary");

      try {
        const text = await file.text();
        const entries = parseCedict(text);
        if (!entries.length) {
          throw new Error("No CC-CEDICT entries were found in that file.");
        }

        await replaceImportedDictionaryEntries(entries);
        setDictionaryIndex(createDictionaryIndex(entries));
        showToast(`Imported ${entries.length.toLocaleString()} dictionary entries.`);
      } catch (error) {
        console.error(error);
        showToast(error instanceof Error ? error.message : "Could not import dictionary.");
      } finally {
        setBusyLabel(null);
        if (dictionaryInputRef.current) {
          dictionaryInputRef.current.value = "";
        }
      }
    },
    [],
  );

  const handleDictionaryDownload = useCallback(async () => {
    setBusyLabel("Downloading dictionary");

    try {
      const response = await fetch(STATIC_CEDICT_PATH);
      if (!response.ok) {
        throw new Error("The bundled dictionary could not be downloaded.");
      }

      setBusyLabel("Parsing dictionary");
      const text = await response.text();
      const entries = parseCedict(text);
      if (!entries.length) {
        throw new Error("No CC-CEDICT entries were found in the bundled dictionary.");
      }

      setBusyLabel("Saving dictionary");
      await replaceImportedDictionaryEntries(entries);
      setDictionaryIndex(createDictionaryIndex(entries));
      showToast(`Loaded ${entries.length.toLocaleString()} dictionary entries.`);
    } catch (error) {
      console.error(error);
      showToast(error instanceof Error ? error.message : "Could not download dictionary.");
    } finally {
      setBusyLabel(null);
    }
  }, []);

  const handleDictionaryClear = useCallback(async () => {
    setBusyLabel("Clearing dictionary");
    try {
      await clearImportedDictionaryEntries();
      setDictionaryIndex(createDictionaryIndex([]));
      showToast("Removed imported dictionary entries.");
    } catch (error) {
      console.error(error);
      showToast("Could not clear dictionary.");
    } finally {
      setBusyLabel(null);
    }
  }, []);

  const goToChapter = useCallback(
    async (direction: -1 | 1) => {
      if (!activeBook) return;
      const nextIndex = activeBook.currentChapterIndex + direction;
      if (nextIndex < 0 || nextIndex >= activeBook.chapters.length) return;

      const nextBook: StoredBook = {
        ...activeBook,
        currentChapterIndex: nextIndex,
        updatedAt: Date.now(),
      };

      setLookup(null);
      setLookupPeeking(false);
      await updateActiveBook(nextBook);
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    },
    [activeBook, updateActiveBook],
  );

  const removeBook = useCallback(
    async (book: StoredBook) => {
      setBusyLabel("Deleting book");
      try {
        await deleteBook(book.id);
        const nextBooks = books.filter((candidate) => candidate.id !== book.id);
        setBooks(nextBooks);
        if (activeBookId === book.id) {
          setActiveBookId(nextBooks[0]?.id ?? null);
        }
        showToast(`Deleted ${book.title}.`);
      } catch (error) {
        console.error(error);
        showToast("Could not delete book.");
      } finally {
        setBusyLabel(null);
      }
    },
    [activeBookId, books],
  );

  const showLookupForTokenElement = useCallback(
    (tokenElement: HTMLElement | null): string | null => {
      const tokenText = tokenElement?.dataset.tokenText;
      const paragraphId = tokenElement?.dataset.paragraphId;
      const tokenKey = tokenElement?.dataset.tokenKey;

      if (!tokenText || !paragraphId || !tokenKey) {
        return null;
      }

      const entries = lookupText(dictionaryIndex, tokenText);
      const paragraphText = paragraphTextById.get(paragraphId) ?? "";
      setLookup({
        token: {
          kind: "word",
          text: tokenText,
          entries,
        },
        paragraphId,
        paragraphText,
        tokenKey,
      });

      return tokenKey;
    },
    [dictionaryIndex, paragraphTextById],
  );

  const handleReaderPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }

      const tokenElement = getTokenElement(event.target);
      const tokenKey = tokenElement?.dataset.tokenKey;
      if (!tokenElement || !tokenKey) {
        return;
      }

      const nextTokenKey = showLookupForTokenElement(tokenElement);
      if (!nextTokenKey) {
        return;
      }

      dragStateRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastTokenKey: nextTokenKey,
      };
      setLookupPeeking(true);

      if (event.currentTarget.setPointerCapture) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    },
    [showLookupForTokenElement],
  );

  const handleReaderPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const dragState = dragStateRef.current;
      if (dragState.pointerId !== event.pointerId) {
        return;
      }

      const distanceX = Math.abs(event.clientX - dragState.startX);
      const distanceY = Math.abs(event.clientY - dragState.startY);
      if (distanceY > 16 && distanceY > distanceX * 1.25) {
        dragState.pointerId = null;
        dragState.lastTokenKey = null;
        setLookup(null);
        setLookupPeeking(false);
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        return;
      }

      const tokenElement = getTokenElement(document.elementFromPoint(event.clientX, event.clientY));
      const tokenKey = tokenElement?.dataset.tokenKey ?? null;
      if (!tokenKey) {
        dragState.lastTokenKey = null;
        setLookup(null);
        return;
      }

      if (tokenKey === dragState.lastTokenKey) {
        return;
      }

      const nextTokenKey = showLookupForTokenElement(tokenElement);
      if (nextTokenKey) {
        dragState.lastTokenKey = nextTokenKey;
        setLookupPeeking(true);
      }
    },
    [showLookupForTokenElement],
  );

  const finishReaderPointerGesture = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const dragState = dragStateRef.current;
    if (dragState.pointerId !== event.pointerId) {
      return;
    }

    dragStateRef.current = {
      pointerId: null,
      startX: 0,
      startY: 0,
      lastTokenKey: null,
    };
    setLookup(null);
    setLookupPeeking(false);

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  function showToast(message: string) {
    setToast(message);
  }

  return (
    <main className="appShell">
      <input
        ref={epubInputRef}
        className="hiddenInput"
        type="file"
        accept=".epub,application/epub+zip"
        onChange={(event) => handleEpubImport(event.target.files?.[0])}
      />
      <input
        ref={dictionaryInputRef}
        className="hiddenInput"
        type="file"
        accept=".u8,.txt,text/plain"
        onChange={(event) => handleDictionaryImport(event.target.files?.[0])}
      />

      <header className="topBar">
        <button
          className="iconButton mobileLibraryButton"
          type="button"
          aria-label="Open library"
          title="Library"
          onClick={() => setLibraryOpen((open) => !open)}
        >
          <Menu size={19} />
        </button>

        <div className="brandBlock">
          <h1 className="brandTitle">Mandarin Reader</h1>
          <p className="brandSub">
            {activeBook ? activeBook.title : "Import an EPUB to start reading"}
          </p>
        </div>

        <div className="toolbarGroup">
          <button
            className="textButton desktopOnly"
            type="button"
            onClick={() => setLibraryOpen((open) => !open)}
          >
            <Library size={17} />
            Library
          </button>
          <button
            className="iconButton"
            type="button"
            aria-label="Dictionary"
            title="Dictionary"
            onClick={() => setDictionaryOpen(true)}
          >
            <Database size={18} />
          </button>
          <button
            className="textButton primaryButton"
            type="button"
            onClick={() => epubInputRef.current?.click()}
            disabled={Boolean(busyLabel)}
          >
            <FileUp size={17} />
            EPUB
          </button>
        </div>
      </header>

      <section className="mainGrid">
        <aside className={`libraryPane ${libraryOpen ? "libraryPaneOpen" : ""}`}>
          <div className="paneHeader">
            <h2 className="paneTitle">Library</h2>
            <button
              className="chipButton"
              type="button"
              onClick={() => epubInputRef.current?.click()}
              disabled={Boolean(busyLabel)}
            >
              <FileUp size={16} />
              Import
            </button>
          </div>

          <div className="bookList">
            {books.map((book) => (
              <button
                key={book.id}
                className={`bookItem ${book.id === activeBookId ? "bookItemActive" : ""}`}
                type="button"
                onClick={() => {
                  setActiveBookId(book.id);
                  setLibraryOpen(false);
                }}
              >
                <span>
                  <span className="bookName">{book.title}</span>
                  <span className="bookMeta">
                    {book.author ? `${book.author} · ` : ""}
                    {book.chapters.length} chapters
                  </span>
                </span>
                <span
                  className="dangerButton"
                  role="button"
                  tabIndex={0}
                  aria-label={`Delete ${book.title}`}
                  title="Delete"
                  onClick={(event) => {
                    event.stopPropagation();
                    removeBook(book);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      event.stopPropagation();
                      removeBook(book);
                    }
                  }}
                >
                  <Trash2 size={16} />
                </span>
              </button>
            ))}
          </div>

          {!books.length ? (
            <p className="smallNote">
              EPUBs stay in this browser. Importing a dictionary is optional, but it makes lookups
              useful beyond the starter word list.
            </p>
          ) : null}
        </aside>

        <section className="readerPane">
          {activeBook && activeChapter ? (
            <>
              <div className="chapterBar">
                <button
                  className="chapterButton"
                  type="button"
                  aria-label="Previous chapter"
                  title="Previous chapter"
                  disabled={chapterIndex === 0}
                  onClick={() => goToChapter(-1)}
                >
                  <ChevronLeft size={19} />
                </button>
                <div className="chapterInfo">
                  <p className="chapterTitle">{activeChapter.title}</p>
                  <p className="chapterProgress">
                    Chapter {chapterIndex + 1} of {activeBook.chapters.length}
                  </p>
                </div>
                <button
                  className="chapterButton"
                  type="button"
                  aria-label="Next chapter"
                  title="Next chapter"
                  disabled={chapterIndex >= activeBook.chapters.length - 1}
                  onClick={() => goToChapter(1)}
                >
                  <ChevronRight size={19} />
                </button>
              </div>

              <div ref={scrollRef} className="readerScroll">
                <article
                  className={`readerContent ${lookupPeeking ? "readerContentPeeking" : ""}`}
                  onPointerDown={handleReaderPointerDown}
                  onPointerMove={handleReaderPointerMove}
                  onPointerUp={finishReaderPointerGesture}
                  onPointerCancel={finishReaderPointerGesture}
                  onPointerLeave={finishReaderPointerGesture}
                >
                  {tokenizedParagraphs.map((paragraph) => (
                    <ReaderParagraphView
                      key={paragraph.id}
                      paragraphId={paragraph.id}
                      tokens={paragraph.tokens}
                      role={paragraph.role}
                      activeTokenKey={lookup?.paragraphId === paragraph.id ? lookup.tokenKey : null}
                    />
                  ))}
                  {renderedParagraphCount < chapterParagraphCount ? (
                    <div
                      ref={paginationSentinelRef}
                      className="readerPaginationSentinel"
                      aria-hidden="true"
                    />
                  ) : null}
                </article>
              </div>
            </>
          ) : (
            <div className="emptyState">
              <div className="emptyPanel">
                <BookOpen size={32} />
                <h2 className="emptyTitle">Import an EPUB</h2>
                <p className="emptyText">
                  The app extracts readable chapters, stores them locally, and turns Chinese words
                  into tappable lookup targets.
                </p>
                <div className="emptyActions">
                  <button
                    className="textButton primaryButton"
                    type="button"
                    onClick={() => epubInputRef.current?.click()}
                    disabled={Boolean(busyLabel)}
                  >
                    <FileUp size={17} />
                    Choose EPUB
                  </button>
                  <button
                    className="textButton"
                    type="button"
                    onClick={() => setDictionaryOpen(true)}
                  >
                    <Database size={17} />
                    Dictionary
                  </button>
                </div>
                <p className="smallNote">No account, no upload server, no chat surface yet.</p>
              </div>
            </div>
          )}
        </section>
      </section>

      {lookup ? (
        <LookupPeek
          lookup={lookup}
          dictionaryIndex={dictionaryIndex}
        />
      ) : null}

      {dictionaryOpen ? (
        <DictionarySheet
          importedCount={dictionaryIndex.importedCount}
          onClose={() => setDictionaryOpen(false)}
          onDownload={handleDictionaryDownload}
          onImport={() => dictionaryInputRef.current?.click()}
          onClear={handleDictionaryClear}
          busy={Boolean(busyLabel)}
        />
      ) : null}

      {busyLabel ? <div className="toast">{busyLabel}...</div> : null}
      {!busyLabel && toast ? <div className="toast">{toast}</div> : null}
    </main>
  );
}

const ReaderParagraphView = memo(
  function ReaderParagraphView({
    paragraphId,
    tokens,
    role,
    activeTokenKey,
  }: {
    paragraphId: string;
    tokens: ReaderToken[];
    role: "paragraph" | "heading";
    activeTokenKey: string | null;
  }) {
    return (
      <p className={`paragraph ${role === "heading" ? "paragraphHeading" : ""}`}>
        {tokens.map((token, index) => {
          if (token.kind === "text") {
            return (
              <span key={`${token.text}-${index}`} className="plainText">
                {token.text}
              </span>
            );
          }

          const tokenKey = `${paragraphId}:${index}`;
          const hasEntries = token.entries.length > 0;
          const isActive = activeTokenKey === tokenKey;

          return (
            <span
              key={`${token.text}-${index}`}
              data-reader-token="word"
              data-paragraph-id={paragraphId}
              data-token-key={tokenKey}
              data-token-text={token.text}
              className={[
                "tokenButton",
                hasEntries ? "tokenButtonKnown" : "tokenButtonUnknown",
                isActive ? "tokenButtonActive" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {token.text}
            </span>
          );
        })}
      </p>
    );
  },
  (prevProps, nextProps) =>
    prevProps.paragraphId === nextProps.paragraphId &&
    prevProps.role === nextProps.role &&
    prevProps.tokens === nextProps.tokens &&
    prevProps.activeTokenKey === nextProps.activeTokenKey,
);


function LookupPeek({
  lookup,
  dictionaryIndex,
}: {
  lookup: NonNullable<LookupState>;
  dictionaryIndex: DictionaryIndex;
}) {
  const entries = lookup.token.entries;
  const fallbackEntries = entries.length
    ? entries
    : findCharacterEntries(lookup.token.text, dictionaryIndex);

  return (
    <aside className="lookupPeek" aria-live="polite" aria-label="Lookup">
      <div className="lookupPeekHead">
        <h2 className="lookupWord">{lookup.token.text}</h2>
        {fallbackEntries[0] ? <p className="lookupPinyin">{fallbackEntries[0].pinyin}</p> : null}
      </div>

      {fallbackEntries.length ? (
        <div className="lookupPeekDefinitions">
          {fallbackEntries.slice(0, 3).map((entry, index) => (
            <div key={`${entry.simplified}-${entry.pinyin}-${index}`} className="lookupPeekDefinition">
              <p className="definitionPinyin">
                {entry.simplified === entry.traditional
                  ? entry.simplified
                  : `${entry.simplified} / ${entry.traditional}`}{" "}
                · {entry.pinyin}
              </p>
              <p className="definitionText">{entry.definitions.slice(0, 3).join("; ")}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="sheetDescription">No local definition. Download CC-CEDICT for coverage.</p>
      )}
    </aside>
  );
}

function DictionarySheet({
  importedCount,
  onClose,
  onDownload,
  onImport,
  onClear,
  busy,
}: {
  importedCount: number;
  onClose: () => void;
  onDownload: () => void;
  onImport: () => void;
  onClear: () => void;
  busy: boolean;
}) {
  return (
    <>
      <button
        className="sheetBackdrop"
        type="button"
        aria-label="Close dictionary"
        onClick={onClose}
      />
      <aside className="bottomSheet" aria-label="Dictionary">
        <div className="sheetInner">
          <div className="sheetTop">
            <div>
              <h2 className="paneTitle">Dictionary</h2>
              <p className="sheetDescription">
                Load CC-CEDICT once. It stays in this browser and is used for word segmentation,
                pinyin, and definitions.
              </p>
            </div>
            <button className="iconButton" type="button" aria-label="Close" onClick={onClose}>
              <X size={18} />
            </button>
          </div>

          <div className="statusLine">
            <span className="statusPill">Starter entries included</span>
            <span className="statusPill">
              {importedCount ? `${importedCount.toLocaleString()} imported` : "No imported file"}
            </span>
          </div>

          <div className="emptyActions">
            <button
              className="textButton primaryButton"
              type="button"
              disabled={busy}
              onClick={onDownload}
            >
              <Download size={17} />
              Download CC-CEDICT
            </button>
            <button className="textButton" type="button" disabled={busy} onClick={onImport}>
              <FileUp size={17} />
              Import file
            </button>
            <button
              className="textButton"
              type="button"
              disabled={busy || !importedCount}
              onClick={onClear}
            >
              <Trash2 size={17} />
              Clear
            </button>
          </div>

          <p className="smallNote">
            Dictionary data is CC-CEDICT, published by MDBG under Creative Commons
            Attribution-ShareAlike 4.0. Manual import still accepts cedict_ts.u8.
          </p>
        </div>
      </aside>
    </>
  );
}

function findCharacterEntries(text: string, index: DictionaryIndex): DictionaryEntry[] {
  if (text.length <= 1) {
    return [];
  }

  const entries: DictionaryEntry[] = [];
  for (const char of text) {
    const match = index.entriesByText.get(char);
    if (match?.length) {
      entries.push(...match.slice(0, 2));
    }
  }
  return entries;
}

function getTokenElement(target: EventTarget | Element | null): HTMLElement | null {
  if (!(target instanceof Element)) {
    return null;
  }

  return target.closest<HTMLElement>(TOKEN_SELECTOR);
}

function sortByUpdatedAt(a: StoredBook, b: StoredBook): number {
  return b.updatedAt - a.updatedAt;
}
