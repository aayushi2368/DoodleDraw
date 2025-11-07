import React from "react";

export type ToolName = "select" | "pen" | "line" | "rect" | "circle" | "eraser" | "text";

export default function Toolbar(props: {
  tool: ToolName;
  setTool: (t: ToolName) => void;
  color: string;
  setColor: (c: string) => void;
  size: number;
  setSize: (n: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onExportPNG: () => void;
  onClear: () => void;
}) {
  const {
    tool, setTool, color, setColor, size, setSize, onUndo, onRedo, onExportPNG, onClear,
  } = props;

  const btn = (t: ToolName, label: string) => (
    <button
      className={`tb-btn ${tool === t ? "tb-btn-active" : ""}`}
      onClick={() => setTool(t)}
      title={label}
    >
      {label}
    </button>
  );

  return (
    <div className="toolbar">
      <div className="toolbar-group">
        {btn("select", "Select")}
        {btn("pen", "Pen")}
        {btn("line", "Line")}
        {btn("rect", "Rect")}
        {btn("circle", "Ellipse")}
        {btn("eraser", "Eraser")}
        {btn("text", "Text")}
      </div>

      <div className="toolbar-group">
        <label className="mini">
          <div className="mini-label">Color</div>
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>

        <label className="mini">
          <div className="mini-label">Size</div>
          <input type="range" min={1} max={48} value={size} onChange={(e) => setSize(Number(e.target.value))} />
        </label>

        <button className="tb-btn" onClick={onUndo} title="Undo">↩️</button>
        <button className="tb-btn" onClick={onRedo} title="Redo">↪️</button>
        <button className="tb-btn" onClick={onExportPNG} title="Export PNG">🖼️ Export</button>
        <button className="tb-btn danger" onClick={onClear} title="Clear canvas">🧹 Clear</button>
      </div>
    </div>
  );
}
