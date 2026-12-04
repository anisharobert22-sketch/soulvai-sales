// Indian mobile numbers: kept as exactly 10 digits starting 6-9.
// "+91 94431 22345", "094431 22345" and "9443122345" are the same number.
function normalizeMobile(v) {
  let d = String(v ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}
const isMobile = (d) => /^[6-9]\d{9}$/.test(d);
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const MOBILE_ERROR = "Mobile number must be 10 digits starting with 6, 7, 8 or 9";
module.exports = { normalizeMobile, isMobile, isEmail, MOBILE_ERROR };
