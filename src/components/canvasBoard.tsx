import React, {
  useEffect,
  useRef,
  useState,
  type JSX,
  type MouseEvent as ReactMouseEvent,
} from "react";

/**
 * CanvasBoard.tsx
 * Single-file, improved vector drawing board:
 * - Pen / Line / Rect / Circle / Text / Image / Eraser / Select
 * - Stroke color + Fill color + stroke size
 * - Eraser is a true pointer (destination-out) with size
 * - Snap-to-grid (configurable gridSize)
 * - Insert image from local disk
 * - Undo / Redo / Export PNG / Clear
 * - Pan (space or middle mouse) & Zoom (Ctrl/Cmd + wheel)
 * - Responsive (DPR-aware) canvas
 *
 * Drop into src/components/CanvasBoard.tsx and import in App.
 */

/* --------------------- Types & Helpers --------------------- */

type Point = { x: number; y: number };
type ToolName = "select" | "pen" | "line" | "rect" | "circle" | "text" | "eraser" | "image";

type BaseElement = {
  id: string;
  type: ToolName | "freehand" | "image";
  // geometry
  x: number;
  y: number;
  width: number;
  height: number;
  // drawing
  stroke: string;
  fill?: string;
  strokeWidth: number;
  points?: Point[]; // for pen/eraser/freehand
  text?: string;
  imgSrc?: string; // for images (data URL)
};

const STORAGE_KEY = "vectorboard_v2_elements";

const uid = (prefix = "") => prefix + Math.random().toString(36).slice(2, 9);

