import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSappBrosPricingBody } from "./sapp-bros-price-mail";

const SAMPLE = `Blue Stallion LLC
12/9/2026
Location
State
Your Price
Posted Retail
St. George
UT
4.7127
4.8190
4.7127
4.8590
-0.1463
York
NE
3.7988
4.0890
3.7988
4.1290
-0.3302
Note: Prices are not guaranteed`;

describe("parseSappBrosPricingBody", () => {
  it("reads city, state, and diesel prices from the email body", () => {
    const parsed = parseSappBrosPricingBody("Sapp Bros Pricing for 12/9/2026", SAMPLE);
    const york = parsed.rows.find((row) => row.city === "York");

    assert.equal(parsed.partner, "sapp_bros");
    assert.equal(parsed.effectiveOn, "2026-12-09");
    assert.equal(parsed.rows.length, 2);
    assert.equal(york?.discountedPricePerUnit, 3.7988);
    assert.equal(york?.retailPricePerUnit, 4.129);
    assert.equal(york?.externalStationId, "york-NE");
  });
});