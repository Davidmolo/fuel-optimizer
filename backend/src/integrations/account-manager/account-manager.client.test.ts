import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldFetchAnotherUsersPage } from "./account-manager.client";

describe("shouldFetchAnotherUsersPage", () => {
  it("paginates until unfilteredSize is fetched", () => {
    assert.equal(shouldFetchAnotherUsersPage(20, 20, 56), true);
    assert.equal(shouldFetchAnotherUsersPage(56, 20, 56), false);
    assert.equal(shouldFetchAnotherUsersPage(40, 20, 56), true);
  });

  it("stops on an empty page or when size is unknown and page is short", () => {
    assert.equal(shouldFetchAnotherUsersPage(100, 0, undefined), false);
    assert.equal(shouldFetchAnotherUsersPage(80, 80, undefined), false);
    assert.equal(shouldFetchAnotherUsersPage(100, 100, undefined), true);
  });
});