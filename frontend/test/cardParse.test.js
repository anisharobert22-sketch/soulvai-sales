// node --test frontend/test — card reading on typical Indian business cards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCard } from "../src/lib/cardParse.js";

const L = (s, h) => ({ text: s, height: h });

test("proprietor card with two mobiles, email and website", () => {
  const r = parseCard([L("SRI BALAJI STORES", 60), L("R. Ravi Kumar", 30), L("Proprietor", 20),
    L("+91 94431 22346 / 94431 55210", 20), L("ravi@sribalaji.in · www.sribalaji.in", 18), L("12, Gandhi Rd, Thanjavur - 613001", 16)]);
  assert.equal(r.company, "Sri Balaji Stores");
  assert.equal(r.person, "R. Ravi Kumar");
  assert.equal(r.role, "Proprietor");
  assert.equal(r.mobile, "9443122346");
  assert.equal(r.email, "ravi@sribalaji.in");
  assert.deepEqual(r.alternates.map((a) => a.kind + ":" + a.value), ["mobile:9443155210", "website:www.sribalaji.in"]);
});

test("name and role on one line, landline and mobile with labels", () => {
  const r = parseCard("LUCKY HARDWARE & ELECTRICALS\nS. Murugan - Managing Director\nPh: 04362-230045\nMob: 098430 12345\nE-mail: lucky.tnj@gmail.com\nNo. 5, East Main Street, Thanjavur");
  assert.equal(r.company, "Lucky Hardware & Electricals");
  assert.equal(r.person, "S. Murugan");
  assert.equal(r.mobile, "9843012345");
  assert.equal(r.email, "lucky.tnj@gmail.com");
  assert.ok(r.alternates.some((a) => a.kind === "phone" && a.value.includes("230045")));
});

test("misread letters inside a number are fixed", () => {
  const r = parseCard("Kaveri Traders\nCell: 9O43l 2234S\n");
  assert.equal(r.mobile, "9043122345");
});

test("no business word: biggest line is the company, a name-shaped line the person", () => {
  const r = parseCard([L("ANNAPOORNA", 70), L("Meena Sundaram", 28), L("9944011223", 20)]);
  assert.equal(r.company, "Annapoorna");
  assert.equal(r.person, "Meena Sundaram");
  assert.equal(r.mobile, "9944011223");
});

test("company from the email domain when no line looks like one", () => {
  const r = parseCard("Karthik R\nSales Manager\n7010203040\nkarthik@zenpos.in");
  assert.equal(r.company, "Zenpos");
  assert.equal(r.person, "Karthik R");
});

test("a card with nothing usable returns empty fields", () => {
  const r = parseCard("~~ ## ~~");
  assert.equal(r.mobile, null); assert.equal(r.email, null);
});

test("landline-only card gives no mobile but keeps the number", () => {
  const r = parseCard("Sri Ganesh Agencies\n0431-2712345");
  assert.equal(r.mobile, null);
  assert.equal(r.alternates[0].kind, "phone");
});
