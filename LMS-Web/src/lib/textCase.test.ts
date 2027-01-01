// Run: node --test src/lib/textCase.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error -- node --test runs the .ts file directly, so the import needs its extension
import { nameCase, caseData, initCap } from "./textCase.ts";

test("names and departments get capitals on each word, short known words stay upper", () => {
  assert.equal(nameCase("HAMMAD ALI"), "Hammad Ali");
  assert.equal(nameCase("NIDA UL-HAQ"), "Nida Ul-Haq");
  assert.equal(nameCase("ACCOUNTS & DISPATCH"), "Accounts & Dispatch");
  assert.equal(nameCase("HR DEPARTMENT"), "HR Department");
  assert.equal(nameCase("dewan cement limited"), "Dewan Cement Limited");
  assert.equal(nameCase("M. ASLAM D'SOUZA"), "M. Aslam D'Souza");
  assert.equal(nameCase("GENERAL MANAGER (IT)"), "General Manager (IT)");
});

test("mixed case, codes, emails, numbers and Urdu are left alone", () => {
  assert.equal(nameCase("Dewan Cement Limited"), "Dewan Cement Limited");
  assert.equal(nameCase("McDonald"), "McDonald");
  assert.equal(nameCase("A-400"), "A-400");
  assert.equal(nameCase("C-1/3, GALLIANT COURT"), "C-1/3, Galliant Court");
  assert.equal(nameCase("ALI@YDC.COM"), "ALI@YDC.COM");
  assert.equal(nameCase("100312.1"), "100312.1");
  assert.equal(nameCase("خواجہ"), "خواجہ");
  assert.equal(nameCase(""), "");
});

test("caseData changes only name fields, at any depth, and keeps codes and ids", () => {
  const out = caseData({
    emp_name: "HAMMAD ALI", empcode: "100312.1", status: "ACTIVE", dept_name: "FINANCE",
    items: [{ name: "BESTWAY", value: "FINANCE", file_name: "CV.PDF", designation: "GENERAL MANAGER" }],
    n: 5, ok: true, nothing: null,
  });
  assert.deepEqual(out, {
    emp_name: "Hammad Ali", empcode: "100312.1", status: "ACTIVE", dept_name: "Finance",
    items: [{ name: "Bestway", value: "FINANCE", file_name: "CV.PDF", designation: "General Manager" }],
    n: 5, ok: true, nothing: null,
  });
});

test("words are judged one by one, so a half-capital name is fixed too", () => {
  assert.equal(nameCase("MUHAMMAD Ali khan"), "Muhammad Ali Khan");
  assert.equal(nameCase("Head of IT"), "Head Of IT");
  assert.equal(nameCase("Ali's shop"), "Ali's Shop");
});

test("initCap for pop-ups, CSV and print windows", () => {
  assert.equal(initCap("Delete this document? This can't be undone."), "Delete This Document? This Can't Be Undone.");
  assert.equal(initCap("CASUAL LEAVE for HR, ali@x.com, cv.pdf"), "Casual Leave For HR, ali@x.com, cv.pdf");
});
