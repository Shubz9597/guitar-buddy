import { useRef, useState } from "react";
import { FolderIcon } from "../../components/icons";
import { openLink } from "../../lib/links";
import { TAB_EXTENSIONS } from "../tabs/extensions";
import { songsterrUrl } from "../tabs/settings";
import type { PlaySong } from "./bridge";
import type { RealTab } from "./realTab";
import { TUNINGS } from "./tab";
import { parseTextTab, tuningOf } from "./textTab";
import { formatTime, type Loop } from "./transport";
import { TuningSelect } from "./TuningSelect";

const MIN_NOTES = 4;
/** How much longer than the loop a file may be and still be a tab of just the loop. */
const LOOP_SLACK = 1.25;
const ultimateGuitarUrl = (query: string) => `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(query)}`;

/** Adds a real tab to the song: a tab file, or text copied from a tab site. */
export function AddTab({ song, loop, onAdd }: { song: PlaySong; loop: Loop | null; onAdd: (tab: Omit<RealTab, "id">) => void }) {
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [onlyLoop, setOnlyLoop] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const tuning = chosen ?? tuningOf(text) ?? "standard";
  const query = `${song.artist} ${song.title}`.trim();
  const range = loop && onlyLoop ? loop : null;

  const addFile = async (file: File) => {
    setProblem(null);
    try {
      const { readTabFile } = await import("./tabFile");
      const data = new Uint8Array(await file.arrayBuffer());
      const { title, tracks, beats } = readTabFile(data);
      if (tracks.length === 0) return setProblem(`${file.name} has no guitar in it.`);
      // Most files hold the whole song, whatever is looped right now.
      const length = Math.max(...tracks.map(({ events }) => events[events.length - 1].x - events[0].x));
      const fits = range !== null && length <= (range.end - range.start) * LOOP_SLACK;
      onAdd({ name: title || file.name, timed: true, file: data, tracks, beats, track: 0, range: fits ? range : null, shift: 0, show: "real" });
    } catch {
      setProblem(`${file.name} is not a tab this app can read. It opens Guitar Pro, MusicXML and Capella files.`);
    }
  };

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
          . Open a Guitar Pro file you downloaded: it has the rhythm, so it lines up best. Or paste a text tab from the page; loop the part it is for first. Tabs stay on this PC.
        </p>
        <button type="button" className="button" onClick={() => fileRef.current?.click()}>
          <FolderIcon />
          Open a tab file
        </button>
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
            if (file) void addFile(file);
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
