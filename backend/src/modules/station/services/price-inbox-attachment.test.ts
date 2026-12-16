import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Attachment } from "mailparser";
import {
  isPricingInboxNoise,
  pickExcelPriceAttachments,
  shouldProcessPricingInboxMessage,
  subjectMatchesPricingInbox,
} from "./price-inbox-attachment";

function attachment(filename: string): Attachment {
  return {
    filename,
    content: Buffer.from("x"),
    type: "attachment",
    contentType: "application/vnd.ms-excel",
    contentDisposition: "attachment",
    headers: new Map(),
    related: false,
    size: 1,
    checksum: "",
    partId: "1",
    release: null,
  };
}

describe("price inbox attachments", () => {
  it("matches any configured subject phrase", () => {
    const phrases = ["Loves Daily Price Discounts", "AMBEST Estimated Prices"];
    assert.equal(
      subjectMatchesPricingInbox("Loves Daily Price Discounts - Blue Stallion LLC", phrases),
      true,
    );
    assert.equal(subjectMatchesPricingInbox("AMBEST Estimated Prices 12/08/2026", phrases), true);
    assert.equal(subjectMatchesPricingInbox("Security alert", phrases), false);
  });

  it("skips Google account noise and still matches vendor mail", () => {
    assert.equal(
      shouldProcessPricingInboxMessage({
        subject: "Security alert",
        from: "Google <no-reply@accounts.google.com>",
        subjectPhrases: ["Loves Daily Price Discounts"],
      }),
      false,
    );
    assert.equal(
      shouldProcessPricingInboxMessage({
        subject: "Loves Daily Price Discounts - Blue Stallion LLC",
        from: "DBPrices <FleetSales@loves.com>",
        subjectPhrases: ["Loves Daily Price Discounts", "AMBEST Estimated Prices"],
      }),
      true,
    );
    assert.equal(isPricingInboxNoise("Security alert", "no-reply@accounts.google.com"), true);
  });

  it("keeps only Excel attachments", () => {
    const picked = pickExcelPriceAttachments([
      attachment("notes.txt"),
      attachment("Blue Stallion LLC261111.xlsx"),
      attachment("UT322-083020261111.xls"),
      attachment("image.PNG"),
    ]);

    assert.deepEqual(
      picked.map((item) => item.filename),
      ["Blue Stallion LLC261111.xlsx", "UT322-083020261111.xls"],
    );
  });
});