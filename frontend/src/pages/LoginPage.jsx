import { useEffect, useState } from "react";
import { allItems } from "../lib/outbox.js";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext.jsx";
import { connectSocket } from "../lib/socket.js";
import { COLORS } from "../constants/theme.js";

const WORDS = {
  en: { title: "SoulvAI Sales", sub: "Your visits, leads and follow-ups in one place. Works without signal.", phone: "Mobile number", pw: "Password", show: "Show password", hide: "Hide password", go: "Log in", going: "Logging in…", help: "Forgot your password? Ask your admin — they reset it from the Team screen." },
  ta: { title: "விற்பனை", sub: "உங்கள் வருகைகள், வாடிக்கையாளர்கள், பின்தொடர்தல்கள் — ஒரே இடத்தில்.", phone: "மொபைல் எண்", pw: "கடவுச்சொல்", show: "கடவுச்சொல்லைக் காட்டு", hide: "மறை", go: "உள்நுழைக", going: "உள்நுழைகிறது…", help: "கடவுச்சொல் மறந்தால் உங்கள் நிர்வாகியிடம் கேளுங்கள். அவர் Team பக்கத்தில் மாற்றலாம்." },
};

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [lang, setLang] = useState(() => localStorage.getItem("ss_lang") || "en");
  const [phone, setPhone] = useState(() => localStorage.getItem("ss_last_phone") || "");
  // Shown when a login ended on its own (removed, password reset, 60 days):
  // say so plainly and how many visits are waiting on this phone.
  const [ended] = useState(() => sessionStorage.getItem("ss_ended") === "1");
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (!ended) return;
    allItems().then((items) => setWaiting(items.filter((i) => i.kind === "capture" && i.status !== "sent" && i.status !== "failed").length)).catch(() => {});
  }, [ended]);
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const w = WORDS[lang];
  const font = lang === "ta" ? "'Noto Sans Tamil', Inter, sans-serif" : "Inter, sans-serif";

  function pick(l) { setLang(l); localStorage.setItem("ss_lang", l); }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    if (!navigator.onLine) { setError(lang === "ta" ? "முதல் முறை உள்நுழைய இணையம் தேவை." : "Logging in the first time needs signal. After that the app works offline."); return; }
    setLoading(true);
    try {
      await login(phone.replace(/\s+/g, "").trim(), password);
      localStorage.setItem("ss_last_phone", phone.replace(/\s+/g, "").trim());
      connectSocket();
      navigate("/capture");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const field = { display: "flex", alignItems: "center", height: "56px", border: `1.5px solid ${COLORS.border}`, borderRadius: "12px", background: COLORS.cardBg, padding: "0 6px 0 14px", gap: "10px" };
  const input = { flex: 1, minWidth: 0, border: "none", background: "transparent", font: "500 18px Inter, sans-serif", color: COLORS.ink, outline: "none" };

  return (
    <div style={{ minHeight: "100vh", boxSizing: "border-box", background: COLORS.parchment, color: COLORS.ink, fontFamily: font, display: "flex", justifyContent: "center", padding: "calc(24px + var(--safe-top)) 24px calc(28px + var(--safe-bottom))" }}>
      <div style={{ width: "100%", maxWidth: "400px", display: "flex", flexDirection: "column" }}>
        <div role="group" aria-label="Language" style={{ alignSelf: "flex-start", display: "flex", gap: "6px", background: COLORS.parchmentDeep, borderRadius: "22px", padding: "4px" }}>
          {[["en", "English", "Inter, sans-serif"], ["ta", "தமிழ்", "'Noto Sans Tamil', sans-serif"]].map(([k, t, f]) => (
            <button key={k} type="button" aria-pressed={lang === k} onClick={() => pick(k)}
              style={{ minWidth: "64px", height: "36px", borderRadius: "18px", border: "none", cursor: "pointer", font: `600 14px ${f}`, background: lang === k ? COLORS.ledgerGreen : "transparent", color: lang === k ? COLORS.textOnAccent : COLORS.ink }}>{t}</button>
          ))}
        </div>

        <div style={{ marginTop: "48px", display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ width: "64px", height: "64px", borderRadius: "16px", background: "var(--color-orgAccent, var(--color-ledgerGreen))", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#FAF6EC" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 17l5-5 4 4 8-8" /><path d="M14 8h6v6" /></svg>
          </div>
          <h1 style={{ margin: 0, font: "600 34px/1.1 Fraunces, Georgia, serif" }}>{w.title}</h1>
          <p style={{ margin: 0, fontSize: "15px", lineHeight: 1.5, color: COLORS.inkSoft }}>{w.sub}</p>
        </div>

        <form onSubmit={handleSubmit} style={{ marginTop: "32px", display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <label htmlFor="login-phone" style={{ fontSize: "13px", fontWeight: 600 }}>{w.phone}</label>
            <div style={field}><input id="login-phone" type="tel" inputMode="numeric" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus style={input} /></div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <label htmlFor="login-password" style={{ fontSize: "13px", fontWeight: 600 }}>{w.pw}</label>
            <div style={field}>
              <input id="login-password" type={showPw ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} style={input} />
              <button type="button" aria-label={showPw ? w.hide : w.show} onClick={() => setShowPw(!showPw)} style={{ width: "44px", height: "44px", border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={COLORS.inkSoft} strokeWidth="2" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />{showPw && <path d="M3 3l18 18" />}</svg>
              </button>
            </div>
          </div>
          {ended && !error && (
            <div role="status" style={{ fontSize: "14px", lineHeight: 1.45, padding: "10px 12px", borderRadius: "10px", background: "#FFF7E6", border: `1.5px solid ${COLORS.brass}`, color: COLORS.ink }}>
              <b>{lang === "ta" ? "உங்கள் உள்நுழைவு முடிந்தது. மீண்டும் உள்நுழையவும்." : "Your login has ended. Please log in again."}</b>
              {waiting > 0 && <div>{lang === "ta" ? `${waiting} பதிவுகள் இந்த போனில் பாதுகாப்பாக உள்ளன; உள்நுழைந்ததும் அனுப்பப்படும்.` : `${waiting} visit${waiting === 1 ? " is" : "s are"} safe on this phone and will send after you log in.`}</div>}
            </div>
          )}
          {error && <div role="alert" style={{ fontSize: "14px", color: COLORS.correction, fontWeight: 600 }}>{error}</div>}
          <button type="submit" disabled={loading || !phone || !password}
            style={{ marginTop: "8px", height: "56px", borderRadius: "14px", border: "none", background: !phone || !password ? COLORS.border : COLORS.ledgerGreen, color: !phone || !password ? COLORS.ink : COLORS.textOnAccent, font: `700 17px ${font}`, cursor: "pointer" }}>
            {loading ? w.going : w.go}
          </button>
        </form>
        <p style={{ marginTop: "16px", fontSize: "13px", lineHeight: 1.45, color: COLORS.inkSoft }}>{w.help}</p>
      </div>
    </div>
  );
}
