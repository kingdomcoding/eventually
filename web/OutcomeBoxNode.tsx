import { Handle, Position, type NodeProps } from "@xyflow/react";

const titleCase = (s: string) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

export type OutcomeBoxData = { label: string; color: string };

/** A box around the events of one outcome. One link comes in from the command; the box carries the label. */
export function OutcomeBoxNode({ data }: NodeProps) {
  const { label, color } = data as OutcomeBoxData;
  return (
    <div className="outcome-box" style={{ borderColor: "#aab4c0" }}>
      <span className="outcome-box__label" >
        {titleCase(label)}
      </span>
      <Handle id="t-in" type="target" position={Position.Top} />
    </div>
  );
}
