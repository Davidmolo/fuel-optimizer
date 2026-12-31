import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RECOMMENDATION_CONFIG_DEFAULTS } from "../../recommendation/constants";
import { updateRecommendationConfigSchema } from "./recommendation-config.validator";

describe("updateRecommendationConfigSchema", () => {
  it("defaults the fuel plan settings when an older client omits them", () => {
    const { minGallonsPerStop, fuelStopCostDollars, deadheadPercentOfRemainingMiles, ...legacy } =
      RECOMMENDATION_CONFIG_DEFAULTS;
    const parsed = updateRecommendationConfigSchema.parse({ body: legacy });

    assert.equal(parsed.body.minGallonsPerStop, minGallonsPerStop);
    assert.equal(parsed.body.fuelStopCostDollars, fuelStopCostDollars);
    assert.equal(parsed.body.deadheadPercentOfRemainingMiles, deadheadPercentOfRemainingMiles);
  });

  it("rejects a negative stop cost", () => {
    const body = { ...RECOMMENDATION_CONFIG_DEFAULTS, fuelStopCostDollars: -1 };
    assert.equal(updateRecommendationConfigSchema.safeParse({ body }).success, false);
  });
});
