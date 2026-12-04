// Photos taken on a visit are shrunk on the phone before they are saved:
// longest side 1600 px, JPEG quality 0.72 — about 200-400 KB, enough to read
// a shop's name board or a software screen, small enough to send on 2G/3G.
export async function shrinkPhoto(file, maxSide = 1600, quality = 0.72) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }); }
  const w = bmp.width, h = bmp.height;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not read this photo"))), "image/jpeg", quality));
}

// Indian mobile numbers: 10 digits starting 6-9. "+91 94431 22345" and
// "094431 22345" become "9443122345".
export function normalizeMobile(v) {
  let d = String(v ?? "").replace(/\D/g, "");
  if (d.length > 10 && d.startsWith("91")) d = d.slice(2);
  if (d.length > 10 && d.startsWith("0")) d = d.slice(1);
  return d.slice(0, 10);
}
export const isMobile = (d) => /^[6-9]\d{9}$/.test(d || "");
export const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e || "");
