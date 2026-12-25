import { lazy, Suspense, useState, type ComponentType } from "react";
import { MetronomeIcon, PickLogo, RecordIcon, TabIcon, ToneIcon } from "./components/icons";
import { PlayAlong } from "./features/play/PlayAlong";
import { TimingTrainer } from "./features/timing/TimingTrainer";
import { ToneSearch } from "./features/tone/ToneSearch";

interface Tool {
  id: string;
  name: string;
  Icon: ComponentType;
  Component: ComponentType;
}

// Each practice tool is a self-contained feature; add new ones here.
const TOOLS: Tool[] = [
  { id: "timing", name: "Timing", Icon: MetronomeIcon, Component: TimingTrainer },
  { id: "play", name: "Play Along", Icon: RecordIcon, Component: PlayAlong },
  // Loaded on first use: the tab library is bigger than the rest of the app together.
  { id: "tabs", name: "Tabs", Icon: TabIcon, Component: lazy(() => import("./features/tabs/Tabs")) },
  { id: "tone", name: "Tone", Icon: ToneIcon, Component: ToneSearch },
];

export function App() {
  const [activeId, setActiveId] = useState(TOOLS[0].id);
  const active = TOOLS.find((tool) => tool.id === activeId) ?? TOOLS[0];

  return (
    <div className="shell">
      <header className="sidebar">
        <div className="brand">
          <PickLogo />
          <span>Guitar Buddy</span>
        </div>
        <nav className="nav" aria-label="Tools">
          {TOOLS.map((tool) => (
            <button
              key={tool.id}
              type="button"
              className="nav__item"
              aria-current={tool.id === active.id ? "page" : undefined}
              onClick={() => setActiveId(tool.id)}
            >
              <tool.Icon />
              {tool.name}
            </button>
          ))}
        </nav>
      </header>
      <div className="stage" key={active.id}>
        <Suspense fallback={<main className="page muted">Opening…</main>}>
          <active.Component />
        </Suspense>
      </div>
    </div>
  );
}
