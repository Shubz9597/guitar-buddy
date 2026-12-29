import { useEffect, useRef, useState } from "react";
import { FolderIcon } from "../../components/icons";
import { openLink } from "../../lib/links";
import { TAB_EXTENSIONS } from "../tabs/extensions";
import { songsterrUrl } from "../tabs/settings";
import { listTabs, loadTab, type TabInfo } from "../tabs/store";
import { cleanError } from "../tone/bridge";
import type { PlaySong } from "./bridge";
import { likelyFirst, tabFromFile } from "./fileTab";
import type { RealTab } from "./realTab";
import { TUNINGS } from "./tab";
import { parseTextTab, tuningOf } from "./textTab";
import { formatTime, type Loop } from "./transport";
import { TuningSelect } from "./TuningSelect";

const MIN_NOTES = 4;
const ultimateGuitarUrl = (query: string) => `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(query)}`;

/** Adds a real tab to the song: a tab file, or text copied from a tab site. */
export function AddTab({ song, loop, onAdd }: { song: PlaySong; loop: Loop | null; onAdd: (tab: Omit<RealTab, "id">) => void }) {
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [onlyLoop, setOnlyLoop] = useState(true);
  const [saved, setSaved] = useState<TabInfo[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const tuning = chosen ?? tuningOf(text) ?? "standard";
  const query = `${song.artist} ${song.title}`.trim();
  const range = loop && onlyLoop ? loop : null;

  const add = async (name: string, data: Uint8Array) => {
    setProblem(null);
    try {
      onAdd(await tabFromFile(name, data, range));
    } catch (error) {
      setProblem(cleanError(error));
    }
  };

  const addSaved = async (id: string) => {
    const tab = await loadTab(id).catch(() => undefined);
    if (tab) await add(tab.fileName, tab.data);
    else setProblem("That tab could not be opened.");
  };

  useEffect(() => {
    let active = true;
    listTabs().then(
      (tabs) => active && setSaved(tabs),
      () => {}, // the other ways to add a tab still work
    );
    return () => {
      active = false;
    };
  }, []);

  const addText = () => {
    const { strings } = TUNINGS.find((option) => option.value === tuning)!;
    const events = parseTextTab(text, strings);
    if (events.length < MIN_NOTES) return setProblem("There is no tab in that text. Copy the rows with all six strings (e|---, B|---, …).");
    onAdd({ name: "Pasted tab", timed: false, tracks: [{ name: "Pasted tab", strings, events }], track: 0, range, shift: 0, show: "real" });
  };

  return (
    <div className="play-tab__panel">
      <div className="play-tab__intro">
        <h2 className="section-title">Add a real tab</h2>
        <p className="muted">
          Find one on{" "}
          <button type="button" className="link" onClick={() => openLink(ultimateGuitarUrl(query))}>
            Ultimate Guitar
          </button>{" "}
          or{" "}
          <button type="button" className="link" onClick={() => openLink(songsterrUrl(query))}>
            Songsterr
          </button>
          . Open a Guitar Pro file you downloaded, or drop it anywhere on this page: it has the rhythm, so it lines up best. Or paste a text tab from the page; loop the part it is for first. Tabs stay on this PC.
        </p>
        <div className="play-tab__sources">
          <button type="button" className="button" onClick={() => fileRef.current?.click()}>
            <FolderIcon />
            Open a tab file
          </button>
          {saved.length > 0 && (
            <select aria-label="A tab from your Tabs page" value="" onChange={(event) => void addSaved(event.target.value)}>
              <option value="" disabled>
                Or one from your Tabs page…
              </option>
              {likelyFirst(saved, song).map((tab) => (
                <option key={tab.id} value={tab.id}>
                  {[tab.title, tab.artist].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      <textarea
        aria-label="Text tab"
        rows={8}
        spellCheck={false}
        placeholder={"e|-----------------|\nB|-----------------|\nG|-----------------|\nD|-----------------|\nA|-----------------|\nE|-----------------|"}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {problem && (
        <div className="alert" role="alert">
          {problem}
        </div>
      )}
      <div className="play-tab__choices">
        <TuningSelect value={tuning} onChange={setChosen} />
        <button type="button" className="button button--primary" disabled={!text.trim()} onClick={addText}>
          Use this text
        </button>
        <input
          ref={fileRef}
          type="file"
          hidden
          accept={TAB_EXTENSIONS.join(",")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void file.arrayBuffer().then((data) => add(file.name, new Uint8Array(data)));
          }}
        />
      </div>
      {loop && (
        <label className="play-tab__only">
          <input type="checkbox" checked={onlyLoop} onChange={(event) => setOnlyLoop(event.target.checked)} />
          The text is only for the loop ({formatTime(loop.start)}–{formatTime(loop.end)})
        </label>
      )}
    </div>
  );
}