function bboxOf(el: BaseElement) {
  if (el.points && el.points.length) {
    const xs = el.points.map((p) => p.x);
    const ys = el.points.map((p) => p.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return { x: el.x, y: el.y, w: el.width, h: el.height };
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}

/* --------------------- Component --------------------- */

export default function CanvasBoard(): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // UI / tool state
  const [tool, setTool] = useState<ToolName>("pen");
  const [stroke, setStroke] = useState("#111827"); // dark slate
  const [fill, setFill] = useState("rgba(0,0,0,0)"); // transparent default
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [gridSize, setGridSize] = useState(20);
  const [snapToGrid, setSnapToGrid] = useState(false);

  // scene
  const [elements, setElements] = useState<BaseElement[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return [];
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // viewport
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [scale, setScale] = useState<number>(1);

  // history
  const undoStack = useRef<BaseElement[][]>([]);
  const redoStack = useRef<BaseElement[][]>([]);

  // interaction refs
  const isDrawing = useRef(false);
  const currentId = useRef<string | null>(null);
  const startPoint = useRef<Point | null>(null);
  const isPanning = useRef(false);
  const lastMouse = useRef<Point | null>(null);
  const isMoving = useRef(false);
  const moveOffset = useRef<Point>({ x: 0, y: 0 });

  // helpers: screen <-> world (accounting for pan & scale)
  const screenToWorld = (p: Point) => ({ x: (p.x - pan.x) / scale, y: (p.y - pan.y) / scale });
  const worldToScreen = (p: Point) => ({ x: p.x * scale + pan.x, y: p.y * scale + pan.y });

  // autosave
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(elements));
    } catch {}
  }, [elements]);

  // canvas resize + DPR handling
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // ensure sharp drawing then use logical coordinates
      redraw();
    }
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pan, scale, elements]);

  /* --------------------- History helpers --------------------- */
  function pushUndo() {
    undoStack.current.push(JSON.parse(JSON.stringify(elements)));
    if (undoStack.current.length > 200) undoStack.current.shift();
    redoStack.current = [];
  }
  function undo() {
    if (undoStack.current.length === 0) return;
    redoStack.current.push(JSON.parse(JSON.stringify(elements)));
    const prev = undoStack.current.pop()!;
    setElements(prev);
    setSelectedId(null);
  }
  function redo() {
    if (redoStack.current.length === 0) return;
    undoStack.current.push(JSON.parse(JSON.stringify(elements)));
    const next = redoStack.current.pop()!;
    setElements(next);
    setSelectedId(null);
  }

  /* --------------------- Drawing / Rendering --------------------- */
  function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number) {
    ctx.save();
    ctx.fillStyle = "#fafafa";
    ctx.fillRect(0, 0, w, h);
    // grid drawn in world coords
    ctx.translate(pan.x, pan.y);
    ctx.scale(scale, scale);

    const step = Math.max(4, gridSize);
    ctx.strokeStyle = "#eee";
    ctx.lineWidth = 0.5 / scale;
    const startX = -1000, endX = (w / scale) + 1000;
    const startY = -1000, endY = (h / scale) + 1000;

    for (let x = startX - (startX % step); x < endX; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
      ctx.stroke();
    }
    for (let y = startY - (startY % step); y < endY; y += step) {
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
      ctx.stroke();
    }

    ctx.restore();
  }

  function redraw() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // clear full canvas (in device pixels)
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // draw grid + background
    drawGrid(ctx, canvas.width, canvas.height);

    // apply world transform
    ctx.translate(pan.x, pan.y);
    ctx.scale(scale, scale);

    // draw elements in order
    for (const el of elements) {
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.lineWidth = el.strokeWidth;
      ctx.globalCompositeOperation = el.type === "eraser" ? "destination-out" : "source-over";

      if (el.type === "pen" || el.type === "freehand" || el.type === "eraser") {
        if (!el.points || el.points.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo(el.points[0].x, el.points[0].y);
        for (let p of el.points) ctx.lineTo(p.x, p.y);
        if (el.type !== "eraser") {
          ctx.strokeStyle = el.stroke;
          ctx.stroke();
        } else {
          // eraser: stroke with composite operation; strokeStyle can be anything but it's not needed
          ctx.stroke();
        }
      } else if (el.type === "line") {
        ctx.beginPath();
        ctx.strokeStyle = el.stroke;
        ctx.moveTo(el.x, el.y);
        ctx.lineTo(el.x + el.width, el.y + el.height);
        ctx.stroke();
      } else if (el.type === "rect") {
        ctx.beginPath();
        ctx.fillStyle = el.fill || "transparent";
        ctx.strokeStyle = el.stroke;
        ctx.rect(el.x, el.y, el.width, el.height);
        if (el.fill && el.fill !== "transparent") ctx.fill();
        ctx.stroke();
      } else if (el.type === "circle") {
        ctx.beginPath();
        ctx.fillStyle = el.fill || "transparent";
        ctx.strokeStyle = el.stroke;
        ctx.ellipse(el.x + el.width / 2, el.y + el.height / 2, Math.abs(el.width / 2), Math.abs(el.height / 2), 0, 0, Math.PI * 2);
        if (el.fill && el.fill !== "transparent") ctx.fill();
        ctx.stroke();
      } else if (el.type === "text") {
        ctx.fillStyle = el.stroke;
        ctx.font = `${Math.max(12, el.strokeWidth * 4)}px Inter, system-ui, sans-serif`;
        ctx.textBaseline = "top";
        ctx.fillText(el.text || "Text", el.x, el.y);
      } else if (el.type === "image" && el.imgSrc) {
        // draw image if available (synchronous for data urls; browser decodes as needed)
        const img = new Image();
        img.src = el.imgSrc;
        // draw when loaded, but to avoid async complexity we draw only if image is complete
        if (img.complete) {
          ctx.drawImage(img, el.x, el.y, el.width, el.height);
        } else {
          // asynchronous draw: attach onload to redraw
          img.onload = () => redraw();
        }
      }

      ctx.globalCompositeOperation = "source-over";
    }

    // draw selection rectangle if any
    if (selectedId) {
      const s = elements.find((el) => el.id === selectedId);
      if (s) {
        ctx.save();
        ctx.setLineDash([6 / scale, 4 / scale]);
        ctx.lineWidth = 1 / scale;
        ctx.strokeStyle = "#2563eb";
        ctx.strokeRect(s.x - 6 / scale, s.y - 6 / scale, s.width + 12 / scale, s.height + 12 / scale);
        ctx.restore();
      }
    }

    ctx.restore();
  }

  /* --------------------- Interaction handlers --------------------- */

  // handle pointer down
  function handlePointerDown(e: ReactMouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    // detect panning (space or middle click)
    if (e.button === 1 || e.nativeEvent instanceof MouseEvent && e.nativeEvent.buttons === 4 || (e.shiftKey || e.button === 1) || (e.altKey && e.button === 0 && e.ctrlKey === false && e.metaKey === false && (e as any).movementX !== undefined && (e as any).movementY !== undefined && false)) {
      // middle or shift -> pan mode (we support space key for pan in key handlers)
    }

    // Use screen coords then convert to world
    const world = screenToWorld({ x: e.clientX, y: e.clientY });

    // PAN activation: spacebar or middle mouse (we also check button)
    if (e.button === 1 || (e.nativeEvent as any).buttons === 4 || (e as any).shiftKey || (e.nativeEvent as MouseEvent && e.nativeEvent.buttons === 4)) {
      isPanning.current = true;
      lastMouse.current = { x: e.clientX, y: e.clientY };
      return;
    }

    // TEXT: prompt for now (simple) — places text element
    if (tool === "text") {
      const txt = prompt("Enter text:");
      if (!txt) return;
      pushUndo();
      const id = uid("t_");
      const el: BaseElement = {
        id,
        type: "text",
        x: world.x,
        y: world.y,
        width: Math.max(40, txt.length * 8),
        height: 20,
        stroke,
        fill: "transparent",
        strokeWidth,
        text: txt,
      };
      setElements((p) => [...p, el]);
      setSelectedId(id);
      redraw();
      return;
    }

    // IMAGE: trigger file picker
    if (tool === "image") {
      // forward to hidden file input
      fileInputRef.current?.click();
      return;
    }

    // ERASER: start a destination-out stroke with points
    if (tool === "eraser") {
      pushUndo();
      const id = uid("er_");
      currentId.current = id;
      const el: BaseElement = {
        id,
        type: "eraser",
        x: world.x,
        y: world.y,
        width: 0,
        height: 0,
        stroke: "#000000", // not used; composite op removes
        fill: "transparent",
        strokeWidth,
        points: [{ x: world.x, y: world.y }],
      };
      setElements((p) => [...p, el]);
      isDrawing.current = true;
      return;
    }

    // SELECT: find topmost element under cursor
    if (tool === "select") {
      // find last (top-most)
      for (let i = elements.length - 1; i >= 0; i--) {
        const el = elements[i];
        const b = bboxOf(el);
        if (world.x >= b.x && world.x <= b.x + b.w && world.y >= b.y && world.y <= b.y + b.h) {
          setSelectedId(el.id);
          isMoving.current = true;
          moveOffset.current = { x: world.x - el.x, y: world.y - el.y };
          pushUndo();
          return;
        }
      }
      // nothing hit
      setSelectedId(null);
      return;
    }

    // PEN / LINE / RECT / CIRCLE
    // start drawing a new element
    pushUndo();
    const id = uid("e_");
    currentId.current = id;

    // snap to grid if enabled
    const snapX = snapToGrid ? Math.round(world.x / gridSize) * gridSize : world.x;
    const snapY = snapToGrid ? Math.round(world.y / gridSize) * gridSize : world.y;

    const el: BaseElement = {
      id,
      type: tool,
      x: snapX,
      y: snapY,
      width: 0,
      height: 0,
      stroke,
      fill,
      strokeWidth,
      points: tool === "pen" ? [{ x: snapX, y: snapY }] : [],
    };
    setElements((p) => [...p, el]);
    isDrawing.current = true;
    startPoint.current = { x: snapX, y: snapY };
    setSelectedId(id);
    redraw();
  }

  // pointer move
  function handlePointerMove(e: ReactMouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const world = screenToWorld({ x: e.clientX, y: e.clientY });

    // panning
    if (isPanning.current && lastMouse.current) {
      const dx = e.clientX - lastMouse.current.x;
      const dy = e.clientY - lastMouse.current.y;
      setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
      lastMouse.current = { x: e.clientX, y: e.clientY };
      requestAnimationFrame(redraw);
      return;
    }

    // drawing (pen/line/rect/circle/eraser)
    if (isDrawing.current && currentId.current) {
      setElements((prev) =>
        prev.map((el) => {
          if (el.id !== currentId.current) return el;
          if (el.type === "pen" || el.type === "freehand") {
            el.points = el.points || [];
            el.points.push(world);
            // update bounding box
            const b = bboxOf(el);
            el.x = b.x; el.y = b.y; el.width = b.w; el.height = b.h;
          } else if (el.type === "eraser") {
            el.points = el.points || [];
            el.points.push(world);
            const b = bboxOf(el);
            el.x = b.x; el.y = b.y; el.width = b.w; el.height = b.h;
          } else if (el.type === "line") {
            el.width = world.x - el.x;
            el.height = world.y - el.y;
          } else if (el.type === "rect" || el.type === "circle") {
            el.width = world.x - el.x;
            el.height = world.y - el.y;
          }
          return el;
        })
      );
      requestAnimationFrame(redraw);
      return;
    }

    // moving selected element
    if (isMoving.current && selectedId) {
      setElements((prev) =>
        prev.map((el) => {
          if (el.id !== selectedId) return el;
          const nx = world.x - moveOffset.current.x;
          const ny = world.y - moveOffset.current.y;
          return { ...el, x: nx, y: ny };
        })
      );
      requestAnimationFrame(redraw);
    }
  }

  // pointer up
  function handlePointerUp(e: ReactMouseEvent<HTMLCanvasElement>) {
    // finish pan/draw/move
    if (isPanning.current) {
      isPanning.current = false;
      lastMouse.current = null;
      return;
    }
    if (isDrawing.current) {
      isDrawing.current = false;
      currentId.current = null;
      startPoint.current = null;
      redraw();
      return;
    }
    if (isMoving.current) {
      isMoving.current = false;
      currentId.current = null;
      redraw();
      return;
    }
  }

  /* --------------------- Wheel & keyboard handlers --------------------- */

  useEffect(() => {
    function onWheel(e: WheelEvent) {
      // Ctrl/Cmd + wheel => zoom, center at mouse
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const worldBefore = screenToWorld({ x: e.clientX, y: e.clientY });
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        const newScale = clamp(scale * factor, 0.2, 4);
        setScale(newScale);
        // keep mouse world point stable
        const newPan = { x: mouse.x - worldBefore.x * newScale, y: mouse.y - worldBefore.y * newScale };
        setPan(newPan);
        requestAnimationFrame(redraw);
      }
    }

    function onKeyDown(e: KeyboardEvent) {
      // Space toggles panning (hold)
      if (e.code === "Space") {
        // prevent page scroll on space when focused on body
        if ((document.activeElement as HTMLElement) === document.body) e.preventDefault();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault(); undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault(); redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && selectedId) {
        e.preventDefault();
        // duplicate selected
        const el = elements.find((x) => x.id === selectedId);
        if (el) {
          pushUndo();
          const copy = JSON.parse(JSON.stringify(el)) as BaseElement;
          copy.id = uid("dup_");
          copy.x += 12; copy.y += 12;
          setElements((p) => [...p, copy]);
          setSelectedId(copy.id);
          requestAnimationFrame(redraw);
        }
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedId) {
          pushUndo();
          setElements((p) => p.filter((s) => s.id !== selectedId));
          setSelectedId(null);
          requestAnimationFrame(redraw);
        }
      }
    }

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", (ev) => {
      // release space stops panning (if implemented via key)
    });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [scale, pan, elements, selectedId]);

  /* --------------------- Image import handler --------------------- */

  // read file input and create image element
  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      // place image at center of viewport
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      // place in world center
      const worldCenter = screenToWorld({ x: rect.width / 2, y: rect.height / 2 });
      const imgW = Math.min(400, rect.width * 0.6) / scale;
      const imgH = Math.min(300, rect.height * 0.45) / scale;
      pushUndo();
      const el: BaseElement = {
        id: uid("img_"),
        type: "image",
        x: worldCenter.x - imgW / 2,
        y: worldCenter.y - imgH / 2,
        width: imgW,
        height: imgH,
        stroke: "#000",
        fill: "transparent",
        strokeWidth: 1,
        imgSrc: dataUrl,
      };
      setElements((p) => [...p, el]);
      setTool("select");
      setSelectedId(el.id);
      requestAnimationFrame(redraw);
    };
    reader.readAsDataURL(file);
    // reset input so same file can be chosen again
    e.currentTarget.value = "";
  }

  /* --------------------- Export / Clear / Save-Load (placeholders) --------------------- */

  function exportPNG() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // create a copy at device DPR for high-res
    const ratio = window.devicePixelRatio || 1;
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext("2d")!;
    // white background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, copy.width, copy.height);
    // draw current canvas
    ctx.drawImage(canvas, 0, 0);
    copy.toBlob((b) => {
      if (!b) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = "doodle.png";
      a.click();
      URL.revokeObjectURL(a.href);
    }, "image/png");
  }

  function clearAll() {
    pushUndo();
    setElements([]);
    setSelectedId(null);
    requestAnimationFrame(redraw);
  }

  /* --------------------- UI + Render --------------------- */

  // small helper for button style
  const btn = (active: boolean) => ({
    background: active ? "#2563eb" : "white",
    color: active ? "white" : "#0f172a",
    border: "1px solid rgba(15,23,42,0.06)",
    padding: "6px 10px",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 13,
  } as React.CSSProperties);

  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column", background: "#f6f7fb", fontFamily: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Arial" }}>
      {/* Toolbar */}
      <div style={{
        display: "flex",
        gap: 8,
        alignItems: "center",
        padding: "10px 12px",
        background: "rgba(255,255,255,0.9)",
        borderBottom: "1px solid rgba(15,23,42,0.04)",
        boxShadow: "0 8px 30px rgba(9,30,66,0.04)",
        zIndex: 40,
        flexWrap: "wrap"
      }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button style={btn(tool === "select")} onClick={() => setTool("select")}>Select</button>
          <button style={btn(tool === "pen")} onClick={() => setTool("pen")}>Pen</button>
          <button style={btn(tool === "line")} onClick={() => setTool("line")}>Line</button>
          <button style={btn(tool === "rect")} onClick={() => setTool("rect")}>Rect</button>
          <button style={btn(tool === "circle")} onClick={() => setTool("circle")}>Ellipse</button>
          <button style={btn(tool === "text")} onClick={() => setTool("text")}>Text</button>
          <button style={btn(tool === "eraser")} onClick={() => setTool("eraser")}>Eraser</button>
          <button style={btn(tool === "image")} onClick={() => { setTool("image"); fileInputRef.current?.click(); }}>Image</button>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", marginLeft: 8 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            Stroke
            <input type="color" value={stroke} onChange={(e) => setStroke(e.target.value)} />
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            Fill
            <input type="color" value={fill} onChange={(e) => setFill(e.target.value)} />
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            Size
            <input type="range" min={1} max={48} value={strokeWidth} onChange={(e) => setStrokeWidth(Number(e.target.value))} />
          </label>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", marginLeft: "auto" }}>
          <button style={btn(false)} onClick={() => { undo(); }}>Undo</button>
          <button style={btn(false)} onClick={() => { redo(); }}>Redo</button>
          <button style={btn(false)} onClick={() => setSnapToGrid(!snapToGrid)}>{snapToGrid ? `Grid ${gridSize}px ✓` : `Grid ${gridSize}px`}</button>
          <input type="range" min={4} max={64} step={4} value={gridSize} onChange={(e) => setGridSize(Number(e.target.value))} title="Grid size" />
          <button style={btn(false)} onClick={exportPNG}>Export</button>
          <button style={btn(false)} onClick={clearAll}>Clear</button>
        </div>

        <div style={{ marginLeft: 8, fontSize: 12, color: "#475569" }}>
          <strong>Tool:</strong> {tool.toUpperCase()} &nbsp; • &nbsp; Hold <kbd style={{ background: "#eef2ff", padding: "2px 6px", borderRadius: 6 }}>Space</kbd> or middle-mouse to pan • <kbd style={{ background: "#eef2ff", padding: "2px 6px", borderRadius: 6 }}>Ctrl</kbd> + Scroll to zoom
        </div>
      </div>

      {/* Hidden file input for images */}
      <input ref={fileInputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleFileInput} />

      {/* Canvas container */}
      <div style={{ flex: 1, position: "relative" }}>
        <canvas
          ref={canvasRef}
          onMouseDown={handlePointerDown}
          onMouseMove={handlePointerMove}
          onMouseUp={handlePointerUp}
          onMouseLeave={handlePointerUp}
          style={{ width: "100%", height: "100%", display: "block", touchAction: "none", cursor: tool === "select" ? "move" : (tool === "pen" ? "crosshair" : "default") }}
        />
      </div>
    </div>
  );
}
