import { useEffect, useRef, useState } from "react";
import { FolderIcon, SearchIcon, TabIcon, TrashIcon } from "../../components/icons";
import { openLink } from "../../lib/links";
import { usePersistentState } from "../../lib/usePersistentState";
import type { Score } from "./engine";
import { EXAMPLE_ID, EXAMPLE_TEX } from "./example";
import { TAB_EXTENSIONS } from "./extensions";
import { parseTab } from "./score";
import { DEFAULT_TAB_SETTINGS, sanitizeTabSettings, songsterrUrl } from "./settings";
import { deleteTab, listTabs, loadTab, saveTab, tabId, type TabInfo } from "./store";
import { TabPlayer } from "./TabPlayer";
import "./tabs.css";

export default function Tabs() {
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [opened, setOpened] = useState<{ id: string; score: Score } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);
  const [settings, setSettings] = usePersistentState("guitar-buddy.tabs", DEFAULT_TAB_SETTINGS, sanitizeTabSettings);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listTabs().then(setTabs, () => setProblem("The saved tabs could not be read."));
  }, []);

  const addFile = async (file: File) => {
    setProblem(null);
    const data = new Uint8Array(await file.arrayBuffer());
    let score: Score;
    try {
      score = parseTab(data);
    } catch {
      setProblem(`${file.name} is not a tab this app can read. It opens Guitar Pro, MusicXML and Capella files.`);
      return;
    }
    const id = await tabId(data);
    const title = score.title.trim() || file.name.replace(/\.[^.]+$/, "");
    try {
      await saveTab({ id, fileName: file.name, title, artist: score.artist.trim(), added: Date.now(), data });
      setTabs(await listTabs());
    } catch {
      setProblem("The tab opened, but it could not be saved for next time.");
    }
    setOpened({ id, score });
  };

  const open = async (id: string) => {
    setProblem(null);
    try {
      const source = id === EXAMPLE_ID ? EXAMPLE_TEX : (await loadTab(id))?.data;
      if (!source) throw new Error("missing");
      setOpened({ id, score: parseTab(source) });
    } catch {
      setProblem("That tab could not be opened.");
    }
  };

  const remove = async (tab: TabInfo) => {
    if (!window.confirm(`Remove "${tab.title}" from this app? The file you opened it from stays where it is.`)) return;
    await deleteTab(tab.id);
    setTabs(await listTabs());
  };

  const alert = problem && (
    <div className="alert" role="alert">
      {problem}
      <button type="button" className="button button--ghost" onClick={() => setProblem(null)}>
        Dismiss
      </button>
    </div>
  );

  return (
    <main
      className="page"
      data-dragging={dragging || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) void addFile(file);
      }}
    >
      {opened ? (
        <>
          {alert}
          <TabPlayer key={opened.id} {...opened} settings={settings} onSettings={setSettings} onClose={() => setOpened(null)} />
        </>
      ) : (
        <>
          <header className="page__header">
            <div>
              <h1 className="display">Tabs</h1>
              <p className="muted">Watch the tab scroll by, slow it down and loop the hard bars with a metronome.</p>
            </div>
            <button type="button" className="button button--primary" onClick={() => fileRef.current?.click()}>
              <FolderIcon />
              Open a tab file
            </button>
            <input
              ref={fileRef}
              type="file"
              hidden
              accept={TAB_EXTENSIONS.join(",")}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void addFile(file);
              }}
            />
          </header>
          {alert}

          <section className="card tab-find" aria-labelledby="tab-find-title">
            <div>
              <h2 id="tab-find-title" className="section-title">
                Find a tab
              </h2>
              <p className="muted">
                Songsterr opens in your browser. To practise here, download the Guitar Pro file there (needs Songsterr Plus), then open it or drop it on
                this page.
              </p>
            </div>
            <form
              className="tab-find__form"
              onSubmit={(event) => {
                event.preventDefault();
                if (query.trim()) openLink(songsterrUrl(query));
              }}
            >
              <SearchIcon />
              <input type="search" aria-label="Song or artist" placeholder="Song or artist" value={query} onChange={(event) => setQuery(event.target.value)} />
              <button type="submit" className="button" disabled={!query.trim()}>
                Search Songsterr
              </button>
            </form>
          </section>

          <section aria-labelledby="tab-list-title">
            <h2 id="tab-list-title" className="section-title">
              Your tabs
            </h2>
            <ul className="tab-list">
              {tabs.map((tab) => (
                <li key={tab.id}>
                  <button type="button" className="tab-tile" onClick={() => void open(tab.id)}>
                    <span className="tab-tile__icon">
                      <TabIcon />
                    </span>
                    <span className="tab-tile__text">
                      <span className="tab-tile__title">{tab.title}</span>
                      <span className="muted">{tab.artist || tab.fileName}</span>
                    </span>
                  </button>
                  <button type="button" className="icon-button tab-list__remove" aria-label={`Remove ${tab.title}`} title="Remove" onClick={() => void remove(tab)}>
                    <TrashIcon />
                  </button>
                </li>
              ))}
              <li>
                <button type="button" className="tab-tile" onClick={() => void open(EXAMPLE_ID)}>
                  <span className="tab-tile__icon">
                    <TabIcon />
                  </span>
                  <span className="tab-tile__text">
                    <span className="tab-tile__title">Warm-up in E minor</span>
                    <span className="muted">Example to try the player</span>
                  </span>
                </button>
              </li>
            </ul>
          </section>
        </>
      )}
      {dragging && <div className="tab-drop">Drop the tab to open it</div>}
    </main>
  );
}
