import type { ReactNode } from "react";
import { Control } from "../../components/controls";
import { DownloadIcon, MinusIcon, PlusIcon, TrashIcon } from "../../components/icons";
import { MarkList } from "../tabs/MarkList";
import { marksById } from "../tabs/marks";
import type { RealTab } from "./realTab";

const NUDGE_S = 0.05;

/** Which part of the tab file is shown, and small corrections to its timing. */
export function RealTabFoot({
  tab,
  onChange,
  onSave,
  onRemove,
  children,
}: {
  tab: RealTab;
  onChange: (tab: RealTab) => void;
  /** Only for tab files. */
  onSave: () => void;
  onRemove: () => void;
  children?: ReactNode;
}) {
  const nudge = (by: number) => onChange({ ...tab, shift: Math.round((tab.shift + by) * 100) / 100 });
  const { signs } = tab.tracks[tab.track];
  const marks = marksById(signs ?? []);
  return (
    <>
      <div className="play-tab__foot">
        <div className="play-tab__choices">
          {tab.tracks.length > 1 ? (
            <Control label="Guitar">
              <select aria-label="Guitar" value={tab.track} onChange={(event) => onChange({ ...tab, track: Number(event.target.value) })}>
                {tab.tracks.map((track, index) => (
                  <option key={index} value={index}>
                    {track.name}
                  </option>
                ))}
              </select>
            </Control>
          ) : (
            <Control label="Tab">
              <span className="play-tab__name">{tab.name}</span>
            </Control>
          )}
          <Control label="Timing">
            <div className="stepper" role="group" aria-label="Timing of the tab">
              <button type="button" aria-label="Tab earlier" onClick={() => nudge(-NUDGE_S)}>
                <MinusIcon />
              </button>
              <output className="num">{tab.shift === 0 ? "as heard" : `${tab.shift > 0 ? "+" : "−"}${Math.abs(tab.shift).toFixed(2)} s`}</output>
              <button type="button" aria-label="Tab later" onClick={() => nudge(NUDGE_S)}>
                <PlusIcon />
              </button>
            </div>
          </Control>
        </div>
        <div className="play-tab__actions">
          {children}
          {tab.file && (
            <button type="button" className="icon-button" aria-label="Save as Guitar Pro" title="Save as a Guitar Pro file" onClick={onSave}>
              <DownloadIcon />
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Remove this tab from the song"
            title="Remove this tab from the song"
            onClick={() => {
              if (window.confirm(`Remove "${tab.name}" from this song? A file you opened it from stays where it is.`)) onRemove();
            }}
          >
            <TrashIcon />
          </button>
        </div>
      </div>
      {marks.length > 0 && (
        <details className="play-tab__signs">
          <summary>What the signs mean</summary>
          <MarkList marks={marks} />
        </details>
      )}
      {tab.timed && !tab.file && (
        <p className="muted">This tab was added before Play Along could show the whole sheet. Remove it and add the file again to see its rhythm, palm mutes, slides and all other signs.</p>
      )}
    </>
  );
}
