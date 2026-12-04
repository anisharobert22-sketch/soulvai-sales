// Cold ○, Warm ◐, Hot ● drawn as icons so they look the same on every phone font.
export default function TempMark({ kind, size = 16 }) {
  const r = 7;
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" style={{ flex: "none" }}>
      <circle cx="9" cy="9" r={r} fill={kind === "hot" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" />
      {kind === "warm" && <path d={`M9 ${9 - r} A${r} ${r} 0 0 0 9 ${9 + r} Z`} fill="currentColor" />}
    </svg>
  );
}
