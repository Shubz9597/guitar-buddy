import { Control } from "../../components/controls";
import { TUNINGS } from "./tab";

export function TuningSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Control label="Tuning">
      <select aria-label="Tuning" value={value} onChange={(event) => onChange(event.target.value)}>
        {TUNINGS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Control>
  );
}
