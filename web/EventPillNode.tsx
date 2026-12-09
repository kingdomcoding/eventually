import { Handle, Position, type NodeProps } from "@xyflow/react";

export type EventPillData = { label: string };

/** One pill standing for the real event that several outcome boxes show again. Copies feed in; one line goes on to the table. */
export function EventPillNode({ data }: NodeProps) {
  const { label } = data as EventPillData;
  return (
    <div className="event-pill" title="The same event, shown in more than one outcome">
      {label}
      <Handle id="l-in" type="target" position={Position.Left} />
      <Handle id="r-in" type="target" position={Position.Right} />
      <Handle id="t-out" type="source" position={Position.Top} />
    </div>
  );
}
