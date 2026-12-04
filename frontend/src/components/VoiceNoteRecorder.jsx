import { useEffect, useRef, useState } from "react";
import { COLORS } from "../constants/theme.js";

const MAX_SECONDS = 60; // the most one transcript request takes

// Hold to talk, release to keep, slide off the button to throw it away.
// Stops by itself at 60 seconds. Mic refused or unsupported: the button
// says so and the visit saves without a voice note.
export default function VoiceNoteRecorder({ onRecorded }) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState(!navigator.mediaDevices || !window.MediaRecorder ? "Voice notes are not available on this phone." : "");
  const rec = useRef(null);
  const keep = useRef(true);
  const timer = useRef(null);
  const started = useRef(0);

  useEffect(() => () => clearInterval(timer.current), []);

  async function start() {
    if (recording || problem) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported?.("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
      const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      keep.current = true;
      r.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const secs = Math.max(1, Math.round((Date.now() - started.current) / 1000));
        if (keep.current && chunks.length) onRecorded(new Blob(chunks, { type: "audio/webm" }), secs);
      };
      r.start();
      rec.current = r;
      started.current = Date.now();
      setSeconds(0);
      setRecording(true);
      timer.current = setInterval(() => {
        const s = Math.round((Date.now() - started.current) / 1000);
        setSeconds(s);
        if (s >= MAX_SECONDS) stop(true);
      }, 250);
    } catch {
      setProblem("Microphone not allowed. Allow it in phone Settings › Apps › SoulvAI Sales to record notes.");
    }
  }

  function stop(save) {
    clearInterval(timer.current);
    keep.current = save;
    setRecording(false);
    if (rec.current && rec.current.state !== "inactive") rec.current.stop();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
    <button
      type="button"
      onPointerDown={(e) => { e.preventDefault(); start(); }}
      onPointerUp={() => recording && stop(true)}
      onPointerLeave={() => recording && stop(false)}
      onContextMenu={(e) => e.preventDefault()}
      disabled={!!problem}
      style={{
        height: "64px", borderRadius: "12px", width: "100%", touchAction: "none", userSelect: "none",
        border: recording ? `2px solid ${COLORS.correction}` : `1.5px dashed ${COLORS.brass}`,
        background: recording ? COLORS.correction : COLORS.cardBg, color: recording ? COLORS.textOnAccent : COLORS.ink,
        display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", padding: "0 8px",
        font: "600 14px Inter, sans-serif", cursor: problem ? "not-allowed" : "pointer", opacity: problem ? 0.7 : 1,
      }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0014 0M12 18v3" /></svg>
      {recording ? `Recording ${seconds}s · release to keep` : problem ? "No voice notes" : "Hold to talk"}
    </button>
    {problem && <div role="status" style={{ font: "500 12px/1.4 Inter, sans-serif", color: COLORS.correction }}>{problem}</div>}
    </div>
  );
}
